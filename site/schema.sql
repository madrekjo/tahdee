-- ============================================================
-- تحدي الدراسة (نسخة GitHub Pages) — Supabase schema
-- يُطبَّق عبر: node scripts/apply-sql.mjs site/schema.sql
-- ============================================================

create or replace function td_now_ms() returns bigint
language sql stable as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;

-- قراءة هوية المستخدم من JWT بدون الحاجة لصلاحيات على schema auth
create or replace function td_uid() returns uuid
language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid
$$;

create or replace function td_email() returns text
language sql stable as $$
  select lower(coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'email', ''))
$$;

-- ---------- الجداول ----------
create table if not exists td_profiles (
  id uuid primary key,
  username text not null,
  display_name text not null,
  email text not null,
  created_at bigint not null
);
create unique index if not exists td_profiles_username_key on td_profiles (lower(username));
create unique index if not exists td_profiles_email_key on td_profiles (lower(email));

create table if not exists td_friendships (
  id bigserial primary key,
  requester_id uuid not null references td_profiles(id) on delete cascade,
  addressee_id uuid not null references td_profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at bigint not null,
  constraint td_friendships_unique unique (requester_id, addressee_id)
);
create unique index if not exists td_friendships_pair_key
  on td_friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));

create table if not exists td_rooms (
  id bigserial primary key,
  code text not null unique,
  owner_id uuid not null references td_profiles(id) on delete cascade,
  title text not null,
  study_minutes double precision not null check (study_minutes between 0.1 and 240),
  break_minutes double precision not null check (break_minutes between 0.1 and 120),
  rounds_total int not null check (rounds_total between 1 and 20),
  rounds_done int not null default 0,
  state text not null default 'lobby' check (state in ('lobby', 'active', 'finished')),
  phase text check (phase in ('study', 'break')),
  phase_started_at bigint,
  phase_ends_at bigint,
  created_at bigint not null
);

create table if not exists td_room_members (
  room_id bigint not null references td_rooms(id) on delete cascade,
  user_id uuid not null references td_profiles(id) on delete cascade,
  joined_at bigint not null,
  primary key (room_id, user_id)
);

create table if not exists td_room_messages (
  id bigserial primary key,
  room_id bigint not null references td_rooms(id) on delete cascade,
  user_id uuid not null references td_profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at bigint not null
);
create index if not exists td_room_messages_room_idx on td_room_messages (room_id, id);

create table if not exists td_dm_messages (
  id bigserial primary key,
  sender_id uuid not null references td_profiles(id) on delete cascade,
  receiver_id uuid not null references td_profiles(id) on delete cascade,
  body text,
  image_data text,
  created_at bigint not null,
  read_at bigint,
  check (body is not null or image_data is not null)
);
create index if not exists td_dm_pair_idx on td_dm_messages (sender_id, receiver_id, id);

alter table td_profiles enable row level security;
alter table td_friendships enable row level security;
alter table td_rooms enable row level security;
alter table td_room_members enable row level security;
alter table td_room_messages enable row level security;
alter table td_dm_messages enable row level security;

-- ---------- دوال مساعدة ----------
create or replace function td_is_room_member(p_room bigint)
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select exists (select 1 from td_room_members where room_id = p_room and user_id = td_uid());
$$;

create or replace function td_is_busy(p_user uuid)
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select exists (
    select 1 from td_room_members m join td_rooms r on r.id = m.room_id
    where m.user_id = p_user and r.state = 'active' and r.phase = 'study'
  );
$$;

-- ---------- السياسات (RLS) ----------
drop policy if exists td_profiles_select on td_profiles;
create policy td_profiles_select on td_profiles for select to authenticated using (true);

drop policy if exists td_friendships_select on td_friendships;
create policy td_friendships_select on td_friendships for select to authenticated
  using (requester_id = td_uid() or addressee_id = td_uid());
drop policy if exists td_friendships_insert on td_friendships;
create policy td_friendships_insert on td_friendships for insert to authenticated
  with check (requester_id = td_uid() and status = 'pending');
drop policy if exists td_friendships_update on td_friendships;
create policy td_friendships_update on td_friendships for update to authenticated
  using (addressee_id = td_uid() and status = 'pending')
  with check (status = 'accepted');
drop policy if exists td_friendships_delete on td_friendships;
create policy td_friendships_delete on td_friendships for delete to authenticated
  using (requester_id = td_uid() or addressee_id = td_uid());

drop policy if exists td_rooms_select on td_rooms;
create policy td_rooms_select on td_rooms for select to authenticated using (td_is_room_member(id));

drop policy if exists td_room_members_select on td_room_members;
create policy td_room_members_select on td_room_members for select to authenticated using (td_is_room_member(room_id));

drop policy if exists td_room_messages_select on td_room_messages;
create policy td_room_messages_select on td_room_messages for select to authenticated using (
  td_is_room_member(room_id)
  and exists (
    select 1 from td_rooms r
    where r.id = room_id and (r.state = 'lobby' or r.phase = 'break' or r.state = 'finished')
  )
);

drop policy if exists td_dm_select on td_dm_messages;
create policy td_dm_select on td_dm_messages for select to authenticated using (
  (sender_id = td_uid() or receiver_id = td_uid()) and not td_is_busy(td_uid())
);
drop policy if exists td_dm_update on td_dm_messages;
create policy td_dm_update on td_dm_messages for update to authenticated
  using (receiver_id = td_uid()) with check (receiver_id = td_uid());

-- ---------- الصلاحيات ----------
revoke all on td_profiles, td_friendships, td_rooms, td_room_members, td_room_messages, td_dm_messages from public, anon, authenticated;

grant select (id, username, display_name, created_at) on td_profiles to authenticated;
grant select, insert, update, delete on td_friendships to authenticated;
grant usage, select on sequence td_friendships_id_seq to authenticated;
grant select on td_rooms to authenticated;
grant select on td_room_members to authenticated;
grant select on td_room_messages to authenticated;
grant select on td_dm_messages to authenticated;
grant update (read_at) on td_dm_messages to authenticated;

-- ---------- الملف الشخصي ----------
create or replace function td_create_profile(p_username text, p_display_name text)
returns table (id uuid, username text, display_name text, created_at bigint)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := td_uid();
  v_email text := td_email();
  v_base text;
  v_username text;
  v_suffix int := 1;
begin
  if v_uid is null then raise exception 'unauthorized' using errcode = '28000'; end if;
  if exists (select 1 from td_profiles p where p.id = v_uid) then
    return query select p.id, p.username, p.display_name, p.created_at from td_profiles p where p.id = v_uid;
    return;
  end if;
  v_base := left(regexp_replace(split_part(v_email, '@', 1), '[^[:alnum:]_.-]', '', 'g'), 18);
  if v_base = '' or length(v_base) < 3 then v_base := 'user'; end if;
  v_username := v_base;
  while exists (select 1 from td_profiles p where lower(p.username) = lower(v_username)) loop
    v_username := v_base || v_suffix;
    v_suffix := v_suffix + 1;
  end loop;
  insert into td_profiles (id, username, display_name, email, created_at)
  values (v_uid, v_username, coalesce(nullif(trim(p_display_name), ''), v_username), v_email, td_now_ms());
  return query select p.id, p.username, p.display_name, p.created_at from td_profiles p where p.id = v_uid;
end $$;

create or replace function td_find_user(p_identifier text)
returns table (id uuid, username text, display_name text)
language sql security definer stable set search_path = public, pg_temp as $$
  select p.id, p.username, p.display_name from td_profiles p
  where lower(p.email) = lower(trim(p_identifier)) or lower(p.username) = lower(trim(p_identifier))
  limit 1;
$$;

-- ---------- الغرف ----------
create or replace function td_create_room(p_title text, p_study double precision, p_break double precision, p_rounds int)
returns td_rooms language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := td_uid();
  v_room td_rooms;
  v_code text;
  v_now bigint := td_now_ms();
begin
  if v_uid is null then raise exception 'unauthorized' using errcode = '28000'; end if;
  if p_study < 0.1 or p_study > 240 or p_break < 0.1 or p_break > 120 or p_rounds < 1 or p_rounds > 20 then
    raise exception 'invalid_input' using errcode = 'P0001';
  end if;
  if exists (select 1 from td_room_members m join td_rooms r on r.id = m.room_id where m.user_id = v_uid and r.state = 'active') then
    raise exception 'already_in_room' using errcode = 'P0001';
  end if;
  loop
    v_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', (floor(random() * 32) + 1)::int, 1), '') from generate_series(1, 6));
    exit when not exists (select 1 from td_rooms where code = v_code);
  end loop;
  insert into td_rooms (code, owner_id, title, study_minutes, break_minutes, rounds_total, rounds_done, state, created_at)
  values (v_code, v_uid, coalesce(nullif(trim(p_title), ''), 'تحدي دراسة'), p_study, p_break, p_rounds, 0, 'lobby', v_now)
  returning * into v_room;
  insert into td_room_members (room_id, user_id, joined_at) values (v_room.id, v_uid, v_now);
  return v_room;
end $$;

create or replace function td_join_room(p_code text)
returns td_rooms language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := td_uid();
  v_room td_rooms;
begin
  if v_uid is null then raise exception 'unauthorized' using errcode = '28000'; end if;
  select * into v_room from td_rooms where code = upper(trim(p_code));
  if not found then raise exception 'room_not_found' using errcode = 'P0001'; end if;
  if v_room.state = 'finished' then raise exception 'room_finished' using errcode = 'P0001'; end if;
  if exists (select 1 from td_room_members where room_id = v_room.id and user_id = v_uid) then return v_room; end if;
  if exists (select 1 from td_room_members m join td_rooms r on r.id = m.room_id where m.user_id = v_uid and r.state = 'active') then
    raise exception 'already_in_room' using errcode = 'P0001';
  end if;
  if (select count(*) from td_room_members where room_id = v_room.id) >= 12 then
    raise exception 'room_full' using errcode = 'P0001';
  end if;
  insert into td_room_members (room_id, user_id, joined_at) values (v_room.id, v_uid, td_now_ms());
  return v_room;
end $$;

create or replace function td_sync_room(p_room bigint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_room td_rooms;
  v_now bigint := td_now_ms();
  i int;
begin
  if not td_is_room_member(p_room) then raise exception 'not_member' using errcode = 'P0001'; end if;
  select * into v_room from td_rooms where id = p_room for update;
  if not found or v_room.state <> 'active' or v_room.phase_ends_at is null then return; end if;
  for i in 1..200 loop
    exit when v_room.phase_ends_at > v_now;
    if v_room.phase = 'study' then
      update td_rooms set phase = 'break', phase_started_at = v_now,
        phase_ends_at = v_now + (v_room.break_minutes * 60000)::bigint
      where id = p_room returning * into v_room;
    elsif v_room.rounds_done + 1 >= v_room.rounds_total then
      update td_rooms set state = 'finished', phase = null, phase_ends_at = null
      where id = p_room returning * into v_room;
      exit;
    else
      update td_rooms set rounds_done = rounds_done + 1, phase = 'study', phase_started_at = v_now,
        phase_ends_at = v_now + (v_room.study_minutes * 60000)::bigint
      where id = p_room returning * into v_room;
    end if;
  end loop;
end $$;

create or replace function td_start_room(p_room bigint)
returns td_rooms language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_room td_rooms;
  v_now bigint := td_now_ms();
begin
  select * into v_room from td_rooms where id = p_room for update;
  if not found then raise exception 'room_not_found' using errcode = 'P0001'; end if;
  if v_room.owner_id <> td_uid() then raise exception 'not_owner' using errcode = 'P0001'; end if;
  if v_room.state <> 'lobby' then raise exception 'already_started' using errcode = 'P0001'; end if;
  update td_rooms set state = 'active', phase = 'study', phase_started_at = v_now,
    phase_ends_at = v_now + (v_room.study_minutes * 60000)::bigint, rounds_done = 0
  where id = p_room returning * into v_room;
  return v_room;
end $$;

create or replace function td_extend_room(p_room bigint, p_minutes int)
returns td_rooms language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_room td_rooms;
begin
  select * into v_room from td_rooms where id = p_room for update;
  if not found then raise exception 'room_not_found' using errcode = 'P0001'; end if;
  if v_room.owner_id <> td_uid() then raise exception 'not_owner' using errcode = 'P0001'; end if;
  if v_room.state <> 'active' or v_room.phase_ends_at is null then raise exception 'not_running' using errcode = 'P0001'; end if;
  if p_minutes < 1 or p_minutes > 60 then raise exception 'invalid_input' using errcode = 'P0001'; end if;
  update td_rooms set phase_ends_at = greatest(v_room.phase_ends_at, td_now_ms()) + p_minutes * 60000
  where id = p_room returning * into v_room;
  return v_room;
end $$;

create or replace function td_end_room(p_room bigint)
returns td_rooms language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_room td_rooms;
begin
  select * into v_room from td_rooms where id = p_room for update;
  if not found then raise exception 'room_not_found' using errcode = 'P0001'; end if;
  if v_room.owner_id <> td_uid() then raise exception 'not_owner' using errcode = 'P0001'; end if;
  if v_room.state = 'finished' then raise exception 'already_finished' using errcode = 'P0001'; end if;
  update td_rooms set state = 'finished', phase = null, phase_ends_at = null where id = p_room returning * into v_room;
  return v_room;
end $$;

create or replace function td_leave_room(p_room bigint)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := td_uid();
  v_room td_rooms;
  v_next uuid;
begin
  if not exists (select 1 from td_room_members where room_id = p_room and user_id = v_uid) then
    raise exception 'not_member' using errcode = 'P0001';
  end if;
  delete from td_room_members where room_id = p_room and user_id = v_uid;
  select * into v_room from td_rooms where id = p_room;
  if not found then return; end if;
  select user_id into v_next from td_room_members where room_id = p_room order by joined_at asc limit 1;
  if v_next is null then
    update td_rooms set state = 'finished', phase = null, phase_ends_at = null where id = p_room;
  elsif v_room.owner_id = v_uid then
    update td_rooms set owner_id = v_next where id = p_room;
  end if;
end $$;

create or replace function td_send_room_message(p_room bigint, p_body text)
returns td_room_messages language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := td_uid();
  v_room td_rooms;
  v_msg td_room_messages;
  v_body text := trim(p_body);
begin
  if not exists (select 1 from td_room_members where room_id = p_room and user_id = v_uid) then
    raise exception 'not_member' using errcode = 'P0001';
  end if;
  select * into v_room from td_rooms where id = p_room;
  if v_room.state = 'finished' then raise exception 'room_finished' using errcode = 'P0001'; end if;
  if v_room.state = 'active' and v_room.phase = 'study' then raise exception 'chat_locked' using errcode = 'P0001'; end if;
  if v_body = '' or char_length(v_body) > 500 then raise exception 'invalid_message' using errcode = 'P0001'; end if;
  insert into td_room_messages (room_id, user_id, body, created_at) values (p_room, v_uid, v_body, td_now_ms())
  returning * into v_msg;
  return v_msg;
end $$;

create or replace function td_send_dm(p_receiver uuid, p_body text, p_image text)
returns td_dm_messages language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := td_uid();
  v_msg td_dm_messages;
  v_body text := nullif(trim(coalesce(p_body, '')), '');
begin
  if v_uid is null then raise exception 'unauthorized' using errcode = '28000'; end if;
  if p_receiver = v_uid then raise exception 'invalid_receiver' using errcode = 'P0001'; end if;
  if not exists (
    select 1 from td_friendships f
    where f.status = 'accepted'
      and ((f.requester_id = v_uid and f.addressee_id = p_receiver) or (f.requester_id = p_receiver and f.addressee_id = v_uid))
  ) then raise exception 'not_friends' using errcode = 'P0001'; end if;
  if td_is_busy(v_uid) then raise exception 'busy' using errcode = 'P0001'; end if;
  if v_body is null and p_image is null then raise exception 'empty_message' using errcode = 'P0001'; end if;
  if v_body is not null and char_length(v_body) > 2000 then raise exception 'too_long' using errcode = 'P0001'; end if;
  if p_image is not null and char_length(p_image) > 7000000 then raise exception 'image_too_large' using errcode = 'P0001'; end if;
  insert into td_dm_messages (sender_id, receiver_id, body, image_data, created_at)
  values (v_uid, p_receiver, v_body, p_image, td_now_ms())
  returning * into v_msg;
  return v_msg;
end $$;

-- ---------- صلاحيات الدوال ----------
revoke execute on function td_create_profile(text, text) from public, anon;
revoke execute on function td_find_user(text) from public, anon;
revoke execute on function td_create_room(text, double precision, double precision, int) from public, anon;
revoke execute on function td_join_room(text) from public, anon;
revoke execute on function td_sync_room(bigint) from public, anon;
revoke execute on function td_start_room(bigint) from public, anon;
revoke execute on function td_extend_room(bigint, int) from public, anon;
revoke execute on function td_end_room(bigint) from public, anon;
revoke execute on function td_leave_room(bigint) from public, anon;
revoke execute on function td_send_room_message(bigint, text) from public, anon;
revoke execute on function td_send_dm(uuid, text, text) from public, anon;
revoke execute on function td_is_room_member(bigint) from public, anon;
revoke execute on function td_is_busy(uuid) from public, anon;

grant execute on function td_create_profile(text, text) to authenticated;
grant execute on function td_find_user(text) to authenticated;
grant execute on function td_create_room(text, double precision, double precision, int) to authenticated;
grant execute on function td_join_room(text) to authenticated;
grant execute on function td_sync_room(bigint) to authenticated;
grant execute on function td_start_room(bigint) to authenticated;
grant execute on function td_extend_room(bigint, int) to authenticated;
grant execute on function td_end_room(bigint) to authenticated;
grant execute on function td_leave_room(bigint) to authenticated;
grant execute on function td_send_room_message(bigint, text) to authenticated;
grant execute on function td_send_dm(uuid, text, text) to authenticated;
grant execute on function td_is_room_member(bigint) to authenticated;
grant execute on function td_is_busy(uuid) to authenticated;

-- ---------- قائمة الجولات العامة (لكل المستخدمين) ----------
create or replace function td_list_rooms()
returns table (
  id bigint,
  code text,
  title text,
  owner_id uuid,
  owner_name text,
  study_minutes double precision,
  break_minutes double precision,
  rounds_total int,
  rounds_done int,
  state text,
  phase text,
  phase_ends_at bigint,
  members jsonb,
  created_at bigint
)
language sql security definer stable set search_path = public, pg_temp as $$
  select
    r.id, r.code, r.title, r.owner_id, coalesce(op.display_name, 'مستخدم'),
    r.study_minutes, r.break_minutes, r.rounds_total, r.rounds_done, r.state, r.phase, r.phase_ends_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', mp.display_name) order by m.joined_at)
      from td_room_members m join td_profiles mp on mp.id = m.user_id
      where m.room_id = r.id
    ), '[]'::jsonb),
    r.created_at
  from td_rooms r
  left join td_profiles op on op.id = r.owner_id
  where r.state in ('lobby', 'active')
  order by case when r.state = 'active' then 0 else 1 end, r.id desc
  limit 30;
$$;

revoke execute on function td_list_rooms() from public, anon;
grant execute on function td_list_rooms() to authenticated;
