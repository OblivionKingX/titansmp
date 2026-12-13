-- ============================================================================
-- VireonNetwork — Supabase schema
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
  ('bug-reports',        'Bug Reports',        'Report bugs',                   'fa-bug',             8),
  ('moderate',           'Moderate',           'Punishment cases and proof',    'fa-gavel',          9)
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

-- One row per mute or ban. The proof picture is required.
create table if not exists public.punishments (
  id               text primary key default public.new_key(),
  player_name      text not null,
  player_uid       uuid,
  player_rank      text,
  type             text not null check (type in ('mute', 'ban')),
  reason           text not null,
  proof_url        text not null,
  proof_note       text,
  duration_minutes integer,
  permanent        boolean not null default false,
  expires_at       timestamptz,
  status           text not null default 'active',   -- active | lifted
  issued_by        uuid,
  issued_by_name   text,
  issued_by_rank   text,
  lifted_by        uuid,
  lifted_at        timestamptz,
  created_at       timestamptz not null default now(),
  data             jsonb not null default '{}'::jsonb
);
create index if not exists punishments_player_idx on public.punishments (lower(player_name));
create index if not exists punishments_status_idx on public.punishments (status, created_at desc);

-- One appeal per punishment at a time.
create table if not exists public.punishment_appeals (
  id               text primary key default public.new_key(),
  punishment_id    text not null references public.punishments (id) on delete cascade,
  ign              text not null,
  contact          text,
  reason           text not null,
  status           text not null default 'open',      -- open | accepted | rejected
  decision_note    text,
  reviewed_by      uuid,
  reviewed_by_name text,
  reviewed_at      timestamptz,
  created_at       timestamptz not null default now(),
  data             jsonb not null default '{}'::jsonb
);
create index if not exists punishment_appeals_case_idx
  on public.punishment_appeals (punishment_id, status);
create index if not exists punishment_appeals_status_idx
  on public.punishment_appeals (status, created_at desc);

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

-- True when a thread lives in the staff-only "Moderate" forum.
create or replace function public.is_staff_thread(p_thread text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.threads t
    where t.id = p_thread and t.forum_id = 'moderate'
  );
$$;

-- Rank order. A bigger number means a higher rank.
-- A moderator (50) is above a helper (20), and every staff rank is above a player (0).
create or replace function public.rank_level(p_rank text)
returns integer
language sql
immutable
as $$
  select case lower(replace(coalesce(p_rank, ''), '_', ' '))
    when 'owner'          then 100
    when 'co-owner'       then 90
    when 'coowner'        then 90
    when 'admin'          then 80
    when 'manager'        then 60
    when 'moderator'      then 50
    when 'mod'            then 50
    when 'lead developer' then 45
    when 'developer'      then 40
    when 'staff'          then 30
    when 'helper'         then 20
    when 'builder'        then 20
    when 'banned'         then -10
    else 0
  end;
$$;

-- The caller's own rank. The profile row wins; the e-mail role is the fallback.
create or replace function public.my_rank()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select lower(coalesce(p.rank, '')) from public.profiles p where p.id = auth.uid()),
    (select lower(coalesce(er.role, ''))
       from auth.users u
       join public.email_roles er on lower(er.email) = lower(u.email)
      where u.id = auth.uid()
      limit 1),
    'member'
  );
$$;

create or replace function public.my_rank_level()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select public.rank_level(public.my_rank());
$$;

-- True when the caller may change other players' ranks.
create or replace function public.can_change_ranks()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.my_rank_level() >= 80;
$$;

-- True when the caller may edit this profile row.
-- Owners, co-owners and admins only, and only for a lower rank.
create or replace function public.can_manage_profile(p_target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_target is not null
     and p_target <> auth.uid()
     and public.my_rank_level() >= 80
     and public.rank_level(coalesce((select p.rank from public.profiles p where p.id = p_target), 'member'))
         < public.my_rank_level();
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
-- Only an owner, a co-owner or an admin may change another player's rank, and
-- only for a player who has a lower rank than the caller.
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
  v_uid        uuid := auth.uid();
  v_role       text;
  v_actor      integer;
  v_target     uuid;
  v_new_role   text;
  v_new_ranks  text[];
  v_target_lvl integer;
  v_email      text;
  v_has_owner  boolean;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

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

  if p_action = 'listUsers' then
    -- A staff member needs the user list. It holds no secrets beyond profiles.
    if not public.is_staff() then
      raise exception 'permission denied: staff only';
    end if;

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

  v_role  := public.my_rank();
  v_actor := public.rank_level(v_role);

  if v_actor < 80 then
    raise exception 'permission denied: only an owner, a co-owner or an admin can change ranks';
  end if;

  if p_action = 'setUserRole' then
    v_target := nullif(p_payload ->> 'targetUid', '')::uuid;
    if v_target is null then
      raise exception 'targetUid is required';
    end if;
    if v_target = v_uid then
      raise exception 'You cannot change your own rank';
    end if;

    select public.rank_level(coalesce(p.rank, 'member')) into v_target_lvl
      from public.profiles p where p.id = v_target;
    if v_target_lvl is null then
      raise exception 'That user has no profile';
    end if;
    if v_target_lvl >= v_actor then
      raise exception 'You cannot change a player with the same or a higher rank';
    end if;

    if p_payload ? 'newRole' then
      v_new_role := lower(p_payload ->> 'newRole');

      if v_new_role not in (
        'owner', 'co-owner', 'coowner', 'admin', 'manager', 'moderator', 'mod',
        'lead developer', 'developer', 'staff', 'helper', 'builder', 'banned',
        'user', 'member', 'player'
      ) then
        raise exception 'invalid role %', v_new_role;
      end if;

      -- Never give away a rank that is equal to or above your own.
      if v_actor < 100 and public.rank_level(v_new_role) >= v_actor then
        raise exception 'You cannot give a rank that is equal to or higher than your own';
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

    if p_payload ? 'ranks' then
      select coalesce(array_agg(value), '{}'::text[]) into v_new_ranks
        from jsonb_array_elements_text(p_payload -> 'ranks') as value;

      if v_new_ranks && array['owner', 'co-owner', 'coowner', 'admin'] then
        raise exception 'Set owner, co-owner and admin with the role buttons, not the rank tags';
      end if;

      update public.profiles
         set ranks = v_new_ranks, updated_at = now()
       where id = v_target;

      return jsonb_build_object('success', true, 'message', 'Ranks updated');
    end if;

    raise exception 'nothing to change';
  end if;

  raise exception 'unknown action %', p_action;
end;
$$;

-- A second wall behind role_admin. Nothing may write a role that is above the
-- writer's own rank, even when it calls the tables directly.
create or replace function public.guard_rank_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor integer;
  v_old   text;
  v_new   text;
begin
  -- The server (service role) and the SQL editor have no signed-in user.
  if auth.uid() is null then
    return new;
  end if;

  v_actor := public.my_rank_level();
  if v_actor >= 100 then
    return new;
  end if;

  if tg_table_name = 'profiles' then
    v_new := lower(coalesce(new.rank, 'member'));
    if tg_op = 'UPDATE' then v_old := lower(coalesce(old.rank, 'member')); end if;
  else
    v_new := lower(coalesce(new.role, ''));
    if tg_op = 'UPDATE' then v_old := lower(coalesce(old.role, '')); end if;
  end if;

  if v_old is not null and v_new = v_old then
    return new;
  end if;

  if v_actor < 80 then
    raise exception 'Only an owner, a co-owner or an admin can change a rank';
  end if;

  if public.rank_level(v_new) >= v_actor then
    raise exception 'You cannot give a rank that is equal to or higher than your own';
  end if;

  if v_old is not null and public.rank_level(v_old) >= v_actor then
    raise exception 'You cannot change a player with the same or a higher rank';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_guard_rank on public.profiles;
create trigger profiles_guard_rank
  before update of rank on public.profiles
  for each row execute function public.guard_rank_change();

drop trigger if exists email_roles_guard_rank on public.email_roles;
create trigger email_roles_guard_rank
  before insert or update of role on public.email_roles
  for each row execute function public.guard_rank_change();

drop trigger if exists team_guard_rank on public.team;
create trigger team_guard_rank
  before insert or update of role on public.team
  for each row execute function public.guard_rank_change();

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
alter table public.punishments         enable row level security;
alter table public.punishment_appeals  enable row level security;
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
create policy profiles_staff_write on public.profiles for update to authenticated
  using (public.can_manage_profile(id)) with check (public.can_manage_profile(id));

-- ranks / email_roles / nicknames / team -------------------------------------
drop policy if exists ranks_read on public.ranks;
create policy ranks_read on public.ranks for select using (true);
drop policy if exists ranks_staff_write on public.ranks;
create policy ranks_staff_write on public.ranks for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists email_roles_read on public.email_roles;
create policy email_roles_read on public.email_roles for select using (true);
-- An e-mail role is a rank. Only the three top ranks may write one.
drop policy if exists email_roles_staff_write on public.email_roles;
create policy email_roles_staff_write on public.email_roles for all to authenticated
  using (public.can_change_ranks()) with check (public.can_change_ranks());

drop policy if exists nicknames_read on public.nicknames;
create policy nicknames_read on public.nicknames for select using (true);
drop policy if exists nicknames_write on public.nicknames;
create policy nicknames_write on public.nicknames for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

drop policy if exists team_read on public.team;
create policy team_read on public.team for select using (true);
-- The team card shows a role, so it follows the same rule as the rank itself.
drop policy if exists team_staff_write on public.team;
create policy team_staff_write on public.team for all to authenticated
  using (public.can_change_ranks()) with check (public.can_change_ranks());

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
create policy forums_read on public.forums for select using (
  id <> 'moderate' or public.is_staff());
drop policy if exists forums_staff_write on public.forums;
create policy forums_staff_write on public.forums for all to authenticated
  using (public.is_staff()) with check (public.is_staff());

-- threads / posts -----------------------------------------------------------
-- Only the author or staff can change a thread row. A reply is a row in
-- public.posts, and the site reads the newest reply for "last active", so a
-- reply from another player never needs an UPDATE on this row.
drop policy if exists threads_read on public.threads;
create policy threads_read on public.threads for select using (
  forum_id <> 'moderate' or public.is_staff());
-- Only a moderator or a higher rank opens a case thread.
drop policy if exists threads_insert on public.threads;
create policy threads_insert on public.threads for insert to authenticated
  with check (forum_id <> 'moderate' or public.my_rank_level() >= 50);
drop policy if exists threads_update_own on public.threads;
create policy threads_update_own on public.threads for update to authenticated
  using ((author_uid = auth.uid() or public.is_staff())
         and (forum_id <> 'moderate' or public.my_rank_level() >= 50))
  with check ((author_uid = auth.uid() or public.is_staff())
         and (forum_id <> 'moderate' or public.my_rank_level() >= 50));
drop policy if exists threads_delete on public.threads;
create policy threads_delete on public.threads for delete to authenticated
  using (author_uid = auth.uid() or public.is_staff());

drop policy if exists posts_read on public.posts;
create policy posts_read on public.posts for select using (
  public.is_staff() or not public.is_staff_thread(thread_id));
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated
  with check (public.is_staff() or not public.is_staff_thread(thread_id));
drop policy if exists posts_update on public.posts;
create policy posts_update on public.posts for update to authenticated
  using ((author_uid = auth.uid() or public.is_staff())
         and (public.is_staff() or not public.is_staff_thread(thread_id)))
  with check ((author_uid = auth.uid() or public.is_staff())
         and (public.is_staff() or not public.is_staff_thread(thread_id)));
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

-- punishments / appeals -----------------------------------------------------
-- Staff read them. Every write goes through punish_admin or
-- submit_punishment_appeal, so the proof and the rank rules cannot be skipped.
drop policy if exists punishments_read_staff on public.punishments;
create policy punishments_read_staff on public.punishments for select to authenticated
  using (public.is_staff());

drop policy if exists punishment_appeals_read_staff on public.punishment_appeals;
create policy punishment_appeals_read_staff on public.punishment_appeals for select to authenticated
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

-- ---------------------------------------------------------------------------
-- 14. Mutes, bans and appeals
-- ---------------------------------------------------------------------------

-- Staff name for the case file. Falls back to the e-mail, then to "Staff".
create or replace function public.my_staff_name()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select nullif(trim(p.username), '') from public.profiles p where p.id = auth.uid()),
    (select p.email from public.profiles p where p.id = auth.uid()),
    'Staff'
  );
$$;

-- One entry point for staff punishment work.
--   issue  { player, type, reason, proofUrl, proofNote, permanent, durationMinutes }
--   lift   { id }
--   decide { appealId, decision: accepted | rejected, note }
create or replace function public.punish_admin(
  p_action  text,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid        uuid := auth.uid();
  v_actor_role text;
  v_actor      integer;
  v_name       text;
  v_type       text;
  v_reason     text;
  v_proof      text;
  v_note       text;
  v_permanent  boolean;
  v_minutes    integer;
  v_case       text;
  v_target     uuid;
  v_target_lvl integer;
  v_case_id    text;
  v_thread_id  text;
  v_punish     public.punishments%rowtype;
  v_appeal     public.punishment_appeals%rowtype;
  v_decision   text;
begin
  if v_uid is null then
    raise exception 'unauthenticated';
  end if;

  v_actor_role := public.my_rank();
  v_actor      := public.rank_level(v_actor_role);

  if v_actor < 50 then
    raise exception 'Only a moderator, an admin, a co-owner or an owner can punish a player';
  end if;

  if p_action = 'issue' then
    v_name      := trim(coalesce(p_payload ->> 'player', ''));
    v_type      := lower(coalesce(p_payload ->> 'type', ''));
    v_reason    := trim(coalesce(p_payload ->> 'reason', ''));
    v_proof     := trim(coalesce(p_payload ->> 'proofUrl', ''));
    v_note      := trim(coalesce(p_payload ->> 'proofNote', ''));
    v_permanent := coalesce((p_payload ->> 'permanent')::boolean, false);
    v_minutes   := nullif(trim(coalesce(p_payload ->> 'durationMinutes', '')), '')::integer;

    if length(v_name) < 2 then
      raise exception 'Enter the player name';
    end if;
    if v_type not in ('mute', 'ban') then
      raise exception 'Choose mute or ban';
    end if;
    if length(v_reason) < 3 then
      raise exception 'Enter the rule that the player broke';
    end if;
    if v_proof = '' then
      raise exception 'Upload the proof picture first';
    end if;
    if length(v_note) < 10 then
      raise exception 'Write at least 10 characters that describe the proof';
    end if;
    if not v_permanent and (v_minutes is null or v_minutes < 1 or v_minutes > 525600) then
      raise exception 'Choose a time between 1 minute and 1 year, or pick permanent';
    end if;

    select p.id, public.rank_level(coalesce(p.rank, 'member'))
      into v_target, v_target_lvl
      from public.profiles p
     where lower(p.username) = lower(v_name)
     order by p.updated_at desc nulls last
     limit 1;

    if v_target = v_uid then
      raise exception 'You cannot punish yourself';
    end if;
    if v_target_lvl is not null and v_target_lvl >= v_actor then
      raise exception 'You cannot punish a player with the same or a higher rank';
    end if;

    insert into public.punishments (
      player_name, player_uid, player_rank, type, reason, proof_url, proof_note,
      duration_minutes, permanent, expires_at, status,
      issued_by, issued_by_name, issued_by_rank
    ) values (
      v_name, v_target,
      (select rank from public.profiles where id = v_target),
      v_type, v_reason, v_proof, v_note,
      case when v_permanent then null else v_minutes end,
      v_permanent,
      case when v_permanent then null else now() + make_interval(mins => v_minutes) end,
      'active',
      v_uid, public.my_staff_name(), v_actor_role
    )
    returning id into v_case_id;

    -- The case and its proof thread are one save. If the thread fails, the
    -- whole call rolls back, so a case never exists without its evidence post.
    insert into public.threads (
      forum_id, title, content, author_uid, author_name, status
    ) values (
      'moderate',
      left(format('[%s] %s - case %s',
        case when v_type = 'ban' then 'Ban' else 'Mute' end,
        v_name, v_case_id), 140),
      format(E'[b]Case:[/b] %s\n[b]Action:[/b] %s - %s\n[b]Player:[/b] %s\n[b]Rule:[/b] %s\n[b]Proof note:[/b] %s\n[b]Staff:[/b] %s\n\n[IMG]%s[/IMG]',
        v_case_id,
        case when v_type = 'ban' then 'Ban' else 'Mute' end,
        case
          when v_permanent then 'Permanent'
          when v_minutes = 1 then '1 minute'
          when v_minutes < 60 then v_minutes || ' minutes'
          when v_minutes < 1440 and round(v_minutes / 60.0) = 1 then '1 hour'
          when v_minutes < 1440 then round(v_minutes / 60.0) || ' hours'
          when round(v_minutes / 1440.0) = 1 then '1 day'
          else round(v_minutes / 1440.0) || ' days'
        end,
        v_name, v_reason, v_note, public.my_staff_name(), v_proof
      ),
      v_uid, public.my_staff_name(), 'open'
    )
    returning id into v_thread_id;

    return jsonb_build_object(
      'success', true, 'id', v_case_id, 'caseId', v_case_id, 'threadId', v_thread_id
    );
  end if;

  if p_action = 'lift' then
    v_case := trim(coalesce(p_payload ->> 'id', ''));

    select * into v_punish from public.punishments where id = v_case;
    if not found then
      raise exception 'Case not found';
    end if;
    if v_punish.status <> 'active' then
      raise exception 'This case is already closed';
    end if;
    if not (
      v_punish.issued_by = v_uid
      or v_actor >= 80
      or v_actor > public.rank_level(v_punish.issued_by_rank)
    ) then
      raise exception 'You cannot lift this punishment';
    end if;

    update public.punishments
       set status = 'lifted', lifted_by = v_uid, lifted_at = now()
     where id = v_case;

    return jsonb_build_object('success', true);
  end if;

  if p_action = 'decide' then
    v_case     := trim(coalesce(p_payload ->> 'appealId', ''));
    v_decision := lower(coalesce(p_payload ->> 'decision', ''));

    if v_decision not in ('accepted', 'rejected') then
      raise exception 'Choose accept or reject';
    end if;

    select * into v_appeal from public.punishment_appeals where id = v_case;
    if not found then
      raise exception 'Appeal not found';
    end if;
    if v_appeal.status <> 'open' then
      raise exception 'This appeal is already decided';
    end if;

    select * into v_punish from public.punishments where id = v_appeal.punishment_id;
    if not found then
      raise exception 'Case not found';
    end if;
    if not (
      v_punish.issued_by = v_uid
      or v_actor >= 80
      or v_actor > public.rank_level(v_punish.issued_by_rank)
    ) then
      raise exception 'You cannot decide this appeal';
    end if;

    update public.punishment_appeals
       set status = v_decision,
           decision_note = nullif(trim(coalesce(p_payload ->> 'note', '')), ''),
           reviewed_by = v_uid,
           reviewed_by_name = public.my_staff_name(),
           reviewed_at = now()
     where id = v_case;

    if v_decision = 'accepted' then
      update public.punishments
         set status = 'lifted', lifted_by = v_uid, lifted_at = now()
       where id = v_appeal.punishment_id and status = 'active';
    end if;

    return jsonb_build_object('success', true, 'status', v_decision);
  end if;

  raise exception 'unknown action %', p_action;
end;
$$;

-- A punished player files this. It works without a login, because a banned
-- player may not be able to sign in. The case number and the player name must
-- both match the saved case.
create or replace function public.submit_punishment_appeal(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_case    text := trim(coalesce(p_payload ->> 'caseId', ''));
  v_ign     text := trim(coalesce(p_payload ->> 'ign', ''));
  v_contact text := trim(coalesce(p_payload ->> 'contact', ''));
  v_reason  text := trim(coalesce(p_payload ->> 'message', ''));
  v_punish  public.punishments%rowtype;
  v_id      text;
begin
  if v_case = '' or v_ign = '' then
    raise exception 'Enter your case number and your player name';
  end if;
  if length(v_reason) < 20 then
    raise exception 'Write at least 20 characters about what happened';
  end if;

  select * into v_punish from public.punishments where id = v_case;
  if not found then
    raise exception 'We did not find a punishment with that case number';
  end if;
  if lower(v_punish.player_name) <> lower(v_ign) then
    raise exception 'That case number belongs to another player name';
  end if;
  if v_punish.status = 'lifted' then
    raise exception 'This punishment is already lifted';
  end if;
  if not v_punish.permanent and v_punish.expires_at is not null and v_punish.expires_at <= now() then
    raise exception 'This punishment has already ended';
  end if;
  if exists (
    select 1 from public.punishment_appeals a
     where a.punishment_id = v_case and a.status = 'open'
  ) then
    raise exception 'You already have an open appeal for this case. Wait for an answer';
  end if;

  insert into public.punishment_appeals (punishment_id, ign, contact, reason)
  values (v_case, v_ign, nullif(v_contact, ''), v_reason)
  returning id into v_id;

  return jsonb_build_object('success', true, 'id', v_id, 'type', v_punish.type);
end;
$$;

revoke execute on function public.punish_admin(text, jsonb) from public, anon, authenticated;
grant execute on function public.punish_admin(text, jsonb) to authenticated;
revoke execute on function public.submit_punishment_appeal(jsonb) from public, anon, authenticated;
grant execute on function public.submit_punishment_appeal(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 15. Discord join greeting
-- ---------------------------------------------------------------------------

-- One row per member the welcome function has already greeted in #general.
-- The site key only; no policy, so the browser cannot read or write it.
create table if not exists public.discord_greets (
  discord_id  text primary key,
  greeted_at  timestamptz not null default now()
);
alter table public.discord_greets enable row level security;
