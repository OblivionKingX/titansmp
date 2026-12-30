'use strict';

/**
 * Server configuration backups (replaces Xenon, 30 Dec 2026).
 *
 * A snapshot holds the server settings, every role and every channel with its
 * permission overwrites, plus the emojis. Snapshots are saved in Supabase
 * `documents` rows (path discord_backups/<guild>/<time>) and the newest 14 are
 * kept. One snapshot runs at bot start and then every 24 hours; managers can
 * run one with /backup.
 *
 * The snapshot is data for a manual restore. The bot never changes roles or
 * channels from a snapshot by itself.
 */
const { EmbedBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { brandEmbed, COLORS, LOGO, FOOTER } = require('./brand');

const BACKUP_PREFIX = 'discord_backups/';
const KEEP = 14;

function bigintString(value) {
  if (value === null || value === undefined) return '0';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object' && value.bitfield !== undefined) return String(value.bitfield);
  return String(value);
}

function overwriteList(channel) {
  const po = channel && channel.permissionOverwrites;
  if (!po) return [];
  if (Array.isArray(po)) return po;
  if (po.cache && typeof po.cache.values === 'function') return [...po.cache.values()];
  if (typeof po.values === 'function') return [...po.values()];
  return [];
}

/** Plain JSON snapshot of the server configuration. */
function snapshotGuild(guild, now = Date.now()) {
  const roles = [...guild.roles.cache.values()]
    .sort((a, b) => (Number(b.position) || 0) - (Number(a.position) || 0))
    .map((r) => ({
      id: r.id,
      name: r.name,
      position: r.position,
      color: r.color,
      hoist: Boolean(r.hoist),
      mentionable: Boolean(r.mentionable),
      managed: Boolean(r.managed),
      permissions: bigintString(r.permissions)
    }));
  const channels = [...guild.channels.cache.values()].map((c) => ({
    id: c.id,
    type: c.type,
    name: c.name,
    parentId: c.parentId || null,
    position: c.position,
    topic: c.topic || null,
    nsfw: Boolean(c.nsfw),
    bitrate: c.bitrate === undefined ? null : c.bitrate,
    userLimit: c.userLimit === undefined ? null : c.userLimit,
    rateLimitPerUser: c.rateLimitPerUser === undefined ? null : c.rateLimitPerUser,
    permissionOverwrites: overwriteList(c).map((o) => ({
      id: o.id,
      type: Number(o.type) || 0,
      allow: bigintString(o.allow),
      deny: bigintString(o.deny)
    }))
  }));
  const emojis = guild.emojis && guild.emojis.cache
    ? [...guild.emojis.cache.values()].map((e) => ({ id: e.id, name: e.name, animated: Boolean(e.animated), url: e.url || null }))
    : [];
  return {
    version: 1,
    createdAt: new Date(now).toISOString(),
    guild: {
      id: guild.id,
      name: guild.name,
      ownerId: guild.ownerId || null,
      verificationLevel: guild.verificationLevel === undefined ? null : guild.verificationLevel,
      explicitContentFilter: guild.explicitContentFilter === undefined ? null : guild.explicitContentFilter,
      systemChannelId: guild.systemChannelId || null,
      rulesChannelId: guild.rulesChannelId || null,
      publicUpdatesChannelId: guild.publicUpdatesChannelId || null,
      afkTimeout: guild.afkTimeout === undefined ? null : guild.afkTimeout
    },
    roles,
    channels,
    emojis
  };
}

function backupPath(guildId, now = Date.now()) {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  return `${BACKUP_PREFIX}${guildId}/${stamp}`;
}

async function saveSnapshot(db, guildId, snapshot, now = Date.now()) {
  if (!db) return null;
  const path = backupPath(guildId, now);
  const { error } = await db.from('documents').upsert({
    path,
    value: snapshot,
    updated_at: new Date(now).toISOString()
  }, { onConflict: 'path' });
  if (error) throw new Error(error.message || 'snapshot save failed');
  return path;
}

async function pruneSnapshots(db, guildId, keep = KEEP) {
  if (!db) return 0;
  const prefix = `${BACKUP_PREFIX}${guildId}/`;
  const { data, error } = await db.from('documents').select('path').like('path', `${prefix}%`);
  if (error) throw new Error(error.message || 'snapshot list failed');
  const paths = (data || [])
    .map((r) => r && r.path)
    .filter((p) => typeof p === 'string' && p.startsWith(prefix))
    .sort();
  const extra = paths.slice(0, Math.max(0, paths.length - Math.max(1, Number(keep) || KEEP)));
  if (!extra.length) return 0;
  const { error: delError } = await db.from('documents').delete().in('path', extra);
  if (delError) throw new Error(delError.message || 'snapshot prune failed');
  return extra.length;
}

async function runBackup({ client, db, settings = {}, log = console, now = Date.now() }) {
  const guild = client && client.guilds && client.guilds.cache ? client.guilds.cache.get(settings.guildId) : null;
  if (!guild) {
    if (log && log.warn) log.warn('[Backup] Guild not found; snapshot skipped.');
    return null;
  }
  if (!db) {
    if (log && log.warn) log.warn('[Backup] Supabase is off; snapshot skipped.');
    return null;
  }
  const snapshot = snapshotGuild(guild, now);
  const path = await saveSnapshot(db, guild.id, snapshot, now);
  const removed = await pruneSnapshots(db, guild.id);
  if (log && log.log) log.log(`[Backup] Saved ${snapshot.roles.length} roles, ${snapshot.channels.length} channels and ${snapshot.emojis.length} emojis (removed ${removed} old).`);
  return { path, roles: snapshot.roles.length, channels: snapshot.channels.length, emojis: snapshot.emojis.length, removed };
}

function startBackup({ client, db, settings = {}, log = console, hours = 24, initialDelayMs = 30000, now = Date.now }) {
  const every = Math.max(1, Number(hours) || 24) * 3600 * 1000;
  let busy = false;
  const run = async () => {
    if (busy) return null;
    busy = true;
    try {
      return await runBackup({ client, db, settings, log, now: now() });
    } catch (e) {
      if (log && log.warn) log.warn('[Backup] Backup failed: ' + (e && e.message ? e.message : e));
      return null;
    } finally {
      busy = false;
    }
  };
  const initial = setTimeout(run, initialDelayMs);
  if (typeof initial.unref === 'function') initial.unref();
  const timer = setInterval(run, every);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    run,
    stop() {
      clearTimeout(initial);
      clearInterval(timer);
    }
  };
}

/** `/backup`: server owner or members with Manage Server save a snapshot now. */
async function handleBackupCommand(interaction, { client, db, log = console, settings = {} } = {}) {
  try {
    const isOwner = Boolean(interaction.guild && interaction.user && interaction.guild.ownerId === interaction.user.id);
    let canManage = false;
    try {
      canManage = Boolean(interaction.member && interaction.member.permissions && typeof interaction.member.permissions.has === 'function'
        && interaction.member.permissions.has(PermissionFlagsBits.ManageGuild));
    } catch (_) { /* ignore */ }
    if (!isOwner && !canManage) {
      await interaction.reply({ embeds: [brandEmbed('Backups', 'Only the server owner or managers can save a backup.', COLORS.RED)], flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const info = await runBackup({
      client,
      db,
      settings: Object.assign({}, settings, { guildId: interaction.guild ? interaction.guild.id : settings.guildId }),
      log
    });
    if (!info) {
      await interaction.editReply({ embeds: [brandEmbed('Backups', 'Could not save a backup right now (the server or Supabase is not available).', COLORS.RED)] });
      return;
    }
    const embed = brandEmbed('Backup Saved', 'The server settings are saved in the database. The newest 14 snapshots are kept.');
    embed.addFields(
      { name: 'Roles', value: String(info.roles), inline: true },
      { name: 'Channels', value: String(info.channels), inline: true },
      { name: 'Emojis', value: String(info.emojis), inline: true }
    );
    await interaction.editReply({ embeds: [embed] });
  } catch (e) {
    if (log && log.error) log.error('[Backup] /backup failed: ' + (e && e.message ? e.message : e));
    try {
      const payload = { embeds: [brandEmbed('Backups', 'Could not save a backup right now. Try again later.', COLORS.RED)] };
      if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
      else await interaction.reply(Object.assign({ flags: MessageFlags.Ephemeral }, payload));
    } catch (_) { /* ignore */ }
  }
}

module.exports = {
  BACKUP_PREFIX,
  KEEP,
  snapshotGuild,
  backupPath,
  saveSnapshot,
  pruneSnapshots,
  runBackup,
  startBackup,
  handleBackupCommand,
  LOGO,
  FOOTER
};
