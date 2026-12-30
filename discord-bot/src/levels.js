'use strict';

/**
 * Member leveling (replaces AmariBot, 30 Dec 2026).
 *
 * - Every normal message gives 15 to 25 XP (one time per minute per member).
 * - Level up: XP needed for level L = 5 * L^2 + 50 * L (level 1 = 55 XP).
 * - Level-up messages go to the level-up channel only (settings.levelUpChannelId,
 *   #🏆・level-up). If no level-up channel is set, the channel where the member
 *   wrote is used. If the set channel is not available, the message is skipped
 *   and nothing is posted in the channel where the member wrote.
 * - `:?rank` and `:?top` work as text commands; `/rank [user]` is a slash command.
 * - XP is stored in Supabase `documents` rows: path discord_levels/<guild>/<user>,
 *   value { xp, messages, name }.
 */
const { MessageFlags } = require('discord.js');
const { brandEmbed, COLORS } = require('./brand');

const XP_MIN = 15;
const XP_MAX = 25;
const XP_COOLDOWN_MS = 60 * 1000;
const PATH_PREFIX = 'discord_levels/';

const cache = new Map();
const lastXpAt = new Map();

function xpForLevel(level) {
  const l = Math.max(0, Math.floor(Number(level) || 0));
  return 5 * l * l + 50 * l;
}

function levelForXp(xp) {
  const value = Math.max(0, Number(xp) || 0);
  let level = 0;
  while (level < 1000 && value >= xpForLevel(level + 1)) level++;
  return level;
}

function progressForXp(xp) {
  const value = Math.max(0, Number(xp) || 0);
  const level = levelForXp(value);
  const cur = xpForLevel(level);
  const next = xpForLevel(level + 1);
  const into = value - cur;
  const need = Math.max(1, next - cur);
  return { level, xp: value, cur, next, into, need, pct: Math.min(1, Math.max(0, into / need)) };
}

function progressBar(pct, size = 10) {
  const n = Math.max(1, Number(size) || 10);
  const filled = Math.max(0, Math.min(n, Math.round((Number(pct) || 0) * n)));
  return '▰'.repeat(filled) + '▱'.repeat(n - filled);
}

function levelPath(guildId, userId) {
  return `${PATH_PREFIX}${guildId}/${userId}`;
}

function cacheKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

function cleanValue(v) {
  let value = v;
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch (_) { value = {}; }
  }
  value = value || {};
  return {
    xp: Math.max(0, Number(value.xp) || 0),
    messages: Math.max(0, Number(value.messages) || 0),
    name: String(value.name || '')
  };
}

async function loadProfile(db, guildId, userId) {
  const key = cacheKey(guildId, userId);
  if (cache.has(key)) return cache.get(key);
  let profile = { xp: 0, messages: 0, name: '' };
  if (db) {
    try {
      const { data, error } = await db.from('documents').select('value').eq('path', levelPath(guildId, userId)).maybeSingle();
      if (error && error.code !== 'PGRST116') throw error;
      if (data && data.value !== undefined && data.value !== null) profile = cleanValue(data.value);
    } catch (_) {
      // Do not cache or save after a read error: a zero profile would wipe
      // the member's real XP on the next save.
      return null;
    }
  }
  cache.set(key, profile);
  return profile;
}

async function saveProfile(db, guildId, userId, profile) {
  if (!db) return false;
  try {
    const { error } = await db.from('documents').upsert({
      path: levelPath(guildId, userId),
      value: { xp: profile.xp, messages: profile.messages, name: profile.name || '' },
      updated_at: new Date().toISOString()
    }, { onConflict: 'path' });
    return !error;
  } catch (_) {
    return false;
  }
}

async function addXp(db, guildId, userId, amount, name) {
  const profile = await loadProfile(db, guildId, userId);
  if (!profile) return { profile: null, before: 0, after: 0, leveledUp: false, saved: false, error: 'db-error' };
  const before = levelForXp(profile.xp);
  profile.xp += Math.max(0, Number(amount) || 0);
  profile.messages += 1;
  if (name) profile.name = String(name).slice(0, 64);
  const after = levelForXp(profile.xp);
  const saved = await saveProfile(db, guildId, userId, profile);
  return { profile, before, after, leveledUp: after > before, saved };
}

async function getLeaderboard(db, guildId, limit = 10) {
  const rows = new Map();
  const prefix = `${PATH_PREFIX}${guildId}/`;
  if (db) {
    try {
      const { data, error } = await db.from('documents').select('path,value').like('path', `${prefix}%`);
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          const id = String(row.path || '').slice(prefix.length);
          if (!/^\d+$/.test(id)) continue;
          const v = cleanValue(row.value);
          rows.set(id, { userId: id, xp: v.xp, messages: v.messages, name: v.name });
        }
      }
    } catch (_) { /* use the in-memory cache only */ }
  }
  for (const [key, value] of cache) {
    if (!key.startsWith(`${guildId}:`)) continue;
    const id = key.slice(guildId.length + 1);
    rows.set(id, { userId: id, xp: value.xp, messages: value.messages, name: value.name || '' });
  }
  const list = [...rows.values()].sort((a, b) => b.xp - a.xp || b.messages - a.messages);
  return list.slice(0, Math.max(1, Number(limit) || 10));
}

function rankEmbed({ name, rank, total, xp, messages }) {
  const p = progressForXp(xp);
  const title = `Rank · ${String(name || 'Member').slice(0, 60)}`;
  const embed = brandEmbed(title, `**${progressBar(p.pct)}** ${Math.round(p.pct * 100)}%`);
  embed.addFields(
    { name: 'Rank', value: rank ? `#${rank} of ${total}` : `#${total}`, inline: true },
    { name: 'Level', value: `**${p.level}**`, inline: true },
    { name: 'XP', value: `${p.into} / ${p.need}`, inline: true },
    { name: 'Messages', value: String(messages || 0), inline: true }
  );
  return embed;
}

async function rankFor(db, guildId, userId, fallbackName) {
  const loaded = db ? await loadProfile(db, guildId, userId) : null;
  const profile = loaded || { xp: 0, messages: 0, name: '' };
  const top = db ? await getLeaderboard(db, guildId, 1000) : [];
  const idx = top.findIndex((r) => r.userId === userId);
  const rank = idx >= 0 ? idx + 1 : 0;
  const total = idx >= 0 ? top.length : top.length + 1;
  return rankEmbed({ name: profile.name || fallbackName || 'Member', rank, total, xp: profile.xp, messages: profile.messages });
}

function topEmbed(list) {
  if (!list.length) return brandEmbed('Level Leaderboard', 'No one has XP yet. Write a message to start!');
  const lines = list.map((r, i) => `**#${i + 1}** ${r.name || `<@${r.userId}>`} — Level **${levelForXp(r.xp)}** · ${r.xp} XP`);
  return brandEmbed('Level Leaderboard', lines.join('\n'));
}

function displayNameOf(message) {
  const member = message.member;
  const author = message.author || {};
  return (member && member.displayName) || author.globalName || author.username || 'Member';
}

async function replyRank(message, { db, guildId, userId, fallbackName, log = console }) {
  if (!db) {
    try { await message.reply({ embeds: [brandEmbed('Rank', 'Leveling is not available right now.', COLORS.RED)], allowedMentions: { parse: [] } }); } catch (_) { /* ignore */ }
    return;
  }
  try {
    const embed = await rankFor(db, guildId, userId, fallbackName);
    await message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (e) {
    if (log && log.warn) log.warn('[Levels] Rank reply failed: ' + (e && e.message ? e.message : e));
  }
}

async function replyTop(message, { db, guildId, log = console }) {
  if (!db) {
    try { await message.reply({ embeds: [brandEmbed('Level Leaderboard', 'Leveling is not available right now.', COLORS.RED)], allowedMentions: { parse: [] } }); } catch (_) { /* ignore */ }
    return;
  }
  try {
    const list = await getLeaderboard(db, guildId, 10);
    await message.reply({ embeds: [topEmbed(list)], allowedMentions: { parse: [] } });
  } catch (e) {
    if (log && log.warn) log.warn('[Levels] Leaderboard reply failed: ' + (e && e.message ? e.message : e));
  }
}

async function levelUpChannel(client, channelId, log) {
  const manager = client && client.channels;
  if (!manager) return null;
  const cached = manager.cache && typeof manager.cache.get === 'function' ? manager.cache.get(channelId) : null;
  if (cached && typeof cached.send === 'function') return cached;
  if (typeof manager.fetch === 'function') {
    try {
      const fetched = await manager.fetch(channelId);
      if (fetched && typeof fetched.send === 'function') return fetched;
    } catch (e) {
      if (log && log.warn) log.warn('[Levels] Could not get the level-up channel: ' + (e && e.message ? e.message : e));
    }
  }
  return null;
}

/**
 * MessageCreate handler: gives XP, sends the level-up message and answers
 * :?rank / :?top. Returns null when the message is ignored, or a small info
 * object for tests and logs.
 */
async function handleMessage(message, { db, settings = {}, log = console, random = Math.random, now = Date.now() } = {}) {
  if (!message || !message.author || message.author.bot) return null;
  if (!message.guild || (settings.guildId && message.guild.id !== settings.guildId)) return null;
  if (message.webhookId || message.system) return null;

  const guildId = message.guild.id;
  const userId = message.author.id;
  const content = String(message.content || '').trim();
  const lower = content.toLowerCase();

  if (/^:\?rank\b/.test(lower)) {
    await replyRank(message, { db, guildId, userId, fallbackName: displayNameOf(message), log });
    return { command: 'rank' };
  }
  if (/^:\?top\b/.test(lower)) {
    await replyTop(message, { db, guildId, log });
    return { command: 'top' };
  }

  const ignoreChannels = (Array.isArray(settings.ignoreChannelIds) ? settings.ignoreChannelIds : [])
    .concat([settings.consoleChannelId, settings.chatChannelId].filter(Boolean));
  if (ignoreChannels.includes(message.channelId)) return null;
  const channel = message.channel;
  if (channel && settings.ticketsCategoryId && channel.parentId === settings.ticketsCategoryId) return null;
  if (!content || /^[?:/]/.test(content)) return null;

  const last = lastXpAt.get(userId) || 0;
  if (now - last < XP_COOLDOWN_MS) return { skipped: 'cooldown' };
  lastXpAt.set(userId, now);
  if (lastXpAt.size > 2000) lastXpAt.clear();
  if (!db) return { skipped: 'no-db' };

  const amount = XP_MIN + Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * (XP_MAX - XP_MIN + 1));
  const name = displayNameOf(message);
  const result = await addXp(db, guildId, userId, amount, name);
  if (result.error) return { skipped: 'db-error' };
  if (result.leveledUp) {
    const targetId = String(settings.levelUpChannelId || '').trim();
    const target = targetId ? await levelUpChannel(message.client, targetId, log) : channel;
    if (target) {
      try {
        await target.send({
          content: `<@${userId}>`,
          embeds: [brandEmbed(`${name} leveled up!`, `**CONGRATS**\nYou are now level **${result.after}**!`)],
          allowedMentions: { parse: [], users: [userId] }
        });
      } catch (e) {
        if (log && log.warn) log.warn('[Levels] Level-up message failed: ' + (e && e.message ? e.message : e));
      }
    } else if (log && log.warn) {
      log.warn(`[Levels] Level-up message skipped: channel ${targetId || '(none)'} is not available`);
    }
  }
  return { xpGained: amount, xp: result.profile.xp, level: result.after, leveledUp: result.leveledUp, saved: result.saved };
}

/** Slash command /rank [user]. */
async function handleRankCommand(interaction, { db, settings = {}, log = console } = {}) {
  try {
    await interaction.deferReply();
    const target = (interaction.options && typeof interaction.options.getUser === 'function' && interaction.options.getUser('user')) || interaction.user;
    const guildId = interaction.guild ? interaction.guild.id : (settings.guildId || '');
    let member = null;
    if (interaction.guild && interaction.guild.members && interaction.guild.members.cache && typeof interaction.guild.members.cache.get === 'function') {
      member = interaction.guild.members.cache.get(target.id) || null;
    }
    if (!member && target.id === interaction.user.id) member = interaction.member || null;
    const fallbackName = (member && member.displayName) || target.globalName || target.username || 'Member';
    if (!db) {
      await interaction.editReply({ embeds: [brandEmbed('Rank', 'Leveling is not available right now.', COLORS.RED)] });
      return;
    }
    const embed = await rankFor(db, guildId, target.id, fallbackName);
    await interaction.editReply({ embeds: [embed] });
  } catch (e) {
    if (log && log.error) log.error('[Levels] /rank failed: ' + (e && e.message ? e.message : e));
    try {
      const payload = { embeds: [brandEmbed('Rank', 'Could not load the rank right now. Try again later.', COLORS.RED)] };
      if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
      else await interaction.reply(Object.assign({ flags: MessageFlags.Ephemeral }, payload));
    } catch (_) { /* ignore */ }
  }
}

function _reset() {
  cache.clear();
  lastXpAt.clear();
}

module.exports = {
  XP_MIN,
  XP_MAX,
  XP_COOLDOWN_MS,
  PATH_PREFIX,
  xpForLevel,
  levelForXp,
  progressForXp,
  progressBar,
  levelUpChannel,
  levelPath,
  loadProfile,
  saveProfile,
  addXp,
  getLeaderboard,
  rankEmbed,
  rankFor,
  topEmbed,
  handleMessage,
  handleRankCommand,
  _reset
};
