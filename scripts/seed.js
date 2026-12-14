import { db, dialect } from '../lib/db.js';
import { hashPassword } from '../lib/auth.js';

// حسابات تجريبية للتجربة السريعة (اختياري)
const demoUsers = [
  { username: 'sara', displayName: 'سارة', email: 'sara@tahdee.app', password: '123456' },
  { username: 'omar', displayName: 'عمر', email: 'omar@tahdee.app', password: '123456' },
  { username: 'layan', displayName: 'ليان', email: 'layan@tahdee.app', password: '123456' },
];

const ids = {};
for (const u of demoUsers) {
  const existing = await db.get('SELECT * FROM users WHERE lower(username) = lower(?)', [u.username]);
  if (existing) {
    ids[u.username] = Number(existing.id);
    if (!existing.email) await db.run('UPDATE users SET email = ? WHERE id = ?', [u.email, existing.id]);
    console.log(`- ${u.username} موجود من قبل`);
    continue;
  }
  const info = await db.run(
    'INSERT INTO users (username, display_name, password_hash, created_at, email) VALUES (?, ?, ?, ?, ?) RETURNING id',
    [u.username, u.displayName, hashPassword(u.password), Date.now(), u.email]
  );
  ids[u.username] = info.lastInsertRowid;
  console.log(`+ أنشأت المستخدم ${u.username} (${u.email} / ${u.password})`);
}

async function befriend(a, b, status = 'accepted') {
  const existing = await db.get(
    `SELECT * FROM friendships WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)`,
    [ids[a], ids[b], ids[b], ids[a]]
  );
  if (existing) return;
  await db.run('INSERT INTO friendships (requester_id, addressee_id, status, created_at) VALUES (?, ?, ?, ?)', [
    ids[a],
    ids[b],
    status,
    Date.now(),
  ]);
}

await befriend('sara', 'omar', 'accepted');
await befriend('layan', 'sara', 'pending');

console.log(`تم تجهيز البيانات التجريبية ✅ (${dialect})`);
await db.close();
