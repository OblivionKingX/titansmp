-- ============================================================================
-- TitanNetwork — Supabase schema
-- Replaces the old Firebase Realtime Database + Firestore + Storage setup.
--
-- Run this whole file once in the Supabase SQL editor
-- (Dashboard -> SQL Editor -> New query -> paste -> Run).
-- It is safe to run again: every object is created only if it is missing.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------------

-- Short, sortable text ids (similar to Firebase push keys).
create or replace function public.new_key()
returns text
language sql
volatile
as $$
  select substr(to_hex((extract(epoch from clock_timestamp()) * 1000)::bigint), 1, 9)
       || substr(replace(gen_random_uuid()::text, '-', ''), 1, 11);
$$;

-- ---------------------------------------------------------------------------
-- 1. Accounts
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  username       text,
  email          text,
  bio            text not null default '',
  pfp_url        text,
  rank           text not null default 'member',
  ranks          text[] not null default '{}',
  nickname       text,
  message_count  integer not null default 0,
  path_role      text,
  onboarded      boolean not null default false,
  registered_at  timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  data           jsonb not null default '{}'::jsonb
);

-- Added later to existing databases; harmless when the column is already there.
alter table public.profiles add column if not exists onboarded boolean not null default false;

create unique index if not exists profiles_username_key on public.profiles (lower(username));
create index if not exists profiles_email_idx on public.profiles (lower(email));

-- Ranks keyed by e-mail (legacy Firebase node "ranks/<email with dots as _>").
create table if not exists public.ranks (
  email_key   text primary key,
  ranks       text[] not null default '{}',
  updated_at  timestamptz not null default now()
);

-- Roles assigned to an e-mail address (legacy Firestore collection "email_roles").
create table if not exists public.email_roles (
  email       text primary key,
  role        text,
  ranks       text[] not null default '{}',
  updated_at  timestamptz not null default now()
);

-- Nicknames keyed by e-mail (legacy node "nicknames/<email key>").
create table if not exists public.nicknames (
  email_key   text primary key,
  nickname    text,
  updated_at  timestamptz not null default now()
);

-- Staff / team members (legacy Firestore collection "team").
create table if not exists public.team (
  email       text primary key,
  username    text,
  role        text,
  pfp         text,
  ranks       text[] not null default '{}',
  updated_at  timestamptz not null default now(),
  data       jsonb not null default '{}'::jsonb
);

-- ---------------------------------------------------------------------------
-- 2. Game data
-- ---------------------------------------------------------------------------

create table if not exists public.player_data (
  ign         text primary key,
  gold        bigint not null default 0,
  points      bigint not null default 0,
  playtime    bigint not null default 0,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create table if not exists public.players (
  ign         text primary key,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create table if not exists public.point_transactions (
  id           text primary key default public.new_key(),
  player_name  text not null,
  amount       integer not null default 0,
  type         text,
  description  text,
  created_at   timestamptz not null default now()
);
create index if not exists point_transactions_player_idx
  on public.point_transactions (player_name, created_at desc);

create table if not exists public.leaderboard (
  stat        text not null,
  player      text not null,
  value       jsonb not null default '0'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (stat, player)
);

-- ---------------------------------------------------------------------------
-- 3. News
-- ---------------------------------------------------------------------------

create table if not exists public.news (
  id               text primary key default public.new_key(),
  title            text not null default '',
  content          text,
  description      text,
  preview          text,
  category         text not null default 'announcement',
  featured_image   text,
  published        boolean not null default true,
  author_uid       uuid,
  author_name      text,
  forum_thread_id  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  data             jsonb not null default '{}'::jsonb
);
create index if not exists news_created_idx on public.news (created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Forums
-- ---------------------------------------------------------------------------

create table if not exists public.forums (
  id           text primary key,
  name         text,
  description  text,
  icon         text,
  sort_order   integer not null default 0,
  data         jsonb not null default '{}'::jsonb
);

insert into public.forums (id, name, description, icon, sort_order) values
  ('news',               'News',               'Official announcements',        'fa-bullhorn',       0),
  ('general-chat',       'General Chat',       'Talk about anything',           'fa-comments',       1),
  ('off-topic',          'Off Topic',          'Everything else',               'fa-coffee',         2),
  ('server-discussion',  'Server Discussion',  'Talk about the server',         'fa-server',         3),
  ('support',            'Support',            'Get help',                      'fa-life-ring',      4),
  ('password-reset',     'Password Reset',     'Account recovery',              'fa-key',            5),
  ('suggestions',        'Suggestions',        'Ideas for the server',          'fa-lightbulb',      6),
  ('staff-apps',         'Staff Applications', 'Apply for staff',               'fa-user-tie',       7),
  ('bug-reports',        'Bug Reports',        'Report bugs',                   'fa-bug',            8)
on conflict (id) do nothing;

create table if not exists public.threads (
  id             text primary key default public.new_key(),
  forum_id       text not null,
  title          text not null default '',
  content        text,
  author_uid     uuid,
  author_name    text,
  status         text,
  views          integer not null default 0,
  pinned         boolean not null default false,
  locked         boolean not null default false,
  last_activity  timestamptz not null default now(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  data           jsonb not null default '{}'::jsonb
);
create index if not exists threads_forum_idx on public.threads (forum_id, last_activity desc);
create index if not exists threads_author_idx on public.threads (author_uid);

create table if not exists public.posts (
  id           text primary key default public.new_key(),
  forum_id     text,
  thread_id    text references public.threads (id) on delete cascade,
  content      text,
  author_uid   uuid,
  author_name  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  data         jsonb not null default '{}'::jsonb
);
create index if not exists posts_thread_idx on public.posts (thread_id, created_at);
create index if not exists posts_author_idx on public.posts (author_uid);

-- Community feed (old Firebase node "posts"), separate from thread replies.
create table if not exists public.feed_posts (
  id          text primary key default public.new_key(),
  uid         uuid,
  username    text,
  email       text,
  content     text,
  pfp         text,
  rank        text,
  ranks       text[] not null default '{}',
  bio         text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);
create index if not exists feed_posts_created_idx on public.feed_posts (created_at desc);

create table if not exists public.feed_replies (
  id          text primary key default public.new_key(),
  post_id     text references public.feed_posts (id) on delete cascade,
  uid         uuid,
  username    text,
  email       text,
  content     text,
  pfp         text,
  rank        text,
  ranks       text[] not null default '{}',
  bio         text,
  created_at  timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);
create index if not exists feed_replies_post_idx on public.feed_replies (post_id, created_at);

-- ---------------------------------------------------------------------------
-- 5. Presence
-- ---------------------------------------------------------------------------

create table if not exists public.presence (
  id          text not null,                 -- e-mail key (users) or guest id
  kind        text not null default 'user',  -- 'user' | 'staff' | 'guest'
  primary key (kind, id),
  uid         uuid,
  email       text,
  username    text,
  ranks       text[] not null default '{}',
  photo_url   text,
  online      boolean not null default true,
  last_seen   timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);
create index if not exists presence_kind_idx on public.presence (kind);

-- ---------------------------------------------------------------------------
-- 6. Reports, applications, shop, misc
-- ---------------------------------------------------------------------------

create table if not exists public.player_reports (
  id               text primary key default public.new_key(),
  reporter_uid     uuid,
  reporter_name    text,
  reported_player  text,
  reason           text,
  description      text,
  evidence         text,
  status           text not null default 'open',
  created_at       timestamptz not null default now(),
  data             jsonb not null default '{}'::jsonb
);

create table if not exists public.staff_applications (
  id          text primary key default public.new_key(),
  created_at  timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);

create table if not exists public.broadcasts (
  id          text primary key default public.new_key(),
  message     text,
  created_at  timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);

create table if not exists public.backups (
  id          text primary key,
  created_at  timestamptz not null default now(),
  data        jsonb not null default '{}'::jsonb
);

create table if not exists public.shop_items (
  id          text primary key,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

create table if not exists public.shop_transactions (
  id               text primary key default public.new_key(),
  buyer_ign        text,
  recipient_ign    text,
  item_id          text,
  gold_deducted    bigint not null default 0,
  points_deducted  bigint not null default 0,
  status           text,
  created_at       timestamptz not null default now(),
  data             jsonb not null default '{}'::jsonb
);

create table if not exists public.pending_purchases (
  id             text primary key default public.new_key(),
  ign            text,
  buyer_ign      text,
  item_id        text,
  commands       text[] not null default '{}',
  gold_deducted  bigint not null default 0,
  delivered      boolean not null default false,
  created_at     timestamptz not null default now()
);

create table if not exists public.app_config (
  key         text primary key,
  value       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- Fallback store for any path that has no dedicated table.
create table if not exists public.documents (
  path        text primary key,
  value       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 7. Access helpers (after the tables they read)
-- ---------------------------------------------------------------------------

-- Returns true when the caller has a staff rank.
create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and lower(coalesce(p.rank, 'member')) in
          ('owner', 'co-owner', 'coowner', 'admin', 'manager', 'mod', 'moderator',
           'staff', 'helper', 'developer', 'lead developer')
  )
  or exists (
    select 1
    from auth.users u
    join public.email_roles er on lower(er.email) = lower(u.email)
    where u.id = auth.uid()
      and lower(coalesce(er.role, '')) in
          ('owner', 'co-owner', 'coowner', 'admin', 'manager', 'mod', 'moderator',
           'staff', 'helper', 'developer', 'lead developer')
  );
$$;

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and lower(coalesce(p.rank, 'member')) in ('owner', 'co-owner', 'coowner')
  )
  or exists (
    select 1
    from auth.users u
    join public.email_roles er on lower(er.email) = lower(u.email)
    where u.id = auth.uid()
      and lower(coalesce(er.role, '')) in ('owner', 'co-owner', 'coowner')
  );
$$;

-- ---------------------------------------------------------------------------
-- 8. Profile bootstrapping
-- ---------------------------------------------------------------------------

-- Creates a profile row for every new auth user and applies e-mail based roles.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_username text;
  v_role     text := 'member';
  v_ranks    text[] := '{}';
  v_email    text := lower(coalesce(new.email, ''));
begin
  v_username := coalesce(
    nullif(new.raw_user_meta_data ->> 'display_name', ''),
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    nullif(new.raw_user_meta_data ->> 'name', ''),
    split_part(v_email, '@', 1)
  );

  -- e-mail based role, mirrors the old hardcoded owner/admin lists
  select coalesce(nullif(er.role, ''), 'member'), coalesce(er.ranks, '{}')
    into v_role, v_ranks
  from public.email_roles er
  where lower(er.email) = v_email
  limit 1;

  if v_role is null then v_role := 'member'; end if;
  if v_ranks is null then v_ranks := '{}'; end if;

      insert into public.profiles (id, username, email, rank, ranks, registered_at)
  values (new.id, v_username, v_email, v_role, v_ranks, coalesce(new.created_at, now()))
  on conflict (id) do update
    set username = coalesce(profiles.username, excluded.username),
        email    = coalesce(excluded.email, profiles.email);

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep updated_at fresh.
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- A normal user may edit their bio, pfp and path, but never their own rank.
create or replace function public.guard_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Service role and direct SQL (dashboard, migrations) bypass the guard.
  if auth.role() is null or auth.role() = 'service_role' then
    return new;
  end if;

  if (new.rank is distinct from old.rank) or (new.ranks is distinct from old.ranks) then
    if not public.is_staff() then
      raise exception 'permission denied: only staff can change ranks';
    end if;
  end if;

  if new.email is distinct from old.email and not public.is_staff() then
    raise exception 'permission denied: only staff can change the account email';
  end if;

  if new.message_count < old.message_count and not public.is_staff() then
    raise exception 'permission denied: the message count cannot go down';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_columns();

drop trigger if exists threads_touch on public.threads;
create trigger threads_touch before update on public.threads
  for each row execute function public.touch_updated_at();

drop trigger if exists posts_touch on public.posts;
create trigger posts_touch before update on public.posts
  for each row execute function public.touch_updated_at();

drop trigger if exists news_touch on public.news;
create trigger news_touch before update on public.news
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- 9. Atomic helpers
-- ---------------------------------------------------------------------------

-- Atomic counter for profile fields (used for message_count and similar).
create or replace function public.increment_profile_counter(
  p_uid    uuid,
  p_field  text,
  p_delta  integer default 1
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_value integer;
begin
  if p_field not in ('message_count') then
    raise exception 'field % cannot be incremented', p_field;
  end if;

  if auth.uid() is null or (auth.uid() <> p_uid and not public.is_staff()) then
    raise exception 'permission denied';
  end if;

  execute format(
    'update public.profiles set %I = coalesce(%I, 0) + $1 where id = $2 returning %I',
    p_field, p_field, p_field
  ) into v_value using p_delta, p_uid;

  return coalesce(v_value, 0);
end;
$$;

-- Atomic balance change on player_data. Service role only (RLS bypassed).
create or replace function public.add_player_balance(
  p_ign     text,
  p_column  text,
  p_delta   bigint
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_value bigint;
begin
  if p_column not in ('gold', 'points', 'playtime') then
    raise exception 'column % cannot be changed', p_column;
  end if;

  execute format(
    'insert into public.player_data (ign, %1$I) values ($1, $2)
     on conflict (ign) do update set %1$I = player_data.%1$I + $2
     returning %1$I',
    p_column
  ) into v_value using p_ign, p_delta;

  return coalesce(v_value, 0);
end;
$$;

-- These helpers must never be callable from a browser session.
-- PUBLIC must be revoked too: every new function is callable by PUBLIC by default.
revoke execute on function public.add_player_balance(text, text, bigint) from public, anon, authenticated;
revoke execute on function public.increment_profile_counter(uuid, text, integer) from public, anon;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.increment_profile_counter(uuid, text, integer) to authenticated;
grant execute on function public.add_player_balance(text, text, bigint) to service_role;

-- Role administration used by the admin pages (replaces the old Cloud Functions).
create or replace function public.role_admin(
  p_action  text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid       uuid := auth.uid();
  v_role      text;
  v_target    uuid;
  v_new_role  text;
  v_email     text;
  v_has_owner boolean;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  select lower(coalesce(rank, 'member')) into v_role
  from public.profiles where id = v_uid;

  if p_action = 'getUserRole' then
    v_target := coalesce(nullif(p_payload ->> 'uid', '')::uuid, v_uid);

    select lower(coalesce(rank, 'member')) into v_role
    from public.profiles where id = v_target;

    select exists (select 1 from public.profiles where lower(rank) = 'owner')
      into v_has_owner;

    return jsonb_build_object(
      'role', coalesce(v_role, 'user'),
      'hasOwner', v_has_owner
    );
  end if;

  if coalesce(v_role, 'member') not in ('owner', 'co-owner', 'coowner', 'admin') then
    raise exception 'permission denied: staff only';
  end if;

  if p_action = 'setUserRole' then
    v_target   := (p_payload ->> 'targetUid')::uuid;
    v_new_role := lower(p_payload ->> 'newRole');

    if v_new_role not in ('owner', 'co-owner', 'admin', 'staff', 'user', 'member') then
      raise exception 'invalid role %', v_new_role;
    end if;

    -- Only an owner may hand out owner / co-owner.
    if v_new_role in ('owner', 'co-owner', 'coowner') and v_role not in ('owner', 'co-owner', 'coowner') then
      raise exception 'permission denied: only an owner can assign %', v_new_role;
    end if;

    select email into v_email from public.profiles where id = v_target;

    update public.profiles
       set rank = v_new_role, updated_at = now()
     where id = v_target;

    if v_email is not null then
      insert into public.email_roles (email, role, updated_at)
      values (lower(v_email), v_new_role, now())
      on conflict (email) do update set role = excluded.role, updated_at = now();
    end if;

    return jsonb_build_object('success', true, 'message', 'Role updated to ' || v_new_role);
  end if;

  if p_action = 'listUsers' then
    return jsonb_build_object(
      'users',
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'uid', p.id,
          'email', p.email,
          'role', p.rank,
          'ranks', to_jsonb(p.ranks),
          'updatedAt', p.updated_at
        ) order by p.updated_at desc)
        from public.profiles p
      ), '[]'::jsonb)
    );
  end if;

  raise exception 'unknown action %', p_action;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Row level security
-- ---------------------------------------------------------------------------

alter table public.profiles            enable row level security;
alter table public.ranks               enable row level security;
alter table public.email_roles         enable row level security;
alter table public.nicknames           enable row level security;
alter table public.team                enable row level security;
alter table public.player_data         enable row level security;
alter table public.players             enable row level security;
alter table public.point_transactions  enable row level security;
alter table public.leaderboard         enable row level security;
alter table public.news                enable row level security;
alter table public.forums              enable row level security;
alter table public.threads             enable row level security;
alter table public.posts               enable row level security;
alter table public.feed_posts          enable row level security;
alter table public.feed_replies        enable row level security;
alter table public.presence            enable row level security;
alter table public.player_reports      enable row level security;
alter table public.staff_applications  enable row level security;
alter table public.broadcasts          enable row level security;
alter table public.backups             enable row level security;
alter table public.shop_items          enable row level security;
alter table public.shop_transactions   enable row level security;
alter table public.pending_purchases   enable row level security;
alter table public.app_config          enable row level security;
alter table public.documents           enable row level security;

-- profiles ------------------------------------------------------------------
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select using (true);

drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists profiles_staff_write on public.profiles;
create policy profiles_staff_write on public.profiles for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- ranks / email_roles / nicknames / team -------------------------------------
drop policy if exists ranks_read on public.ranks;
create policy ranks_read on public.ranks for select using (true);
drop policy if exists ranks_staff_write on public.ranks;
create policy ranks_staff_write on public.ranks for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists email_roles_read on public.email_roles;
create policy email_roles_read on public.email_roles for select using (true);
drop policy if exists email_roles_staff_write on public.email_roles;
create policy email_roles_staff_write on public.email_roles for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists nicknames_read on public.nicknames;
create policy nicknames_read on public.nicknames for select using (true);
drop policy if exists nicknames_write on public.nicknames;
create policy nicknames_write on public.nicknames for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists team_read on public.team;
create policy team_read on public.team for select using (true);
drop policy if exists team_staff_write on public.team;
create policy team_staff_write on public.team for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- player data ---------------------------------------------------------------
-- Balances are written only by the rcon bridge and the shop function (service role).
drop policy if exists player_data_read on public.player_data;
create policy player_data_read on public.player_data for select using (true);
drop policy if exists player_data_staff_write on public.player_data;

drop policy if exists players_read on public.players;
create policy players_read on public.players for select using (true);

drop policy if exists point_transactions_read on public.point_transactions;
create policy point_transactions_read on public.point_transactions for select using (true);
drop policy if exists point_transactions_staff_write on public.point_transactions;
create policy point_transactions_staff_write on public.point_transactions for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists leaderboard_read on public.leaderboard;
create policy leaderboard_read on public.leaderboard for select using (true);

-- news ----------------------------------------------------------------------
drop policy if exists news_read on public.news;
create policy news_read on public.news for select using (true);
drop policy if exists news_staff_write on public.news;
create policy news_staff_write on public.news for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- forums --------------------------------------------------------------------
drop policy if exists forums_read on public.forums;
create policy forums_read on public.forums for select using (true);
drop policy if exists forums_staff_write on public.forums;
create policy forums_staff_write on public.forums for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- threads / posts -----------------------------------------------------------
-- Only the author or staff can change a thread row. A reply is a row in
-- public.posts, and the site reads the newest reply for "last active", so a
-- reply from another player never needs an UPDATE on this row.
drop policy if exists threads_read on public.threads;
create policy threads_read on public.threads for select using (true);
drop policy if exists threads_insert on public.threads;
create policy threads_insert on public.threads for insert to authenticated
  with check (true);
drop policy if exists threads_update_own on public.threads;
create policy threads_update_own on public.threads for update to authenticated
  using (author_uid = auth.uid() or public.is_staff())
  with check (author_uid = auth.uid() or public.is_staff());
drop policy if exists threads_delete on public.threads;
create policy threads_delete on public.threads for delete to authenticated
  using (author_uid = auth.uid() or public.is_staff());

drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts for select using (true);
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated
  with check (true);
drop policy if exists posts_update on public.posts;
create policy posts_update on public.posts for update to authenticated
  using (author_uid = auth.uid() or public.is_staff())
  with check (author_uid = auth.uid() or public.is_staff());
drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete to authenticated
  using (author_uid = auth.uid() or public.is_staff());

drop policy if exists feed_posts_read on public.feed_posts;
create policy feed_posts_read on public.feed_posts for select using (true);
drop policy if exists feed_posts_insert on public.feed_posts;
create policy feed_posts_insert on public.feed_posts for insert to authenticated
  with check (true);
drop policy if exists feed_posts_update on public.feed_posts;
create policy feed_posts_update on public.feed_posts for update to authenticated
  using (uid = auth.uid() or public.is_staff())
  with check (uid = auth.uid() or public.is_staff());
drop policy if exists feed_posts_delete on public.feed_posts;
create policy feed_posts_delete on public.feed_posts for delete to authenticated
  using (uid = auth.uid() or public.is_staff());

drop policy if exists feed_replies_read on public.feed_replies;
create policy feed_replies_read on public.feed_replies for select using (true);
drop policy if exists feed_replies_insert on public.feed_replies;
create policy feed_replies_insert on public.feed_replies for insert to authenticated
  with check (true);
drop policy if exists feed_replies_delete on public.feed_replies;
create policy feed_replies_delete on public.feed_replies for delete to authenticated
  using (uid = auth.uid() or public.is_staff());

-- presence ------------------------------------------------------------------
drop policy if exists presence_read on public.presence;
create policy presence_read on public.presence for select using (true);
drop policy if exists presence_insert on public.presence;
create policy presence_insert on public.presence for insert to authenticated
  with check (uid = auth.uid());
drop policy if exists presence_update on public.presence;
create policy presence_update on public.presence for update to authenticated
  using (uid = auth.uid()) with check (uid = auth.uid());
drop policy if exists presence_delete on public.presence;
create policy presence_delete on public.presence for delete to authenticated
  using (uid = auth.uid());
drop policy if exists presence_anon_guest on public.presence;
create policy presence_anon_guest on public.presence for all to anon
  using (kind = 'guest') with check (kind = 'guest');

drop policy if exists presence_guest_delete on public.presence;
create policy presence_guest_delete on public.presence for delete to anon
  using (kind = 'guest');

-- reports / applications ----------------------------------------------------
drop policy if exists reports_insert on public.player_reports;
create policy reports_insert on public.player_reports for insert to authenticated
  with check (true);
drop policy if exists reports_read_staff on public.player_reports;
create policy reports_read_staff on public.player_reports for select to authenticated
  using (reporter_uid = auth.uid() or public.is_staff());

-- Anyone may apply, logged in or not (the old database rules allowed this).
drop policy if exists applications_insert on public.staff_applications;
create policy applications_insert on public.staff_applications for insert to authenticated
  with check (true);
drop policy if exists applications_insert_anon on public.staff_applications;
create policy applications_insert_anon on public.staff_applications for insert to anon
  with check (true);
drop policy if exists applications_read_staff on public.staff_applications;
create policy applications_read_staff on public.staff_applications for select to authenticated
  using (public.is_staff());

-- misc ----------------------------------------------------------------------
drop policy if exists broadcasts_read on public.broadcasts;
create policy broadcasts_read on public.broadcasts for select using (true);
drop policy if exists broadcasts_staff_write on public.broadcasts;
create policy broadcasts_staff_write on public.broadcasts for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists backups_staff on public.backups;
create policy backups_staff on public.backups for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists shop_items_read on public.shop_items;
create policy shop_items_read on public.shop_items for select using (true);
drop policy if exists shop_items_staff_write on public.shop_items;
create policy shop_items_staff_write on public.shop_items for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists shop_transactions_staff on public.shop_transactions;
create policy shop_transactions_staff on public.shop_transactions for select to authenticated
  using (public.is_staff());

drop policy if exists pending_purchases_staff on public.pending_purchases;
create policy pending_purchases_staff on public.pending_purchases for select to authenticated
  using (public.is_staff());

drop policy if exists app_config_read on public.app_config;
create policy app_config_read on public.app_config for select using (true);
drop policy if exists app_config_staff_write on public.app_config;
create policy app_config_staff_write on public.app_config for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists documents_read on public.documents;
create policy documents_read on public.documents for select using (true);

-- Staff can write any fallback node (bans, backups of odd nodes, ...).
drop policy if exists documents_write on public.documents;
drop policy if exists documents_staff_write on public.documents;
create policy documents_staff_write on public.documents for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- Feed reactions and notifications are written by normal signed-in users.
drop policy if exists documents_user_insert on public.documents;
create policy documents_user_insert on public.documents for insert to authenticated
  with check (path like 'reactions/%' or path like 'notifications/%');

drop policy if exists documents_user_update on public.documents;
create policy documents_user_update on public.documents for update to authenticated
  using (path like 'reactions/%' or path like 'notifications/%')
  with check (path like 'reactions/%' or path like 'notifications/%');

drop policy if exists documents_user_delete on public.documents;
create policy documents_user_delete on public.documents for delete to authenticated
  using (path like 'reactions/%');

-- ---------------------------------------------------------------------------
-- 11. Realtime
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'news', 'threads', 'posts', 'feed_posts', 'feed_replies',
    'player_data', 'leaderboard', 'presence', 'point_transactions', 'shop_items',
    'app_config', 'documents', 'ranks', 'nicknames', 'team', 'email_roles',
    'broadcasts'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;
      when undefined_object then null;
    end;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. Storage: profile pictures
-- ---------------------------------------------------------------------------
-- The storage schema is owned by another role, so every statement is guarded.
-- If one is skipped, create the bucket and its policies in Dashboard -> Storage.

do $$
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', true, 5242880,
          array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
  on conflict (id) do update set public = true;
exception when insufficient_privilege then
  raise notice 'Skip bucket insert: no permission on storage.buckets. Create the public bucket "avatars" in the dashboard.';
end $$;

do $$
begin
  execute 'drop policy if exists "avatars public read" on storage.objects';
  execute 'create policy "avatars public read" on storage.objects for select using (bucket_id = ''avatars'')';
  execute 'drop policy if exists "avatars authenticated upload" on storage.objects';
  execute 'create policy "avatars authenticated upload" on storage.objects for insert to authenticated with check (bucket_id = ''avatars'')';
  execute 'drop policy if exists "avatars authenticated update" on storage.objects';
  execute 'create policy "avatars authenticated update" on storage.objects for update to authenticated using (bucket_id = ''avatars'')';
exception when insufficient_privilege then
  raise notice 'Skip storage policies: no permission on storage.objects. Add them in Dashboard -> Storage -> Policies.';
end $$;

-- ---------------------------------------------------------------------------
-- 13. Seed: e-mail based owners / admins (same lists as the old config)
-- ---------------------------------------------------------------------------
-- The role helper is safe to expose: it checks auth.uid() itself.
revoke execute on function public.role_admin(text, jsonb) from public, anon;
grant execute on function public.role_admin(text, jsonb) to authenticated;

insert into public.email_roles (email, role) values
  ('oblivionkingx228@gmail.com', 'owner'),
  ('lowiekstaessen@gmail.com',   'owner'),
  ('tadejmuhic8@gmail.com',      'co-owner')
on conflict (email) do update set role = excluded.role;

-- Give existing accounts their e-mail based rank.
update public.profiles p
   set rank = er.role
  from public.email_roles er
 where lower(p.email) = lower(er.email)
   and p.rank is distinct from er.role;
