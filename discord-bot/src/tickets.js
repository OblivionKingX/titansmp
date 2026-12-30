'use strict';

/**
 * Support tickets (replaces Ticket Tool, 30 Dec 2026).
 *
 * - Panel message in #tickets with an "Open a Ticket" button.
 * - A click creates a private channel ticket-NNNN in the TICKETS category:
 *   the member and the Staff Team can see it; @everyone cannot.
 * - "Close Ticket" saves an HTML transcript to #log-tickets and deletes the
 *   ticket channel. The ticket owner or a staff member can close it.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  OverwriteType,
  PermissionFlagsBits
} = require('discord.js');
const { brandEmbed, COLORS, memberHasStaffRole } = require('./brand');

const OPEN_BUTTON_ID = 'ticket:open';
const CLOSE_BUTTON_ID = 'ticket:close';
const TOPIC_PREFIX = 'ticketOwner:';
const MAX_TRANSCRIPT_MESSAGES = 500;

const P = PermissionFlagsBits;

/** The panel in #tickets (replaces the Ticket Tool panel). */
function panelPayload() {
  const embed = brandEmbed(
    'Support Tickets',
    'Need help from the staff team? Press **Open a Ticket** below.\n\nA private channel opens for you and the staff team. Describe your problem there and a staff member will answer you.\n\nOnly open a ticket if you need real help.'
  );
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(OPEN_BUTTON_ID).setLabel('Open a Ticket').setEmoji('🎫').setStyle(ButtonStyle.Primary)
  );
  return { embeds: [embed], components: [row], allowedMentions: { parse: [] } };
}

function closeRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(CLOSE_BUTTON_ID).setLabel('Close Ticket').setEmoji('🔒').setStyle(ButtonStyle.Danger)
  );
}

/** Message for the old Ticket Tool ticket (ticket-0010) so staff can still close it. */
function closeControlPayload() {
  const embed = brandEmbed(
    'Ticket Controls',
    'This ticket is now handled by the ObsidianNetwork bot. Press **Close Ticket** to save the transcript and delete this channel.'
  );
  return { embeds: [embed], components: [closeRow()], allowedMentions: { parse: [] } };
}

function overwriteList(channel) {
  const po = channel && channel.permissionOverwrites;
  if (!po) return [];
  if (Array.isArray(po)) return po;
  if (po.cache && typeof po.cache.values === 'function') return [...po.cache.values()];
  if (typeof po.values === 'function') return [...po.values()];
  return [];
}

/** Member id of the ticket owner: topic first, then the only member overwrite. */
function ticketOwnerOf(channel, botId) {
  const topic = String((channel && channel.topic) || '');
  const idx = topic.indexOf(TOPIC_PREFIX);
  if (idx >= 0) {
    const m = /^\d+/.exec(topic.slice(idx + TOPIC_PREFIX.length));
    if (m) return m[0];
  }
  for (const o of overwriteList(channel)) {
    if (Number(o.type) === 1 && o.id && o.id !== botId) return o.id;
  }
  return null;
}

/** Ticket channels are found by the ticketOwner topic or by the TICKETS category + name. */
function isTicketChannel(channel, settings = {}) {
  if (!channel) return false;
  if (String(channel.topic || '').includes(TOPIC_PREFIX)) return true;
  return Boolean(settings.ticketsCategoryId && channel.parentId === settings.ticketsCategoryId && /^ticket-\d+$/.test(String(channel.name || '')));
}

function categoryChannels(guild, settings) {
  const cache = guild && guild.channels && guild.channels.cache;
  if (!cache || typeof cache.values !== 'function') return [];
  return [...cache.values()].filter((c) => c && c.parentId === settings.ticketsCategoryId);
}

function nextTicketName(guild, settings) {
  let max = 0;
  for (const c of categoryChannels(guild, settings)) {
    const m = /^ticket-(\d+)$/.exec(String(c.name || ''));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return 'ticket-' + String(max + 1).padStart(4, '0');
}

function findOpenTicket(guild, userId, settings, botId) {
  for (const c of categoryChannels(guild, settings)) {
    if (!/^ticket-\d+$/.test(String(c.name || ''))) continue;
    if (ticketOwnerOf(c, botId) === userId) return c;
  }
  return null;
}

function welcomePayload(userId) {
  const embed = brandEmbed(
    'Support Ticket',
    `Thanks for contacting **ObsidianNetwork** support, <@${userId}>.\n\nPlease describe your problem in detail. A staff member will answer you here soon.\n\nPress **Close Ticket** when the problem is solved (or when you no longer need help).`
  );
  embed.addFields({ name: 'Opened by', value: `<@${userId}>`, inline: true });
  return { content: `<@${userId}>`, embeds: [embed], components: [closeRow()], allowedMentions: { parse: [], users: [userId] } };
}

async function fetchChannel(client, id) {
  if (!client || !client.channels || !id) return null;
  try {
    if (client.channels.cache && typeof client.channels.cache.get === 'function') {
      const cached = client.channels.cache.get(id);
      if (cached) return cached;
    }
    return await client.channels.fetch(id);
  } catch (_) {
    return null;
  }
}

async function replyEphemeral(interaction, embed) {
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply({ embeds: [embed] });
    else await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  } catch (_) { /* ignore */ }
}

async function openTicket(interaction, { client, settings, log = console }) {
  const guild = interaction.guild;
  const userId = interaction.user.id;
  try {
    const existing = findOpenTicket(guild, userId, settings, client.user.id);
    if (existing) {
      await replyEphemeral(interaction, brandEmbed('Ticket Already Open', `You already have an open ticket: <#${existing.id}>.`, COLORS.RED));
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const name = nextTicketName(guild, settings);
    // Give every overwrite its type: Discord then needs no cached user or role.
    const overwrites = [
      { id: guild.roles.everyone.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
      {
        id: userId,
        type: OverwriteType.Member,
        allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.AddReactions]
      }
    ];
    if (settings.ticketStaffRoleId) overwrites.push({ id: settings.ticketStaffRoleId, type: OverwriteType.Role, allow: [P.ViewChannel, P.SendMessages] });
    overwrites.push({
      id: client.user.id,
      type: OverwriteType.Member,
      allow: [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory, P.ManageMessages, P.ManageChannels]
    });
    const channel = await guild.channels.create({
      name,
      type: ChannelType.GuildText,
      parent: settings.ticketsCategoryId,
      topic: `${TOPIC_PREFIX}${userId}`,
      permissionOverwrites: overwrites,
      reason: `Support ticket opened by ${interaction.user.tag || userId}`
    });
    await channel.send(welcomePayload(userId));
    await interaction.editReply({ embeds: [brandEmbed('Ticket Opened', `Your ticket is open: <#${channel.id}>.\nStaff will answer you there.`)] });
    if (log && log.log) log.log(`[Tickets] Opened ${name} for ${interaction.user.tag || userId}.`);
  } catch (e) {
    if (log && log.error) log.error('[Tickets] Could not open a ticket: ' + (e && e.message ? e.message : e));
    await replyEphemeral(interaction, brandEmbed('Ticket Error', 'Could not open a ticket right now. Try again later.', COLORS.RED));
  }
}

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function messageAttachments(message) {
  const a = message && message.attachments;
  if (!a) return [];
  if (Array.isArray(a)) return a;
  if (typeof a.values === 'function') return [...a.values()];
  return [];
}

function messageEmbeds(message) {
  const e = message && message.embeds;
  if (!e) return [];
  if (Array.isArray(e)) return e;
  if (typeof e.values === 'function') return [...e.values()];
  return [];
}

function embedTitle(embed) {
  return (embed && (embed.title || (embed.data && embed.data.title))) || '';
}

function embedDescription(embed) {
  return (embed && (embed.description || (embed.data && embed.data.description))) || '';
}

function buildTranscriptHtml({ guildName, channelName, ownerId, closedBy, closedById, messages, now = Date.now() } = {}) {
  const rows = (messages || []).map((m) => {
    const author = (m && m.author) || {};
    const name = author.username || author.tag || 'Unknown';
    const id = author.id || '';
    const when = m && m.createdTimestamp ? new Date(m.createdTimestamp).toISOString() : (m && m.createdAt ? new Date(m.createdAt).toISOString() : '');
    const lines = [];
    if (m && m.content) lines.push(escapeHtml(m.content).replace(/\n/g, '<br>'));
    for (const e of messageEmbeds(m)) {
      const t = embedTitle(e);
      const d = embedDescription(e);
      if (t || d) lines.push(`<div class="emb"><b>${escapeHtml(t)}</b><br>${escapeHtml(d).replace(/\n/g, '<br>')}</div>`);
    }
    for (const a of messageAttachments(m)) {
      lines.push(`<a href="${escapeHtml(a.url || '')}">${escapeHtml(a.name || a.filename || 'attachment')}</a>`);
    }
    if (!lines.length) lines.push('<i>(no text)</i>');
    return `<div class="msg"><div class="meta"><b>${escapeHtml(name)}</b>${id ? ` (${escapeHtml(id)})` : ''} <span>${escapeHtml(when)}</span></div><div class="body">${lines.join('<br>')}</div></div>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(channelName || 'Ticket')} - ${escapeHtml(guildName || 'ObsidianNetwork')}</title>
<style>
body{font-family:system-ui,Segoe UI,Arial,sans-serif;background:#15120c;color:#f4efe4;margin:0;padding:24px}
h1{color:#feca2d;font-size:20px;margin:0 0 4px}
.info{color:#b9b2a3;font-size:13px;margin-bottom:16px}
.msg{border-left:3px solid #feca2d;background:#211c12;border-radius:6px;padding:8px 12px;margin:0 0 10px}
.meta{font-size:12px;color:#b9b2a3;margin-bottom:4px}
.meta b{color:#f4efe4}
.body{white-space:normal;line-height:1.45;font-size:14px}
.emb{border-left:2px solid #8a7a4a;padding-left:8px;margin-top:4px;color:#ded7c6}
a{color:#feca2d}
</style>
</head>
<body>
<h1>${escapeHtml(guildName || 'ObsidianNetwork')} - ${escapeHtml(channelName || 'Ticket')}</h1>
<div class="info">Opened by <b>${escapeHtml(ownerId || 'unknown')}</b> · Closed by <b>${escapeHtml(closedBy || closedById || 'unknown')}</b> · ${(messages || []).length} messages · saved ${escapeHtml(new Date(now).toISOString())}</div>
${rows || '<div class="info">No messages.</div>'}
</body>
</html>
`;
}

async function fetchTranscriptMessages(channel) {
  const out = [];
  if (!channel || !channel.messages || typeof channel.messages.fetch !== 'function') return out;
  let before = null;
  const pages = Math.ceil(MAX_TRANSCRIPT_MESSAGES / 100);
  for (let page = 0; page < pages; page++) {
    const batch = await channel.messages.fetch(Object.assign({ limit: 100 }, before ? { before } : {}));
    const arr = batch && typeof batch.values === 'function' ? [...batch.values()] : Array.isArray(batch) ? batch : [];
    if (!arr.length) break;
    for (const m of arr) out.push(m);
    before = arr[arr.length - 1].id;
    if (arr.length < 100 || out.length >= MAX_TRANSCRIPT_MESSAGES) break;
  }
  out.reverse();
  return out.slice(-MAX_TRANSCRIPT_MESSAGES);
}

async function closeTicket(interaction, { client, settings, log = console }) {
  const guild = interaction.guild;
  const channel = interaction.channel;
  try {
    if (!guild || !isTicketChannel(channel, settings)) {
      await replyEphemeral(interaction, brandEmbed('Tickets', 'This is not a ticket channel.', COLORS.RED));
      return;
    }
    const ownerId = ticketOwnerOf(channel, client.user.id);
    const isStaff = memberHasStaffRole(interaction.member, settings);
    const isOwner = Boolean(ownerId && interaction.user && interaction.user.id === ownerId);
    if (!isStaff && !isOwner) {
      await replyEphemeral(interaction, brandEmbed('Tickets', 'Only the ticket owner or staff can close this ticket.', COLORS.RED));
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const messages = await fetchTranscriptMessages(channel);
    const closedById = interaction.user.id;
    const html = buildTranscriptHtml({
      guildName: guild.name,
      channelName: channel.name,
      ownerId,
      closedBy: interaction.user.tag || closedById,
      closedById,
      messages
    });
    const logChannel = await fetchChannel(client, settings.ticketLogChannelId);
    if (!logChannel) throw new Error('ticket log channel not found');
    const embed = brandEmbed('Ticket Closed', `**${channel.name}** was closed and deleted.`);
    embed.addFields(
      { name: 'Opened by', value: ownerId ? `<@${ownerId}>` : 'Unknown', inline: true },
      { name: 'Closed by', value: `<@${closedById}>`, inline: true },
      { name: 'Messages', value: String(messages.length), inline: true }
    );
    await logChannel.send({
      embeds: [embed],
      files: [{ attachment: Buffer.from(html, 'utf8'), name: `${channel.name}.html` }],
      allowedMentions: { parse: [] }
    });
    await interaction.editReply({ embeds: [brandEmbed('Ticket Closed', `**${channel.name}** is closed. The transcript is saved in <#${settings.ticketLogChannelId}>.`)] });
    if (log && log.log) log.log(`[Tickets] Closed ${channel.name} by ${interaction.user.tag || closedById}.`);
    try {
      await channel.delete(`Ticket closed by ${interaction.user.tag || closedById}`);
    } catch (e) {
      if (log && log.warn) log.warn('[Tickets] Transcript saved, but the channel could not be deleted: ' + (e && e.message ? e.message : e));
    }
  } catch (e) {
    if (log && log.error) log.error('[Tickets] Could not close the ticket: ' + (e && e.message ? e.message : e));
    await replyEphemeral(interaction, brandEmbed('Ticket Error', 'Could not close the ticket right now. Try again later.', COLORS.RED));
  }
}

/** Handle ticket panel and close buttons. Returns true when the button belongs to this module. */
async function handleTicketButton(interaction, ctx = {}) {
  if (!interaction || typeof interaction.isButton !== 'function' || !interaction.isButton()) return false;
  const id = interaction.customId || '';
  if (id === OPEN_BUTTON_ID) {
    await openTicket(interaction, ctx);
    return true;
  }
  if (id === CLOSE_BUTTON_ID) {
    await closeTicket(interaction, ctx);
    return true;
  }
  return false;
}

module.exports = {
  OPEN_BUTTON_ID,
  CLOSE_BUTTON_ID,
  TOPIC_PREFIX,
  panelPayload,
  closeControlPayload,
  welcomePayload,
  ticketOwnerOf,
  isTicketChannel,
  nextTicketName,
  findOpenTicket,
  buildTranscriptHtml,
  escapeHtml,
  handleTicketButton,
  openTicket,
  closeTicket
};
