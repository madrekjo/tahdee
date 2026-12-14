/* اختبار سريع لواجهة الـ API: تسجيل، غرفة، شات الاستراحة، رسائل الأصدقاء */
const BASE = process.env.BASE_URL || 'http://localhost:3000';

function client(name) {
  let cookie = '';
  return {
    name,
    async api(path, { method = 'GET', body } = {}) {
      const res = await fetch(`${BASE}/api${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const setCookie = res.headers.getSetCookie?.() || [];
      if (setCookie.length) cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
      let data = null;
      try {
        data = await res.json();
      } catch {
        /* ignore */
      }
      return { status: res.status, data };
    },
  };
}

function check(label, condition, extra = '') {
  console.log(`${condition ? '✅' : '❌'} ${label}${extra ? ` — ${extra}` : ''}`);
  if (!condition) process.exitCode = 1;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${BASE}/api/me`);
      if (res.status) return;
    } catch {
      /* retry */
    }
    await sleep(500);
  }
  throw new Error('السيرفر ما اشتغل');
}

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

await waitForServer();
console.log('— السيرفر شغّال —');

const sara = client('سارة');
const omar = client('عمر');

let r = await sara.api('/auth/login', { method: 'POST', body: { identifier: 'sara@tahdee.app', password: '123456' } });
check('تسجيل دخول بالإيميل', r.status === 200 && r.data.user.email === 'sara@tahdee.app');
r = await omar.api('/auth/login', { method: 'POST', body: { username: 'omar', password: '123456' } });
check('تسجيل دخول عمر', r.status === 200);

r = await sara.api('/rooms', { method: 'POST', body: { title: 'اختبار سريع', studyMinutes: 0.1, breakMinutes: 0.1, rounds: 1 } });
check('إنشاء غرفة', r.status === 201 && r.data.room.code, r.data.room?.code);
const room = r.data.room;

r = await omar.api('/rooms/join', { method: 'POST', body: { code: room.code } });
check('انضمام عمر بالكود', r.status === 200 && r.data.room.members.length === 2);

r = await sara.api(`/rooms/${room.id}/start`, { method: 'POST' });
check('بدء التحدي', r.status === 200 && r.data.room.phase === 'study');

r = await sara.api(`/rooms/${room.id}/messages`, { method: 'POST', body: { body: 'هلا' } });
check('الشات مقفل وقت الدراسة', r.status === 403 && r.data.error === 'chat-locked');

r = await sara.api('/dm/' + (await sara.api('/friends')).data.friends.find((f) => f.username === 'omar').id);
check('دردشة الأصدقاء مخفية وقت الدراسة', r.status === 403 && r.data.error === 'busy');

r = await sara.api('/me');
const endsAt = r.data.busy.phaseEndsAt;
await sleep(Math.max(0, endsAt - Date.now()) + 1500);

r = await sara.api(`/rooms/${room.id}`);
check('انتقلنا للاستراحة تلقائياً', r.status === 200 && r.data.room.phase === 'break', r.data.room?.phase);

r = await sara.api(`/rooms/${room.id}/messages`, { method: 'POST', body: { body: 'استراحة سعيدة ☕' } });
check('الشات شغّال بالاستراحة', r.status === 201);

const friends = (await sara.api('/friends')).data.friends;
const omarId = friends.find((f) => f.username === 'omar')?.id;
r = await sara.api(`/dm/${omarId}`, { method: 'POST', body: { body: 'كيف الدراسة؟' } });
check('إرسال رسالة خاصة بالاستراحة', r.status === 201);

r = await sara.api(`/dm/${omarId}`, { method: 'POST', body: { image: `data:image/png;base64,${PNG_1PX}` } });
check('إرسال صورة بالدردشة', r.status === 201 && r.data.message.imageUrl, r.data.message?.imageUrl);

r = await omar.api(`/dm/${(await omar.api('/friends')).data.friends.find((f) => f.username === 'sara').id}`);
check('عمر يشوف رسائل سارة', r.status === 200 && r.data.messages.length >= 2);

const roomAfter = await sara.api(`/rooms/${room.id}`);
if (roomAfter.data.room.phase === 'break') {
  const breakEnds = roomAfter.data.room.phaseEndsAt;
  await sleep(Math.max(0, breakEnds - Date.now()) + 1500);
}
r = await sara.api(`/rooms/${room.id}`);
check('التحدي خلص بعد آخر استراحة', r.status === 200 && r.data.room.state === 'finished', r.data.room?.state);

// إضافة صديق عن طريق الإيميل
r = await sara.api('/friends/request', { method: 'POST', body: { identifier: 'layan@tahdee.app' } });
check(
  'إضافة صديق بالإيميل',
  r.status === 200 || (r.status === 409 && String(r.data.message).includes('أصدقاء')),
  r.data.message || r.data.status
);

// إضافة وقت للمؤقت
r = await sara.api('/rooms', { method: 'POST', body: { title: 'اختبار إضافة وقت', studyMinutes: 1, breakMinutes: 1, rounds: 1 } });
const room2 = r.data.room;
await sara.api(`/rooms/${room2.id}/start`, { method: 'POST' });
const before = (await sara.api(`/rooms/${room2.id}`)).data.room.phaseEndsAt;
r = await sara.api(`/rooms/${room2.id}/extend`, { method: 'POST', body: { minutes: 5 } });
const added = r.data?.room ? Math.round((r.data.room.phaseEndsAt - before) / 1000) : 0;
check('إضافة وقت للمرحلة', r.status === 200 && added >= 299, `+${added} ثانية`);
await sara.api(`/rooms/${room2.id}/end`, { method: 'POST' });

r = await sara.api('/auth/logout', { method: 'POST' });
check('تسجيل الخروج', r.status === 200);
