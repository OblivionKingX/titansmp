const { createClient } = require('@supabase/supabase-js');
require('dotenv').config();

const PAGE_SIZE = 1000;

function toIso(value) {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number') return new Date(value).toISOString();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

function toMillis(value) {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Service-role Supabase client for the RCON bridge.
 *
 * Replaces the old Firebase Admin service. Every method writes to a normal
 * Supabase table, so the website and the bridge share one source of truth.
 */
class SupabaseService {
  constructor() {
    this.client = null;
    this.ready = false;
    // Kept so old guards such as `if (!store.db)` keep working.
    this.db = null;
    this.init();
  }

  init() {
    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

    const missing = [];
    if (!url) missing.push('SUPABASE_URL');
    if (!key) missing.push('SUPABASE_SERVICE_ROLE_KEY');

    if (missing.length) {
      console.error(`[Supabase] Missing environment variable(s): ${missing.join(', ')}`);
      console.error('[Supabase] Add them to .env or to the deployment environment, then restart the bridge.');
      process.exit(1);
    }

    try {
      this.client = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
        realtime: { params: { eventsPerSecond: 5 } }
      });
      this.ready = true;
      this.db = { kind: 'supabase' };
      console.log('[Supabase] Service client initialized.');
    } catch (error) {
      console.error('[Supabase] Initialization error:', error.message);
      process.exit(1);
    }
  }

  // -------------------------------------------------------------------------
  // Low level helpers
  // -------------------------------------------------------------------------

  async selectAll(table, { filterColumn, filterValue, columns = '*' } = {}) {
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      let builder = this.client.from(table).select(columns).range(from, from + PAGE_SIZE - 1);
      if (filterColumn) builder = builder.eq(filterColumn, filterValue);
      const { data, error } = await builder;
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
    return rows;
  }

  async selectOne(table, column, value, columns = '*') {
    const { data, error } = await this.client
      .from(table).select(columns).eq(column, value).maybeSingle();
    if (error) throw error;
    return data || null;
  }

  // -------------------------------------------------------------------------
  // Player data
  // -------------------------------------------------------------------------

  /**
   * Returns the stored player node: gold, points, playtime plus every extra
   * field kept in the `data` JSONB column (rank, lastPlaytime, ...).
   */
  async getPlayerData(ign) {
    if (!ign) return null;
    const row = await this.selectOne('player_data', 'ign', ign);
    if (!row) return null;
    return {
      ...(row.data || {}),
      gold: Number(row.gold || 0),
      points: Number(row.points || 0),
      playtime: Number(row.playtime || 0),
      __data: row.data || {}
    };
  }

  /**
   * Merges metadata into player_data. gold/points/playtime are real columns,
   * everything else (rank, lastPlaytime, forum point counters) goes to JSONB.
   */
  async updatePlayerMetadata(ign, metadata) {
    if (!ign || !metadata || !Object.keys(metadata).length) return;

    const patch = { ign };
    const extra = {};

    Object.entries(metadata).forEach(([key, value]) => {
      if (key === 'gold' || key === 'points' || key === 'playtime') {
        const num = Number(value);
        patch[key] = Number.isFinite(num) ? Math.trunc(num) : 0;
      } else if (key.startsWith('__')) {
        return;
      } else {
        extra[key] = value;
      }
    });

    if (Object.keys(extra).length) {
      const existing = await this.selectOne('player_data', 'ign', ign, 'data');
      patch.data = { ...(existing?.data || {}), ...extra };
    }

    patch.updated_at = new Date().toISOString();

    const { error } = await this.client
      .from('player_data').upsert(patch, { onConflict: 'ign' });
    if (error) throw error;
  }

  /** Raw per-player stat blob (old Firebase node: players/<name>). */
  async updatePlayerStats(playerName, stats) {
    if (!playerName || !stats) return;
    const existing = await this.selectOne('players', 'ign', playerName, 'data');
    const { error } = await this.client.from('players').upsert({
      ign: playerName,
      data: { ...(existing?.data || {}), ...stats },
      updated_at: new Date().toISOString()
    }, { onConflict: 'ign' });
    if (error) throw error;
  }

  /** Every player name ever stored: player_data + the money leaderboard. */
  async getAllPlayerNames() {
    const names = new Set();

    const playerRows = await this.selectAll('player_data', { columns: 'ign' });
    playerRows.forEach((row) => { if (row.ign) names.add(row.ign); });

    const leaderboardRows = await this.selectAll('leaderboard', {
      filterColumn: 'stat', filterValue: 'money', columns: 'player'
    });
    leaderboardRows.forEach((row) => { if (row.player) names.add(row.player); });

    return Array.from(names);
  }

  // -------------------------------------------------------------------------
  // Leaderboards
  // -------------------------------------------------------------------------

  async updateLeaderboard(stat, data) {
    if (!stat || !data || !Object.keys(data).length) return;

    const updatedAt = new Date().toISOString();
    const rows = Object.entries(data).map(([player, value]) => ({
      stat,
      player,
      value,
      updated_at: updatedAt
    }));

    const chunkSize = 500;
    for (let i = 0; i < rows.length; i += chunkSize) {
      const chunk = rows.slice(i, i + chunkSize);
      const { error } = await this.client
        .from('leaderboard').upsert(chunk, { onConflict: 'stat,player' });
      if (error) throw error;
    }

    console.log(`[Supabase] ${stat} leaderboard updated successfully (${rows.length} rows).`);
  }

  // -------------------------------------------------------------------------
  // Point transactions
  // -------------------------------------------------------------------------

  async logPointTransaction({ playerName, amount, type, description, timestamp }) {
    if (!playerName) return;
    const { error } = await this.client.from('point_transactions').insert({
      player_name: playerName,
      amount: Math.trunc(Number(amount) || 0),
      type: type || null,
      description: description || null,
      created_at: toIso(timestamp) || new Date().toISOString()
    });
    if (error) throw error;
  }

  // -------------------------------------------------------------------------
  // Accounts
  // -------------------------------------------------------------------------

  async getProfileUsername(uid) {
    if (!uid) return null;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(String(uid))) return null;
    const row = await this.selectOne('profiles', 'id', uid, 'username');
    return row ? row.username || null : null;
  }

  // -------------------------------------------------------------------------
  // Forum data
  // -------------------------------------------------------------------------

  /**
   * All threads with their replies, shaped like the old Firebase tree:
   * [{ forumId, threadId, title, authorUid, timestamp, replies: [...] }]
   */
  async getAllThreadsWithReplies() {
    const threadRows = await this.selectAll('threads', {
      columns: 'id,forum_id,title,content,author_uid,author_name,created_at,last_activity,status'
    });
    const postRows = await this.selectAll('posts', {
      columns: 'id,thread_id,forum_id,content,author_uid,author_name,created_at'
    });

    const repliesByThread = new Map();
    postRows.forEach((post) => {
      if (!repliesByThread.has(post.thread_id)) repliesByThread.set(post.thread_id, []);
      repliesByThread.get(post.thread_id).push({
        id: post.id,
        forumId: post.forum_id,
        content: post.content,
        authorUid: post.author_uid,
        authorName: post.author_name,
        timestamp: toMillis(post.created_at)
      });
    });

    return threadRows.map((thread) => ({
      forumId: thread.forum_id,
      threadId: thread.id,
      title: thread.title,
      content: thread.content,
      authorUid: thread.author_uid,
      authorName: thread.author_name,
      status: thread.status,
      timestamp: toMillis(thread.created_at),
      lastActivity: toMillis(thread.last_activity),
      replies: repliesByThread.get(thread.id) || []
    }));
  }

  // -------------------------------------------------------------------------
  // App config (small key/value store)
  // -------------------------------------------------------------------------

  async getConfig(key, fallback = null) {
    const row = await this.selectOne('app_config', 'key', key, 'value');
    if (!row || row.value === null || row.value === undefined) return fallback;
    return row.value;
  }

  async setConfig(key, value) {
    const { error } = await this.client.from('app_config').upsert({
      key,
      value,
      updated_at: new Date().toISOString()
    }, { onConflict: 'key' });
    if (error) throw error;
  }

  // -------------------------------------------------------------------------
  // Pending shop purchases
  // -------------------------------------------------------------------------

  async getPendingPurchases() {
    // "Not delivered" is false or NULL in older rows.
    const rows = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await this.client
        .from('pending_purchases')
        .select('*')
        .or('delivered.eq.false,delivered.is.null')
        .order('created_at', { ascending: true })
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE_SIZE) break;
    }
    return rows.map((row) => ({
      id: row.id,
      ign: row.ign,
      buyerIgn: row.buyer_ign,
      itemId: row.item_id,
      commands: row.commands || [],
      goldDeducted: Number(row.gold_deducted || 0),
      delivered: Boolean(row.delivered),
      timestamp: toMillis(row.created_at)
    }));
  }

  async markPendingPurchaseDelivered(id) {
    if (!id) return;
    const { error } = await this.client
      .from('pending_purchases').update({ delivered: true }).eq('id', id);
    if (error) throw error;
  }
}

module.exports = new SupabaseService();
module.exports.SupabaseService = SupabaseService;
