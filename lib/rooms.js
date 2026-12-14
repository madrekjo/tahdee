import crypto from 'node:crypto';
import { db } from './db.js';

export const MAX_ROOM_MEMBERS = 12;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateRoomCode() {
  for (let attempt = 0; attempt < 60; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    if (!db.prepare('SELECT 1 FROM rooms WHERE code = ?').get(code)) return code;
  }
  throw new Error('تعذر توليد كود للغرفة');
}

export function getRoom(roomId) {
  return db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) || null;
}

export function getRoomByCode(code) {
  return db.prepare('SELECT * FROM rooms WHERE code = ?').get(String(code || '').trim().toUpperCase()) || null;
}

export function isRoomMember(roomId, userId) {
  return Boolean(
    db.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, userId)
  );
}

export function roomMembers(roomId) {
  return db
    .prepare(
      `SELECT u.id, u.username, u.display_name, rm.joined_at
       FROM room_members rm JOIN users u ON u.id = rm.user_id
       WHERE rm.room_id = ? ORDER BY rm.joined_at ASC, u.id ASC`
    )
    .all(roomId);
}

export function activeRoomForUser(userId) {
  return (
    db
      .prepare(
        `SELECT r.* FROM room_members rm JOIN rooms r ON r.id = rm.room_id
         WHERE rm.user_id = ? AND r.state = 'active'
         ORDER BY r.id DESC LIMIT 1`
      )
      .get(userId) || null
  );
}

export function busyInfo(userId) {
  const row = activeRoomForUser(userId);
  if (!row) return { busy: false, inRoom: false };
  return {
    busy: row.phase === 'study',
    inRoom: true,
    roomId: Number(row.id),
    code: row.code,
    title: row.title,
    phase: row.phase,
    phaseEndsAt: row.phase_ends_at ? Number(row.phase_ends_at) : null,
  };
}

export function roomDTO(roomId, { isOnline = () => false } = {}) {
  const r = getRoom(roomId);
  if (!r) return null;
  return {
    id: Number(r.id),
    code: r.code,
    title: r.title,
    ownerId: Number(r.owner_id),
    studyMinutes: Number(r.study_minutes),
    breakMinutes: Number(r.break_minutes),
    roundsTotal: Number(r.rounds_total),
    roundsDone: Number(r.rounds_done),
    state: r.state,
    phase: r.phase,
    phaseStartedAt: r.phase_started_at ? Number(r.phase_started_at) : null,
    phaseEndsAt: r.phase_ends_at ? Number(r.phase_ends_at) : null,
    createdAt: Number(r.created_at),
    serverNow: Date.now(),
    members: roomMembers(roomId).map((m) => ({
      id: Number(m.id),
      username: m.username,
      displayName: m.display_name,
      online: isOnline(Number(m.id)),
      isOwner: Number(m.id) === Number(r.owner_id),
    })),
  };
}

export function messageDTO(row) {
  return {
    id: Number(row.id),
    body: row.body,
    createdAt: Number(row.created_at),
    user: {
      id: Number(row.user_id),
      username: row.username,
      displayName: row.display_name,
    },
  };
}

export function startRoom(roomId) {
  const now = Date.now();
  const room = getRoom(roomId);
  db.prepare(
    `UPDATE rooms SET state = 'active', phase = 'study', phase_started_at = ?, phase_ends_at = ?, rounds_done = 0
     WHERE id = ?`
  ).run(now, now + Math.round(Number(room.study_minutes) * 60_000), roomId);
  return getRoom(roomId);
}

export function finishRoom(roomId) {
  db.prepare(`UPDATE rooms SET state = 'finished', phase = NULL, phase_ends_at = NULL WHERE id = ?`).run(roomId);
  return getRoom(roomId);
}

export function enterBreak(roomId, now = Date.now()) {
  const room = getRoom(roomId);
  db.prepare(`UPDATE rooms SET phase = 'break', phase_started_at = ?, phase_ends_at = ? WHERE id = ?`).run(
    now,
    now + Math.round(Number(room.break_minutes) * 60_000),
    roomId
  );
  return getRoom(roomId);
}

export function enterStudy(roomId, now = Date.now()) {
  const room = getRoom(roomId);
  db.prepare(`UPDATE rooms SET phase = 'study', phase_started_at = ?, phase_ends_at = ? WHERE id = ?`).run(
    now,
    now + Math.round(Number(room.study_minutes) * 60_000),
    roomId
  );
  return getRoom(roomId);
}

export function friendIdsOf(userId) {
  const rows = db
    .prepare(
      `SELECT requester_id, addressee_id FROM friendships
       WHERE status = 'accepted' AND (requester_id = ? OR addressee_id = ?)`
    )
    .all(userId, userId);
  return rows.map((r) => (Number(r.requester_id) === Number(userId) ? Number(r.addressee_id) : Number(r.requester_id)));
}

export function areFriends(a, b) {
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM friendships
         WHERE status = 'accepted'
           AND ((requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?))`
      )
      .get(a, b, b, a)
  );
}
