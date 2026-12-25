'use strict';

/**
 * Anti-nuke protection, ported from the SCNX "Anti-Nuke Protection" module
 * settings of the old ObsidianNetwork custom bot.
 *
 * The bot reads the Discord audit log and counts destructive actions per
 * executor in a sliding time window. When an executor passes a threshold (and
 * is not exempt, not a bot and not the server owner) the bot:
 *   1. takes every role it can manage from the executor (responseAction
 *      "strip-roles"), and
 *   2. posts an alert in the anti-nuke log channel and pings the configured
 *      roles.
 *
 * The bot needs View Audit Log to read the log and Manage Roles to take roles.
 * Role hierarchy still applies: the bot can only remove roles below its own
 * role. When a permission is missing, the module says so in the console and
 * does not act.
 */

const { AuditLogEvent, EmbedBuilder } = require('discord.js');

const ACTION_KEYS = {
  [AuditLogEvent.ChannelCreate]: 'channelCreate',
  [AuditLogEvent.ChannelDelete]: 'channelDelete',
  [AuditLogEvent.ChannelOverwriteCreate]: 'channelPermissionOverwrite',
  [AuditLogEvent.ChannelOverwriteUpdate]: 'channelPermissionOverwrite',
  [AuditLogEvent.ChannelOverwriteDelete]: 'channelPermissionOverwrite',
  [AuditLogEvent.MemberKick]: 'memberKick',
  [AuditLogEvent.MemberPrune]: 'memberPrune',
  [AuditLogEvent.MemberBanAdd]: 'memberBan',
  [AuditLogEvent.BotAdd]: 'botAdd',
  [AuditLogEvent.RoleCreate]: 'roleCreate',
  [AuditLogEvent.RoleDelete]: 'roleDelete',
  [AuditLogEvent.WebhookCreate]: 'webhookCreate',
  [AuditLogEvent.WebhookDelete]: 'webhookDelete',
  [AuditLogEvent.EmojiDelete]: 'emojiDelete',
  [AuditLogEvent.StickerDelete]: 'stickerDelete',
  [AuditLogEvent.IntegrationCreate]: 'integrationCreate',
  [AuditLogEvent.ThreadDelete]: 'threadDelete',
  [AuditLogEvent.GuildUpdate]: 'guildUpdate'
};

const ACTION_LABELS = {
  channelDelete: 'Channel deletions',
  channelCreate: 'Channel creations',
  roleDelete: 'Role deletions',
  roleCreate: 'Role creations',
  memberBan: 'Member bans',
  memberKick: 'Member kicks',
  webhookCreate: 'Webhook creations',
  webhookDelete: 'Webhook deletions',
  emojiDelete: 'Emoji deletions',
  stickerDelete: 'Sticker deletions',
  permissionEscalation: 'Permission escalations',
  massRoleRemoval: 'Mass role removals',
  botAdd: 'Bot additions',
  guildUpdate: 'Server setting changes',
  channelPermissionOverwrite: 'Channel permission changes',
  memberPrune: 'Member prunes',
  threadDelete: 'Thread deletions',
  integrationCreate: 'Integration creations'
};

// One audit log entry -> the counted action key, or null when this entry is
// not one of the counted actions.
function keyForEntry(entry) {
  const action = entry && entry.action;
  const changes = Array.isArray(entry && entry.changes) ? entry.changes : [];

  if (action === AuditLogEvent.MemberRoleUpdate) {
    // discord.js maps $add / $remove to change.new.
    const removed = changes.some((c) => c.key === '$remove' && Array.isArray(c.new) && c.new.length > 0);
    return removed ? 'massRoleRemoval' : null;
  }

  if (action === AuditLogEvent.RoleUpdate) {
    const change = changes.find((c) => c.key === 'permissions');
    if (!change) return null;
    try {
      const before = BigInt(change.old ?? 0);
      const after = BigInt(change.new ?? 0);
      return (after & ~before) !== 0n ? 'permissionEscalation' : null;
    } catch (_) {
      return null;
    }
  }

  return ACTION_KEYS[action] || null;
}

/**
 * Count audit entries per action and executor inside each threshold window.
 * @param {Array<{key:string, executorId:string, timestamp:number}>} entries
 * @param {object} thresholds  { actionKey: { maxActions, timeframeSeconds } }
 * @param {number} now  current time in ms
 * @returns {Array<{key:string, executorId:string, count:number}>}
 */
function detectViolations(entries, thresholds, now) {
  const out = [];
  for (const [key, rule] of Object.entries(thresholds || {})) {
    const windowMs = Math.max(0, Number(rule && rule.timeframeSeconds) || 0) * 1000;
    const maxActions = Math.max(1, Number(rule && rule.maxActions) || 1);
    const counts = new Map();
    for (const entry of entries || []) {
      if (!entry || entry.key !== key || !entry.executorId) continue;
      if (now - entry.timestamp > windowMs) continue;
      counts.set(entry.executorId, (counts.get(entry.executorId) || 0) + 1);
    }
    for (const [executorId, count] of counts) {
      if (count >= maxActions) out.push({ key, executorId, count });
    }
  }
  return out;
}

function createAntiNuke({ client, guildId, settings, log = console, pollMs = 10000 }) {
  const thresholds = settings.thresholds || {};
  const exempt = new Set(settings.exemptUsers || []);
  const pingRoles = settings.alertPingRoles || [];
  const entries = [];
  const cooldown = new Map();
  const maxWindowMs = Math.max(0, ...Object.values(thresholds).map((r) => (Number(r.timeframeSeconds) || 0) * 1000));
  let lastAuditId = null;
  let timer = null;
  let busy = false;
  let lastError = '';
  let lastErrorAt = 0;

  function noteError(message) {
    if (!message) { lastError = ''; return; }
    const now = Date.now();
    if (message === lastError && now - lastErrorAt < 30 * 60 * 1000) return;
    lastError = message;
    lastErrorAt = now;
    log.warn(`[AntiNuke] ${message}`);
  }

  function prune(now) {
    while (entries.length && now - entries[0].timestamp > maxWindowMs) entries.shift();
  }

  async function alert(guild, violation, rule, actionText) {
    const lines = [
      `Action: ${ACTION_LABELS[violation.key] || violation.key}`,
      `Executor: <@${violation.executorId}> (${violation.executorId})`,
      `Detected: ${violation.count} in ${rule.timeframeSeconds}s (limit ${rule.maxActions})`,
      `Response: ${actionText}`
    ];
    log.warn(`[AntiNuke] ${lines.join(' | ')}`);
    try {
      const channel = guild.channels.cache.get(settings.logChannelId)
        || await guild.channels.fetch(settings.logChannelId).catch(() => null);
      if (!channel || !channel.isTextBased()) {
        noteError('the anti-nuke log channel was not found. Check ANTI_NUKE.logChannelId.');
        return;
      }
      const embed = new EmbedBuilder()
        .setColor(0xed4245)
        .setTitle('Anti-Nuke triggered')
        .setTimestamp(new Date())
        .addFields(
          { name: 'Action', value: ACTION_LABELS[violation.key] || violation.key, inline: true },
          { name: 'Executor', value: `<@${violation.executorId}>`, inline: true },
          { name: 'Detected', value: `${violation.count} in ${rule.timeframeSeconds}s (limit ${rule.maxActions})`, inline: false },
          { name: 'Response', value: String(actionText).slice(0, 1024), inline: false }
        );
      await channel.send({
        content: pingRoles.length ? `${pingRoles.map((id) => `<@&${id}>`).join(' ')} Anti-nuke alert` : 'Anti-nuke alert',
        embeds: [embed],
        allowedMentions: { parse: [], roles: pingRoles }
      });
      noteError('');
    } catch (e) {
      noteError(`cannot post in the anti-nuke log channel (${e.message}). Give the bot role View Channel, Send Messages and Embed Links there.`);
    }
  }

  async function respond(guild, violation, rule) {
    let member = null;
    try { member = await guild.members.fetch(violation.executorId); } catch (_) { /* left the server */ }
    if (member && member.user.bot) return; // bots are not handled by the old module either
    if (member && member.id === guild.ownerId) return;

    let actionText = 'Alert only.';
    if (settings.responseAction === 'strip-roles') {
      if (!member) {
        actionText = 'Could not remove roles: the member is no longer in the server.';
      } else {
        const me = guild.members.me;
        const removable = me
          ? member.roles.cache.filter((role) => role.id !== guild.id
            && !role.managed
            && role.position < me.roles.highest.position)
          : null;
        if (!removable || removable.size === 0) {
          actionText = me && member.roles.highest.position >= me.roles.highest.position
            ? 'Could not remove roles: the member has a role above the bot role. Move the bot role higher in Server Settings -> Roles.'
            : 'No roles could be removed (the bot has no Manage Roles permission or no lower roles).';
        } else {
          try {
            await member.roles.remove(removable, `Anti-nuke: ${violation.key} x${violation.count} in ${rule.timeframeSeconds}s`);
            actionText = `Removed ${removable.size} role(s) below the bot role.`;
          } catch (e) {
            actionText = `Could not remove roles: ${e.message}`;
          }
        }
      }
    }

    await alert(guild, violation, rule, actionText);
  }

  async function poll() {
    if (busy) return;
    busy = true;
    try {
      const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId);
      if (!guild) return;
      const logs = await guild.fetchAuditLogs({ limit: 50 });
      const list = [...logs.entries.values()].sort((a, b) => Number(a.createdTimestamp) - Number(b.createdTimestamp));
      const newest = logs.entries.first();
      if (lastAuditId === null) {
        // First look only records where the log ends, so old history never triggers.
        if (newest) lastAuditId = BigInt(newest.id);
        noteError('');
        return;
      }
      const fresh = list.filter((entry) => BigInt(entry.id) > lastAuditId);
      if (newest && BigInt(newest.id) > lastAuditId) lastAuditId = BigInt(newest.id);

      const now = Date.now();
      for (const entry of fresh) {
        const key = keyForEntry(entry);
        const executorId = entry.executorId;
        if (!key || !thresholds[key] || !executorId) continue;
        if (exempt.has(executorId) || executorId === guild.ownerId || executorId === client.user.id) continue;
        entries.push({ key, executorId, timestamp: Number(entry.createdTimestamp) || now });
      }
      prune(now);

      for (const violation of detectViolations(entries, thresholds, now)) {
        const key = `${violation.key}:${violation.executorId}`;
        const until = cooldown.get(key) || 0;
        if (until > now) continue;
        const rule = thresholds[violation.key];
        cooldown.set(key, now + Math.max(60000, (Number(rule.timeframeSeconds) || 60) * 1000));
        await respond(guild, violation, rule);
      }
      noteError('');
    } catch (e) {
      noteError(`cannot read the audit log (${e.message}).`);
    } finally {
      busy = false;
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => { poll().catch(() => {}); }, pollMs);
      poll().catch(() => {});
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    poll,
    _entries: entries
  };
}

module.exports = { createAntiNuke, keyForEntry, detectViolations, ACTION_KEYS, ACTION_LABELS };
