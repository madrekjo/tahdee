import { db } from '../lib/db.js';
import { hashPassword } from '../lib/auth.js';

// حسابات تجريبية للتجربة السريعة (اختياري)
const demoUsers = [
  { username: 'sara', displayName: 'سارة', password: '123456' },
  { username: 'omar', displayName: 'عمر', password: '123456' },
  { username: 'layan', displayName: 'ليان', password: '123456' },
];

const ids = {};
for (const u of demoUsers) {
  const existing = db.prepare('SELECT * FROM users WHERE username = ?').get(u.username);
  if (existing) {
    ids[u.username] = Number(existing.id);
    console.log(`- ${u.username} موجود من قبل`);
    continue;
  }
  const info = db
    .prepare('INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)')
    .run(u.username, u.displayName, hashPassword(u.password), Date.now());
  ids[u.username] = Number(info.lastInsertRowid);
  console.log(`+ أنشأت المستخدم ${u.username} (كلمة المرور: ${u.password})`);
}

function befriend(a, b, status = 'accepted') {
  const existing = db
    .prepare(
      `SELECT * FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`
    )
    .get(ids[a], ids[b], ids[b], ids[a]);
  if (existing) return;
  db.prepare('INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, ?, ?)').run(
    ids[a],
    ids[b],
    status,
    Date.now()
  );
}

befriend('sara', 'omar', 'accepted');
befriend('layan', 'sara', 'pending');

console.log('تم تجهيز البيانات التجريبية ✅');
