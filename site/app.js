/* ============ تحدي الدراسة — client ============ */
/* global io */

const root = document.getElementById('root');
const toastsEl = document.getElementById('toasts');
const RING_C = 2 * Math.PI * 96;

const S = {
  user: null,
  busy: null,
  view: 'home',
  authMode: 'login',
  rooms: [],
  publicRooms: [],
  friends: { friends: [], incoming: [], outgoing: [] },
  room: null,
  roomMessages: [],
  dmFriend: null,
  dmMessages: [],
  dmLoading: false,
  pendingImage: null,
  socket: null,
  clockOffset: 0,
};

/* ---------------- theme ---------------- */
const THEME_KEY = 'tahdee-theme';
function currentTheme() {
  return document.documentElement.dataset.theme || 'dark';
}
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* ignore */
  }
  document.querySelectorAll('[data-action="toggle-theme"]').forEach((b) => {
    b.textContent = theme === 'dark' ? '☀️' : '🌙';
    b.title = theme === 'dark' ? 'الوضع الفاتح' : 'الوضع الداكن';
  });
}
applyTheme((() => {
  try {
    return localStorage.getItem(THEME_KEY) || 'dark';
  } catch {
    return 'dark';
  }
})());

/* ---------------- helpers ---------------- */
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function initials(name) {
  const s = String(name || '?').trim();
  return s ? Array.from(s)[0] : '?';
}
function fmtTime(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function fmtClock(ts) {
  try {
    return new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}
function fmtMinutes(n) {
  const v = Number(n);
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
function truncate(text, n = 34) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

const AVATAR_GRADIENTS = [
  'linear-gradient(135deg,#4f6bd8,#8a5cf0)',
  'linear-gradient(135deg,#0f766e,#34d399)',
  'linear-gradient(135deg,#b45309,#fbbf24)',
  'linear-gradient(135deg,#be185d,#fb7185)',
  'linear-gradient(135deg,#4338ca,#7c9cff)',
  'linear-gradient(135deg,#7c2d12,#fb923c)',
];
function avatarStyle(name) {
  let h = 0;
  for (const ch of String(name || '?')) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return AVATAR_GRADIENTS[h % AVATAR_GRADIENTS.length];
}
function avatarHTML(name, cls = '') {
  return `<span class="avatar ${cls}" style="background:${avatarStyle(name)}">${esc(initials(name))}</span>`;
}

function toast(message, type = 'info') {
  if (!toastsEl) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  toastsEl.appendChild(el);
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  }, 3800);
}

function beep() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.value = 720;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.45);
    osc.start();
    osc.stop(ctx.currentTime + 0.5);
  } catch {
    /* ignore */
  }
}

async function api(path, { method = 'GET', body } = {}) {
  try {
    return await window.tahdeeApi(path, { method, body });
  } catch (err) {
    if (err.status === 401 && S.user) {
      S.socket?.disconnect();
      S.user = null;
      renderAuth();
      toast('انتهت الجلسة، سجل دخول من جديد', 'info');
    }
    throw err;
  }
}

/* ---------------- auth ---------------- */
function renderAuth() {
  S.view = 'auth';
  root.innerHTML = authHTML();
}

function authHTML() {
  const register = S.authMode === 'register';
  return `
  <div class="auth-screen">
    <button class="theme-fab icon-btn" data-action="toggle-theme" title="تبديل الثيم">${currentTheme() === 'dark' ? '☀️' : '🌙'}</button>
    <section class="auth-hero">
      <div class="hero-badge">⏳ منصة دراسة جماعية</div>
      <h1>تحدي <span>الدراسة</span></h1>
      <p class="hero-sub">حدد وقت تركيزك، خذ استراحة قصيرة، وادرس مع أصحابك. المؤقت بيدير الجولة، والدردشة بتفتح وقت الاستراحة بس.</p>
      <ul class="hero-points">
        <li><span>⏱️</span> مؤقت دراسة واستراحة بتحكمك</li>
        <li><span>💬</span> دردشة تفتح بالاستراحة وتختفي وقت التركيز</li>
        <li><span>👥</span> أصدقاء ورسائل وصور — لما تكون فاضي</li>
      </ul>
      <div class="hero-strip">
        <div><b>∞</b> جولات تركيز</div>
        <div><b>2</b> طور: دراسة / استراحة</div>
        <div><b>100%</b> تركيزك أنت</div>
      </div>
    </section>
    <section class="auth-card card">
      <div class="auth-tabs">
        <button type="button" data-auth-mode="login" class="${register ? '' : 'active'}">تسجيل دخول</button>
        <button type="button" data-auth-mode="register" class="${register ? 'active' : ''}">حساب جديد</button>
      </div>
      <form id="auth-form" class="auth-form">
        ${
          register
            ? `<div class="field"><label>البريد الإلكتروني</label><input type="email" name="email" autocomplete="email" required placeholder="you@example.com" maxlength="120"></div>`
            : `<div class="field"><label>البريد الإلكتروني</label><input name="identifier" type="email" autocomplete="username" required placeholder="you@example.com" maxlength="120"></div>`
        }
        ${register ? `<div class="field"><label>الاسم الظاهر</label><input name="displayName" required placeholder="شو نناديك؟" maxlength="40"></div>` : ''}
        <div class="field">
          <label>كلمة المرور</label>
          <input type="password" name="password" autocomplete="${register ? 'new-password' : 'current-password'}" required minlength="6" placeholder="6 أحرف على الأقل">
        </div>
        <button class="btn primary wide" type="submit">${register ? 'أنشئ حسابي ⚡' : 'دخول ←'}</button>
      </form>
      <p class="auth-hint">${register ? 'بعد التسجيل بينعمل لك اسم مستخدم تلقائياً من إيميلك، وبتقدر تضيف أصحابك بالإيميل.' : 'ما عندك حساب؟ اضغط "حساب جديد".'}</p>
    </section>
  </div>`;
}

/* ---------------- app shell ---------------- */
function topbarHTML() {
  const pending = S.friends.incoming.length;
  return `
  <header class="topbar">
    <div class="brand-mini"><span class="brand-logo">⏳</span><span class="brand-name">تحدي الدراسة</span></div>
    <nav class="nav-pills">
      <button class="nav-pill ${S.view === 'home' ? 'active' : ''}" data-nav="home">الرئيسية</button>
      <button class="nav-pill ${S.view === 'friends' ? 'active' : ''}" data-nav="friends">الأصدقاء ${pending ? `<span class="nav-badge">${pending}</span>` : ''}</button>
    </nav>
    ${S.busy?.busy ? '<span class="room-state active">📚 بالدراسة</span>' : ''}
    <div class="topbar-user">
      ${avatarHTML(S.user.displayName)}
      <div class="user-meta"><strong>${esc(S.user.displayName)}</strong><span>@${esc(S.user.username)}</span></div>
      <button class="icon-btn" data-action="toggle-theme" title="تبديل الثيم">${currentTheme() === 'dark' ? '☀️' : '🌙'}</button>
      <button class="icon-btn" data-action="logout" title="تسجيل خروج">⏻</button>
    </div>
  </header>`;
}

function refreshTopbar() {
  const el = document.querySelector('.topbar');
  if (el) el.outerHTML = topbarHTML();
}

function renderApp() {
  root.innerHTML = `<div class="app-shell">${topbarHTML()}<main class="page-wrap" id="view"></main></div>`;
  renderView();
}

function renderView() {
  const view = document.getElementById('view');
  if (!view) return;
  if (S.view === 'home') {
    view.innerHTML = homeHTML();
    loadPublicRooms();
  } else if (S.view === 'friends') {
    view.innerHTML = friendsHTML();
    renderDmPanel();
  } else if (S.view === 'room') {
    view.innerHTML = roomHTML();
    paintRoomMessages();
  }
}

function go(view) {
  S.view = view;
  renderApp();
}

/* ---------------- home ---------------- */
function stepperHTML(name, label, value, min, max, unit) {
  return `
  <div class="stepper-block">
    <span class="stepper-label">${label}</span>
    <div class="stepper">
      <button type="button" data-step="-1" data-target="${name}">−</button>
      <input name="${name}" value="${value}" inputmode="numeric" data-min="${min}" data-max="${max}">
      <button type="button" data-step="1" data-target="${name}">+</button>
    </div>
    <span class="stepper-unit">${unit}</span>
  </div>`;
}

function homeHTML() {
  const activeRooms = S.rooms.filter((r) => r.state !== 'finished');
  return `
  <section class="page home-page">
    <div class="page-head">
      <div>
        <h2>هلا <span class="grad-text">${esc(S.user.displayName)}</span> 👋</h2>
        <p class="muted">جاهز تركز شوي؟ اعمل تحدي جديد أو انضم لأصحابك.</p>
      </div>
      <div class="head-stats">
        <div class="stat"><b>${activeRooms.length}</b><span>تحدي شغّال</span></div>
        <div class="stat"><b>${S.friends.friends.length}</b><span>صديق</span></div>
      </div>
    </div>
    <div class="home-grid">
      <div class="card create-card">
        <h3 class="card-title"><span class="emoji">⚡</span> تحدي جديد</h3>
        <form id="create-room-form" class="stack">
          <div class="field">
            <label>اسم التحدي (اختياري)</label>
            <input name="title" maxlength="60" placeholder="مثال: مراجعة فاينل الرياضيات">
          </div>
          <div class="steppers">
            ${stepperHTML('studyMinutes', '📚 دراسة', 25, 1, 240, 'دقيقة')}
            ${stepperHTML('breakMinutes', '☕ استراحة', 5, 1, 120, 'دقيقة')}
            ${stepperHTML('rounds', '🔁 جولات', 3, 1, 20, 'جولة')}
          </div>
          <div class="preset-row">
            <span class="preset-label">ضبط سريع:</span>
            <button type="button" class="preset-chip" data-preset-pair="25,5">25 / 5</button>
            <button type="button" class="preset-chip" data-preset-pair="45,10">45 / 10</button>
            <button type="button" class="preset-chip" data-preset-pair="50,10">50 / 10</button>
            <button type="button" class="preset-chip" data-preset-pair="90,20">90 / 20</button>
          </div>
          <button class="btn primary wide" type="submit">ابدأ التحدي</button>
        </form>
      </div>
      <div class="card join-card">
        <h3 class="card-title"><span class="emoji">🔑</span> انضم بكود</h3>
        <form id="join-room-form">
          <div class="join-row">
            <input class="code-input" name="code" placeholder="K7M2QX" maxlength="6" autocomplete="off" required>
            <button class="btn" type="submit">انضم</button>
          </div>
        </form>
        <p class="join-hint">صاحبك بيعطيك كود الغرفة (6 حروف/أرقام)، وبتبقوا بنفس التحدي والمؤقت بيمشي عليكم كلكم.</p>
        <p class="join-hint">الشات بيفتح وقت الاستراحة بس، وبيختفي أول ما ترجع الدراسة.</p>
      </div>
      <div class="card rooms-card">
        <h3 class="card-title"><span class="emoji">🗂</span> تحداياك</h3>
        <div class="room-list" id="rooms-list">${roomsListHTML()}</div>
      </div>
      <div class="card friends-mini">
        <h3 class="card-title"><span class="emoji">👥</span> أصحابك</h3>
        <div id="friends-mini-body">${friendsMiniHTML()}</div>
      </div>
      <div class="card rooms-card public-rooms-card">
        <h3 class="card-title"><span class="emoji">🟢</span> جولات شغالة الآن <span class="muted small" id="public-rooms-count"></span></h3>
        <div class="public-rooms-list" id="public-rooms-list">${publicRoomsHTML()}</div>
      </div>
    </div>
  </section>`;
}

function roomsListHTML() {
  if (!S.rooms.length) {
    return `<div class="empty-mini">ما عندك تحديات بعد.<br>اعمل واحد أو انضم بكود.</div>`;
  }
  return S.rooms
    .slice(0, 8)
    .map((r) => {
      const stateLabel = r.state === 'active' ? (r.phase === 'break' ? 'استراحة' : r.phase === 'study' ? 'شغّال' : 'شغّال') : r.state === 'lobby' ? 'بانتظار' : 'خلص';
      const cls = r.state === 'active' ? 'active' : r.state === 'lobby' ? 'lobby' : 'finished';
      return `
      <button class="room-item" data-room="${r.id}">
        <div class="room-item-top"><span class="room-state ${cls}">${stateLabel}</span><span class="room-code">${esc(r.code)}</span></div>
        <strong>${esc(r.title)}</strong>
        <span class="muted small">${fmtMinutes(r.studyMinutes)} دراسة · ${fmtMinutes(r.breakMinutes)} استراحة · ${r.roundsTotal} جولات</span>
      </button>`;
    })
    .join('');
}

function renderRoomsList() {
  const el = document.getElementById('rooms-list');
  if (el) el.innerHTML = roomsListHTML();
}

function publicPhaseLabel(r) {
  if (r.state === 'lobby') return 'بانتظار';
  if (r.phase === 'break') return 'استراحة';
  if (r.phase === 'study') return 'دراسة';
  return 'شغّال';
}

function publicRoomsHTML() {
  const rooms = S.publicRooms || [];
  if (!rooms.length) {
    return `<div class="empty-mini">ما في جولات شغالة هسا.<br>ابدأ واحد وبيظهر لكل الناس.</div>`;
  }
  return rooms
    .map((r) => {
      const members = r.members || [];
      const memberNames = members.map((m) => m.name).slice(0, 3).join('، ');
      const more = Math.max(0, members.length - 3);
      const mine = members.some((m) => m.id === S.user.id);
      const label = publicPhaseLabel(r);
      const cls = r.state === 'active' ? 'active' : 'lobby';
      const timeLeft =
        r.state === 'active' && r.phaseEndsAt ? ` · ${fmtTime(Math.max(0, r.phaseEndsAt - Date.now()))}` : '';
      return `<div class="public-room">
        <div class="public-room-main">
          <span class="avatar sm" style="background:${avatarStyle(r.ownerName)}">${esc(initials(r.ownerName))}</span>
          <div class="friend-meta">
            <strong>${esc(r.title)}</strong>
            <small>${esc(r.ownerName)}${r.ownerId === S.user.id ? ' (أنت)' : ''} · ${memberNames ? esc(memberNames) + (more ? ` +${more}` : '') : 'لا مشاركين'} · ${fmtMinutes(r.studyMinutes)}/${fmtMinutes(r.breakMinutes)} د</small>
          </div>
        </div>
        <div class="public-room-side">
          <span class="room-state ${cls}">${label}${timeLeft}</span>
          ${mine ? `<button class="btn sm" data-room="${r.id}">افتح</button>` : `<button class="btn sm" data-public-room="${esc(r.code)}">انضم</button>`}
        </div>
      </div>`;
    })
    .join('');
}

async function loadPublicRooms() {
  if (!S.user) return;
  try {
    const data = await api('/rooms/public');
    S.publicRooms = data.rooms;
    const el = document.getElementById('public-rooms-list');
    if (el) el.innerHTML = publicRoomsHTML();
    const count = document.getElementById('public-rooms-count');
    if (count) count.textContent = data.rooms.length ? `${data.rooms.length} جولة` : '';
  } catch {
    /* ignore */
  }
}

function friendsMiniHTML() {
  const friends = S.friends.friends;
  if (!friends.length) {
    return `<p class="muted small" style="line-height:1.9">ما عندك أصدقاء بعد. روح لصفحة الأصدقاء وأضفهم بالاسم.</p>
      <button class="btn sm" data-nav="friends">أضف صديق</button>`;
  }
  return `
    <div class="friends-mini-row">
      <div class="avatar-stack">${friends
        .slice(0, 4)
        .map((f) => `<div class="avatar sm" style="background:${avatarStyle(f.displayName)}">${esc(initials(f.displayName))}</div>`)
        .join('')}</div>
      <p>${friends.length} صديق · ${friends.filter((f) => f.online).length} متصل هسا</p>
      <button class="btn sm" data-nav="friends">افتح</button>
    </div>`;
}

function renderFriendsMini() {
  const el = document.getElementById('friends-mini-body');
  if (el) el.innerHTML = friendsMiniHTML();
}

/* ---------------- friends ---------------- */
function friendsHTML() {
  return `
  <section class="page friends-page">
    <div class="page-head">
      <div>
        <h2>الأصدقاء</h2>
        <p class="muted">أضف أصحابك وابعت رسائل وصور — الدردشة بتختفي وقت الدراسة.</p>
      </div>
    </div>
    <div class="friends-grid">
      <aside class="card side-card">
        <form id="add-friend-form" class="add-friend">
          <input name="identifier" placeholder="إيميل أو اسم مستخدم" autocomplete="off" required>
          <button class="btn" type="submit">إضافة</button>
        </form>
        <div id="friend-requests">${requestsHTML()}</div>
        <div class="side-title">أصدقاؤك <span>${S.friends.friends.length}</span></div>
        <div id="friends-list" class="friends-list">${friendsListHTML()}</div>
      </aside>
      <section class="card dm-card" id="dm-panel"></section>
    </div>
  </section>`;
}

function requestsHTML() {
  if (!S.friends.incoming.length) return '';
  return (
    `<div class="side-title" style="margin-bottom:8px">طلبات صداقة <span>${S.friends.incoming.length}</span></div>` +
    S.friends.incoming
      .map(
        (f) => `
      <div class="request-item">
        ${avatarHTML(f.displayName, 'sm')}
        <div class="friend-meta"><strong>${esc(f.displayName)}</strong><small>@${esc(f.username)}</small></div>
        <button class="mini-btn ok" data-request="${f.friendshipId}" data-accept="1">قبول</button>
        <button class="mini-btn no" data-request="${f.friendshipId}" data-accept="0">رفض</button>
      </div>`
      )
      .join('')
  );
}

function friendPreview(f) {
  if (!f.lastMessage) return 'ابدأ محادثة';
  const prefix = f.lastMessage.fromMe ? 'أنت: ' : '';
  const body = f.lastMessage.image ? '📷 صورة' : truncate(f.lastMessage.body);
  return prefix + body;
}

function friendsListHTML() {
  if (!S.friends.friends.length) {
    return `<div class="empty-mini">ما عندك أصدقاء بعد.<br>أضف واحد بالاسم فوق.</div>`;
  }
  return S.friends.friends
    .map(
      (f) => `
    <button class="friend-item ${S.dmFriend?.id === f.id ? 'active' : ''}" data-friend="${f.id}">
      <span class="avatar sm" style="background:${avatarStyle(f.displayName)}">${esc(initials(f.displayName))}<i class="online-dot ${f.online ? 'on' : ''}"></i></span>
      <span class="friend-meta"><strong>${esc(f.displayName)}</strong><small>${esc(friendPreview(f))}</small></span>
      ${f.unread ? `<span class="unread">${f.unread}</span>` : ''}
    </button>`
    )
    .join('');
}

function renderFriendsList() {
  const el = document.getElementById('friends-list');
  if (el) el.innerHTML = friendsListHTML();
  const req = document.getElementById('friend-requests');
  if (req) req.innerHTML = requestsHTML();
}

function dmPanelHTML() {
  if (!S.dmFriend) {
    return `<div class="empty-state"><div class="big">💬</div><strong>اختر صديق</strong><p>اضغط على اسم صديق من القائمة عشان تفتح المحادثة.<br>بتقدر تبعت نص أو صورة.</p></div>`;
  }
  const f = S.dmFriend;
  const head = `
    <div class="dm-head">
      <span class="avatar sm" style="background:${avatarStyle(f.displayName)}">${esc(initials(f.displayName))}<i class="online-dot ${f.online ? 'on' : ''}"></i></span>
      <div class="friend-meta"><strong>${esc(f.displayName)}</strong><small>${f.online ? 'متصل الآن' : 'غير متصل'} · @${esc(f.username)}</small></div>
    </div>`;

  if (S.busy?.busy) {
    return `${head}
      <div class="study-lock">
        <div class="lock-orb">🔒</div>
        <strong>أنت بوقت الدراسة</strong>
        <p>حتى دردشة الأصدقاء مخفية وقت التركيز. بترجع أول ما تبدأ الاستراحة.</p>
        <div class="lock-timer" id="lock-timer">--:--</div>
      </div>`;
  }

  if (S.dmLoading) {
    return `${head}<div class="empty-state"><div class="big">⏳</div><p>جاري تحميل المحادثة…</p></div>`;
  }

  const messages = S.dmMessages.length
    ? S.dmMessages.map(dmMessageHTML).join('')
    : `<div class="empty-state" style="min-height:200px"><div class="big">👋</div><p>ابدأ المحادثة — اكتب رسالة أو ابعت صورة.</p></div>`;

  return `${head}
    <div class="dm-messages" id="dm-messages">${messages}</div>
    ${S.pendingImage ? imagePreviewHTML() : ''}
    <form id="dm-form" class="composer">
      <label class="attach-btn" title="إرفاق صورة">📎<input type="file" id="dm-image-input" accept="image/png,image/jpeg,image/webp,image/gif" hidden></label>
      <input name="body" placeholder="اكتب رسالة…" autocomplete="off" maxlength="2000">
      <button class="send-btn" type="submit" title="إرسال">➤</button>
    </form>`;
}

function imagePreviewHTML() {
  return `<div class="image-preview">
    <img src="${S.pendingImage}" alt="معاينة">
    <span>صورة جاهزة للإرسال</span>
    <button type="button" data-action="clear-image" title="إزالة">✕</button>
  </div>`;
}

function dmMessageHTML(m) {
  const mine = m.fromMe ?? m.senderId === S.user?.id;
  const bubble = m.imageUrl
    ? `<div class="bubble has-img"><a href="${esc(m.imageUrl)}" target="_blank" rel="noopener"><img class="msg-img" src="${esc(m.imageUrl)}" alt="صورة مرسلة"></a></div>`
    : '';
  const text = m.body ? `<div class="bubble">${esc(m.body)}</div>` : '';
  return `<div class="msg ${mine ? 'own' : 'other'}" data-msg-id="${m.id}">
    ${bubble}${text}
    <div class="msg-meta">${fmtClock(m.createdAt)}${mine ? ` · ${m.read ? 'تم الوصول' : 'أُرسلت'}` : ''}</div>
  </div>`;
}

function renderDmPanel() {
  const el = document.getElementById('dm-panel');
  if (!el) return;
  el.innerHTML = dmPanelHTML();
  const list = el.querySelector('#dm-messages');
  if (list) list.scrollTop = list.scrollHeight;
}

function appendDmMessage(m) {
  const list = document.getElementById('dm-messages');
  if (!list) return;
  if (list.querySelector(`[data-msg-id="${m.id}"]`)) return;
  const placeholder = list.querySelector('.empty-state');
  if (placeholder) placeholder.remove();
  list.insertAdjacentHTML('beforeend', dmMessageHTML(m));
  list.scrollTop = list.scrollHeight;
}

async function openDm(friendId) {
  const friend = S.friends.friends.find((f) => f.id === friendId);
  if (!friend) return;
  S.dmFriend = friend;
  S.dmMessages = [];
  S.pendingImage = null;
  S.dmLoading = !S.busy?.busy;
  renderFriendsList();
  renderDmPanel();
  if (S.busy?.busy) return;
  try {
    const data = await api(`/dm/${friendId}`);
    if (S.dmFriend?.id !== friendId) return;
    S.dmFriend = { ...data.friend, online: friend.online };
    S.dmMessages = data.messages;
    const f = S.friends.friends.find((x) => x.id === friendId);
    if (f) f.unread = 0;
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    S.dmLoading = false;
    renderFriendsList();
    renderDmPanel();
  }
}

/* ---------------- room ---------------- */
function roomHTML() {
  const r = S.room;
  if (!r) return '';
  const isOwner = r.ownerId === S.user.id;
  const phaseKey = r.state === 'lobby' ? 'lobby' : r.state === 'finished' ? 'finished' : r.phase;
  const label =
    phaseKey === 'lobby' ? 'غرفة الانتظار' : phaseKey === 'study' ? 'وقت الدراسة' : phaseKey === 'break' ? 'استراحة' : 'خلص التحدي';
  const canStart = isOwner && r.state === 'lobby';
  const canEnd = isOwner && r.state === 'active';
  const currentRound = Math.min(r.roundsDone + 1, r.roundsTotal);

  return `
  <section class="page room-page">
    <div class="room-top">
      <button class="back-btn" data-action="back-home">→ الرئيسية</button>
      <div class="room-title-wrap">
        <h2>${esc(r.title)}</h2>
        <div class="room-sub">كود الغرفة:
          <button class="code-pill" data-action="copy-code" title="نسخ الكود">${esc(r.code)} ⧉</button>
        </div>
      </div>
      <div class="room-top-actions">
        ${canStart ? `<button class="btn primary" data-action="start-room">▶ ابدأ التحدي</button>` : ''}
        ${canEnd ? `<button class="btn danger" data-action="end-room">إنهاء التحدي</button>` : ''}
        ${r.state !== 'finished' ? `<button class="btn ghost" data-action="leave-room">خروج</button>` : `<button class="btn ghost" data-action="back-home">الرئيسية</button>`}
      </div>
    </div>
    <div class="room-grid">
      <div class="card timer-card phase-${phaseKey}">
        <div class="phase-banner">${label}</div>
        <div class="timer-wrap">
          <svg class="ring" viewBox="0 0 220 220" aria-hidden="true">
            <circle class="ring-bg" cx="110" cy="110" r="96"></circle>
            <circle class="ring-fg" cx="110" cy="110" r="96"></circle>
          </svg>
          <div class="timer-center">
            <span class="timer-time">${r.state === 'lobby' ? 'جاهز؟' : r.state === 'finished' ? '🎉' : '--:--'}</span>
            <span class="timer-round">${
              r.state === 'lobby'
                ? 'بانتظار البدء'
                : r.state === 'finished'
                  ? 'خلصت الجولات'
                  : r.phase === 'break'
                    ? `استراحة بعد الجولة ${currentRound}`
                    : `الجولة ${currentRound} من ${r.roundsTotal}`
            }</span>
          </div>
        </div>
        <div class="round-dots">
          ${Array.from({ length: r.roundsTotal }, (_, i) => {
            const done = i < r.roundsDone;
            const current = i === r.roundsDone && r.state === 'active';
            return `<span class="round-dot ${done ? 'done' : ''} ${current ? 'current' : ''}"></span>`;
          }).join('')}
        </div>
        <div class="members-block">
          <div class="members-head">
            <span>معك بالجولة</span>
            <span class="muted small">${r.members.filter((m) => m.online).length} من ${r.members.length} متصل</span>
          </div>
          <div class="members-strip" id="members-strip">${membersHTML(r)}</div>
        </div>
        ${
          r.state === 'active' && isOwner
            ? `<div class="extend-row">
                <span class="muted small">أضف وقت للمرحلة:</span>
                <button type="button" class="chip-btn" data-extend="5">+5 د</button>
                <button type="button" class="chip-btn" data-extend="10">+10 د</button>
                <button type="button" class="chip-btn" data-extend="15">+15 د</button>
              </div>`
            : ''
        }
        ${
          r.state === 'finished'
            ? `<div class="summary-box"><span class="big-emoji">🏆</span><h3>خلص التحدي!</h3><p class="muted small">أنجزت ${r.roundsTotal} جولات دراسة. ارتاح شوي وعيدها وقت ما بدك.</p></div>`
            : `<div class="timer-note">${
                r.state === 'lobby'
                  ? 'شارك الكود مع أصحابك، وبعدين اضغط "ابدأ التحدي".'
                  : r.phase === 'break'
                    ? 'خذ نفس عميق ☕ الدردشة مفتوحة هسا.'
                    : 'ركّز على دراستك 📚 الدردشة مقفلة لحد الاستراحة.'
              }</div>`
        }
      </div>
      <div class="card chat-card" id="room-chat-card">${roomChatHTML()}</div>
    </div>
  </section>`;
}

function membersHTML(r) {
  if (!r.members.length) return '';
  return r.members
    .map(
      (m) => `
    <span class="member-chip" title="${m.online ? 'متصل الآن' : 'غير متصل'}">
      <span class="avatar" style="background:${avatarStyle(m.displayName)}">${esc(initials(m.displayName))}<i class="online-dot ${m.online ? 'on' : ''}"></i></span>
      <span class="member-name">${esc(m.displayName)}</span>
      ${m.isOwner ? '<span class="crown">👑</span>' : ''}
      <span class="member-presence ${m.online ? 'on' : ''}">${m.online ? 'متصل' : 'غائب'}</span>
    </span>`
    )
    .join('');
}

function roomChatHTML() {
  const r = S.room;
  if (!r) return '';
  const locked = r.state === 'active' && r.phase === 'study';
  const finished = r.state === 'finished';
  const head = `
    <div class="chat-head">
      <div><strong>دردشة الغرفة</strong><small>${r.members.length} عضو · ${r.members.filter((m) => m.online).length} متصل · ${finished ? 'انتهى التحدي' : locked ? 'مقفلة وقت الدراسة' : r.state === 'lobby' ? 'غرفة الانتظار' : 'الاستراحة'}</small></div>
      <span class="chat-status ${locked || finished ? 'locked' : 'open'}">${finished ? 'انتهى' : locked ? 'مقفلة 🔒' : 'مفتوحة'}</span>
    </div>`;

  if (locked) {
    return `${head}
      <div class="study-lock">
        <div class="lock-orb">🔒</div>
        <strong>وقت الدراسة</strong>
        <p>الدردشة مخفية عشان تركز. بترجع تلقائياً أول ما تبدأ الاستراحة.</p>
        <div class="lock-timer" id="lock-timer">--:--</div>
      </div>`;
  }

  return `${head}
    <div class="chat-messages" id="room-messages">${roomMessagesHTML()}</div>
    ${
      finished
        ? ''
        : `<form id="room-chat-form" class="composer">
            <input name="body" placeholder="${r.state === 'lobby' ? 'احكي مع اللي بالغرفة…' : 'اكتب بالاستراحة…'}" autocomplete="off" maxlength="500">
            <button class="send-btn" type="submit" title="إرسال">➤</button>
          </form>`
    }`;
}

function roomMessagesHTML() {
  if (!S.roomMessages.length) {
    return `<div class="empty-state" style="min-height:180px"><div class="big">💬</div><p>ما في رسائل بعد — ابدأ أنت.</p></div>`;
  }
  return S.roomMessages.map(roomMessageHTML).join('');
}

function roomMessageHTML(m) {
  const mine = m.user?.id === S.user?.id;
  return `<div class="msg ${mine ? 'own' : 'other'}" data-msg-id="${m.id}">
    ${!mine ? `<div class="msg-meta">${esc(m.user?.displayName || 'عضو')}</div>` : ''}
    <div class="bubble">${esc(m.body)}</div>
    <div class="msg-meta">${fmtClock(m.createdAt)}</div>
  </div>`;
}

function paintRoomMessages() {
  const el = document.getElementById('room-messages');
  if (!el) return;
  el.innerHTML = roomMessagesHTML();
  el.scrollTop = el.scrollHeight;
}

function appendRoomMessage(m) {
  const list = document.getElementById('room-messages');
  if (!list) return;
  if (list.querySelector(`[data-msg-id="${m.id}"]`)) return;
  const placeholder = list.querySelector('.empty-state');
  if (placeholder) placeholder.remove();
  list.insertAdjacentHTML('beforeend', roomMessageHTML(m));
  list.scrollTop = list.scrollHeight;
}

function renderRoomView() {
  if (S.view !== 'room') return;
  const view = document.getElementById('view');
  if (view) view.innerHTML = roomHTML();
  paintRoomMessages();
}

function updateMembers() {
  const el = document.getElementById('members-strip');
  if (el && S.room) el.innerHTML = membersHTML(S.room);
}

async function loadRoomMessages() {
  if (!S.room) return;
  try {
    const data = await api(`/rooms/${S.room.id}/messages`);
    S.roomMessages = data.messages;
    paintRoomMessages();
  } catch {
    /* ignore */
  }
}

async function openRoom(roomId) {
  let id = Number(roomId);
  if (S.busy?.inRoom && S.busy.roomId !== id) {
    toast('أنت داخل تحدي شغّال — اطلع منه أول', 'info');
    id = S.busy.roomId;
  }
  try {
    const data = await api(`/rooms/${id}`);
    S.room = data.room;
    S.busy = data.busy;
    S.clockOffset = (data.room.serverNow || Date.now()) - Date.now();
    S.roomMessages = [];
    S.view = 'room';
    S.socket?.emit('room:subscribe', { roomId: id });
    renderApp();
    await loadRoomMessages();
  } catch (err) {
    toast(err.message, 'error');
    go('home');
  }
}

/* ---------------- realtime ---------------- */
function connectSocket() {
  if (S.socket) return;
  S.socket = window.tahdeeRealtime();
  S.socket.on('presence:update', ({ ids }) => {
    const set = new Set((ids || []).map(String));
    for (const f of S.friends.friends) f.online = set.has(String(f.id));
    if (S.room) {
      for (const m of S.room.members) m.online = set.has(String(m.id));
      updateMembers();
    }
    renderFriendsList();
  });

  S.socket.on('connect', () => {
    if (S.room) {
      S.socket.emit('room:subscribe', { roomId: S.room.id });
      refreshRoom().catch(() => {});
    }
  });

  S.socket.on('room:update', (room) => {
    S.clockOffset = (room.serverNow || Date.now()) - Date.now();
    const idx = S.rooms.findIndex((r) => r.id === room.id);
    if (idx >= 0) S.rooms[idx] = room;
    else if (room.state !== 'finished') S.rooms.unshift(room);
    renderRoomsList();

    if (S.view !== 'room' || S.room?.id !== room.id) return;
    const prev = S.room;
    S.room = room;
    const key = `${room.state}:${room.phase}:${room.roundsDone}`;
    const prevKey = `${prev.state}:${prev.phase}:${prev.roundsDone}`;
    if (key !== prevKey) {
      renderRoomView();
    } else {
      updateMembers();
    }
  });

  S.socket.on('room:phase', (e) => {
    if (!S.room || S.room.id !== e.roomId) return;
    if (e.phase === 'break') {
      toast('☕ استراحة! الشات رجع', 'success');
      beep();
      loadRoomMessages();
    } else {
      toast('📚 رجعنا ندرس — الشات اختفى', 'info');
      beep();
    }
  });

  S.socket.on('room:finished', ({ roomId }) => {
    if (!S.room || S.room.id !== roomId) return;
    toast('🎉 خلص التحدي!', 'success');
    beep();
    refreshRoom().catch(() => {});
  });

  S.socket.on('room:chat', (m) => {
    if (!S.room || m.roomId !== S.room.id) return;
    if (!S.roomMessages.some((x) => x.id === m.id)) S.roomMessages.push(m);
    appendRoomMessage(m);
  });

  S.socket.on('busy:update', (b) => {
    const wasBusy = Boolean(S.busy?.busy);
    S.busy = b;
    refreshTopbar();
    if (S.view === 'friends' && S.dmFriend) {
      if (wasBusy && !b.busy) openDm(S.dmFriend.id);
      else renderDmPanel();
    }
  });

  S.socket.on('friends:update', () => {
    loadFriends().catch(() => {});
  });

  S.socket.on('dm:message', (m) => {
    if (!S.user) return;
    const otherId = m.senderId === S.user.id ? m.receiverId : m.senderId;
    if (S.dmFriend?.id === otherId) {
      if (!S.dmMessages.some((x) => x.id === m.id)) S.dmMessages.push(m);
      appendDmMessage(m);
      if (!m.fromMe) api(`/dm/${otherId}/read`, { method: 'POST' }).catch(() => {});
    } else if (m.senderId !== S.user.id) {
      const f = S.friends.friends.find((x) => x.id === otherId);
      if (f) f.unread = (f.unread || 0) + 1;
      renderFriendsList();
      if (!S.busy?.busy) toast(`💬 رسالة من ${m.sender?.displayName || 'صديق'}`, 'info');
    }
  });
}

async function refreshRoom() {
  if (!S.room) return;
  const data = await api(`/rooms/${S.room.id}`);
  S.room = data.room;
  S.busy = data.busy;
  S.clockOffset = (data.room.serverNow || Date.now()) - Date.now();
  if (S.view === 'room') renderRoomView();
}

/* ---------------- data loaders ---------------- */
async function loadFriends() {
  const data = await api('/friends');
  S.friends = data;
  if (S.view === 'friends') {
    const view = document.getElementById('view');
    if (view) {
      view.innerHTML = friendsHTML();
      renderDmPanel();
    }
  }
  renderFriendsMini();
  refreshTopbar();
}

async function loadRooms() {
  const data = await api('/rooms/mine');
  S.rooms = data.rooms;
  renderRoomsList();
  loadPublicRooms();
}

/* ---------------- start ---------------- */
async function startApp() {
  const me = await api('/me');
  S.user = me.user;
  S.busy = me.busy;
  connectSocket();
  await Promise.all([loadRooms(), loadFriends()]);
  S.view = 'home';
  renderApp();
  if (S.busy?.inRoom) await openRoom(S.busy.roomId);
}

async function logout() {
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch {
    /* ignore */
  }
  S.socket?.disconnect();
  Object.assign(S, {
    user: null,
    busy: null,
    view: 'home',
    rooms: [],
    publicRooms: [],
    friends: { friends: [], incoming: [], outgoing: [] },
    room: null,
    roomMessages: [],
    dmFriend: null,
    dmMessages: [],
    pendingImage: null,
    socket: null,
    clockOffset: 0,
  });
  renderAuth();
}

/* ---------------- timer loop ---------------- */
function tickTimer() {
  if (S.view !== 'room' || !S.room) return;
  const room = S.room;
  const timeEl = document.querySelector('.timer-time');
  if (!timeEl) return;

  if (room.state === 'lobby') {
    timeEl.textContent = 'جاهز؟';
    return;
  }
  if (room.state === 'finished') {
    timeEl.textContent = '🎉';
    return;
  }
  if (!room.phaseEndsAt) return;

  const now = Date.now() + S.clockOffset;
  const remaining = Math.max(0, room.phaseEndsAt - now);
  timeEl.textContent = fmtTime(remaining);

  const total = (room.phase === 'study' ? room.studyMinutes : room.breakMinutes) * 60000;
  const ring = document.querySelector('.ring-fg');
  if (ring && total > 0) ring.style.strokeDashoffset = String(RING_C * (1 - remaining / total));

  const lock = document.getElementById('lock-timer');
  if (lock) lock.textContent = fmtTime(remaining);

  const roundEl = document.querySelector('.timer-round');
  if (roundEl) {
    const current = Math.min(room.roundsDone + 1, room.roundsTotal);
    roundEl.textContent =
      room.phase === 'break' ? `استراحة بعد الجولة ${current}` : `الجولة ${current} من ${room.roundsTotal}`;
  }
}
setInterval(tickTimer, 250);
setInterval(() => {
  if (S.user && S.view === 'home') loadPublicRooms();
}, 5000);

/* ---------------- events ---------------- */
root.addEventListener('click', async (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) {
    go(nav.dataset.nav);
    return;
  }

  const authMode = e.target.closest('[data-auth-mode]');
  if (authMode) {
    S.authMode = authMode.dataset.authMode;
    renderAuth();
    return;
  }

  const step = e.target.closest('[data-step]');
  if (step) {
    const input = document.querySelector(`input[name="${step.dataset.target}"]`);
    if (input) {
      const min = Number(input.dataset.min || 1);
      const max = Number(input.dataset.max || 999);
      let value = Number(input.value || 0) + Number(step.dataset.step);
      value = Math.min(max, Math.max(min, value));
      input.value = String(value);
    }
    return;
  }

  const preset = e.target.closest('[data-preset-pair]');
  if (preset) {
    const [study, brk] = preset.dataset.presetPair.split(',');
    const studyInput = document.querySelector('input[name="studyMinutes"]');
    const breakInput = document.querySelector('input[name="breakMinutes"]');
    if (studyInput) studyInput.value = study;
    if (breakInput) breakInput.value = brk;
    return;
  }

  const extendBtn = e.target.closest('[data-extend]');
  if (extendBtn && S.room) {
    try {
      const data = await api(`/rooms/${S.room.id}/extend`, {
        method: 'POST',
        body: { minutes: Number(extendBtn.dataset.extend) },
      });
      S.room = data.room;
      S.clockOffset = (data.room.serverNow || Date.now()) - Date.now();
      renderRoomView();
      toast(`أضفت ${extendBtn.dataset.extend} دقائق ⏱️`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  const publicJoin = e.target.closest('[data-public-room]');
  if (publicJoin) {
    try {
      const data = await api('/rooms/join', { method: 'POST', body: { code: publicJoin.dataset.publicRoom } });
      await loadRooms();
      await openRoom(data.room.id);
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  const roomBtn = e.target.closest('[data-room]');
  if (roomBtn) {
    openRoom(Number(roomBtn.dataset.room));
    return;
  }

  const friendBtn = e.target.closest('[data-friend]');
  if (friendBtn) {
    openDm(friendBtn.dataset.friend);
    return;
  }

  const reqBtn = e.target.closest('[data-request]');
  if (reqBtn) {
    try {
      await api('/friends/respond', {
        method: 'POST',
        body: { id: Number(reqBtn.dataset.request), action: reqBtn.dataset.accept === '1' ? 'accept' : 'decline' },
      });
      toast(reqBtn.dataset.accept === '1' ? 'تمت الصداقة 🎉' : 'تم رفض الطلب', 'success');
      await loadFriends();
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'logout') return logout();

  if (action === 'toggle-theme') {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    return;
  }

  if (action === 'clear-image') {
    S.pendingImage = null;
    renderDmPanel();
    return;
  }

  if (action === 'back-home') {
    go('home');
    return;
  }

  if (action === 'copy-code' && S.room) {
    try {
      await navigator.clipboard.writeText(S.room.code);
      toast('تم نسخ الكود ✂️', 'success');
    } catch {
      toast(`الكود: ${S.room.code}`, 'info');
    }
    return;
  }

  if (action === 'start-room' && S.room) {
    try {
      const data = await api(`/rooms/${S.room.id}/start`, { method: 'POST' });
      S.room = data.room;
      S.clockOffset = (data.room.serverNow || Date.now()) - Date.now();
      renderRoomView();
      toast('يلا نبدأ! 📚', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  if (action === 'end-room' && S.room) {
    if (!confirm('متأكد بدك تنهي التحدي لكل الأعضاء؟')) return;
    try {
      const data = await api(`/rooms/${S.room.id}/end`, { method: 'POST' });
      S.room = data.room;
      renderRoomView();
      toast('انتهى التحدي', 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  if (action === 'leave-room' && S.room) {
    if (!confirm('بدك تطلع من التحدي؟')) return;
    try {
      await api(`/rooms/${S.room.id}/leave`, { method: 'POST' });
      S.room = null;
      S.roomMessages = [];
      await loadRooms();
      go('home');
      toast('طلعت من التحدي', 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
  }
});

root.addEventListener('submit', async (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement)) return;
  e.preventDefault();
  const fd = new FormData(form);

  try {
    if (form.id === 'auth-form') {
      const mode = S.authMode;
      const password = String(fd.get('password') || '');
      if (mode === 'register') {
        await api('/auth/register', {
          method: 'POST',
          body: {
            email: String(fd.get('email') || '').trim(),
            displayName: String(fd.get('displayName') || '').trim(),
            password,
          },
        });
      } else {
        await api('/auth/login', {
          method: 'POST',
          body: { identifier: String(fd.get('identifier') || '').trim(), password },
        });
      }
      await startApp();
      toast(mode === 'register' ? 'هلا فيك! 🎉' : 'هلا رجعت 👋', 'success');
      return;
    }

    if (form.id === 'create-room-form') {
      const body = {
        title: String(fd.get('title') || '').trim(),
        studyMinutes: Number(fd.get('studyMinutes')),
        breakMinutes: Number(fd.get('breakMinutes')),
        rounds: Number(fd.get('rounds')),
      };
      const data = await api('/rooms', { method: 'POST', body });
      await loadRooms();
      await openRoom(data.room.id);
      return;
    }

    if (form.id === 'join-room-form') {
      const code = String(fd.get('code') || '').trim().toUpperCase();
      const data = await api('/rooms/join', { method: 'POST', body: { code } });
      await loadRooms();
      await openRoom(data.room.id);
      return;
    }

    if (form.id === 'add-friend-form') {
      const identifier = String(fd.get('identifier') || '').trim();
      const data = await api('/friends/request', { method: 'POST', body: { identifier } });
      toast(data.status === 'accepted' ? 'صرتوا أصدقاء 🎉' : 'بعثت طلب صداقة ✉️', 'success');
      form.reset();
      await loadFriends();
      return;
    }

    if (form.id === 'dm-form' && S.dmFriend) {
      const body = String(fd.get('body') || '').trim();
      const image = S.pendingImage;
      if (!body && !image) return;
      const data = await api(`/dm/${S.dmFriend.id}`, { method: 'POST', body: { body, image } });
      S.pendingImage = null;
      if (!S.dmMessages.some((m) => m.id === data.message.id)) S.dmMessages.push(data.message);
      renderDmPanel();
      return;
    }

    if (form.id === 'room-chat-form' && S.room) {
      const body = String(fd.get('body') || '').trim();
      if (!body) return;
      const data = await api(`/rooms/${S.room.id}/messages`, { method: 'POST', body: { body } });
      if (!S.roomMessages.some((m) => m.id === data.message.id)) {
        S.roomMessages.push(data.message);
        appendRoomMessage(data.message);
      }
      form.reset();
    }
  } catch (err) {
    toast(err.message, 'error');
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id !== 'dm-image-input') return;
  const file = e.target.files?.[0];
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) {
    toast('الصورة أكبر من 5MB', 'error');
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    S.pendingImage = String(reader.result);
    renderDmPanel();
  };
  reader.readAsDataURL(file);
});

/* ---------------- boot ---------------- */
(async function boot() {
  try {
    const me = await api('/me');
    S.user = me.user;
    S.busy = me.busy;
    connectSocket();
    await Promise.all([loadRooms(), loadFriends()]);
    renderApp();
    if (S.busy?.inRoom) await openRoom(S.busy.roomId);
  } catch {
    renderAuth();
  }
})();
