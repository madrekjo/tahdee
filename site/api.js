/* ============ طبقة الربط مع Supabase لنسخة GitHub Pages ============ */
/* global supabase */

const SUPABASE_URL = 'https://jpzcqxjszktfxsvqlmgl.supabase.co';
const SUPABASE_KEY = 'sb_publishable_CEU3UpjHzeO1sc5a6PqrdA_AnrCKMoA';

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
});

const ONLINE = new Set();
function isOnlineId(id) {
  return ONLINE.has(String(id));
}

let cachedMe = null;
let cachedMePromise = null;

function appError(status, error, message) {
  const err = new Error(message || error || 'صار خطأ');
  err.status = status;
  err.data = { error, message };
  return err;
}

function unwrap(data) {
  return Array.isArray(data) ? data[0] : data;
}

function mapProfile(row, email) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: email ?? row.email ?? null,
    createdAt: Number(row.created_at || 0),
  };
}

function mapRpcError(error) {
  const msg = String(error?.message || '');
  if (/busy/i.test(msg)) return appError(403, 'busy', 'أنت بوقت الدراسة الآن، الدردشة مخفية لحد ما تبدأ الاستراحة');
  if (/chat_locked/i.test(msg)) return appError(403, 'chat-locked', 'الشات مخفي وقت الدراسة، بيرجع بالاستراحة');
  if (/not_friends/i.test(msg)) return appError(403, 'not_friends', 'ما بينكم صداقة');
  if (/room_not_found/i.test(msg)) return appError(404, 'room_not_found', 'ما في تحدي بهذا الكود، تأكد منه');
  if (/already_in_room/i.test(msg)) return appError(409, 'already_in_room', 'أنت داخل تحدي شغّال، خلّصه أو اطلع منه أول');
  if (/room_full/i.test(msg)) return appError(409, 'room_full', 'الغرفة ممتلئة');
  if (/not_owner/i.test(msg)) return appError(403, 'not_owner', 'فقط صاحب التحدي يقدر يعمل هذا');
  if (/room_finished|already_finished/i.test(msg)) return appError(410, 'room_finished', 'هذا التحدي خلص');
  if (/already_started/i.test(msg)) return appError(409, 'already_started', 'التحدي بدأ من قبل');
  if (/invalid_input/i.test(msg)) return appError(400, 'invalid_input', 'قيمة غير صحيحة');
  if (/image_too_large/i.test(msg)) return appError(413, 'image_too_large', 'الصورة كبيرة كثير (الحد 5MB)');
  if (/too_long/i.test(msg)) return appError(400, 'too_long', 'الرسالة طويلة كثير');
  if (/empty_message/i.test(msg)) return appError(400, 'empty_message', 'اكتب رسالة أو أرسل صورة');
  if (/not_member/i.test(msg)) return appError(403, 'not_member', 'ما أنت عضو بهذي الغرفة');
  return appError(400, 'rpc_error', msg);
}

function mapAuthError(error) {
  const msg = String(error?.message || '');
  if (/Invalid login credentials/i.test(msg)) return appError(401, 'bad_credentials', 'البريد الإلكتروني أو كلمة المرور غلط');
  if (/already registered/i.test(msg)) return appError(409, 'email_exists', 'هذا الإيميل مسجل من قبل، جرب تسجيل دخول');
  if (/at least 6/i.test(msg)) return appError(400, 'weak_password', 'كلمة المرور لازم 6 أحرف على الأقل');
  if (/invalid email/i.test(msg)) return appError(400, 'invalid_email', 'اكتب بريد إلكتروني صحيح');
  if (/Email not confirmed/i.test(msg)) return appError(403, 'email_not_confirmed', 'لازم تأكد إيميلك أول');
  return appError(400, 'auth_error', msg || 'صار خطأ بالمصادقة');
}

async function sessionUser() {
  const { data } = await sb.auth.getSession();
  return data.session?.user || null;
}

async function myProfile() {
  if (cachedMe) return cachedMe;
  if (cachedMePromise) return cachedMePromise;
  cachedMePromise = (async () => {
    const user = await sessionUser();
    if (!user) return null;
    const { data, error } = await sb
      .from('td_profiles')
      .select('id, username, display_name, created_at')
      .eq('id', user.id)
      .maybeSingle();
    if (error) throw appError(500, 'db_error', error.message);
    if (data) {
      cachedMe = mapProfile(data, user.email);
      return cachedMe;
    }
    const displayName = user.user_metadata?.display_name || '';
    const { data: created, error: createError } = await sb.rpc('td_create_profile', {
      p_username: '',
      p_display_name: displayName,
    });
    if (createError) throw mapRpcError(createError);
    cachedMe = mapProfile(unwrap(created), user.email);
    return cachedMe;
  })().finally(() => {
    cachedMePromise = null;
  });
  return cachedMePromise;
}

async function requireMe() {
  const me = await myProfile();
  if (!me) throw appError(401, 'unauthorized', 'سجل دخول أول');
  return me;
}

async function busyInfo(uid) {
  const { data: rooms } = await sb
    .from('td_rooms')
    .select('id, code, title, state, phase, phase_ends_at')
    .eq('state', 'active')
    .order('id', { ascending: false })
    .limit(1);
  const room = rooms?.[0];
  if (!room) return { busy: false, inRoom: false };
  return {
    busy: room.phase === 'study',
    inRoom: true,
    roomId: Number(room.id),
    code: room.code,
    title: room.title,
    phase: room.phase,
    phaseEndsAt: room.phase_ends_at ? Number(room.phase_ends_at) : null,
  };
}

async function roomDTO(id, { withMembers = true } = {}) {
  const { data: r, error } = await sb.from('td_rooms').select('*').eq('id', id).maybeSingle();
  if (error) throw appError(500, 'db_error', error.message);
  if (!r) return null;
  let members = [];
  if (withMembers) {
    const { data: mm } = await sb
      .from('td_room_members')
      .select('user_id, joined_at, td_profiles!inner(username, display_name)')
      .eq('room_id', id)
      .order('joined_at', { ascending: true });
    members = (mm || []).map((m) => ({
      id: m.user_id,
      username: m.td_profiles?.username || '',
      displayName: m.td_profiles?.display_name || '',
      online: isOnlineId(m.user_id),
      isOwner: m.user_id === r.owner_id,
    }));
  }
  return {
    id: Number(r.id),
    code: r.code,
    title: r.title,
    ownerId: r.owner_id,
    studyMinutes: Number(r.study_minutes),
    breakMinutes: Number(r.break_minutes),
    roundsTotal: r.rounds_total,
    roundsDone: r.rounds_done,
    state: r.state,
    phase: r.phase,
    phaseStartedAt: r.phase_started_at ? Number(r.phase_started_at) : null,
    phaseEndsAt: r.phase_ends_at ? Number(r.phase_ends_at) : null,
    createdAt: Number(r.created_at),
    serverNow: Date.now(),
    members,
  };
}

function dmDTO(row, viewerId) {
  return {
    id: Number(row.id),
    fromMe: row.sender_id === viewerId,
    senderId: row.sender_id,
    body: row.body || '',
    imageUrl: row.image_data || null,
    createdAt: Number(row.created_at),
    read: Boolean(row.read_at),
  };
}

function pairFilter(uid, other) {
  return `and(sender_id.eq.${uid},receiver_id.eq.${other}),and(sender_id.eq.${other},receiver_id.eq.${uid})`;
}

async function getFriends() {
  const me = await requireMe();
  const uid = me.id;
  const { data: fs, error } = await sb
    .from('td_friendships')
    .select('*')
    .or(`requester_id.eq.${uid},addressee_id.eq.${uid}`)
    .order('id', { ascending: false });
  if (error) throw appError(500, 'db_error', error.message);

  const otherIds = (fs || []).map((f) => (f.requester_id === uid ? f.addressee_id : f.requester_id));
  let profiles = [];
  if (otherIds.length) {
    const { data } = await sb.from('td_profiles').select('id, username, display_name').in('id', otherIds);
    profiles = data || [];
  }
  const profileById = new Map(profiles.map((p) => [p.id, p]));

  const { data: dms } = await sb
    .from('td_dm_messages')
    .select('id, sender_id, receiver_id, body, image_data, created_at, read_at')
    .or(`sender_id.eq.${uid},receiver_id.eq.${uid}`)
    .order('id', { ascending: false })
    .limit(400);
  const lastBy = new Map();
  const unreadBy = new Map();
  for (const m of dms || []) {
    const other = m.sender_id === uid ? m.receiver_id : m.sender_id;
    if (!lastBy.has(other)) lastBy.set(other, m);
    if (m.receiver_id === uid && !m.read_at) unreadBy.set(other, (unreadBy.get(other) || 0) + 1);
  }

  const friends = [];
  const incoming = [];
  const outgoing = [];
  for (const f of fs || []) {
    const otherId = f.requester_id === uid ? f.addressee_id : f.requester_id;
    const p = profileById.get(otherId);
    if (!p) continue;
    const item = {
      friendshipId: Number(f.id),
      id: p.id,
      username: p.username,
      displayName: p.display_name,
      online: isOnlineId(p.id),
    };
    if (f.status === 'accepted') {
      const last = lastBy.get(otherId);
      item.lastMessage = last
        ? {
            body: last.body || '',
            image: Boolean(last.image_data),
            createdAt: Number(last.created_at),
            fromMe: last.sender_id === uid,
          }
        : null;
      item.unread = unreadBy.get(otherId) || 0;
      friends.push(item);
    } else if (f.addressee_id === uid) {
      incoming.push(item);
    } else {
      outgoing.push(item);
    }
  }
  friends.sort((a, b) => (b.lastMessage?.createdAt || 0) - (a.lastMessage?.createdAt || 0));
  return { friends, incoming, outgoing };
}

async function getDm(otherId) {
  const me = await requireMe();
  const uid = me.id;
  const busy = await busyInfo(uid);
  if (busy.busy) throw appError(403, 'busy', 'أنت بوقت الدراسة الآن، الدردشة مخفية لحد ما تبدأ الاستراحة');

  const { data: f } = await sb
    .from('td_friendships')
    .select('*')
    .or(
      `and(requester_id.eq.${uid},addressee_id.eq.${otherId}),and(requester_id.eq.${otherId},addressee_id.eq.${uid})`
    )
    .maybeSingle();
  if (!f || f.status !== 'accepted') throw appError(403, 'not_friends', 'ما بينكم صداقة');

  const { data: profile } = await sb.from('td_profiles').select('id, username, display_name').eq('id', otherId).maybeSingle();
  const { data: rows } = await sb.from('td_dm_messages').select('*').or(pairFilter(uid, otherId)).order('id', { ascending: true }).limit(300);

  await sb
    .from('td_dm_messages')
    .update({ read_at: Date.now() })
    .eq('sender_id', otherId)
    .eq('receiver_id', uid)
    .is('read_at', null);

  return {
    friend: profile
      ? { id: profile.id, username: profile.username, displayName: profile.display_name, email: null, createdAt: 0 }
      : { id: otherId, username: '', displayName: 'صديق', email: null, createdAt: 0 },
    messages: (rows || []).map((m) => dmDTO(m, uid)),
    busy,
    friendBusy: await busyInfo(otherId),
  };
}

async function api(path, { method = 'GET', body } = {}) {
  const [clean] = String(path).split('?');

  if (clean === '/me' && method === 'GET') {
    const me = await myProfile();
    if (!me) throw appError(401, 'unauthorized', 'سجل دخول أول');
    return { user: me, busy: await busyInfo(me.id) };
  }

  if (clean === '/auth/register' && method === 'POST') {
    const email = String(body?.email || '').trim().toLowerCase();
    const displayName = String(body?.displayName || '').trim();
    const password = String(body?.password || '');
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName } },
    });
    if (error) throw mapAuthError(error);
    if (!data.session) throw appError(403, 'email_confirmation', 'التسجيل بدو تفعيل إيميل — راجع إعدادات Supabase');
    cachedMe = null;
    const me = await myProfile();
    return { user: me };
  }

  if (clean === '/auth/login' && method === 'POST') {
    const identifier = String(body?.identifier || body?.email || body?.username || '').trim();
    const password = String(body?.password || '');
    if (!identifier.includes('@')) throw appError(400, 'email_required', 'سجل دخول بالإيميل');
    const { error } = await sb.auth.signInWithPassword({ email: identifier, password });
    if (error) throw mapAuthError(error);
    cachedMe = null;
    const me = await myProfile();
    return { user: me };
  }

  if (clean === '/auth/logout' && method === 'POST') {
    await sb.auth.signOut();
    cachedMe = null;
    return { ok: true };
  }

  if (clean === '/friends' && method === 'GET') return getFriends();

  if (clean === '/friends/request' && method === 'POST') {
    const me = await requireMe();
    const identifier = String(body?.identifier || body?.username || body?.email || '').trim();
    const { data: found, error: findError } = await sb.rpc('td_find_user', { p_identifier: identifier });
    if (findError) throw mapRpcError(findError);
    const target = unwrap(found);
    if (!target) throw appError(404, 'user_not_found', 'ما في مستخدم بهذا الإيميل أو اسم المستخدم');
    if (target.id === me.id) throw appError(400, 'self', 'ما بتقدر تضيف حالك صديق');

    const { data: existing } = await sb
      .from('td_friendships')
      .select('*')
      .or(
        `and(requester_id.eq.${me.id},addressee_id.eq.${target.id}),and(requester_id.eq.${target.id},addressee_id.eq.${me.id})`
      )
      .maybeSingle();

    if (existing) {
      if (existing.status === 'accepted') throw appError(409, 'already_friends', 'أنتوا أصدقاء من قبل');
      if (existing.addressee_id === me.id) {
        const { error } = await sb.from('td_friendships').update({ status: 'accepted' }).eq('id', existing.id);
        if (error) throw appError(400, 'db_error', error.message);
        return { ok: true, status: 'accepted' };
      }
      throw appError(409, 'request_sent', 'بعثتله طلب من قبل، ناطره يوافق');
    }

    const { error } = await sb.from('td_friendships').insert({
      requester_id: me.id,
      addressee_id: target.id,
      status: 'pending',
      created_at: Date.now(),
    });
    if (error) throw appError(400, 'db_error', error.message);
    return { ok: true, status: 'pending' };
  }

  if (clean === '/friends/respond' && method === 'POST') {
    await requireMe();
    const id = Number(body?.id);
    if (body?.action === 'accept') {
      const { error } = await sb.from('td_friendships').update({ status: 'accepted' }).eq('id', id);
      if (error) throw appError(400, 'db_error', error.message);
    } else {
      const { error } = await sb.from('td_friendships').delete().eq('id', id);
      if (error) throw appError(400, 'db_error', error.message);
    }
    return { ok: true };
  }

  const friendDelete = clean.match(/^\/friends\/([^/]+)$/);
  if (friendDelete && method === 'DELETE') {
    const me = await requireMe();
    const other = friendDelete[1];
    const { error } = await sb
      .from('td_friendships')
      .delete()
      .or(
        `and(requester_id.eq.${me.id},addressee_id.eq.${other}),and(requester_id.eq.${other},addressee_id.eq.${me.id})`
      );
    if (error) throw appError(400, 'db_error', error.message);
    return { ok: true };
  }

  const dmRead = clean.match(/^\/dm\/([^/]+)\/read$/);
  if (dmRead && method === 'POST') {
    const me = await requireMe();
    await sb
      .from('td_dm_messages')
      .update({ read_at: Date.now() })
      .eq('sender_id', dmRead[1])
      .eq('receiver_id', me.id)
      .is('read_at', null);
    return { ok: true };
  }

  const dmPath = clean.match(/^\/dm\/([^/]+)$/);
  if (dmPath) {
    const otherId = dmPath[1];
    if (method === 'GET') return getDm(otherId);
    if (method === 'POST') {
      const me = await requireMe();
      const text = String(body?.body || '').trim();
      const image = body?.image || null;
      if (!text && !image) throw appError(400, 'empty_message', 'اكتب رسالة أو أرسل صورة');
      const { data, error } = await sb.rpc('td_send_dm', {
        p_receiver: otherId,
        p_body: text || null,
        p_image: image,
      });
      if (error) throw mapRpcError(error);
      const row = unwrap(data);
      return { message: { ...dmDTO(row, me.id), fromMe: true } };
    }
  }

  if (clean === '/rooms' && method === 'POST') {
    await requireMe();
    const { data, error } = await sb.rpc('td_create_room', {
      p_title: String(body?.title || ''),
      p_study: Number(body?.studyMinutes),
      p_break: Number(body?.breakMinutes),
      p_rounds: Number(body?.rounds),
    });
    if (error) throw mapRpcError(error);
    const room = unwrap(data);
    return { room: await roomDTO(room.id) };
  }

  if (clean === '/rooms/join' && method === 'POST') {
    await requireMe();
    const { data, error } = await sb.rpc('td_join_room', { p_code: String(body?.code || '').toUpperCase() });
    if (error) throw mapRpcError(error);
    const room = unwrap(data);
    return { room: await roomDTO(room.id) };
  }

  if (clean === '/rooms/mine' && method === 'GET') {
    await requireMe();
    const { data: due } = await sb
      .from('td_rooms')
      .select('id')
      .eq('state', 'active')
      .lte('phase_ends_at', Date.now());
    for (const r of due || []) {
      try {
        await sb.rpc('td_sync_room', { p_room: r.id });
      } catch {
        /* ignore */
      }
    }
    const { data: rows, error } = await sb
      .from('td_rooms')
      .select('*')
      .order('state', { ascending: true })
      .order('id', { ascending: false })
      .limit(20);
    if (error) throw appError(500, 'db_error', error.message);
    const rooms = [];
    for (const r of rows || []) rooms.push(await roomDTO(r.id, { withMembers: false }));
    return { rooms };
  }

  if (clean === '/rooms/public' && method === 'GET') {
    await requireMe();
    const { data, error } = await sb.rpc('td_list_rooms');
    if (error) throw mapRpcError(error);
    return {
      rooms: (data || []).map((r) => ({
        id: Number(r.id),
        code: r.code,
        title: r.title,
        ownerId: r.owner_id,
        ownerName: r.owner_name,
        studyMinutes: Number(r.study_minutes),
        breakMinutes: Number(r.break_minutes),
        roundsTotal: r.rounds_total,
        roundsDone: r.rounds_done,
        state: r.state,
        phase: r.phase,
        phaseEndsAt: r.phase_ends_at ? Number(r.phase_ends_at) : null,
        members: Array.isArray(r.members) ? r.members : [],
        createdAt: Number(r.created_at),
      })),
    };
  }

  const roomPath = clean.match(/^\/rooms\/(\d+)$/);
  if (roomPath && method === 'GET') {
    await requireMe();
    const id = Number(roomPath[1]);
    try {
      await sb.rpc('td_sync_room', { p_room: id });
    } catch {
      /* ignore */
    }
    const room = await roomDTO(id);
    if (!room) throw appError(404, 'room_not_found', 'الغرفة غير موجودة');
    return { room, busy: await busyInfo((await requireMe()).id) };
  }

  const roomMessages = clean.match(/^\/rooms\/(\d+)\/messages$/);
  if (roomMessages) {
    const me = await requireMe();
    const id = Number(roomMessages[1]);
    if (method === 'GET') {
      const { data: rows } = await sb
        .from('td_room_messages')
        .select('id, room_id, user_id, body, created_at, td_profiles!inner(username, display_name)')
        .eq('room_id', id)
        .order('id', { ascending: true })
        .limit(300);
      return {
        messages: (rows || []).map((m) => ({
          id: Number(m.id),
          body: m.body,
          createdAt: Number(m.created_at),
          user: {
            id: m.user_id,
            username: m.td_profiles?.username || '',
            displayName: m.td_profiles?.display_name || '',
          },
        })),
      };
    }
    if (method === 'POST') {
      const { data, error } = await sb.rpc('td_send_room_message', {
        p_room: id,
        p_body: String(body?.body || ''),
      });
      if (error) throw mapRpcError(error);
      const row = unwrap(data);
      return {
        message: {
          id: Number(row.id),
          body: row.body,
          createdAt: Number(row.created_at),
          user: { id: me.id, username: me.username, displayName: me.displayName },
        },
      };
    }
  }

  const roomAction = clean.match(/^\/rooms\/(\d+)\/(start|extend|end|leave)$/);
  if (roomAction && method === 'POST') {
    await requireMe();
    const id = Number(roomAction[1]);
    const action = roomAction[2];
    let rpcName = null;
    const params = { p_room: id };
    if (action === 'start') rpcName = 'td_start_room';
    else if (action === 'extend') {
      rpcName = 'td_extend_room';
      params.p_minutes = Number(body?.minutes);
    } else if (action === 'end') rpcName = 'td_end_room';
    else rpcName = 'td_leave_room';
    const { data, error } = await sb.rpc(rpcName, params);
    if (error) throw mapRpcError(error);
    if (action === 'leave') return { ok: true };
    return { room: await roomDTO(id) };
  }

  throw appError(404, 'not_found', 'المسار غير موجود');
}

/* ============ Realtime ============ */
function createRealtime() {
  const handlers = {};
  const phases = new Map();
  const states = new Map();
  let lastBusyKey = '';
  let dbChannel = null;
  let onlineChannel = null;
  let syncTimer = null;

  const rt = {
    on(event, cb) {
      (handlers[event] ||= []).push(cb);
      return rt;
    },
    emit(event) {
      if (event === 'room:subscribe') return;
    },
    disconnect() {
      clearInterval(syncTimer);
      sb.removeAllChannels();
      ONLINE.clear();
    },
  };

  function fire(event, payload) {
    for (const cb of handlers[event] || []) {
      try {
        cb(payload);
      } catch (err) {
        console.error(err);
      }
    }
  }

  async function syncBusy() {
    if (!S.user) return;
    const info = await busyInfo(S.user.id);
    const key = JSON.stringify(info);
    if (key === lastBusyKey) return;
    lastBusyKey = key;
    fire('busy:update', info);
  }

  async function refreshRoom(id) {
    const dto = await roomDTO(id);
    if (!dto) return;
    const prevPhase = phases.get(String(id));
    const prevState = states.get(String(id));
    phases.set(String(id), dto.phase);
    states.set(String(id), dto.state);
    fire('room:update', dto);
    if (dto.state === 'active' && prevPhase && dto.phase && prevPhase !== dto.phase) {
      fire('room:phase', { roomId: dto.id, phase: dto.phase, endsAt: dto.phaseEndsAt, serverNow: Date.now() });
    }
    if (dto.state === 'finished' && prevState && prevState !== 'finished') {
      fire('room:finished', { roomId: dto.id });
    }
  }

  async function handleRoomChange(payload) {
    const row = payload.new?.id ? payload.new : payload.old;
    if (!row?.id) return;
    await refreshRoom(row.id);
    await syncBusy();
  }

  async function handleMemberChange(payload) {
    const row = payload.new?.room_id ? payload.new : payload.old;
    if (!row?.room_id) return;
    await refreshRoom(row.room_id);
    await syncBusy();
  }

  async function handleRoomMessage(payload) {
    const m = payload.new;
    if (!m || String(m.room_id) !== String(S.room?.id || '')) return;
    const { data: p } = await sb.from('td_profiles').select('username, display_name').eq('id', m.user_id).maybeSingle();
    fire('room:chat', {
      id: Number(m.id),
      roomId: Number(m.room_id),
      body: m.body,
      createdAt: Number(m.created_at),
      user: { id: m.user_id, username: p?.username || '', displayName: p?.display_name || '' },
    });
  }

  async function handleDm(payload) {
    const m = payload.new;
    if (!m?.id) return;
    const { data: p } = await sb.from('td_profiles').select('username, display_name').eq('id', m.sender_id).maybeSingle();
    fire('dm:message', {
      id: Number(m.id),
      senderId: m.sender_id,
      receiverId: m.receiver_id,
      body: m.body || '',
      imageUrl: m.image_data || null,
      createdAt: Number(m.created_at),
      read: Boolean(m.read_at),
      sender: { id: m.sender_id, username: p?.username || '', displayName: p?.display_name || '' },
    });
  }

  function handleFriendshipChange() {
    fire('friends:update');
  }

  function start() {
    if (!S.user) return;

    onlineChannel = sb.channel('online-users', { config: { presence: { key: String(S.user.id) } } });
    onlineChannel.on('presence', { event: 'sync' }, () => {
      const state = onlineChannel.presenceState();
      ONLINE.clear();
      for (const key of Object.keys(state)) ONLINE.add(String(key));
      fire('presence:update', { ids: Array.from(ONLINE) });
    });
    onlineChannel.subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        await onlineChannel.track({ id: S.user.id, name: S.user.displayName });
      }
    });

    dbChannel = sb
      .channel('db-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'td_rooms' }, handleRoomChange)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'td_room_members' }, handleMemberChange)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'td_room_messages' }, handleRoomMessage)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'td_dm_messages' }, handleDm)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'td_friendships' }, handleFriendshipChange)
      .subscribe();

    syncTimer = setInterval(async () => {
      if (!S.user) return;
      const { data: rooms } = await sb.from('td_rooms').select('id, phase_ends_at').eq('state', 'active');
      for (const r of rooms || []) {
        if (r.phase_ends_at && Number(r.phase_ends_at) <= Date.now()) {
          await sb.rpc('td_sync_room', { p_room: r.id });
        }
      }
      await syncBusy();
    }, 3000);

    setTimeout(() => {
      syncBusy();
      for (const id of (S.rooms || []).filter((r) => r.state === 'active').map((r) => r.id)) {
        phases.set(String(id), null);
        states.set(String(id), 'active');
      }
    }, 800);
  }

  start();
  return rt;
}

window.tahdeeApi = api;
window.tahdeeRealtime = createRealtime;
