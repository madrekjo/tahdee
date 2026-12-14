import { Server } from 'socket.io';
import { db } from './db.js';
import { COOKIE_NAME, parseCookies, publicUser } from './auth.js';
import {
  busyInfo,
  enterBreak,
  enterStudy,
  finishRoom,
  getRoom,
  roomDTO,
  roomMembers,
} from './rooms.js';

const online = new Map(); // userId -> Set<socketId>
let io = null;

export function isOnline(userId) {
  return online.has(Number(userId));
}

export function onlineCount() {
  return online.size;
}

function emitRoomUpdate(roomId) {
  if (!io) return;
  const dto = roomDTO(roomId, { isOnline });
  if (!dto) return;
  io.to(`room:${roomId}`).emit('room:update', dto);
  return dto;
}

export function emitRoom(roomId) {
  return emitRoomUpdate(roomId);
}

export function emitBusy(userId) {
  if (!io) return;
  io.to(`u:${userId}`).emit('busy:update', busyInfo(userId));
}

export function emitBusyForRoom(roomId) {
  for (const m of roomMembers(roomId)) emitBusy(Number(m.id));
}

export function emitFriends(userId) {
  if (!io) return;
  io.to(`u:${userId}`).emit('friends:update');
}

export function emitDm(userId, payload) {
  if (!io) return;
  io.to(`u:${userId}`).emit('dm:message', payload);
}

export function emitDmRead(userId, payload) {
  if (!io) return;
  io.to(`u:${userId}`).emit('dm:read', payload);
}

export function emitRoomChat(roomId, message) {
  if (!io) return;
  io.to(`room:${roomId}`).emit('room:chat', { ...message, roomId: Number(roomId) });
}

function broadcastPresence(userId) {
  if (!io) return;
  const rooms = db
    .prepare(
      `SELECT rm.room_id FROM room_members rm JOIN rooms r ON r.id = rm.room_id
       WHERE rm.user_id = ? AND r.state != 'finished'`
    )
    .all(userId);
  for (const row of rooms) emitRoomUpdate(Number(row.room_id));
  io.to(`u:${userId}`).emit('presence:update', { online: isOnline(userId) });
}

function advanceRoom(room, now) {
  if (room.phase === 'study') {
    enterBreak(room.id, now);
    const dto = emitRoomUpdate(room.id);
    emitBusyForRoom(room.id);
    io.to(`room:${room.id}`).emit('room:phase', {
      roomId: Number(room.id),
      phase: 'break',
      endsAt: dto ? dto.phaseEndsAt : null,
      serverNow: Date.now(),
    });
  } else if (room.phase === 'break') {
    const done = Number(room.rounds_done) + 1;
    if (done >= Number(room.rounds_total)) {
      finishRoom(room.id);
      emitRoomUpdate(room.id);
      emitBusyForRoom(room.id);
      io.to(`room:${room.id}`).emit('room:finished', { roomId: Number(room.id) });
    } else {
      db.prepare('UPDATE rooms SET rounds_done = ? WHERE id = ?').run(done, room.id);
      enterStudy(room.id, now);
      const dto = emitRoomUpdate(room.id);
      emitBusyForRoom(room.id);
      io.to(`room:${room.id}`).emit('room:phase', {
        roomId: Number(room.id),
        phase: 'study',
        endsAt: dto ? dto.phaseEndsAt : null,
        serverNow: Date.now(),
      });
    }
  }
}

function tick() {
  const now = Date.now();
  for (let guard = 0; guard < 200; guard++) {
    const due = db
      .prepare(
        `SELECT * FROM rooms WHERE state = 'active' AND phase_ends_at IS NOT NULL AND phase_ends_at <= ?
         ORDER BY phase_ends_at ASC LIMIT 1`
      )
      .get(now);
    if (!due) break;
    advanceRoom(due, now);
  }
}

export function setupRealtime(httpServer) {
  io = new Server(httpServer, { serveClient: true });

  io.use((socket, next) => {
    const token = parseCookies(socket.handshake.headers.cookie || '')[COOKIE_NAME];
    if (!token) return next(new Error('unauthorized'));
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ?`
      )
      .get(token, Date.now());
    if (!row) return next(new Error('unauthorized'));
    socket.user = publicUser(row);
    next();
  });

  io.on('connection', (socket) => {
    const uid = Number(socket.user.id);
    if (!online.has(uid)) online.set(uid, new Set());
    online.get(uid).add(socket.id);
    socket.join(`u:${uid}`);

    const memberships = db.prepare('SELECT room_id FROM room_members WHERE user_id = ?').all(uid);
    for (const row of memberships) socket.join(`room:${row.room_id}`);

    broadcastPresence(uid);

    socket.on('room:subscribe', ({ roomId } = {}) => {
      const id = Number(roomId);
      if (!Number.isFinite(id)) return;
      const member = db
        .prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?')
        .get(id, uid);
      if (member) socket.join(`room:${id}`);
    });

    socket.on('disconnect', () => {
      const set = online.get(uid);
      if (set) {
        set.delete(socket.id);
        if (!set.size) online.delete(uid);
      }
      broadcastPresence(uid);
    });
  });

  const timer = setInterval(tick, 500);
  timer.unref?.();

  return io;
}
