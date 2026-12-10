#!/usr/bin/env node
// ============================================================================
// Move a Firebase Realtime Database export into Supabase.
//
// Usage:
//   1. Export the old database as JSON
//      (Firebase console -> Realtime Database -> menu -> Export JSON,
//       or: firebase database:get / --output firebase-export.json)
//   2. Set the two env vars (service role key, server side only):
//      SUPABASE_URL=https://<project-ref>.supabase.co
//      SUPABASE_SERVICE_ROLE_KEY=<service_role key>
//   3. Run the schema first: supabase/schema.sql
//   4. node supabase/migrate-firebase.mjs firebase-export.json
//
// Options:
//   --create-users   Create Supabase Auth accounts for the old users so they can
//                    use "Forgot password". Passwords can NOT be moved from
//                    Firebase; every user must set a new one.
//   --dry-run        Read and map only, write nothing.
//
// The script is additive: run it more than once and it updates the same rows.
// ============================================================================

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

// Read the root .env when it exists (dotenv is optional).
try {
  const { config } = await import('dotenv');
  config({ quiet: true });
} catch {
  // No dotenv: the variables must come from the environment.
}

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const createUsers = args.includes('--create-users');
const dryRun = args.includes('--dry-run');

if (!file) {
  console.error('Usage: node supabase/migrate-firebase.mjs <firebase-export.json> [--create-users] [--dry-run]');
  process.exit(1);
}

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const mono = (value) => {
  if (value === undefined) return null;
  return value === null ? null : value;
};

const ts = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return new Date(value).toISOString();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
};

const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

const chunk = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

let raw = JSON.parse(readFileSync(file, 'utf8'));
if (raw.database && typeof raw.database === 'object') raw = raw.database;
if (raw.data && typeof raw.data === 'object' && Object.keys(raw).length === 1) raw = raw.data;

const root = obj(raw);
const stats = {};
const uidMap = new Map();

function count(name, amount = 1) {
  stats[name] = (stats[name] || 0) + amount;
}

async function insert(table, rows) {
  if (dryRun) return;
  for (const part of chunk(rows, 400)) {
    const { error } = await supabase.from(table).upsert(part);
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

async function safeProfile(row) {
  if (dryRun) return;
  const { error } = await supabase.from('profiles').upsert(row, { onConflict: 'id' });
  if (!error) return;
  if (!String(error.message).includes('duplicate key')) throw new Error(`profiles: ${error.message}`);
  // Username already taken: keep the row but add a suffix.
  const retry = { ...row, username: `${row.username}_${Math.random().toString(36).slice(2, 6)}` };
  const { error: retryError } = await supabase.from('profiles').upsert(retry, { onConflict: 'id' });
  if (retryError) throw new Error(`profiles: ${retryError.message}`);
}

// ---------------------------------------------------------------------------
// 1. Accounts
// ---------------------------------------------------------------------------

const users = obj(root.users);
const pfp = obj(root.pfp);
const bios = obj(root.bios);
const ranksByEmailKey = obj(root.ranks);
const nicknames = obj(root.nicknames);

console.log(`Users found: ${Object.keys(users).length}`);

for (const [oldUid, userRaw] of Object.entries(users)) {
  const user = obj(userRaw);
  const email = (user.email || '').toLowerCase();
  let newId = null;

  if (!dryRun) {
    if (email) {
      const { data: existing } = await supabase
        .from('profiles').select('id').ilike('email', email).maybeSingle();
      if (existing) newId = existing.id;
    }

    if (!newId && createUsers && email) {
      const { data: created, error } = await supabase.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: { display_name: user.username || email.split('@')[0] }
      });
      if (error && !String(error.message).toLowerCase().includes('already')) {
        console.warn(`  ! auth user ${email}: ${error.message}`);
      }
      newId = created?.user?.id || null;
    }
  } else {
    newId = oldUid;
  }

  if (!newId) {
    count('users skipped (no Supabase account)');
    continue;
  }

  uidMap.set(oldUid, newId);
  const emailKey = email.replace(/\./g, '_');

  await safeProfile({
    id: newId,
    username: user.username || user.displayName || (email ? email.split('@')[0] : null),
    email: email || null,
    bio: bios[oldUid] || user.bio || '',
    pfp_url: pfp[oldUid] || user.pfp || user.photoURL || null,
    nickname: nicknames[emailKey] || null,
    message_count: Number(user.messageCount || 0),
    path_role: user.pathRole || null,
    onboarded: true,
    registered_at: ts(user.registeredAt || user.createdAt || user.joinedAt) || new Date().toISOString()
  });
  count('profiles');
}

// Ranks keyed by e-mail key stay keyed the same way.
const rankRows = Object.entries(ranksByEmailKey).map(([emailKey, value]) => ({
  email_key: emailKey,
  ranks: Array.isArray(value) ? value : (value ? [value] : [])
}));
if (rankRows.length) {
  await insert('ranks', rankRows);
  count('ranks', rankRows.length);
}

const nicknameRows = Object.entries(nicknames).map(([emailKey, value]) => ({
  email_key: emailKey,
  nickname: typeof value === 'string' ? value : (value?.nickname ?? null)
}));
if (nicknameRows.length) {
  await insert('nicknames', nicknameRows);
  count('nicknames', nicknameRows.length);
}

const mapUid = (oldUid) => (oldUid ? (uidMap.get(oldUid) || null) : null);

// ---------------------------------------------------------------------------
// 2. Player data
// ---------------------------------------------------------------------------

const playerRows = [];
for (const [ign, dataRaw] of Object.entries(obj(root.playerData))) {
  const data = obj(dataRaw);
  const { gold, points, playtime, ...rest } = data;
  playerRows.push({
    ign,
    gold: Number(gold || 0),
    points: Number(points || 0),
    playtime: Number(playtime || 0),
    data: rest
  });
}
if (playerRows.length) {
  await insert('player_data', playerRows);
  count('player_data', playerRows.length);
}

const playerStatRows = Object.entries(obj(root.players)).map(([ign, data]) => ({
  ign, data: obj(data)
}));
if (playerStatRows.length) {
  await insert('players', playerStatRows);
  count('players', playerStatRows.length);
}

// point_transactions may be a list or a map
const txSource = root.point_transactions;
let txRows = [];
if (Array.isArray(txSource)) {
  txRows = txSource.map((entry) => obj(entry));
} else {
  txRows = Object.entries(obj(txSource)).map(([id, entry]) => ({ id, ...obj(entry) }));
}
txRows = txRows
  .filter((entry) => entry.playerName || entry.player_name)
  .map((entry) => ({
    id: entry.id || undefined,
    player_name: entry.playerName || entry.player_name,
    amount: Number(entry.amount || 0),
    type: entry.type || 'migrated',
    description: entry.description || '',
    created_at: ts(entry.timestamp) || new Date().toISOString()
  }));
if (txRows.length) {
  await insert('point_transactions', txRows);
  count('point_transactions', txRows.length);
}

// ---------------------------------------------------------------------------
// 3. Leaderboard
// ---------------------------------------------------------------------------

const leaderboardRows = [];
for (const [stat, entriesRaw] of Object.entries(obj(root.leaderboard))) {
  for (const [player, value] of Object.entries(obj(entriesRaw))) {
    leaderboardRows.push({ stat, player, value });
  }
}
if (leaderboardRows.length) {
  await insert('leaderboard', leaderboardRows);
  count('leaderboard', leaderboardRows.length);
}

// ---------------------------------------------------------------------------
// 4. News
// ---------------------------------------------------------------------------

const newsRows = Object.entries(obj(root.news)).map(([id, entryRaw]) => {
  const entry = obj(entryRaw);
  return {
    id,
    title: entry.title || '',
    content: entry.content || null,
    description: entry.description || null,
    preview: entry.preview || null,
    category: (entry.category || 'announcement').toLowerCase(),
    featured_image: entry.featuredImage || entry.image || null,
    published: entry.published !== false,
    author_uid: mapUid(entry.authorUid),
    author_name: entry.authorName || entry.author || 'Admin',
    forum_thread_id: entry.forumThreadId || null,
    created_at: ts(entry.timestamp) || new Date().toISOString(),
    data: {}
  };
});
if (newsRows.length) {
  await insert('news', newsRows);
  count('news', newsRows.length);
}

// ---------------------------------------------------------------------------
// 5. Forum threads and replies
// ---------------------------------------------------------------------------

const threadRows = [];
const postRows = [];

for (const [forumId, threadsRaw] of Object.entries(obj(root.threads))) {
  for (const [threadId, threadRaw] of Object.entries(obj(threadsRaw))) {
    const thread = obj(threadRaw);
    const replies = obj(thread.replies);
    threadRows.push({
      id: threadId,
      forum_id: forumId,
      title: thread.title || '',
      content: thread.content || null,
      author_uid: mapUid(thread.authorUid),
      author_name: thread.authorName || 'User',
      status: thread.status || null,
      views: Number(thread.views || 0),
      pinned: Boolean(thread.pinned),
      locked: Boolean(thread.locked),
      last_activity: ts(thread.lastActivity || thread.timestamp) || new Date().toISOString(),
      created_at: ts(thread.timestamp) || new Date().toISOString(),
      data: { lastAuthorName: thread.lastAuthorName || null }
    });

    for (const [replyId, replyRaw] of Object.entries(replies)) {
      const reply = obj(replyRaw);
      postRows.push({
        id: replyId,
        forum_id: forumId,
        thread_id: threadId,
        content: reply.content || '',
        author_uid: mapUid(reply.authorUid),
        author_name: reply.authorName || 'User',
        created_at: ts(reply.timestamp) || new Date().toISOString()
      });
    }
  }
}

if (threadRows.length) {
  await insert('threads', threadRows);
  count('threads', threadRows.length);
}
if (postRows.length) {
  await insert('posts', postRows);
  count('posts', postRows.length);
}

// Community feed: old top level "posts" with nested replies.
const feedRows = [];
const feedReplyRows = [];

for (const [postId, postRaw] of Object.entries(obj(root.posts))) {
  const post = obj(postRaw);
  feedRows.push({
    id: postId,
    uid: mapUid(post.uid || post.authorUid),
    username: post.username || post.authorName || 'User',
    email: post.email || null,
    content: post.text || post.content || '',
    pfp: post.pfp || null,
    rank: post.rank || null,
    ranks: Array.isArray(post.ranks) ? post.ranks : [],
    bio: post.bio || null,
    created_at: ts(post.timestamp) || new Date().toISOString()
  });

  for (const [replyId, replyRaw] of Object.entries(obj(post.replies))) {
    const reply = obj(replyRaw);
    feedReplyRows.push({
      id: replyId,
      post_id: postId,
      uid: mapUid(reply.uid || reply.authorUid),
      username: reply.username || reply.authorName || 'User',
      email: reply.email || null,
      content: reply.text || reply.content || '',
      pfp: reply.pfp || null,
      rank: reply.rank || null,
      ranks: Array.isArray(reply.ranks) ? reply.ranks : [],
      bio: reply.bio || null,
      created_at: ts(reply.timestamp) || new Date().toISOString()
    });
  }
}

if (feedRows.length) {
  await insert('feed_posts', feedRows);
  count('feed_posts', feedRows.length);
}
if (feedReplyRows.length) {
  await insert('feed_replies', feedReplyRows);
  count('feed_replies', feedReplyRows.length);
}

// ---------------------------------------------------------------------------
// 6. Shop, reports, applications, config, misc
// ---------------------------------------------------------------------------

function rowsFromNode(node, mapRow) {
  if (!node) return [];
  if (Array.isArray(node)) {
    return node.map((entry, index) => mapRow(String(entry?.id ?? index), obj(entry)));
  }
  return Object.entries(obj(node)).map(([id, entry]) => mapRow(id, obj(entry)));
}

const shopItemRows = rowsFromNode(root.shop_items, (id, entry) => ({
  id, data: entry
}));
if (shopItemRows.length) {
  await insert('shop_items', shopItemRows);
  count('shop_items', shopItemRows.length);
}

const shopTxRows = rowsFromNode(root.shop_transactions, (id, entry) => ({
  id,
  buyer_ign: entry.buyerIgn || null,
  recipient_ign: entry.recipientIgn || null,
  item_id: entry.itemId || null,
  gold_deducted: Number(entry.goldDeducted || 0),
  points_deducted: Number(entry.pointsDeducted || 0),
  status: entry.status || null,
  created_at: ts(entry.timestamp) || new Date().toISOString()
}));
if (shopTxRows.length) {
  await insert('shop_transactions', shopTxRows);
  count('shop_transactions', shopTxRows.length);
}

const pendingRows = rowsFromNode(root.pending_purchases, (id, entry) => ({
  id,
  ign: entry.ign || null,
  buyer_ign: entry.buyerIgn || null,
  item_id: entry.itemId || null,
  commands: Array.isArray(entry.commands) ? entry.commands : [],
  gold_deducted: Number(entry.goldDeducted || 0),
  delivered: Boolean(entry.delivered),
  created_at: ts(entry.timestamp) || new Date().toISOString()
}));
if (pendingRows.length) {
  await insert('pending_purchases', pendingRows);
  count('pending_purchases', pendingRows.length);
}

const reportRows = rowsFromNode(root.player_reports, (id, entry) => ({
  id,
  reporter_uid: mapUid(entry.reporterUid || entry.uid),
  reporter_name: entry.reporterName || entry.username || null,
  reported_player: entry.reportedPlayer || entry.player || null,
  reason: entry.reason || null,
  description: entry.description || null,
  evidence: entry.evidence || null,
  status: entry.status || 'open',
  created_at: ts(entry.timestamp) || new Date().toISOString(),
  data: entry
}));
if (reportRows.length) {
  await insert('player_reports', reportRows);
  count('player_reports', reportRows.length);
}

const applicationRows = rowsFromNode(root.staff_applications, (id, entry) => ({
  id,
  created_at: ts(entry.timestamp) || new Date().toISOString(),
  data: entry
}));
if (applicationRows.length) {
  await insert('staff_applications', applicationRows);
  count('staff_applications', applicationRows.length);
}

const broadcastRows = rowsFromNode(root.broadcasts, (id, entry) => ({
  id,
  message: entry.message || null,
  created_at: ts(entry.timestamp) || new Date().toISOString(),
  data: entry
}));
if (broadcastRows.length) {
  await insert('broadcasts', broadcastRows);
  count('broadcasts', broadcastRows.length);
}

const backupRows = rowsFromNode(root.backups, (id, entry) => ({
  id,
  created_at: ts(entry.timestamp) || new Date().toISOString(),
  data: entry
}));
if (backupRows.length) {
  await insert('backups', backupRows);
  count('backups', backupRows.length);
}

const teamRows = rowsFromNode(root.team, (id, entry) => ({
  email: (entry.email || id).toLowerCase(),
  username: entry.username || null,
  role: entry.role || null,
  pfp: entry.pfp || null,
  ranks: Array.isArray(entry.ranks) ? entry.ranks : [],
  updated_at: ts(entry.updatedAt) || new Date().toISOString()
}));
if (teamRows.length) {
  await insert('team', teamRows);
  count('team', teamRows.length);
}

const emailRoleRows = rowsFromNode(root.email_roles, (id, entry) => ({
  email: (entry.email || id).toLowerCase(),
  role: entry.role || null,
  ranks: Array.isArray(entry.ranks) ? entry.ranks : [],
  updated_at: ts(entry.updatedAt) || new Date().toISOString()
}));
if (emailRoleRows.length) {
  await insert('email_roles', emailRoleRows);
  count('email_roles', emailRoleRows.length);
}

const configRows = Object.entries(obj(root.config)).map(([key, value]) => ({ key, value }));
if (configRows.length) {
  await insert('app_config', configRows);
  count('app_config', configRows.length);
}

// ---------------------------------------------------------------------------
// 7. Anything unknown goes into the generic documents table
// ---------------------------------------------------------------------------

const KNOWN = new Set([
  'users', 'pfp', 'bios', 'ranks', 'nicknames', 'playerData', 'players',
  'point_transactions', 'leaderboard', 'news', 'threads', 'posts',
  'shop_items', 'shop_transactions', 'pending_purchases', 'player_reports',
  'staff_applications', 'broadcasts', 'backups', 'team', 'email_roles',
  'config', 'online-users', 'online-staff', 'online-guests',
  'shop_transactions', 'forums'
]);

const documentRows = Object.entries(root)
  .filter(([key]) => !KNOWN.has(key))
  .map(([key, value]) => ({ path: key, value }));

if (documentRows.length) {
  console.log(`Unexpected nodes copied to documents: ${documentRows.map((row) => row.path).join(', ')}`);
  await insert('documents', documentRows);
  count('documents', documentRows.length);
}

// ---------------------------------------------------------------------------
// Done
// ---------------------------------------------------------------------------

console.log('\nMigration summary');
for (const [name, amount] of Object.entries(stats)) {
  console.log(`  ${name.padEnd(28)} ${amount}`);
}
if (dryRun) console.log('\nDRY RUN: nothing was written.');
