'use strict';

/**
 * Website data sync, run from the bot. The old sync jobs (GitHub Actions and
 * the Render bridge) stopped updating the site, so the bot now does the work:
 *
 *  - syncPlayers(): `ob playerinfo <name>` over RCON -> public.players
 *    (the Players page and each player profile read this table) and the
 *    player leaderboards (kills, levels, playtime, deaths, mobkills,
 *    blocksmined, money) from the same numbers.
 *  - syncBridge():  the rcon-bridge sync (player_data, forum activity points,
 *    island top, pending shop purchases). After it, the player leaderboards
 *    are written again from `players`, so the leaderboard matches the player
 *    profiles instead of the lower vanilla PAPI counters.
 *
 * Both jobs use one shared RCON connection and run one at a time.
 */
require('./config'); // loads discord-bot/.env and the root .env before the modules below read it
const rcon = require('../../rcon-bridge/src/rcon.js');
const parser = require('../../rcon-bridge/src/parser.js');
const store = require('../../rcon-bridge/src/supabase.js');
const { cleanRankPrefix } = require('./stats');
const { adminClient } = require('../../netlify/functions/_lib/supabase.js');

// leaderboard stat -> [players.data field, multiplier]
const LEADERBOARD_FIELDS = [
  ['kills', 'kills', 1],
  ['levels', 'level', 1],
  ['playtime', 'playtime_minutes', 60], // the site shows seconds
  ['deaths', 'deaths', 1],
  ['mobkills', 'mob_kills', 1],
  ['blocksmined', 'blocks_mined', 1],
  ['money', 'balance', 1]
];

let chain = Promise.resolve();
let roster = new Set();

// Run RCON work one job at a time; the RCON client answers one command at a time.
function withLock(fn) {
  const run = chain.then(fn, fn);
  chain = run.then(() => {}, () => {});
  return run;
}

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Names of the players that are online now ("... online: A, B" or "...: A, B").
async function onlineNames() {
  const out = await rcon.sendCommand('list');
  const names = [];
  for (const line of String(out || '').split(/\r?\n/)) {
    const parts = line.split(':');
    if (parts.length < 2) continue;
    for (const token of parts[parts.length - 1].split(',')) {
      const name = parser.cleanName(token);
      if (name.length >= 3 && name.length <= 16) names.push(name);
    }
  }
  return names;
}

async function fetchPlayerInfo(name) {
  const out = await rcon.sendCommand('ob playerinfo ' + name);
  const line = String(out || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.startsWith('{') && s.endsWith('}'));
  if (!line) return null;
  try {
    return JSON.parse(line);
  } catch (_) {
    return null;
  }
}

// Map one `ob playerinfo` answer to the JSON shape the website reads in
// public.players.data. Old keys that the site still uses are kept.
function toSiteData(info, existing) {
  const base = existing && typeof existing === 'object' ? existing : {};
  const kills = num(info.kills);
  const deaths = num(info.deaths);
  return {
    ...base,
    uuid: info.uuid || base.uuid || null,
    online: Boolean(info.online),
    rank: info.rank || base.rank || 'default',
    rank_prefix: cleanRankPrefix(info.rankPrefix, info.rank),
    level: num(info.level),
    level_name: info.levelName || '',
    level_stage: info.levelStage || '',
    title: info.title || '',
    clan: info.clan || null,
    first_join: num(info.firstJoin) || base.first_join || null,
    playtime_minutes: num(info.playtimeMinutes),
    playtime: info.playtime || '',
    balance: num(info.balance),
    kills,
    deaths,
    kd: deaths > 0 ? Number((kills / deaths).toFixed(2)) : kills,
    mob_kills: num(info.mobKills),
    boss_kills: num(info.bossKills),
    blocks_mined: num(info.blocksMined),
    blocks_placed: num(info.blocksPlaced),
    fish_caught: num(info.fishCaught),
    crops_harvested: num(info.cropsHarvested),
    distance_walked: num(info.distanceWalked),
    biomes: num(info.biomes),
    worlds: num(info.worlds),
    updated_at: Date.now()
  };
}

async function publishPlayerLeaderboards(byIgn) {
  const entries = Object.entries(byIgn || {});
  if (entries.length === 0) return;
  for (const [stat, field, factor] of LEADERBOARD_FIELDS) {
    const data = {};
    for (const [ign, d] of entries) {
      const value = Number(d && d[field]);
      if (Number.isFinite(value)) data[ign] = factor === 1 ? value : value * factor;
    }
    if (Object.keys(data).length === 0) continue;
    try {
      await store.updateLeaderboard(stat, data);
    } catch (e) {
      console.warn(`[SiteSync] leaderboard ${stat} failed: ${e.message}`);
    }
  }
}

async function syncPlayers() {
  return withLock(async () => {
    const db = adminClient();

    // Who to ask for: online players + known rows in players / player_data.
    const names = new Map(); // lower case -> name to ask for
    for (const n of roster) names.set(n.toLowerCase(), n);
    try {
      for (const n of await onlineNames()) names.set(n.toLowerCase(), n);
    } catch (e) {
      console.warn('[SiteSync] list failed:', e.message);
    }

    const existing = new Map(); // lower case -> { ign, data }
    try {
      const { data, error } = await db.from('players').select('ign,data');
      if (error) throw error;
      for (const row of data || []) {
        if (!row || !row.ign) continue;
        existing.set(String(row.ign).toLowerCase(), row);
        names.set(String(row.ign).toLowerCase(), row.ign);
      }
    } catch (e) {
      console.warn('[SiteSync] could not read players table:', e.message);
    }
    try {
      const { data, error } = await db.from('player_data').select('ign');
      if (error) throw error;
      for (const row of data || []) {
        if (row && row.ign) names.set(String(row.ign).toLowerCase(), row.ign);
      }
    } catch (_) { /* optional list */ }

    let updated = 0;
    const nextRoster = new Set();
    const fresh = {};
    for (const name of names.values()) {
      let info = null;
      try {
        info = await fetchPlayerInfo(name);
      } catch (e) {
        console.warn(`[SiteSync] RCON failed for ${name}: ${e.message}`);
        await rcon.disconnect().catch(() => {});
        break; // RCON unreachable, try again on the next run
      }
      if (!info || !info.found) continue;
      const canonical = String(info.name || name);
      const row = existing.get(canonical.toLowerCase()) || existing.get(name.toLowerCase());
      const ign = row ? row.ign : canonical;
      const data = toSiteData(info, row ? row.data : null);
      const { error } = await db
        .from('players')
        .upsert({ ign, data, updated_at: new Date().toISOString() }, { onConflict: 'ign' });
      if (error) {
        console.warn(`[SiteSync] upsert ${ign} failed: ${error.message}`);
        continue;
      }
      nextRoster.add(ign);
      fresh[ign] = data;
      updated++;
    }
    if (nextRoster.size > 0) roster = nextRoster;
    await publishPlayerLeaderboards(fresh);
    return { scanned: names.size, updated };
  });
}

async function syncBridge() {
  return withLock(async () => {
    // rcon-bridge loads its player list from Supabase (player_data + money
    // leaderboard). Add our roster so the first run also covers every player.
    const updater = require('../../rcon-bridge/src/updater.js');
    for (const name of roster) updater.knownPlayers.add(name);

    await updater.sync();
    const islandCount = await updater.syncIslandTop();
    const delivered = await updater.deliverPendingPurchases();

    // updater.sync() refreshes the leaderboards from PAPI counters; write the
    // player leaderboards again from real `ob playerinfo` numbers so they match
    // the player profiles and /info.
    let playersSynced = 0;
    try {
      const db = adminClient();
      const { data, error } = await db.from('players').select('ign,data');
      if (error) throw error;
      const map = {};
      for (const row of data || []) if (row && row.ign) map[row.ign] = row.data || {};
      playersSynced = Object.keys(map).length;
      await publishPlayerLeaderboards(map);
    } catch (e) {
      console.warn('[SiteSync] leaderboard refresh failed:', e.message);
    }
    return { players: playersSynced, islands: islandCount, delivered };
  });
}

module.exports = { syncPlayers, syncBridge, toSiteData };
