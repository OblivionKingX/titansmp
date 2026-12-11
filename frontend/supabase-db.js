// supabase-db.js
// A small compatibility layer that keeps the old Firebase Realtime Database API
// (ref / get / set / push / update / remove / onValue / query) working, but
// stores every node in Supabase tables.
//
// Path mapping (old Firebase node -> Supabase table):
//   users/<uid>                     -> profiles
//   pfp/<uid>, bios/<uid>           -> profiles.pfp_url / profiles.bio
//   ranks/<email key>               -> ranks
//   nicknames/<email key>           -> nicknames
//   playerData/<ign>                -> player_data
//   point_transactions              -> point_transactions
//   news                            -> news
//   threads/<forum>/<thread>        -> threads
//   threads/<forum>/<thread>/replies-> posts
//   posts                           -> posts
//   online-users / online-staff     -> presence
//   online-guests                   -> presence (kind = guest)
//   leaderboard/<stat>              -> leaderboard
//   config/<key>                    -> app_config
//   shop_items                      -> shop_items
//   shop_transactions               -> shop_transactions
//   pending_purchases               -> pending_purchases
//   staff_applications              -> staff_applications
//   player_reports                  -> player_reports
//   broadcasts                      -> broadcasts
//   backups                         -> backups
//   players                         -> players
//   team / email_roles              -> team / email_roles
//   anything else                   -> documents (path keyed JSONB)

import { supabase, toIso, UUID_RE } from './supabase-client.js?v=20261211c';

export const db = { __type: 'supabase-db', client: supabase };

// ---------------------------------------------------------------------------
// Table definitions
// ---------------------------------------------------------------------------

const DEFS = {
  profiles: {
    table: 'profiles', pk: 'id', hasData: true,
    cols: {
      username: 'username', email: 'email', bio: 'bio',
      pfpUrl: 'pfp_url', pfp: 'pfp_url', photoURL: 'pfp_url', avatar: 'pfp_url',
      bannerUrl: 'banner_url', banner: 'banner_url',
      rank: 'rank', ranks: 'ranks', nickname: 'nickname',
      messageCount: 'message_count', pathRole: 'path_role', onboarded: 'onboarded',
      registeredAt: 'registered_at', displayName: 'username',
      updatedAt: 'updated_at'
    },
    ts: ['registered_at', 'updated_at']
  },
  news: {
    table: 'news', pk: 'id', hasData: true,
    cols: {
      title: 'title', content: 'content', description: 'description', preview: 'preview',
      category: 'category', featuredImage: 'featured_image', featured_image: 'featured_image',
      image: 'featured_image', published: 'published',
      authorUid: 'author_uid', authorName: 'author_name', author: 'author_name',
      forumThreadId: 'forum_thread_id', timestamp: 'created_at', createdAt: 'created_at',
      date: 'created_at'
    },
    ts: ['created_at', 'updated_at']
  },
  threads: {
    table: 'threads', pk: 'id', hasData: true,
    cols: {
      forumId: 'forum_id', title: 'title', content: 'content',
      authorUid: 'author_uid', authorName: 'author_name',
      status: 'status', views: 'views', pinned: 'pinned', locked: 'locked',
      lastActivity: 'last_activity', timestamp: 'created_at',
      createdAt: 'created_at', updatedAt: 'updated_at'
    },
    ts: ['created_at', 'last_activity', 'updated_at']
  },
  posts: {
    table: 'posts', pk: 'id', hasData: true,
    cols: {
      forumId: 'forum_id', threadId: 'thread_id', content: 'content',
      authorUid: 'author_uid', authorName: 'author_name',
      timestamp: 'created_at', createdAt: 'created_at', lastActivity: 'created_at',
      edited: 'updated_at'
    },
    ts: ['created_at', 'updated_at']
  },
  player_data: {
    table: 'player_data', pk: 'ign', hasData: true,
    cols: { gold: 'gold', points: 'points', playtime: 'playtime', updatedAt: 'updated_at' },
    ts: ['updated_at']
  },
  presence: {
    table: 'presence', pk: 'id', conflict: 'kind,id', hasData: true,
    cols: {
      kind: 'kind', uid: 'uid', email: 'email', username: 'username', ranks: 'ranks',
      photoURL: 'photo_url', photo_url: 'photo_url', pfp: 'photo_url',
      online: 'online', lastSeen: 'last_seen', last_seen: 'last_seen',
      timestamp: 'last_seen'
    },
    ts: ['last_seen']
  },
  feed_posts: {
    table: 'feed_posts', pk: 'id', hasData: true,
    cols: {
      uid: 'uid', username: 'username', email: 'email', text: 'content', content: 'content',
      pfp: 'pfp', rank: 'rank', ranks: 'ranks', bio: 'bio',
      timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['created_at', 'updated_at']
  },
  feed_replies: {
    table: 'feed_replies', pk: 'id', hasData: true,
    cols: {
      postId: 'post_id', uid: 'uid', username: 'username', email: 'email',
      text: 'content', content: 'content', pfp: 'pfp', rank: 'rank',
      ranks: 'ranks', bio: 'bio', timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['created_at']
  },
  point_transactions: {
    table: 'point_transactions', pk: 'id', hasData: false,
    cols: {
      playerName: 'player_name', amount: 'amount', type: 'type',
      description: 'description', timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['created_at']
  },
  shop_items: {
    table: 'shop_items', pk: 'id', hasData: true,
    cols: { updatedAt: 'updated_at' }, ts: ['updated_at']
  },
  shop_transactions: {
    table: 'shop_transactions', pk: 'id', hasData: true,
    cols: {
      buyerIgn: 'buyer_ign', recipientIgn: 'recipient_ign', itemId: 'item_id',
      goldDeducted: 'gold_deducted', pointsDeducted: 'points_deducted',
      status: 'status', timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['created_at']
  },
  staff_applications: {
    table: 'staff_applications', pk: 'id', hasData: true,
    cols: { timestamp: 'created_at', createdAt: 'created_at' }, ts: ['created_at']
  },
  punishments: {
    table: 'punishments', pk: 'id', hasData: true,
    cols: {
      playerName: 'player_name', player_name: 'player_name',
      playerUid: 'player_uid', playerRank: 'player_rank',
      type: 'type', reason: 'reason',
      proofUrl: 'proof_url', proof_url: 'proof_url',
      proofNote: 'proof_note', proof_note: 'proof_note',
      durationMinutes: 'duration_minutes', permanent: 'permanent',
      expiresAt: 'expires_at', status: 'status',
      issuedBy: 'issued_by', issuedByName: 'issued_by_name', issuedByRank: 'issued_by_rank',
      liftedBy: 'lifted_by', liftedAt: 'lifted_at',
      timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['expires_at', 'lifted_at', 'created_at']
  },
  punishment_appeals: {
    table: 'punishment_appeals', pk: 'id', hasData: true,
    cols: {
      punishmentId: 'punishment_id', punishment_id: 'punishment_id',
      ign: 'ign', contact: 'contact', reason: 'reason', status: 'status',
      decisionNote: 'decision_note', decision_note: 'decision_note',
      reviewedBy: 'reviewed_by', reviewedByName: 'reviewed_by_name',
      reviewedAt: 'reviewed_at',
      timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['reviewed_at', 'created_at']
  },
  player_reports: {
    table: 'player_reports', pk: 'id', hasData: true,
    cols: {
      reporterUid: 'reporter_uid', reporterName: 'reporter_name',
      reportedPlayer: 'reported_player', reason: 'reason',
      description: 'description', evidence: 'evidence', status: 'status',
      timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['created_at']
  },
  broadcasts: {
    table: 'broadcasts', pk: 'id', hasData: true,
    cols: { message: 'message', timestamp: 'created_at', createdAt: 'created_at' },
    ts: ['created_at']
  },
  backups: {
    table: 'backups', pk: 'id', hasData: true,
    cols: { timestamp: 'created_at', createdAt: 'created_at' }, ts: ['created_at']
  },
  team: {
    table: 'team', pk: 'email', hasData: true,
    cols: {
      username: 'username', role: 'role', pfp: 'pfp', ranks: 'ranks',
      updatedAt: 'updated_at', timestamp: 'updated_at'
    },
    ts: ['updated_at']
  },
  email_roles: {
    table: 'email_roles', pk: 'email', hasData: false,
    cols: { role: 'role', ranks: 'ranks', updatedAt: 'updated_at', timestamp: 'updated_at' },
    ts: ['updated_at']
  },
  pending_purchases: {
    table: 'pending_purchases', pk: 'id', hasData: false,
    cols: {
      ign: 'ign', buyerIgn: 'buyer_ign', itemId: 'item_id', commands: 'commands',
      goldDeducted: 'gold_deducted', delivered: 'delivered',
      timestamp: 'created_at', createdAt: 'created_at'
    },
    ts: ['created_at']
  },
  players: {
    table: 'players', pk: 'ign', hasData: true,
    cols: {}, ts: ['updated_at']
  }
};

const TABLE_OF_ROOT = {
  news: 'news',
  point_transactions: 'point_transactions',
  shop_items: 'shop_items',
  shop_transactions: 'shop_transactions',
  staff_applications: 'staff_applications',
  player_reports: 'player_reports',
  punishments: 'punishments',
  punishment_appeals: 'punishment_appeals',
  broadcasts: 'broadcasts',
  backups: 'backups',
  pending_purchases: 'pending_purchases',
  players: 'players',
  team: 'team',
  email_roles: 'email_roles'
};

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

const clone = (value) => {
  if (value === undefined || value === null) return null;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (_) { /* ignore */ }
  }
  return JSON.parse(JSON.stringify(value));
};

function isOp(value) {
  return Boolean(value) && typeof value === 'object' && typeof value.__op === 'string';
}

export function serverTimestamp() { return { __op: 'timestamp' }; }
export function increment(value) { return { __op: 'increment', value: Number(value) || 1 }; }

export function newKey() {
  const time = Date.now().toString(36).padStart(9, '0');
  const random = Array.from(crypto.getRandomValues(new Uint8Array(6)))
    .map((byte) => byte.toString(36).padStart(2, '0'))
    .join('');
  return `${time}${random}`.slice(0, 20);
}

function parsePath(path) {
  return String(path || '').split('/').map((part) => part.trim()).filter(Boolean);
}

function joinPath(segs) { return segs.join('/'); }

function mapFromRows(rows, def) {
  if (!rows || !rows.length) return null;
  const out = {};
  rows.forEach((row) => { out[row[def.pk]] = objFromRow(row, def); });
  return out;
}

function objFromRow(row, def) {
  if (!row) return null;
  const out = (def.hasData && row.data && typeof row.data === 'object') ? { ...row.data } : {};
  Object.entries(def.cols).forEach(([field, column]) => {
    const value = row[column];
    if (value === undefined) return;
    if ((def.ts || []).includes(column)) {
      out[field] = value ? new Date(value).getTime() : null;
    } else {
      out[field] = value;
    }
  });
  if (row.created_at && out.timestamp === undefined) {
    out.timestamp = new Date(row.created_at).getTime();
  }
  if (row.updated_at && out.updatedAt === undefined) {
    out.updatedAt = new Date(row.updated_at).getTime();
  }
  // A fresh row has the same created and updated time. Do not show the
  // "edited" notice for it.
  if (out.edited !== undefined && out.timestamp !== undefined &&
      Math.abs(Number(out.edited) - out.timestamp) < 2000) {
    delete out.edited;
  }
  return out;
}

function patchFromObj(obj, def) {
  const patch = {};
  const extra = {};
  Object.entries(obj || {}).forEach(([field, value]) => {
    if (field === 'replies') return;
    const column = def.cols[field];

    if (isOp(value)) {
      if (value.__op === 'timestamp' && column) {
        patch[column] = new Date().toISOString();
      }
      return;
    }

    if (column) {
      patch[column] = (def.ts || []).includes(column) ? toIso(value) : value;
    } else if (def.hasData) {
      extra[field] = value;
    }
  });
  return { patch, extra };
}

async function selectRows(table, { filter, columns = '*', limit } = {}) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    let builder = supabase.from(table).select(columns).range(from, from + pageSize - 1);
    if (filter) builder = builder.eq(filter.column, filter.value);
    const { data, error } = await builder;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
    if (limit && rows.length >= limit) break;
  }
  return limit ? rows.slice(0, limit) : rows;
}

async function selectRow(table, column, value, columns = '*') {
  if (value === undefined || value === null) return null;
  const { data, error } = await supabase
    .from(table).select(columns).eq(column, value).maybeSingle();
  if (error) throw error;
  return data || null;
}

async function upsertRow(def, key, obj, { merge = true } = {}) {
  if (obj === null || obj === undefined) {
    return deleteRow(def, key);
  }

  if (typeof obj !== 'object' || Array.isArray(obj)) {
    // Scalar stored in the "value" column (ranks, nicknames, app_config).
    if (def.scalarColumn) {
      const payload = { [def.pk]: key, [def.scalarColumn]: obj };
      const { error } = await supabase.from(def.table).upsert(payload, { onConflict: def.pk });
      if (error) throw error;
      return undefined;
    }
    throw new Error(`Cannot store a scalar at ${def.table}`);
  }

  const { patch, extra } = patchFromObj(obj, def);
  const payload = { ...patch };
  payload[def.pk] = key;

  // Composite keys (presence) need every key column in the filter.
  const keyColumns = (def.conflict || def.pk).split(',').map((column) => column.trim());
  let existingRow = null;

  if (def.hasData) {
    if (merge) {
      let builder = supabase.from(def.table).select('data');
      keyColumns.forEach((column) => { builder = builder.eq(column, payload[column]); });
      const { data: existingRows, error: readError } = await builder.limit(1);
      if (readError) throw readError;
      existingRow = existingRows?.[0] || null;
      payload.data = { ...(existingRow?.data || {}), ...extra };
    } else {
      payload.data = extra;
    }
  }

  if (existingRow && merge) {
    // Use a plain UPDATE for a row that already exists. An upsert turns this
    // into INSERT .. ON CONFLICT, and Postgres then runs the UPDATE policy
    // USING check on the row. That fails when a player adds a reply to a
    // thread that another player started, with "row-level security policy".
    let builder = supabase.from(def.table).update(payload);
    keyColumns.forEach((column) => { builder = builder.eq(column, payload[column]); });
    const { error } = await builder;
    if (error) throw error;
    return undefined;
  }

  const { error } = await supabase.from(def.table).upsert(payload, { onConflict: def.conflict || def.pk });
  if (error) throw error;
  return undefined;
}

async function deleteRow(def, key, filter) {
  let builder = supabase.from(def.table).delete().eq(def.pk, key);
  if (filter) builder = builder.eq(filter.column, filter.value);
  const { error } = await builder;
  if (error) throw error;
}

async function writeColumn(table, keyColumn, key, column, value) {
  const payload = { [keyColumn]: key, [column]: value };
  const { error } = await supabase.from(table).upsert(payload, { onConflict: keyColumn });
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function readSpec(spec) {
  const value = await readPath(spec.segs);
  if (spec.constraints && spec.constraints.length) return applyQuery(value, spec.constraints);
  return value;
}

async function readPath(segs) {
  if (!segs.length) return {};

  const root = segs[0];

  if (root === '.info') return segs[1] === 'connected' ? true : null;

  switch (root) {
    case 'users': return readUsers(segs);
    case 'pfp': return readProfileScalar(segs, 'pfp_url');
    case 'banners': return readProfileScalar(segs, 'banner_url');
    case 'bios': return readProfileScalar(segs, 'bio');
    case 'ranks': return readRanks(segs);
    case 'nicknames': return readNicknames(segs);
    case 'playerData': return readPlayerData(segs);
    case 'threads': return readThreads(segs);
    case 'posts': return readFeed(segs);
    case 'online-users': return readPresence(segs, 'user');
    case 'online-staff': return readPresence(segs, 'staff');
    case 'online-guests': return readPresence(segs, 'guest');
    case 'leaderboard': return readLeaderboard(segs);
    case 'config': return readConfig(segs);
    default: break;
  }

  if (TABLE_OF_ROOT[root]) {
    const def = DEFS[TABLE_OF_ROOT[root]];
    return readTableNode(def, segs.slice(1));
  }

  return readDocument(segs);
}

// Banners are big. Keep them out of every general profile read.
const PROFILE_COLUMNS = ['id', ...new Set(Object.values(DEFS.profiles.cols))]
  .filter((col) => typeof col === 'string' && /^[a-z_]+$/.test(col) && col !== 'banner_url')
  .join(',');

async function readUsers(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('profiles', { columns: PROFILE_COLUMNS });
    return mapFromRows(rows, DEFS.profiles);
  }
  const uid = segs[1];
  if (!UUID_RE.test(uid)) return null;
  const row = await selectRow('profiles', 'id', uid, PROFILE_COLUMNS);
  if (!row) return null;
  const obj = objFromRow(row, DEFS.profiles);
  if (segs.length === 2) return obj;
  const field = segs[2];
  return obj?.[field] ?? null;
}

async function readProfileScalar(segs, column) {
  if (segs.length === 1) {
    const rows = await selectRows('profiles', { columns: `id,${column}` });
    const out = {};
    rows.forEach((row) => { if (row[column]) out[row.id] = row[column]; });
    return out;
  }
  const uid = segs[1];
  if (!UUID_RE.test(uid)) return null;
  const row = await selectRow('profiles', 'id', uid, column);
  if (segs.length === 2) return row ? (row[column] ?? null) : null;
  return null;
}

async function readRanks(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('ranks');
    const out = {};
    rows.forEach((row) => { out[row.email_key] = row.ranks || []; });
    return out;
  }
  const row = await selectRow('ranks', 'email_key', segs[1]);
  return row ? (row.ranks || []) : null;
}

async function readNicknames(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('nicknames');
    const out = {};
    rows.forEach((row) => { out[row.email_key] = row.nickname; });
    return out;
  }
  const row = await selectRow('nicknames', 'email_key', segs[1]);
  return row ? (row.nickname ?? null) : null;
}

async function readPlayerData(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('player_data');
    return mapFromRows(rows, DEFS.player_data);
  }
  const row = await selectRow('player_data', 'ign', segs[1]);
  if (!row) return null;
  const obj = objFromRow(row, DEFS.player_data);
  if (segs.length === 2) return obj;
  return obj?.[segs[2]] ?? null;
}

async function attachReplies(threads) {
  if (!threads) return threads;
  const ids = Object.keys(threads);
  if (!ids.length) return threads;

  const rows = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await supabase
      .from('posts').select('*').in('thread_id', chunk).order('created_at', { ascending: true });
    if (error) throw error;
    rows.push(...(data || []));
  }

  const byThread = {};
  rows.forEach((row) => {
    (byThread[row.thread_id] ||= {})[row.id] = objFromRow(row, DEFS.posts);
  });

  Object.keys(threads).forEach((id) => {
    const replies = byThread[id] || {};
    const thread = { ...threads[id], replies };

    // A reply from another player cannot write last_activity to the thread
    // row (the owner policy blocks it), so read the newest reply here.
    const latest = Object.values(replies).reduce(
      (newest, reply) => (!newest || (reply.timestamp || 0) >= (newest.timestamp || 0) ? reply : newest),
      null
    );
    if (latest && (latest.timestamp || 0) > (thread.lastActivity || 0)) {
      thread.lastActivity = latest.timestamp;
      thread.lastAuthorName = latest.authorName || thread.lastAuthorName;
      thread.lastAuthorUid = latest.authorUid || thread.lastAuthorUid;
    }

    threads[id] = thread;
  });
  return threads;
}

async function readThreads(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('threads');
    return attachReplies(mapFromRows(rows, DEFS.threads));
  }

  const forumId = segs[1];

  if (segs.length === 2) {
    const rows = await selectRows('threads', { filter: { column: 'forum_id', value: forumId } });
    return attachReplies(mapFromRows(rows, DEFS.threads));
  }

  const threadId = segs[2];

  if (segs[3] === 'replies') {
    const rows = await selectRows('posts', { filter: { column: 'thread_id', value: threadId } });
    const map = mapFromRows(rows, DEFS.posts);
    if (segs.length === 4) return map;
    const reply = map[segs[4]] ?? null;
    if (segs.length === 5) return reply;
    return reply?.[segs[5]] ?? null;
  }

  const row = await selectRow('threads', 'id', threadId);
  if (!row) return null;
  const obj = objFromRow(row, DEFS.threads);
  const withReplies = await attachReplies({ [threadId]: obj });
  const thread = withReplies[threadId];
  if (segs.length === 3) return thread;
  return thread?.[segs[3]] ?? null;
}

async function attachFeedReplies(posts) {
  if (!posts) return posts;
  const ids = Object.keys(posts);
  if (!ids.length) return posts;

  const rows = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from('feed_replies').select('*').in('post_id', ids.slice(i, i + 200))
      .order('created_at', { ascending: true });
    if (error) throw error;
    rows.push(...(data || []));
  }

  const byPost = {};
  rows.forEach((row) => {
    (byPost[row.post_id] ||= {})[row.id] = objFromRow(row, DEFS.feed_replies);
  });

  Object.keys(posts).forEach((id) => {
    posts[id] = { ...posts[id], replies: byPost[id] || {} };
  });
  return posts;
}

async function readFeed(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('feed_posts');
    return attachFeedReplies(mapFromRows(rows, DEFS.feed_posts));
  }

  const postId = segs[1];

  if (segs[2] === 'replies') {
    const rows = await selectRows('feed_replies', { filter: { column: 'post_id', value: postId } });
    const map = mapFromRows(rows, DEFS.feed_replies);
    if (segs.length === 3) return map;
    const reply = map ? (map[segs[3]] ?? null) : null;
    if (segs.length === 4) return reply;
    return reply?.[segs[4]] ?? null;
  }

  const row = await selectRow('feed_posts', 'id', postId);
  if (!row) return null;
  const obj = objFromRow(row, DEFS.feed_posts);
  if (segs.length === 2) {
    const withReplies = await attachFeedReplies({ [postId]: obj });
    return withReplies[postId];
  }
  return obj?.[segs[2]] ?? null;
}

async function writeFeed(segs, value, merge) {
  if (segs.length === 1) return writeRootObject(value, merge);

  const postId = segs[1];

  if (segs[2] === 'replies') {
    if (segs[3]) {
      return upsertRow(DEFS.feed_replies, segs[3], { postId, ...value }, { merge: false });
    }
    return writeRootObject(value, merge);
  }

  if (segs.length === 2) return upsertRow(DEFS.feed_posts, postId, value, { merge });

  const field = segs[2];
  const column = DEFS.feed_posts.cols[field];
  if (column) return writeColumn('feed_posts', 'id', postId, column, value);
  await upsertRow(DEFS.feed_posts, postId, { [field]: value }, { merge: true });
}

async function readPresence(segs, kind) {
  if (segs.length === 1) {
    const rows = await selectRows('presence', { filter: { column: 'kind', value: kind } });
    return mapFromRows(rows, DEFS.presence);
  }
  const { data: found, error } = await supabase
    .from('presence').select('*').eq('id', segs[1]).eq('kind', kind).maybeSingle();
  if (error) throw error;
  const row = found;
  if (!row) return null;
  const obj = objFromRow(row, DEFS.presence);
  if (segs.length === 2) return obj;
  return obj?.[segs[2]] ?? null;
}

async function readLeaderboard(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('leaderboard');
    const out = {};
    rows.forEach((row) => {
      (out[row.stat] ||= {})[row.player] = row.value;
    });
    return out;
  }
  const rows = await selectRows('leaderboard', { filter: { column: 'stat', value: segs[1] } });
  const out = {};
  rows.forEach((row) => { out[row.player] = row.value; });
  if (segs.length === 2) return out;
  const value = out[segs[2]];
  if (segs.length === 3) return value ?? null;
  return value?.[segs[3]] ?? null;
}

async function readConfig(segs) {
  if (segs.length === 1) {
    const rows = await selectRows('app_config');
    const out = {};
    rows.forEach((row) => { out[row.key] = row.value; });
    return out;
  }
  const row = await selectRow('app_config', 'key', segs[1]);
  const value = row ? row.value : null;
  if (segs.length === 2) return value;
  return value?.[segs[2]] ?? null;
}

async function readTableNode(def, rest) {
  if (!rest.length) {
    const rows = await selectRows(def.table);
    return mapFromRows(rows, def);
  }
  if (rest.length === 1) {
    const row = await selectRow(def.table, def.pk, rest[0]);
    return row ? objFromRow(row, def) : null;
  }
  const row = await selectRow(def.table, def.pk, rest[0]);
  const obj = row ? objFromRow(row, def) : null;
  return obj?.[rest[1]] ?? null;
}

async function readDocument(segs) {
  const base = joinPath(segs);
  const { data, error } = await supabase
    .from('documents')
    .select('path,value')
    .or(`path.eq.${base},path.like.${base}/*`);
  if (error) throw error;
  if (!data || !data.length) return null;

  const exact = data.find((row) => row.path === base);
  if (exact) return exact.value ?? {};

  const out = {};
  data.forEach((row) => {
    const relative = row.path.slice(base.length + 1).split('/');
    let node = out;
    relative.forEach((part, index) => {
      if (index === relative.length - 1) {
        node[part] = row.value;
      } else {
        node[part] = node[part] || {};
        node = node[part];
      }
    });
  });
  return out;
}

function applyQuery(value, constraints) {
  if (!value || typeof value !== 'object') return value;

  let entries = Object.entries(value);
  let orderKey = null;

  constraints.forEach((constraint) => {
    if (!constraint) return;
    if (constraint.type === 'orderByChild') orderKey = constraint.key;
    if (constraint.type === 'orderByKey') orderKey = '__key__';
  });

  if (orderKey) {
    entries.sort((a, b) => {
      const av = orderKey === '__key__' ? a[0] : a[1]?.[orderKey];
      const bv = orderKey === '__key__' ? b[0] : b[1]?.[orderKey];
      if (av === bv) return 0;
      if (av === undefined || av === null) return -1;
      if (bv === undefined || bv === null) return 1;
      return av > bv ? 1 : -1;
    });
  }

  constraints.forEach((constraint) => {
    if (!constraint) return;
    if (constraint.type === 'equalTo') {
      const key = constraint.key || orderKey;
      entries = entries.filter(([entryKey, entryValue]) => {
        if (key === '__key__') return entryKey === constraint.value;
        if (!key) return entryValue === constraint.value;
        return entryValue?.[key] === constraint.value;
      });
    }
  });

  constraints.forEach((constraint) => {
    if (!constraint) return;
    if (constraint.type === 'limitToLast') entries = entries.slice(-constraint.n);
    if (constraint.type === 'limitToFirst') entries = entries.slice(0, constraint.n);
  });

  const out = {};
  entries.forEach(([key, entryValue]) => { out[key] = entryValue; });
  return out;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

async function writePath(segs, value, { merge = false } = {}) {
  if (!segs.length) return writeRootObject(value, merge);

  if (value === null || value === undefined) return deletePath(segs);

  const root = segs[0];

  switch (root) {
    case 'users': return writeUsers(segs, value, merge);
    case 'pfp': return writeProfileColumn(segs[1], 'pfp_url', value);
    case 'banners': return writeProfileColumn(segs[1], 'banner_url', value);
    case 'bios': return writeProfileColumn(segs[1], 'bio', value);
    case 'ranks': return writeRanks(segs[1], value);
    case 'nicknames': return writeNicknames(segs[1], value);
    case 'playerData': return writePlayerData(segs, value, merge);
    case 'threads': return writeThreads(segs, value, merge);
    case 'posts': return writeFeed(segs, value, merge);
    case 'online-users': return writePresence(segs, value, merge, 'user');
    case 'online-staff': return writePresence(segs, value, merge, 'staff');
    case 'online-guests': return writePresence(segs, value, merge, 'guest');
    case 'leaderboard': return writeLeaderboard(segs, value);
    case 'config': return writeConfig(segs, value);
    default: break;
  }

  if (TABLE_OF_ROOT[root]) {
    const def = DEFS[TABLE_OF_ROOT[root]];
    if (segs.length === 1) return writeRootObject(value, merge);
    return upsertRow(def, segs[1], value, { merge });
  }

  return writeDocument(segs, value, merge);
}

async function writeRootObject(value, merge) {
  if (!value || typeof value !== 'object') return;
  for (const [key, entryValue] of Object.entries(value)) {
    await writePath(parsePath(key), entryValue, { merge });
  }
}

async function writeUsers(segs, value, merge) {
  if (segs.length === 1) return writeRootObject(value, merge);
  const uid = segs[1];
  if (!UUID_RE.test(uid)) throw new Error(`Invalid user id "${uid}"`);

  if (segs.length === 2) return upsertRow(DEFS.profiles, uid, value, { merge });

  const field = segs[2];
  const column = DEFS.profiles.cols[field];
  if (column) {
    const isTs = DEFS.profiles.ts.includes(column);
    return writeColumn('profiles', 'id', uid, column, isTs ? toIso(value) : value);
  }
  await upsertRow(DEFS.profiles, uid, { [field]: value }, { merge: true });
}

async function writeProfileColumn(uid, column, value) {
  if (!uid || !UUID_RE.test(uid)) throw new Error(`Invalid user id "${uid}"`);
  return writeColumn('profiles', 'id', uid, column, value === undefined ? null : value);
}

async function writeRanks(emailKey, value) {
  if (!emailKey) throw new Error('Missing e-mail key');
  const ranks = Array.isArray(value) ? value : (value ? [value] : []);
  const { error } = await supabase.from('ranks')
    .upsert({ email_key: emailKey, ranks }, { onConflict: 'email_key' });
  if (error) throw error;
}

async function writeNicknames(emailKey, value) {
  if (!emailKey) throw new Error('Missing e-mail key');
  const { error } = await supabase.from('nicknames')
    .upsert({ email_key: emailKey, nickname: value }, { onConflict: 'email_key' });
  if (error) throw error;
}

async function writePlayerData(segs, value, merge) {
  const ign = segs[1];
  if (!ign) throw new Error('Missing player name');

  if (segs.length === 2) return upsertRow(DEFS.player_data, ign, value, { merge });

  const field = segs[2];
  const column = DEFS.player_data.cols[field];
  if (column) return writeColumn('player_data', 'ign', ign, column, value);
  await upsertRow(DEFS.player_data, ign, { [field]: value }, { merge: true });
}

async function writeThreads(segs, value, merge) {
  const forumId = segs[1];
  if (!forumId) throw new Error('Missing forum id');

  if (segs.length === 2) {
    // push to a forum collection
    const id = newKey();
    await upsertRow(DEFS.threads, id, { forumId, ...value }, { merge: false });
    return;
  }

  const threadId = segs[2];

  if (segs[3] === 'replies') {
    const replyId = segs[4] || newKey();
    const payload = { forumId, threadId, ...value };
    // An edit is a merge, so the quote and the other fields stay on the post.
    await upsertRow(DEFS.posts, replyId, payload, { merge: merge !== false });
    await supabase.from('threads')
      .update({ last_activity: new Date().toISOString() })
      .eq('id', threadId);
    return;
  }

  if (typeof value !== 'object') return;

  await upsertRow(DEFS.threads, threadId, { forumId, ...value }, { merge: merge !== false });
}

async function writePresence(segs, value, merge, kind) {
  if (segs.length === 1) return writeRootObject(value, merge);
  const id = segs[1];
  if (value === null || value === undefined) {
    const { error } = await supabase.from('presence').delete().eq('id', id);
    if (error) throw error;
    return;
  }
  const payload = { ...value, kind, id };
  if (typeof payload.lastSeen === 'undefined' && typeof payload.timestamp === 'undefined') {
    payload.lastSeen = Date.now();
  }
  await upsertRow(DEFS.presence, id, payload, { merge: true });
}

async function writeLeaderboard(segs, value) {
  if (segs.length < 2) {
    if (value && typeof value === 'object') {
      for (const [stat, entries] of Object.entries(value)) {
        await writeLeaderboard(['leaderboard', stat], entries);
      }
    }
    return;
  }
  const stat = segs[1];

  if (segs.length === 2) {
    if (typeof value !== 'object' || value === null) return;
    const rows = Object.entries(value).map(([player, entryValue]) => ({
      stat, player, value: entryValue, updated_at: new Date().toISOString()
    }));
    if (!rows.length) return;
    const { error } = await supabase.from('leaderboard').upsert(rows, { onConflict: 'stat,player' });
    if (error) throw error;
    return;
  }

  const player = segs[2];
  if (value === null || value === undefined) {
    const { error } = await supabase.from('leaderboard').delete().eq('stat', stat).eq('player', player);
    if (error) throw error;
    return;
  }
  const { error } = await supabase.from('leaderboard')
    .upsert({ stat, player, value, updated_at: new Date().toISOString() }, { onConflict: 'stat,player' });
  if (error) throw error;
}

async function writeConfig(segs, value) {
  if (segs.length === 1) return writeRootObject(value, false);
  const key = segs[1];
  const { error } = await supabase.from('app_config')
    .upsert({ key, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) throw error;
}

async function writeDocument(segs, value, merge) {
  const path = joinPath(segs);
  if (typeof value === 'object' && value !== null && !merge) {
    // replace the whole subtree
    const { error: deleteError } = await supabase
      .from('documents').delete().or(`path.eq.${path},path.like.${path}/*`);
    if (deleteError) throw deleteError;
  }
  const { error } = await supabase.from('documents')
    .upsert({ path, value, updated_at: new Date().toISOString() }, { onConflict: 'path' });
  if (error) throw error;
}

async function deletePath(segs) {
  const root = segs[0];

  if (root === 'users' && segs.length >= 2) {
    if (segs.length === 2) {
      await supabase.from('profiles').delete().eq('id', segs[1]);
    } else {
      const column = DEFS.profiles.cols[segs[2]];
      if (column) await writeColumn('profiles', 'id', segs[1], column, null);
    }
    return;
  }

  if (root === 'pfp' && segs[1]) return writeColumn('profiles', 'id', segs[1], 'pfp_url', null);
  if (root === 'banners' && segs[1]) return writeColumn('profiles', 'id', segs[1], 'banner_url', null);
  if (root === 'bios' && segs[1]) return writeColumn('profiles', 'id', segs[1], 'bio', '');
  if (root === 'ranks' && segs[1]) return writeRanks(segs[1], []);
  if (root === 'nicknames' && segs[1]) {
    await supabase.from('nicknames').delete().eq('email_key', segs[1]);
    return;
  }
  if (root === 'playerData' && segs[1]) {
    if (segs.length === 2) {
      await supabase.from('player_data').delete().eq('ign', segs[1]);
    }
    return;
  }
  if (root === 'threads' && segs[1]) {
    if (segs[3] === 'replies' && segs[4]) {
      await supabase.from('posts').delete().eq('id', segs[4]);
      return;
    }
    if (segs.length >= 3) {
      await supabase.from('threads').delete().eq('id', segs[2]);
      return;
    }
  }
  if (root === 'posts' && segs[1]) {
    if (segs[2] === 'replies' && segs[3]) {
      await supabase.from('feed_replies').delete().eq('id', segs[3]);
      return;
    }
    await supabase.from('feed_posts').delete().eq('id', segs[1]);
    return;
  }
  if (['online-users', 'online-staff', 'online-guests'].includes(root) && segs[1]) {
    await supabase.from('presence').delete().eq('id', segs[1]);
    return;
  }
  if (root === 'leaderboard' && segs[2]) {
    await supabase.from('leaderboard').delete().eq('stat', segs[1]).eq('player', segs[2]);
    return;
  }
  if (root === 'config' && segs[1]) {
    await supabase.from('app_config').delete().eq('key', segs[1]);
    return;
  }
  if (TABLE_OF_ROOT[root] && segs[1]) {
    await deleteRow(DEFS[TABLE_OF_ROOT[root]], segs[1]);
    return;
  }

  const path = joinPath(segs);
  const { error } = await supabase
    .from('documents').delete().or(`path.eq.${path},path.like.${path}/*`);
  if (error) throw error;
}

async function handleOps(segs, ops) {
  const root = segs[0];
  for (const [field, op] of Object.entries(ops)) {
    if (op.__op === 'timestamp') continue;

    if (op.__op === 'increment') {
      if (root === 'users' && field === 'messageCount' && UUID_RE.test(segs[1] || '')) {
        const { error } = await supabase.rpc('increment_profile_counter', {
          p_uid: segs[1], p_field: 'message_count', p_delta: op.value
        });
        if (error) throw error;
        continue;
      }
      if (root === 'playerData' && ['gold', 'points', 'playtime'].includes(field)) {
        const { error } = await supabase.rpc('add_player_balance', {
          p_ign: segs[1], p_column: field, p_delta: op.value
        });
        if (error) throw error;
        continue;
      }
      // Fallback: read, add, write.
      const current = await readPath(segs);
      const baseValue = Number(current?.[field] || 0);
      await writePath(segs, { [field]: baseValue + op.value }, { merge: true });
    }
  }
}

// ---------------------------------------------------------------------------
// Public API (Firebase shaped)
// ---------------------------------------------------------------------------

export function ref(_db, path = '') {
  return { __type: 'db-ref', path: String(path).replace(/^\/+|\/+$/g, '') };
}

export function child(refObj, path) {
  return { ...refObj, path: [refObj.path, String(path)].filter(Boolean).join('/') };
}

export function query(refObj, ...constraints) {
  return { ...refObj, constraints: [...(refObj.constraints || []), ...constraints.filter(Boolean)] };
}

export function orderByChild(key) { return { type: 'orderByChild', key }; }
export function orderByKey() { return { type: 'orderByKey' }; }
export function orderByValue() { return { type: 'orderByValue' }; }
export function limitToLast(n) { return { type: 'limitToLast', n: Number(n) }; }
export function limitToFirst(n) { return { type: 'limitToFirst', n: Number(n) }; }
export function startAt() { return null; }
export function endAt() { return null; }
export function equalTo(value, key) { return { type: 'equalTo', value, key }; }

class DataSnapshot {
  constructor(key, value) {
    this.key = key ?? null;
    this._value = value === undefined ? null : value;
  }
  val() { return clone(this._value); }
  exists() { return this._value !== null && this._value !== undefined; }
  forEach(callback) {
    if (!this.exists() || typeof this._value !== 'object') return false;
    for (const [key, value] of Object.entries(this._value)) {
      if (callback(new DataSnapshot(key, value)) === true) return true;
    }
    return false;
  }
  numChildren() {
    if (!this.exists() || typeof this._value !== 'object') return 0;
    return Object.keys(this._value).length;
  }
  child(path) {
    const parts = parsePath(path);
    let value = this._value;
    for (const part of parts) value = value ? value[part] : null;
    return new DataSnapshot(parts[parts.length - 1], value ?? null);
  }
  toJSON() { return clone(this._value); }
}

function specsFor(target) {
  const segs = parsePath(target?.path);
  return { segs, constraints: target?.constraints || [] };
}

export async function get(target) {
  const spec = specsFor(target);
  const value = await readSpec(spec);
  return new DataSnapshot(spec.segs[spec.segs.length - 1], value);
}

export async function set(target, value) {
  const spec = specsFor(target);
  await writePath(spec.segs, value, { merge: false });
}

export async function update(target, values) {
  const spec = specsFor(target);
  if (values === null || values === undefined) return;

  // Root level update: every key is a full path, and the value can be a
  // plain string or number (bio, picture). Write it straight to the path.
  if (!spec.segs.length) {
    if (typeof values !== 'object') return;
    for (const [key, value] of Object.entries(values)) {
      const segs = parsePath(key);
      if (isOp(value)) await handleOps(segs, { [segs[segs.length - 1]]: value });
      else await writePath(segs, value, { merge: true });
    }
    return;
  }

  // A scalar at a field path is a plain write, not a merge of fields.
  if (typeof values !== 'object') {
    await writePath(spec.segs, values, { merge: true });
    return;
  }

  const ops = {};
  const plain = {};
  Object.entries(values).forEach(([key, value]) => {
    if (isOp(value)) ops[key] = value;
    else plain[key] = value;
  });

  if (Object.keys(plain).length) {
    await writePath(spec.segs, plain, { merge: true });
  }
  if (Object.keys(ops).length) {
    await handleOps(spec.segs, ops);
  }
}

export async function remove(target) {
  const spec = specsFor(target);
  await deletePath(spec.segs);
}

export async function push(target, value) {
  const spec = specsFor(target);
  const key = newKey();
  const newRef = { __type: 'db-ref', path: joinPath([...spec.segs, key]) };

  if (value !== undefined && value !== null) {
    if (spec.segs[0] === 'threads' && spec.segs.length === 2) {
      await upsertRow(DEFS.threads, key, { forumId: spec.segs[1], ...value }, { merge: false });
    } else if (spec.segs[0] === 'threads' && spec.segs[3] === 'replies') {
      await upsertRow(DEFS.posts, key, {
        forumId: spec.segs[1], threadId: spec.segs[2], ...value
      }, { merge: false });
      await supabase.from('threads')
        .update({ last_activity: new Date().toISOString() })
        .eq('id', spec.segs[2]);
    } else {
      await writePath(newRef.path.split('/'), value, { merge: false });
    }
  }
  return newRef;
}

// Disconnect handling: mark the node offline when the tab closes.
const disconnectPaths = new Set();

function registerDisconnect(path) {
  if (disconnectPaths.has(path)) return;
  disconnectPaths.add(path);
  const cleanup = () => {
    const segs = parsePath(path);
    // Remove the presence row. fetch keepalive survives page unload.
    if (['online-users', 'online-staff', 'online-guests'].includes(segs[0]) && segs[1]) {
      try {
        supabase.from('presence').delete().eq('id', segs[1]).then(() => {}, () => {});
      } catch (_) { /* ignore */ }
    }
  };
  window.addEventListener('pagehide', cleanup);
  window.addEventListener('beforeunload', cleanup);
}

export function onDisconnect(target) {
  const spec = specsFor(target);
  const path = joinPath(spec.segs);
  return {
    async remove() { registerDisconnect(path); },
    async set() { registerDisconnect(path); },
    async cancel() {}
  };
}

// ---------------------------------------------------------------------------
// Realtime
// ---------------------------------------------------------------------------

function realtimeSpec(segs) {
  const root = segs[0] || '';
  if (root === '.info') return null;

  if (root === 'users' || root === 'pfp' || root === 'bios') {
    return {
      table: 'profiles',
      filter: segs[1] && UUID_RE.test(segs[1]) ? { column: 'id', value: segs[1] } : null
    };
  }
  if (root === 'ranks') return { table: 'ranks', filter: null };
  if (root === 'nicknames') return { table: 'nicknames', filter: null };
  if (root === 'playerData') return { table: 'player_data', filter: null };
  if (root === 'news') return { table: 'news', filter: null };
  if (root === 'posts') {
    if (segs[2] === 'replies') {
      return { table: 'feed_replies', filter: { column: 'post_id', value: segs[1] } };
    }
    return { table: 'feed_posts', filter: null };
  }
  if (root === 'threads') {
    if (segs[3] === 'replies') return { table: 'posts', filter: { column: 'thread_id', value: segs[2] } };
    if (segs[1]) return { table: 'threads', filter: { column: 'forum_id', value: segs[1] } };
    return { table: 'threads', filter: null };
  }
  if (['online-users', 'online-staff', 'online-guests'].includes(root)) {
    const kind = root === 'online-users' ? 'user' : root === 'online-staff' ? 'staff' : 'guest';
    return { table: 'presence', filter: { column: 'kind', value: kind } };
  }
  if (root === 'leaderboard') {
    return { table: 'leaderboard', filter: segs[1] ? { column: 'stat', value: segs[1] } : null };
  }
  if (root === 'config') return { table: 'app_config', filter: null };
  if (TABLE_OF_ROOT[root]) return { table: DEFS[TABLE_OF_ROOT[root]].table, filter: null };
  return { table: 'documents', filter: null };
}

export function onValue(target, callback, errorCallback) {
  const spec = specsFor(target);
  let closed = false;
  let timer = null;
  let channel = null;

  const run = async () => {
    try {
      const value = await readSpec(spec);
      if (!closed) callback(new DataSnapshot(spec.segs[spec.segs.length - 1], value));
    } catch (error) {
      if (errorCallback) errorCallback(error);
      else console.error('[Supabase DB] read failed:', error);
    }
  };

  run();

  const rt = realtimeSpec(spec.segs);
  if (rt) {
    const channelName = `tn-${rt.table}-${Math.random().toString(36).slice(2, 10)}`;
    const config = { event: '*', schema: 'public', table: rt.table };
    if (rt.filter && rt.filter.value !== undefined && rt.filter.value !== null) {
      config.filter = `${rt.filter.column}=eq.${rt.filter.value}`;
    }
    try {
      channel = supabase.channel(channelName)
        .on('postgres_changes', config, () => {
          clearTimeout(timer);
          timer = setTimeout(run, 150);
        })
        .subscribe((status) => {
          if (status === 'CHANNEL_ERROR') {
            console.warn(`[Supabase DB] realtime channel error on ${rt.table}`);
          }
        });
    } catch (error) {
      console.warn('[Supabase DB] realtime disabled:', error);
    }
  }

  return () => {
    closed = true;
    clearTimeout(timer);
    if (channel) supabase.removeChannel(channel);
  };
}

// Names used by the old window.supabaseApp global.
export const dbApi = {
  ref, onValue, get, set, update, push, remove, child,
  query, orderByChild, orderByKey, limitToLast, limitToFirst, equalTo,
  serverTimestamp, increment, onDisconnect
};
