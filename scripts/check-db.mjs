import { Client } from 'pg';

process.loadEnvFile('.env');

if (!process.env.SUPABASE_DB_URL) {
  console.error('SUPABASE_DB_URL غير موجود في .env');
  process.exit(1);
}

const client = new Client({
  connectionString: process.env.SUPABASE_DB_URL,
  ssl: { rejectUnauthorized: false },
});

try {
  await client.connect();
  const r = await client.query('select current_user as u, current_database() as d, version() as v');
  console.log('✅ اتصال Supabase ناجح');
  console.log('المستخدم:', r.rows[0].u, '| القاعدة:', r.rows[0].d);
  console.log('الإصدار:', r.rows[0].v.split(',')[0]);
} catch (err) {
  console.error('❌ فشل الاتصال:', err.message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
