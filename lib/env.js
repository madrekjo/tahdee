import path from 'node:path';

// تحميل .env إن وجد (بدون كسر التشغيل إذا ما في ملف)
try {
  process.loadEnvFile(path.join(process.cwd(), '.env'));
} catch {
  /* no .env */
}
