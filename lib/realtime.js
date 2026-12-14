import { Server } from 'socket.io';
import { db } from './db.js';
import { COOKIE_NAME, parseCookies, publicUser } from './auth.js';
import { busyInfo, enterBreak, enterStudy, finishRoom, roomDTO, roomMembers } from './rooms.js';

const online = new Map(); // userId -> Set<socketId>
let io = null;

export function isOnline(userId) {
  return online.has(Number(userId));
}

export function onlineCount() {
  return online.size;
}

async function emitRoomUpdate(roomId) {
  if (!io) return null;
  const dto = await roomDTO(roomId, { isOnline });
  if (!dto) return null;
  io.to(`room:${roomId}`).emit('room:update', dto);
  return dto;
}

export async function emitRoom(roomId) {
  return emitRoomUpdate(roomId);
}

export async function emitBusy(userId) {
  if (!io) return;
  io.to(`u:${userId}`).emit('busy:update', await busyInfo(userId));
}

export async function emitBusyForRoom(roomId) {
  const members = await roomMembers(roomId);
  for (const m of members) await emitBusy(Number(m.id));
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

async function broadcastPresence(userId) {
  if (!io) return;
  const rooms = await db.all(
    `SELECT rm.room_id FROM room_members rm JOIN rooms r ON r.id = rm.room_id
     WHERE rm.user_id = ? AND r.state != 'finished'`,
    [userId]
  );
  for (const row of rooms) await emitRoomUpdate(Number(row.room_id));
  io.to(`u:${userId}`).emit('presence:update', { online: isOnline(userId) });
}

async function advanceRoom(room, now) {
  if (room.phase === 'study') {
    await enterBreak(room.id, now);
    const dto = await emitRoomUpdate(room.id);
    await emitBusyForRoom(room.id);
    io.to(`room:${room.id}`).emit('room:phase', {
      roomId: Number(room.id),
      phase: 'break',
      endsAt: dto ? dto.phaseEndsAt : null,
      serverNow: Date.now(),
    });
  } else if (room.phase === 'break') {
    const done = Number(room.rounds_done) + 1;
    if (done >= Number(room.rounds_total)) {
      await finishRoom(room.id);
      await emitRoomUpdate(room.id);
      await emitBusyForRoom(room.id);
      io.to(`room:${room.id}`).emit('room:finished', { roomId: Number(room.id) });
    } else {
      await db.run('UPDATE rooms SET rounds_done = ? WHERE id = ?', [done, room.id]);
      await enterStudy(room.id, now);
      const dto = await emitRoomUpdate(room.id);
      await emitBusyForRoom(room.id);
      io.to(`room:${room.id}`).emit('room:phase', {
        roomId: Number(room.id),
        phase: 'study',
        endsAt: dto ? dto.phaseEndsAt : null,
        serverNow: Date.now(),
      });
    }
  }
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const now = Date.now();
    for (let guard = 0; guard < 200; guard++) {
      const due = await db.get(
        `SELECT * FROM rooms WHERE state = 'active' AND phase_ends_at IS NOT NULL AND phase_ends_at <= ?
         ORDER BY phase_ends_at ASC LIMIT 1`,
        [now]
      );
      if (!due) break;
      await advanceRoom(due, now);
    }
  } finally {
    ticking = false;
  }
}

export function setupRealtime(httpServer) {
  io = new Server(httpServer, { serveClient: true });

  io.use(async (socket, next) => {
    try {
      const token = parseCookies(socket.handshake.headers.cookie || '')[COOKIE_NAME];
      if (!token) return next(new Error('unauthorized'));
      const row = await db.get(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ?`,
        [token, Date.now()]
      );
      if (!row) return next(new Error('unauthorized'));
      socket.user = publicUser(row);
      next();
    } catch (err) {
      next(err);
    }
  });

  io.on('connection', (socket) => {
    const uid = Number(socket.user.id);

    if (!online.has(uid)) online.set(uid, new Set());
    online.get(uid).add(socket.id);
    socket.join(`u:${uid}`);

    socket.on('room:subscribe', async ({ roomId } = {}) => {
      try {
        const id = Number(roomId);
        if (!Number.isFinite(id)) return;
        const member = await db.get('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?', [id, uid]);
        if (member) socket.join(`room:${id}`);
      } catch (err) {
        console.error('room:subscribe', err);
      }
    });

    socket.on('disconnect', () => {
      const set = online.get(uid);
      if (set) {
        set.delete(socket.id);
        if (!set.size) online.delete(uid);
      }
      broadcastPresence(uid).catch((err) => console.error('presence', err));
    });

    (async () => {
      const memberships = await db.all('SELECT room_id FROM room_members WHERE user_id = ?', [uid]);
      for (const row of memberships) socket.join(`room:${row.room_id}`);
      await broadcastPresence(uid);
    })().catch((err) => console.error('connection setup', err));
  });

  const timer = setInterval(() => {
    tick().catch((err) => console.error('timer', err));
  }, 500);
  timer.unref?.();

  return io;
}
