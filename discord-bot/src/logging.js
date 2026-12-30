'use strict';

/**
 * Server log in #channel_logs (replaces the Carl-bot logging module, 30 Dec 2026).
 *
 * Logs: member join / leave / role changes / avatar, username and nickname
 * changes / timeouts, channel create / delete / update (with permission
 * overwrite changes), role create / delete / update, message delete / bulk delete / edit,
 * thread create / delete and server name / icon changes.
 *
 * Bot accounts, webhooks and managed (bot) roles are ignored, so the log stays
 * free of bot noise. Messages in ticket channels are skipped (ticket
 * transcripts cover them).
 */
const { EmbedBuilder, Events, ChannelType } = require('discord.js');
const { COLORS, FOOTER } = require('./brand');

const PERM_LIST = [
  [1n, 'Create invite'],
  [2n, 'Kick members'],
  [4n, 'Ban members'],
  [8n, 'Administrator'],
  [16n, 'Manage channels'],
  [32n, 'Manage server'],
  [64n, 'Add reactions'],
  [128n, 'View audit log'],
  [256n, 'Priority speaker'],
  [512n, 'Stream'],
  [1024n, 'View channel'],
  [2048n, 'Send messages'],
  [4096n, 'Send TTS messages'],
  [8192n, 'Manage messages'],
  [16384n, 'Embed links'],
  [32768n, 'Attach files'],
  [65536n, 'Read message history'],
  [131072n, 'Mention everyone'],
  [262144n, 'Use external emojis'],
  [524288n, 'View insights'],
  [1048576n, 'Connect'],
  [2097152n, 'Speak'],
  [4194304n, 'Mute members'],
  [8388608n, 'Deafen members'],
  [16777216n, 'Move members'],
  [33554432n, 'Use voice activity'],
  [67108864n, 'Change nickname'],
  [134217728n, 'Manage nicknames'],
  [268435456n, 'Manage roles'],
  [536870912n, 'Manage webhooks'],
  [1073741824n, 'Manage emojis and stickers'],
  [2147483648n, 'Use application commands'],
  [4294967296n, 'Request to speak'],
  [8589934592n, 'Manage events'],
  [17179869184n, 'Manage threads'],
  [34359738368n, 'Create public threads'],
  [68719476736n, 'Create private threads'],
  [137438953472n, 'Use external stickers'],
  [274877906944n, 'Send messages in threads'],
  [549755813888n, 'Use activities'],
  [1099511627776n, 'Timeout members']
];

function bit(value) {
  if (value === null || value === undefined) return 0n;
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(value);
  if (typeof value === 'string') {
    try { return BigInt(value); } catch (_) { return 0n; }
  }
  if (typeof value === 'object' && value.bitfield !== undefined) {
    try { return BigInt(value.bitfield); } catch (_) { return 0n; }
  }
  return 0n;
}

function permState(allow, deny, flag) {
  if ((allow & flag) === flag) return '✅';
  if ((deny & flag) === flag) return '❌';
  return '⬜';
}

function overwriteSnapshot(channel) {
  const map = new Map();
  const po = channel && channel.permissionOverwrites;
  let list = [];
  if (po) {
    if (Array.isArray(po)) list = po;
    else if (po.cache && typeof po.cache.values === 'function') list = [...po.cache.values()];
    else if (typeof po.values === 'function') list = [...po.values()];
  } else if (channel && Array.isArray(channel.permission_overwrites)) {
    list = channel.permission_overwrites;
  }
  for (const o of list) {
    if (!o || !o.id) continue;
    map.set(String(o.id), { type: Number(o.type) || 0, allow: bit(o.allow), deny: bit(o.deny) });
  }
  return map;
}

function targetLabel(id, type, guildId) {
  if (guildId && String(id) === String(guildId)) return '@everyone';
  return Number(type) === 1 ? `<@${id}>` : `<@&${id}>`;
}

/** One entry per created, updated or removed permission overwrite. */
function describeOverwriteDiff(oldChannel, newChannel, guildId) {
  const before = overwriteSnapshot(oldChannel);
  const after = overwriteSnapshot(newChannel);
  const ids = new Set([...before.keys(), ...after.keys()]);
  const out = [];
  for (const id of ids) {
    const a = before.get(id) || null;
    const b = after.get(id) || null;
    let verb = null;
    if (!a && b) verb = 'created';
    else if (a && !b) verb = 'removed';
    else if (a && b) {
      if (a.allow === b.allow && a.deny === b.deny && a.type === b.type) continue;
      verb = 'updated';
    }
    if (!verb) continue;
    const type = (b || a).type;
    const lines = [];
    if (verb === 'updated') {
      for (const [flag, name] of PERM_LIST) {
        const oldState = a ? permState(a.allow, a.deny, flag) : '⬜';
        const newState = b ? permState(b.allow, b.deny, flag) : '⬜';
        if (oldState !== newState) lines.push(`**${name}:** ${oldState} ➜ ${newState}`);
        if (lines.length >= 12) break;
      }
    } else if (verb === 'created' && b) {
      for (const [flag, name] of PERM_LIST) {
        const state = permState(b.allow, b.deny, flag);
        if (state === '⬜') continue;
        lines.push(`**${name}:** ${state}`);
        if (lines.length >= 10) break;
      }
    }
    const header = `**Overwrites for ${targetLabel(id, type, guildId)} in <#${newChannel.id}> ${verb}**`;
    out.push({ id, type, verb, description: lines.length ? `${header}\n\n${lines.join('\n')}` : header });
  }
  return out;
}

function channelTypeLabel(type) {
  const T = ChannelType;
  if (type === T.GuildText) return 'Text channel';
  if (type === T.GuildVoice) return 'Voice channel';
  if (type === T.GuildCategory) return 'Category channel';
  if (type === T.GuildForum || type === T.GuildMedia) return 'Forum channel';
  if (type === T.GuildStageVoice) return 'Stage channel';
  if (type === T.GuildNews) return 'News channel';
  if (type === T.PublicThread || type === T.PrivateThread || type === T.AnnouncementThread) return 'Thread channel';
  return 'Channel';
}

function colorHex(color) {
  return '#' + (Number(color) || 0).toString(16).padStart(6, '0');
}

function entry(title, description, color = COLORS.GOLD) {
  return { title, description, color };
}

function memberJoinEntry(member) {
  if (!member || !member.user || member.user.bot) return null;
  const created = Number(member.user.createdTimestamp) || Date.now();
  const count = member.guild && member.guild.memberCount ? Number(member.guild.memberCount) : null;
  const lines = [`<@${member.id}>${count ? ` is member **#${count}**` : ''}.`, `Account created <t:${Math.floor(created / 1000)}:R>.`];
  return entry('Member joined', lines.join('\n'), COLORS.GREEN);
}

function memberLeaveEntry(member) {
  if (!member || (member.user && member.user.bot)) return null;
  const roles = [];
  if (member.roles && member.roles.cache && typeof member.roles.cache.values === 'function') {
    for (const role of member.roles.cache.values()) {
      if (role && role.id && (!member.guild || role.id !== member.guild.id)) roles.push(`<@&${role.id}>`);
    }
  }
  const lines = [`<@${member.id}>`];
  if (roles.length) lines.push(`**Roles:** ${roles.slice(0, 20).join(' ')}`);
  return entry('Member left', lines.join('\n'), COLORS.RED);
}

function memberUpdateEntries(oldMember, newMember) {
  const out = [];
  if (!newMember || !newMember.user || newMember.user.bot) return out;
  const guildId = newMember.guild ? newMember.guild.id : null;
  const oldRoles = oldMember && oldMember.roles && oldMember.roles.cache ? new Set(oldMember.roles.cache.keys()) : new Set();
  const newRoles = newMember.roles && newMember.roles.cache ? new Set(newMember.roles.cache.keys()) : new Set();
  const added = [...newRoles].filter((id) => !oldRoles.has(id) && id !== guildId);
  const removed = [...oldRoles].filter((id) => !newRoles.has(id) && id !== guildId);
  if (added.length) out.push(entry(added.length === 1 ? 'Role added' : 'Roles added', added.map((id) => `<@&${id}>`).join(', '), COLORS.GREEN));
  if (removed.length) out.push(entry(removed.length === 1 ? 'Role removed' : 'Roles removed', removed.map((id) => `<@&${id}>`).join(', ')));
  if (!oldMember) return out;

  const oldUser = oldMember.user || {};
  const newUser = newMember.user || {};
  if (oldUser.avatar !== newUser.avatar) out.push(entry('Avatar update', `<@${newMember.id}>`));
  if (oldUser.username && newUser.username && oldUser.username !== newUser.username) {
    out.push(entry('Username updated', `**${oldUser.username}** ➜ **${newUser.username}**`));
  }
  if (oldMember.nickname !== newMember.nickname) {
    const before = oldMember.nickname ? `**${oldMember.nickname}**` : '*none*';
    const after = newMember.nickname ? `**${newMember.nickname}**` : '*none*';
    out.push(entry('Nickname updated', `${before} ➜ ${after}`));
  }
  const oldTimeout = Number(oldMember.communicationDisabledUntilTimestamp || 0);
  const newTimeout = Number(newMember.communicationDisabledUntilTimestamp || 0);
  if (oldTimeout !== newTimeout) {
    out.push(entry(
      'Member Timeout',
      newTimeout > Date.now() ? `<@${newMember.id}> until <t:${Math.floor(newTimeout / 1000)}:R>` : `<@${newMember.id}> timeout removed`,
      COLORS.RED
    ));
  }
  return out;
}

function categoryName(guild, channel) {
  if (!channel || !channel.parentId || !guild || !guild.channels || !guild.channels.cache) return 'None';
  const cat = guild.channels.cache.get(channel.parentId);
  return cat ? cat.name : 'None';
}

function channelCreateEntry(channel, guild) {
  if (!channel) return null;
  return entry(`${channelTypeLabel(channel.type)} created`, `**Name:** ${channel.name || 'unknown'}\n**Category:** ${categoryName(guild, channel)}`);
}

function channelDeleteEntry(channel, guild) {
  if (!channel) return null;
  return entry(`${channelTypeLabel(channel.type)} deleted`, `**Name:** ${channel.name || 'unknown'}\n**Category:** ${categoryName(guild, channel)}`, COLORS.RED);
}

function channelUpdateEntries(oldChannel, newChannel, guildId) {
  if (!newChannel) return [];
  const out = [];
  const label = channelTypeLabel(newChannel.type);
  const basic = [];
  if (oldChannel) {
    if (oldChannel.name !== undefined && oldChannel.name !== newChannel.name) basic.push(`**Name:** ${oldChannel.name} ➜ ${newChannel.name}`);
    if (oldChannel.topic !== undefined && oldChannel.topic !== newChannel.topic) {
      basic.push(`**Topic:** ${(oldChannel.topic || '*none*').slice(0, 120)} ➜ ${(newChannel.topic || '*none*').slice(0, 120)}`);
    }
    if (oldChannel.nsfw !== undefined && oldChannel.nsfw !== newChannel.nsfw) basic.push(`**Age-restricted:** ${oldChannel.nsfw ? '✅' : '❌'} ➜ ${newChannel.nsfw ? '✅' : '❌'}`);
    if (oldChannel.rateLimitPerUser !== undefined && oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) {
      basic.push(`**Slowmode:** ${oldChannel.rateLimitPerUser}s ➜ ${newChannel.rateLimitPerUser}s`);
    }
    if (oldChannel.bitrate !== undefined && oldChannel.bitrate !== newChannel.bitrate) basic.push(`**Bitrate:** ${oldChannel.bitrate} ➜ ${newChannel.bitrate}`);
    if (oldChannel.userLimit !== undefined && oldChannel.userLimit !== newChannel.userLimit) basic.push(`**User limit:** ${oldChannel.userLimit} ➜ ${newChannel.userLimit}`);
  }
  if (basic.length) out.push(entry(`${label} updated`, basic.join('\n')));
  for (const diff of describeOverwriteDiff(oldChannel, newChannel, guildId)) out.push(entry(`${label} updated`, diff.description));
  return out;
}

function permDiff(oldBits, newBits) {
  const added = [];
  const removed = [];
  for (const [flag, name] of PERM_LIST) {
    const was = (oldBits & flag) === flag;
    const now = (newBits & flag) === flag;
    if (now && !was) added.push(name);
    else if (was && !now) removed.push(name);
  }
  return { added, removed };
}

function roleCreateEntry(role) {
  if (!role || role.managed) return null;
  return entry('New role created', `**Name:** ${role.name}\n**Color:** ${role.hexColor || colorHex(role.color)}\n**Mentionable:** ${Boolean(role.mentionable)}\n**Displayed separately:** ${Boolean(role.hoist)}`);
}

function roleDeleteEntry(role) {
  if (!role || role.managed) return null;
  return entry(`Role "${role.name}" deleted`, `**Name:** ${role.name}\n**Color:** ${role.hexColor || colorHex(role.color)}\n**Mentionable:** ${Boolean(role.mentionable)}\n**Displayed separately:** ${Boolean(role.hoist)}`, COLORS.RED);
}

function roleUpdateEntries(oldRole, newRole) {
  if (!newRole || newRole.managed) return [];
  const lines = [];
  if (oldRole) {
    if (oldRole.name !== newRole.name) lines.push(`**Name:** ${oldRole.name} ➜ ${newRole.name}`);
    if (oldRole.color !== newRole.color) lines.push(`**Color:** ${colorHex(oldRole.color)} ➜ ${colorHex(newRole.color)}`);
    if (oldRole.hoist !== newRole.hoist) lines.push(`**Displayed separately:** ${oldRole.hoist ? '✅' : '❌'} ➜ ${newRole.hoist ? '✅' : '❌'}`);
    if (oldRole.mentionable !== newRole.mentionable) lines.push(`**Mentionable:** ${oldRole.mentionable ? '✅' : '❌'} ➜ ${newRole.mentionable ? '✅' : '❌'}`);
    if (oldRole.permissions !== undefined && newRole.permissions !== undefined) {
      const { added, removed } = permDiff(bit(oldRole.permissions), bit(newRole.permissions));
      if (added.length) lines.push(`**Permissions added:** ${added.join(', ')}`);
      if (removed.length) lines.push(`**Permissions removed:** ${removed.join(', ')}`);
    }
  }
  if (!lines.length) return [];
  return [entry(`Role "${newRole.name}" updated`, lines.join('\n'))];
}

function messageDeleteEntry(message, settings = {}) {
  if (!message || !message.guild) return null;
  if (message.author && message.author.bot) return null;
  if (message.webhookId || message.system) return null;
  const channel = message.channel || {};
  if (settings.ticketsCategoryId && channel.parentId === settings.ticketsCategoryId) return null;
  const parts = [];
  const content = String(message.content || '').trim();
  parts.push(content ? (content.length > 800 ? content.slice(0, 800) + '…' : content) : '*(no text)*');
  const attachments = message.attachments
    ? (typeof message.attachments.values === 'function' ? [...message.attachments.values()] : Array.isArray(message.attachments) ? message.attachments : [])
    : [];
  if (attachments.length) parts.push('**Attachments:** ' + attachments.map((a) => a.name || a.filename || 'file').join(', '));
  const meta = [];
  if (message.author && message.author.id) meta.push(`Author: <@${message.author.id}>`);
  if (message.id) meta.push(`Message ID: ${message.id}`);
  if (meta.length) parts.push(meta.join(' · '));
  return entry(`Message deleted in #${channel.name || 'unknown'}`, parts.join('\n\n'), COLORS.RED);
}

function messageBulkDeleteEntry(messages, channel, settings = {}) {
  const list = messages
    ? (typeof messages.values === 'function' ? [...messages.values()] : Array.isArray(messages) ? messages : [])
    : [];
  const humans = list.filter((m) => m && !(m.author && m.author.bot) && !m.webhookId && !m.system);
  if (!humans.length) return null;
  const ch = channel || {};
  if (settings.ticketsCategoryId && ch.parentId === settings.ticketsCategoryId) return null;
  const count = humans.length;
  const parts = [`**Deleted messages:** ${count}${count === 1 ? ' (1 human message)' : ' (human messages)'}`];
  if (list.length !== humans.length) parts.push(`Bot and system messages skipped: ${list.length - humans.length}`);
  return entry(`Messages bulk deleted in #${ch.name || 'unknown'}`, parts.join('\n'), COLORS.RED);
}

function messageUpdateEntry(oldMessage, newMessage, settings = {}) {
  if (!oldMessage || !newMessage || !newMessage.guild) return null;
  if (newMessage.author && newMessage.author.bot) return null;
  if (newMessage.webhookId) return null;
  if (oldMessage.partial) return null;
  const before = String(oldMessage.content || '');
  const after = String(newMessage.content || '');
  if (before === after) return null;
  const channel = newMessage.channel || {};
  if (settings.ticketsCategoryId && channel.parentId === settings.ticketsCategoryId) return null;
  const cut = (text) => ((text.length > 500 ? text.slice(0, 500) + '…' : text) || '*(no text)*');
  const parts = [`**Before:** ${cut(before)}`, `**After:** ${cut(after)}`];
  const meta = [];
  if (newMessage.author && newMessage.author.id) meta.push(`Author: <@${newMessage.author.id}>`);
  if (newMessage.guild.id && newMessage.channelId && newMessage.id) {
    meta.push(`[Jump](https://discord.com/channels/${newMessage.guild.id}/${newMessage.channelId}/${newMessage.id})`);
  }
  if (meta.length) parts.push(meta.join(' · '));
  return entry(`Message edited in #${channel.name || 'unknown'}`, parts.join('\n\n'));
}

function threadCreateEntry(thread) {
  if (!thread) return null;
  return entry('Thread created', `**Name:** ${thread.name || 'unknown'}\n**Parent:** <#${thread.parentId}>`);
}

function threadDeleteEntry(thread) {
  if (!thread) return null;
  return entry('Thread deleted', `**Name:** ${thread.name || 'unknown'}\n**Parent:** <#${thread.parentId}>`, COLORS.RED);
}

function guildUpdateEntries(oldGuild, newGuild) {
  const out = [];
  if (!oldGuild || !newGuild) return out;
  if (oldGuild.name && newGuild.name && oldGuild.name !== newGuild.name) out.push(entry('Server updated', `**Name:** ${oldGuild.name} ➜ ${newGuild.name}`));
  if (oldGuild.icon !== undefined && oldGuild.icon !== newGuild.icon) out.push(entry('Server updated', '**Icon updated**'));
  return out;
}

/** Register all log events on the Discord client. */
function createLogger({ client, settings = {}, log = console }) {
  async function logChannel() {
    if (!client || !client.channels || !settings.logChannelId) return null;
    try {
      if (client.channels.cache && typeof client.channels.cache.get === 'function') {
        const cached = client.channels.cache.get(settings.logChannelId);
        if (cached && typeof cached.send === 'function') return cached;
      }
      const fetched = await client.channels.fetch(settings.logChannelId);
      return fetched && typeof fetched.send === 'function' ? fetched : null;
    } catch (_) {
      return null;
    }
  }

  async function post(entries) {
    const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean).slice(0, 10);
    if (!list.length) return false;
    const channel = await logChannel();
    if (!channel) {
      if (log && log.warn) log.warn('[Logging] Log channel not found. Check DISCORD_LOG_CHANNEL_ID.');
      return false;
    }
    const embeds = list.map((e) => new EmbedBuilder()
      .setColor(e.color || COLORS.GOLD)
      .setTitle(String(e.title || 'Log').slice(0, 256))
      .setDescription(String(e.description || '').slice(0, 4000))
      .setFooter({ text: FOOTER })
      .setTimestamp());
    try {
      await channel.send({ embeds, allowedMentions: { parse: [] } });
      return true;
    } catch (e) {
      if (log && log.warn) log.warn('[Logging] Could not post in the log channel: ' + (e && e.message ? e.message : e));
      return false;
    }
  }

  function guildOk(guild) {
    return Boolean(guild && (!settings.guildId || guild.id === settings.guildId));
  }

  const handlers = {
    memberAdd: (m) => memberJoinEntry(m),
    memberRemove: (m) => memberLeaveEntry(m),
    memberUpdate: (o, n) => memberUpdateEntries(o, n),
    channelCreate: (c, g) => channelCreateEntry(c, g || c.guild),
    channelDelete: (c, g) => channelDeleteEntry(c, g || c.guild),
    channelUpdate: (o, n) => channelUpdateEntries(o, n, n && n.guild ? n.guild.id : settings.guildId),
    roleCreate: (r) => roleCreateEntry(r),
    roleDelete: (r) => roleDeleteEntry(r),
    roleUpdate: (o, n) => roleUpdateEntries(o, n),
    messageDelete: (m) => messageDeleteEntry(m, settings),
    bulkDelete: (messages, channel) => messageBulkDeleteEntry(messages, channel, settings),
    messageUpdate: (o, n) => messageUpdateEntry(o, n, settings),
    threadCreate: (t) => threadCreateEntry(t),
    threadDelete: (t) => threadDeleteEntry(t),
    guildUpdate: (o, n) => guildUpdateEntries(o, n)
  };

  function fire(fn) {
    try {
      const result = fn();
      Promise.resolve(post(result)).catch(() => {});
    } catch (e) {
      if (log && log.warn) log.warn('[Logging] Handler error: ' + (e && e.message ? e.message : e));
    }
  }

  function attach() {
    client.on(Events.GuildMemberAdd, (m) => { if (guildOk(m.guild)) fire(() => handlers.memberAdd(m)); });
    client.on(Events.GuildMemberRemove, (m) => { if (guildOk(m.guild)) fire(() => handlers.memberRemove(m)); });
    client.on(Events.GuildMemberUpdate, (o, n) => { if (guildOk(n.guild)) fire(() => handlers.memberUpdate(o, n)); });
    client.on(Events.ChannelCreate, (c) => { if (guildOk(c.guild)) fire(() => handlers.channelCreate(c)); });
    client.on(Events.ChannelDelete, (c) => { if (guildOk(c.guild)) fire(() => handlers.channelDelete(c)); });
    client.on(Events.ChannelUpdate, (o, n) => { if (guildOk(n.guild)) fire(() => handlers.channelUpdate(o, n)); });
    client.on(Events.RoleCreate, (r) => { if (guildOk(r.guild)) fire(() => handlers.roleCreate(r)); });
    client.on(Events.RoleDelete, (r) => { if (guildOk(r.guild)) fire(() => handlers.roleDelete(r)); });
    client.on(Events.RoleUpdate, (o, n) => { if (guildOk(n.guild)) fire(() => handlers.roleUpdate(o, n)); });
    client.on(Events.MessageDelete, (m) => { if (guildOk(m.guild)) fire(() => handlers.messageDelete(m)); });
    client.on(Events.MessageBulkDelete, (messages, channel) => {
      if (guildOk(channel && channel.guild)) fire(() => handlers.bulkDelete(messages, channel));
    });
    client.on(Events.MessageUpdate, (o, n) => { if (guildOk(n.guild)) fire(() => handlers.messageUpdate(o, n)); });
    client.on(Events.ThreadCreate, (t) => { if (guildOk(t.guild)) fire(() => handlers.threadCreate(t)); });
    client.on(Events.ThreadDelete, (t) => { if (guildOk(t.guild)) fire(() => handlers.threadDelete(t)); });
    client.on(Events.GuildUpdate, (o, n) => { if (guildOk(n)) fire(() => handlers.guildUpdate(o, n)); });
  }

  return { attach, post, handlers };
}

module.exports = {
  createLogger,
  describeOverwriteDiff,
  PERM_LIST,
  memberJoinEntry,
  memberLeaveEntry,
  memberUpdateEntries,
  channelCreateEntry,
  channelDeleteEntry,
  channelUpdateEntries,
  roleCreateEntry,
  roleDeleteEntry,
  roleUpdateEntries,
  messageDeleteEntry,
  messageBulkDeleteEntry,
  messageUpdateEntry,
  threadCreateEntry,
  threadDeleteEntry,
  guildUpdateEntries,
  permDiff,
  channelTypeLabel
};
