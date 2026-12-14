import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import '../lib/env.js';

const file = process.argv[2];
if (!file) {
  console.error('الاستخدام: node scripts/apply-sql.mjs <ملف.sql>');
  process.exit(1);
}
if (!process.env.SUPABASE_DB_URL) {
  console.error('SUPABASE_DB_URL غير موجود في .env');
  process.exit(1);
}

const sql = readFileSync(file, 'utf8');
const client = new Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } });
await client.connect();
try {
  await client.query(sql);
  console.log(`✅ تم تطبيق ${file} على Supabase`);
} catch (err) {
  console.error(`❌ فشل تطبيق ${file}:`, err.message);
  process.exitCode = 1;
} finally {
  await client.end();
}
