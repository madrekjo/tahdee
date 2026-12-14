import express from 'express';
import crypto from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import {
  clearCookie,
  COOKIE_NAME,
  createSession,
  destroySession,
  hashPassword,
  parseCookies,
  publicUser,
  requireAuth,
  sessionCookie,
  verifyPassword,
} from './auth.js';
import {
  activeRoomForUser,
  areFriends,
  busyInfo,
  finishRoom,
  generateRoomCode,
  getRoom,
  getRoomByCode,
  isRoomMember,
  MAX_ROOM_MEMBERS,
  messageDTO,
  roomDTO,
  roomMembers,
  startRoom,
} from './rooms.js';
import {
  emitBusy,
  emitBusyForRoom,
  emitDm,
  emitDmRead,
  emitFriends,
  emitRoom,
  emitRoomChat,
  isOnline,
} from './realtime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const uploadsDir = path.join(root, 'uploads', 'dm');
mkdirSync(uploadsDir, { recursive: true });

const USERNAME_RE = /^[\p{L}\p{N}_.-]{3,24}$/u;

function str(value, max = 500) {
  return typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '';
}

function num(value, min, max) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function fail(res, status, message, extra = {}) {
  res.status(status).json({ error: message, message, ...extra });
}

function dmDTO(row, viewerId) {
  return {
    id: Number(row.id),
    fromMe: Number(row.sender_id) === Number(viewerId),
    senderId: Number(row.sender_id),
    body: row.body || '',
    imageUrl: row.image_path || null,
    createdAt: Number(row.created_at),
    read: Boolean(row.read_at),
  };
}

function lastDmBetween(a, b) {
  return (
    db
      .prepare(
        `SELECT * FROM dm_messages
         WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
         ORDER BY id DESC LIMIT 1`
      )
      .get(a, b, b, a) || null
  );
}

function detectImage(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 4 && buf.toString('ascii', 0, 3) === 'GIF') return 'gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function saveImage(dataUrl) {
  const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!match) return { error: 'invalid' };
  const buf = Buffer.from(match[1], 'base64');
  if (buf.length > 5 * 1024 * 1024) return { error: 'too-large' };
  const ext = detectImage(buf);
  if (!ext) return { error: 'invalid' };
  const name = `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${ext}`;
  writeFileSync(path.join(uploadsDir, name), buf);
  return { path: `/uploads/dm/${name}` };
}

function dmBlocked(res, userId) {
  const busy = busyInfo(userId);
  if (busy.busy) {
    res.status(403).json({
      error: 'busy',
      message: 'أنت بوقت الدراسة الآن، الدردشة مخفية لحد ما تبدأ الاستراحة',
      busy,
    });
    return true;
  }
  return false;
}

export function registerApi(app) {
  const router = express.Router();
  router.use(express.json({ limit: '12mb' }));

  // ---------- Auth ----------
  router.post('/auth/register', (req, res) => {
    const username = str(req.body?.username, 24);
    const displayName = str(req.body?.displayName, 40) || username;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!USERNAME_RE.test(username)) {
      return fail(res, 400, 'اسم المستخدم لازم 3-24 حرف (حروف عربية أو إنجليزية، أرقام، _ . -)');
    }
    if (displayName.length < 2) return fail(res, 400, 'الاسم الظاهر قصير كثير');
    if (password.length < 6) return fail(res, 400, 'كلمة المرور لازم 6 أحرف على الأقل');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
      return fail(res, 409, 'اسم المستخدم مستخدم من قبل، جرب اسم ثاني');
    }

    const info = db
      .prepare('INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .run(username, displayName, hashPassword(password), Date.now());
    const userId = Number(info.lastInsertRowid);
    const token = createSession(db, userId);
    res.setHeader('Set-Cookie', sessionCookie(token));
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    res.status(201).json({ user: publicUser(user) });
  });

  router.post('/auth/login', (req, res) => {
    const username = str(req.body?.username, 24);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return fail(res, 401, 'اسم المستخدم أو كلمة المرور غلط');
    }
    const token = createSession(db, Number(user.id));
    res.setHeader('Set-Cookie', sessionCookie(token));
    res.json({ user: publicUser(user) });
  });

  router.post('/auth/logout', (req, res) => {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    destroySession(db, token);
    res.setHeader('Set-Cookie', clearCookie());
    res.json({ ok: true });
  });

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: publicUser(req.user), busy: busyInfo(Number(req.user.id)) });
  });

  // ---------- Friends ----------
  router.get('/friends', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const rows = db
      .prepare('SELECT * FROM friendships WHERE requester_id = ? OR addressee_id = ? ORDER BY id DESC')
      .all(uid, uid);
    const friends = [];
    const incoming = [];
    const outgoing = [];

    for (const f of rows) {
      const otherId = Number(f.requester_id) === uid ? Number(f.addressee_id) : Number(f.requester_id);
      const other = db.prepare('SELECT * FROM users WHERE id = ?').get(otherId);
      if (!other) continue;
      const item = {
        friendshipId: Number(f.id),
        id: Number(other.id),
        username: other.username,
        displayName: other.display_name,
        online: isOnline(Number(other.id)),
      };
      if (f.status === 'accepted') {
        const last = lastDmBetween(uid, otherId);
        const unread = db
          .prepare('SELECT COUNT(*) AS c FROM dm_messages WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL')
          .get(otherId, uid);
        item.lastMessage = last
          ? {
              body: last.body || '',
              image: Boolean(last.image_path),
              createdAt: Number(last.created_at),
              fromMe: Number(last.sender_id) === uid,
            }
          : null;
        item.unread = Number(unread.c);
        friends.push(item);
      } else if (Number(f.addressee_id) === uid) {
        incoming.push(item);
      } else {
        outgoing.push(item);
      }
    }

    friends.sort((a, b) => (b.lastMessage?.createdAt || 0) - (a.lastMessage?.createdAt || 0));
    res.json({ friends, incoming, outgoing });
  });

  router.get('/users/search', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const q = str(req.query.q, 40);
    if (q.length < 2) return res.json({ users: [] });
    const like = `%${q}%`;
    const rows = db
      .prepare(
        `SELECT * FROM users WHERE id != ? AND (username LIKE ? OR display_name LIKE ?)
         ORDER BY username ASC LIMIT 8`
      )
      .all(uid, like, like);
    res.json({ users: rows.map((r) => ({ ...publicUser(r), online: isOnline(Number(r.id)) })) });
  });

  router.post('/friends/request', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const username = str(req.body?.username, 24);
    const target = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!target) return fail(res, 404, 'ما في مستخدم بهذا الاسم');
    const tid = Number(target.id);
    if (tid === uid) return fail(res, 400, 'ما بتقدر تضيف حالك صديق');

    const existing = db
      .prepare(
        `SELECT * FROM friendships
         WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
      )
      .get(uid, tid, tid, uid);

    if (existing) {
      if (existing.status === 'accepted') return fail(res, 409, 'أنتوا أصدقاء من قبل');
      if (Number(existing.addressee_id) === uid) {
        db.prepare('UPDATE friendships SET status = ? WHERE id = ?').run('accepted', existing.id);
        emitFriends(uid);
        emitFriends(tid);
        return res.json({ ok: true, status: 'accepted' });
      }
      return fail(res, 409, 'بعثتله طلب من قبل، ناطره يوافق');
    }

    db.prepare('INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, ?, ?)')
      .run(uid, tid, 'pending', Date.now());
    emitFriends(uid);
    emitFriends(tid);
    res.json({ ok: true, status: 'pending' });
  });

  router.post('/friends/respond', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.body?.id);
    const action = req.body?.action;
    const f = db.prepare('SELECT * FROM friendships WHERE id = ?').get(id);
    if (!f || Number(f.addressee_id) !== uid || f.status !== 'pending') {
      return fail(res, 404, 'الطلب غير موجود');
    }
    const other = Number(f.requester_id);
    if (action === 'accept') db.prepare('UPDATE friendships SET status = ? WHERE id = ?').run('accepted', id);
    else db.prepare('DELETE FROM friendships WHERE id = ?').run(id);
    emitFriends(uid);
    emitFriends(other);
    res.json({ ok: true });
  });

  router.delete('/friends/:userId', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const other = Number(req.params.userId);
    const info = db
      .prepare(
        `DELETE FROM friendships
         WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
      )
      .run(uid, other, other, uid);
    emitFriends(uid);
    emitFriends(other);
    res.json({ ok: true, removed: Number(info.changes) });
  });

  // ---------- Direct messages ----------
  router.get('/dm/:userId', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const other = Number(req.params.userId);
    if (!areFriends(uid, other)) return fail(res, 403, 'ما بينكم صداقة');
    if (dmBlocked(res, uid)) return;

    const rows = db
      .prepare(
        `SELECT * FROM dm_messages
         WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
         ORDER BY id ASC LIMIT 300`
      )
      .all(uid, other, other, uid);
    db.prepare('UPDATE dm_messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL')
      .run(Date.now(), other, uid);
    emitDmRead(other, { by: uid, at: Date.now() });

    const friend = db.prepare('SELECT * FROM users WHERE id = ?').get(other);
    res.json({
      friend: publicUser(friend),
      messages: rows.map((r) => dmDTO(r, uid)),
      busy: busyInfo(uid),
      friendBusy: busyInfo(other),
    });
  });

  router.post('/dm/:userId', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const other = Number(req.params.userId);
    if (!areFriends(uid, other)) return fail(res, 403, 'ما بينكم صداقة');
    if (dmBlocked(res, uid)) return;

    const body = str(req.body?.body, 2000);
    let imagePath = null;
    if (req.body?.image) {
      const saved = saveImage(req.body.image);
      if (saved.error === 'too-large') return fail(res, 413, 'الصورة كبيرة كثير (الحد 5MB)');
      if (saved.error) return fail(res, 400, 'صيغة الصورة غير مدعومة (PNG, JPG, WEBP, GIF)');
      imagePath = saved.path;
    }
    if (!body && !imagePath) return fail(res, 400, 'اكتب رسالة أو أرسل صورة');

    const now = Date.now();
    const info = db
      .prepare('INSERT INTO dm_messages (sender_id, receiver_id, body, image_path, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(uid, other, body || null, imagePath, now);
    const msg = {
      id: Number(info.lastInsertRowid),
      senderId: uid,
      receiverId: other,
      body,
      imageUrl: imagePath,
      createdAt: now,
      read: false,
    };
    const sender = publicUser(req.user);
    emitDm(other, { ...msg, sender, fromMe: false });
    emitDm(uid, { ...msg, sender, fromMe: true });
    res.status(201).json({ message: { ...msg, fromMe: true } });
  });

  router.post('/dm/:userId/read', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const other = Number(req.params.userId);
    if (!areFriends(uid, other)) return fail(res, 403, 'ما بينكم صداقة');
    db.prepare('UPDATE dm_messages SET read_at = ? WHERE sender_id = ? AND receiver_id = ? AND read_at IS NULL')
      .run(Date.now(), other, uid);
    emitDmRead(other, { by: uid, at: Date.now() });
    res.json({ ok: true });
  });

  // ---------- Study rooms ----------
  router.post('/rooms', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const study = num(req.body?.studyMinutes, 0.1, 240);
    const brk = num(req.body?.breakMinutes, 0.1, 120);
    const rounds = num(req.body?.rounds, 1, 20);
    const title = str(req.body?.title, 60) || 'تحدي دراسة';

    if (study == null) return fail(res, 400, 'مدة الدراسة لازم تكون بين 0.1 و 240 دقيقة');
    if (brk == null) return fail(res, 400, 'مدة الاستراحة لازم تكون بين 0.1 و 120 دقيقة');
    if (rounds == null) return fail(res, 400, 'عدد الجولات لازم بين 1 و 20');
    if (activeRoomForUser(uid)) return fail(res, 409, 'أنت داخل تحدي شغّال، خلّصه أو اطلع منه أول');

    const code = generateRoomCode();
    const info = db
      .prepare(
        `INSERT INTO rooms (code, owner_id, title, study_minutes, break_minutes, rounds_total, rounds_done, state, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'lobby', ?)`
      )
      .run(code, uid, title, study, brk, Math.round(rounds), Date.now());
    const roomId = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(roomId, uid, Date.now());
    res.status(201).json({ room: roomDTO(roomId, { isOnline }) });
  });

  router.post('/rooms/join', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const code = str(req.body?.code, 12).toUpperCase();
    const room = getRoomByCode(code);
    if (!room) return fail(res, 404, 'ما في تحدي بهذا الكود، تأكد منه');
    if (room.state === 'finished') return fail(res, 410, 'هذا التحدي خلص من زمان');
    if (isRoomMember(room.id, uid)) return res.json({ room: roomDTO(room.id, { isOnline }) });

    const active = activeRoomForUser(uid);
    if (active) return fail(res, 409, 'أنت داخل تحدي شغّال ثاني، اطلع منه أول');
    const count = db.prepare('SELECT COUNT(*) AS c FROM room_members WHERE room_id = ?').get(room.id);
    if (Number(count.c) >= MAX_ROOM_MEMBERS) return fail(res, 409, 'الغرفة ممتلئة');

    db.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(room.id, uid, Date.now());
    emitRoom(room.id);
    emitBusy(uid);
    emitBusyForRoom(room.id);
    res.json({ room: roomDTO(room.id, { isOnline }) });
  });

  router.get('/rooms/mine', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const rows = db
      .prepare(
        `SELECT r.* FROM rooms r JOIN room_members rm ON rm.room_id = r.id
         WHERE rm.user_id = ?
         ORDER BY CASE r.state WHEN 'active' THEN 0 WHEN 'lobby' THEN 1 ELSE 2 END, r.id DESC
         LIMIT 20`
      )
      .all(uid);
    res.json({ rooms: rows.map((r) => roomDTO(r.id, { isOnline })) });
  });

  router.get('/rooms/:id', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.params.id);
    if (!isRoomMember(id, uid)) return fail(res, 403, 'ما أنت عضو بهذي الغرفة');
    const room = roomDTO(id, { isOnline });
    if (!room) return fail(res, 404, 'الغرفة غير موجودة');
    res.json({ room, busy: busyInfo(uid) });
  });

  router.get('/rooms/:id/messages', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.params.id);
    if (!isRoomMember(id, uid)) return fail(res, 403, 'ما أنت عضو بهذي الغرفة');
    const rows = db
      .prepare(
        `SELECT m.*, u.username, u.display_name FROM room_messages m
         JOIN users u ON u.id = m.user_id
         WHERE m.room_id = ? ORDER BY m.id ASC LIMIT 300`
      )
      .all(id);
    res.json({ messages: rows.map(messageDTO) });
  });

  router.post('/rooms/:id/messages', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.params.id);
    if (!isRoomMember(id, uid)) return fail(res, 403, 'ما أنت عضو بهذي الغرفة');
    const room = getRoom(id);
    if (!room) return fail(res, 404, 'الغرفة غير موجودة');
    if (room.state === 'finished') return fail(res, 410, 'التحدي خلص');
    if (room.state === 'active' && room.phase === 'study') {
      return res.status(403).json({
        error: 'chat-locked',
        message: 'الشات مخفي وقت الدراسة، بيرجع بالاستراحة',
      });
    }
    const body = str(req.body?.body, 500);
    if (!body) return fail(res, 400, 'الرسالة فاضية');

    const info = db
      .prepare('INSERT INTO room_messages (room_id, user_id, body, created_at) VALUES (?, ?, ?, ?)')
      .run(id, uid, body, Date.now());
    const row = db
      .prepare(
        `SELECT m.*, u.username, u.display_name FROM room_messages m
         JOIN users u ON u.id = m.user_id WHERE m.id = ?`
      )
      .get(info.lastInsertRowid);
    const dto = messageDTO(row);
    emitRoomChat(id, dto);
    res.status(201).json({ message: dto });
  });

  router.post('/rooms/:id/start', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.params.id);
    const room = getRoom(id);
    if (!room) return fail(res, 404, 'الغرفة غير موجودة');
    if (!isRoomMember(id, uid)) return fail(res, 403, 'ما أنت عضو بهذي الغرفة');
    if (Number(room.owner_id) !== uid) return fail(res, 403, 'فقط صاحب التحدي يبدأه');
    if (room.state !== 'lobby') return fail(res, 409, 'التحدي بدأ من قبل');

    startRoom(id);
    emitRoom(id);
    emitBusyForRoom(id);
    res.json({ room: roomDTO(id, { isOnline }) });
  });

  router.post('/rooms/:id/end', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.params.id);
    const room = getRoom(id);
    if (!room) return fail(res, 404, 'الغرفة غير موجودة');
    if (!isRoomMember(id, uid)) return fail(res, 403, 'ما أنت عضو بهذي الغرفة');
    if (Number(room.owner_id) !== uid) return fail(res, 403, 'فقط صاحب التحدي ينهيه');
    if (room.state === 'finished') return fail(res, 409, 'التحدي خلص أصلاً');

    finishRoom(id);
    emitRoom(id);
    emitBusyForRoom(id);
    res.json({ room: roomDTO(id, { isOnline }) });
  });

  router.post('/rooms/:id/leave', requireAuth(db), (req, res) => {
    const uid = Number(req.user.id);
    const id = Number(req.params.id);
    if (!isRoomMember(id, uid)) return fail(res, 403, 'ما أنت عضو بهذي الغرفة');
    const room = getRoom(id);

    db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(id, uid);
    const remaining = roomMembers(id);
    if (!remaining.length) {
      finishRoom(id);
    } else if (room && Number(room.owner_id) === uid) {
      db.prepare('UPDATE rooms SET owner_id = ? WHERE id = ?').run(remaining[0].id, id);
    }
    emitRoom(id);
    emitBusy(uid);
    emitBusyForRoom(id);
    res.json({ ok: true });
  });

  app.use('/api', router);

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.too.large') return fail(res, 413, 'الطلب كبير كثير');
    if (err?.type === 'entity.parse.failed') return fail(res, 400, 'صيغة الطلب غير صحيحة');
    console.error(err);
    fail(res, 500, 'صار خطأ بالسيرفر');
  });
}
