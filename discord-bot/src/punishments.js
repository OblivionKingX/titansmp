'use strict';

/**
 * /punishment <player> — staff lookup of every punishment for one Minecraft player.
 *
 * Two sources are merged:
 *   1. Supabase table public.punishments: bans and mutes made in game or on the
 *      website (reason, staff, duration, active / lifted / expired status, proofs).
 *   2. Discord channel #server-punishments (settings.punishChannelId): every
 *      "Punishment · ..." and "Punishment Lifted · ..." embed the bridge posted.
 *      This is the only place that stores kicks and warnings.
 *
 * Entries are newest first. More than PAGE_SIZE entries get page buttons:
 * previous, a page number button, next.
 */
const crypto = require('crypto');
const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits
} = require('discord.js');

const GOLD = 0xfeca2d;
const RED = 0xed4245;
const LOGO = 'https://obsidiannetwork.sryze.cc/obsidiannetwork-logo.png?v=6';
const FOOTER = { text: 'ObsidianNetwork · obsidiannetwork.sryze.cc' };
const PAGE_SIZE = 5;
const MAX_CHANNEL_PAGES = 30; // 3000 messages is far more than the channel holds
const DELETE_AFTER_MS = 2 * 60 * 1000; // the public answer is removed after this time
const TITLE = 'Punishment History';
const KIND_NAMES = { ban: 'Ban', mute: 'Mute', kick: 'Kick', warn: 'Warning' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function kindKey(value) {
  const s = String(value == null ? '' : value).trim().toLowerCase();
  if (s === 'ban') return 'ban';
  if (s === 'mute') return 'mute';
  if (s === 'kick') return 'kick';
  if (s === 'warn' || s === 'warning') return 'warn';
  return '';
}

function plain(value) {
  return String(value == null ? '' : value).replace(/\*\*/g, '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

function truncate(value, max) {
  const s = String(value == null ? '' : value);
  if (s.length <= max) return s;
  return s.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}

function cleanUrl(raw) {
  const s = String(raw == null ? '' : raw).trim();
  return /^https?:\/\/[^\s<>]+$/i.test(s) ? s : '';
}

function proofLinks(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const url = cleanUrl(raw);
    if (url && !out.includes(url)) out.push(url);
    if (out.length >= 3) break;
  }
  return out;
}

function formatDate(ms) {
  if (!ms) return 'Unknown date';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function formatDuration(minutes, permanent) {
  if (permanent) return 'Permanent';
  const m = Number(minutes);
  if (!Number.isFinite(m) || m <= 0) return '';
  const unit = (n, name) => `${n} ${name}${n === 1 ? '' : 's'}`;
  if (m % 1440 === 0) return unit(m / 1440, 'day');
  if (m % 60 === 0) return unit(m / 60, 'hour');
  return unit(m, 'minute');
}

/** Read one channel message posted by the Minecraft bridge. Returns null for other messages. */
function parseChannelMessage(message) {
  if (!message) return null;
  const raw = Array.isArray(message.embeds) ? message.embeds[0] : null;
  if (!raw) return null;
  const data = typeof raw.toJSON === 'function' ? raw.toJSON() : raw;
  const title = String(data.title || '');
  const match = /^Punishment(\s+Lifted)?\s*·\s*(.+)$/.exec(title);
  if (!match) return null;
  const kind = kindKey(match[2]);
  if (!kind) return null;
  const lifted = Boolean(match[1]);
  const fields = {};
  for (const f of data.fields || []) {
    if (!f || !f.name) continue;
    fields[String(f.name).trim().toLowerCase()] = String(f.value == null ? '' : f.value);
  }
  const player = plain(fields.player || '');
  if (!player) return null;
  const at = Number(message.createdTimestamp) || Date.parse(data.timestamp || '') || 0;
  const proofText = fields.proof || '';
  return {
    action: lifted ? 'lift' : 'issued',
    kind,
    player,
    staff: plain(lifted ? (fields['lifted by'] || fields.staff || '') : (fields.staff || '')),
    reason: plain(fields.reason || ''),
    duration: plain(fields.duration || ''),
    caseId: plain(fields.case || '').replace(/^#/, ''),
    proofs: proofLinks(proofText.match(/https?:\/\/[^\s<>]+/gi) || []),
    at
  };
}

/** Turn one Supabase punishments row into a display entry. */
function fromRow(row, now) {
  if (!row) return null;
  const kind = kindKey(row.type);
  const player = String(row.player_name || '').trim();
  if (!kind || !player) return null;
  const permanent = Boolean(row.permanent);
  const createdAt = Date.parse(row.created_at || '') || 0;
  const expiresAt = Date.parse(row.expires_at || '') || 0;
  const liftedAt = Date.parse(row.lifted_at || '') || 0;
  let status = '';
  if (kind === 'ban' || kind === 'mute') {
    if (liftedAt || (row.status && String(row.status).toLowerCase() !== 'active')) status = 'Lifted';
    else if (!permanent && expiresAt && expiresAt <= now) status = 'Expired';
    else status = 'Active';
  }
  const rawProofs = [];
  if (row.data && Array.isArray(row.data.proofs)) rawProofs.push(...row.data.proofs);
  if (row.proof_url) rawProofs.push(row.proof_url);
  return {
    kind,
    player,
    reason: String(row.reason || '').trim(),
    staff: String(row.issued_by_name || '').trim(),
    duration: formatDuration(row.duration_minutes, permanent),
    caseId: String(row.id || '').trim(),
    status,
    proofs: proofLinks(rawProofs),
    expiresAt,
    liftedAt,
    at: createdAt
  };
}

/** Merge Supabase rows and channel messages for one player, newest first. */
function mergePunishments(rows, messages, { playerName, now = Date.now() } = {}) {
  const wanted = String(playerName || '').trim().toLowerCase();
  const issued = [];
  const lifts = [];
  for (const message of messages || []) {
    const parsed = parseChannelMessage(message);
    if (!parsed || parsed.player.toLowerCase() !== wanted) continue;
    if (parsed.action === 'lift') lifts.push(parsed);
    else issued.push(parsed);
  }

  const entries = [];
  const byCase = new Map();
  for (const row of rows || []) {
    const entry = fromRow(row, now);
    if (!entry || entry.player.toLowerCase() !== wanted) continue;
    entry.fromRow = true;
    entries.push(entry);
    if (entry.caseId) byCase.set(entry.caseId.toLowerCase(), entry);
  }

  // A ban/mute is posted in the channel and saved in Supabase: keep one entry, fill gaps from the channel copy.
  const mergedChannel = new Set();
  for (const post of issued) {
    const key = post.caseId ? post.caseId.toLowerCase() : '';
    let entry = key ? byCase.get(key) : null;
    if (!entry && !key) {
      entry = entries.find((e) => !e.caseId && e.kind === post.kind
        && e.reason.toLowerCase() === post.reason.toLowerCase() && Math.abs(e.at - post.at) < 5 * 60 * 1000) || null;
    }
    if (!entry) continue;
    entry.staff = entry.staff || post.staff;
    entry.reason = entry.reason || post.reason;
    entry.duration = post.duration || entry.duration;
    entry.proofs = proofLinks([...(entry.proofs || []), ...(post.proofs || [])]);
    if (!entry.at) entry.at = post.at;
    mergedChannel.add(post);
  }
  for (const post of issued) {
    if (mergedChannel.has(post)) continue;
    entries.push({
      kind: post.kind,
      player: post.player,
      reason: post.reason,
      staff: post.staff,
      duration: post.duration,
      caseId: post.caseId,
      status: post.kind === 'ban' || post.kind === 'mute' ? 'Active' : '',
      proofs: post.proofs || [],
      expiresAt: 0,
      liftedAt: 0,
      at: post.at,
      fromRow: false
    });
  }

  // Lift posts mark the matching channel-only ban or mute as lifted. Supabase rows
  // already carry the lifted state, so their status is not changed by the channel.
  lifts.sort((a, b) => a.at - b.at);
  for (const lift of lifts) {
    let target = null;
    if (lift.caseId) {
      target = entries.find((e) => !e.fromRow && e.kind === lift.kind && e.caseId && e.caseId.toLowerCase() === lift.caseId.toLowerCase()) || null;
    }
    if (!target) {
      const candidates = entries
        .filter((e) => !e.fromRow && e.kind === lift.kind && (e.kind === 'ban' || e.kind === 'mute') && e.status !== 'Lifted' && (!lift.at || e.at <= lift.at + 60000))
        .sort((a, b) => b.at - a.at);
      target = candidates[0] || null;
    }
    if (target) {
      target.status = 'Lifted';
      target.liftedAt = target.liftedAt || lift.at || 0;
      target.staff = target.staff || '';
    }
  }

  entries.sort((a, b) => b.at - a.at);
  return entries;
}

/** Extra status text for bans and mutes: "ends in 2 days", "ended 3 hours ago", "lifted ...". */
function statusDetail(entry) {
  const sec = (ms) => Math.floor(Number(ms) / 1000);
  if (entry.status === 'Active' && entry.expiresAt > 0) return ` · ends <t:${sec(entry.expiresAt)}:R>`;
  if (entry.status === 'Expired' && entry.expiresAt > 0) return ` · ended <t:${sec(entry.expiresAt)}:R>`;
  if (entry.status === 'Lifted' && entry.liftedAt > 0) return ` · lifted <t:${sec(entry.liftedAt)}:R>`;
  return '';
}

/** Build the embed for one page and clamp the page number. */
function buildEmbed(playerName, entries, page = 0, pageSize = PAGE_SIZE) {
  const total = entries.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(0, Math.floor(Number(page) || 0)), totalPages - 1);
  const embed = new EmbedBuilder()
    .setColor(GOLD)
    .setAuthor({ name: 'ObsidianNetwork', iconURL: LOGO })
    .setTitle(`${TITLE} · ${truncate(playerName, 60)}`)
    .setFooter(totalPages > 1 ? { text: `Page ${current + 1} of ${totalPages} · ObsidianNetwork · obsidiannetwork.sryze.cc` } : FOOTER)
    .setTimestamp();
  if (!total) {
    embed.setColor(RED).setDescription(`No punishments found for **${playerName}**.`);
    return { embed, page: 0, totalPages: 1 };
  }
  const counts = { ban: 0, mute: 0, kick: 0, warn: 0 };
  let active = 0;
  for (const e of entries) {
    if (counts[e.kind] !== undefined) counts[e.kind]++;
    if (e.status === 'Active') active++;
  }
  const start = current * pageSize;
  const slice = entries.slice(start, start + pageSize);
  embed.setThumbnail(`https://mc-heads.net/avatar/${encodeURIComponent(playerName)}/128`);
  embed.setDescription([
    `**${total}** punishment${total === 1 ? '' : 's'} · **${active}** active · Showing **${start + 1}–${start + slice.length}** of **${total}**`,
    `**Bans:** ${counts.ban} · **Mutes:** ${counts.mute} · **Kicks:** ${counts.kick} · **Warnings:** ${counts.warn}`
  ].join('\n'));
  slice.forEach((entry, i) => {
    const n = start + i + 1;
    const name = `${n}. ${KIND_NAMES[entry.kind] || entry.kind} · ${formatDate(entry.at)}`;
    const lines = [
      `**Reason:** ${truncate(entry.reason || 'No reason given', 380)}`,
      `**Punished by:** ${truncate(entry.staff || 'Unknown', 90)}`
    ];
    if (entry.kind === 'ban' || entry.kind === 'mute') {
      const parts = [];
      if (entry.duration) parts.push(`**Duration:** ${entry.duration}`);
      if (entry.status) parts.push(`**Status:** ${entry.status}${statusDetail(entry)}`);
      if (parts.length) lines.push(parts.join(' · '));
    }
    const meta = [];
    if (entry.caseId) meta.push(`**Case:** \`#${truncate(entry.caseId, 40)}\``);
    if (entry.proofs && entry.proofs.length) {
      const url = entry.proofs[0].replace(/[()]/g, (c) => encodeURIComponent(c));
      const more = entry.proofs.length > 1 ? ` (+${entry.proofs.length - 1} more)` : '';
      meta.push(`**Proof:** [View proof](${url})${more}`);
    }
    if (meta.length) lines.push(meta.join(' · '));
    embed.addFields({ name: truncate(name, 256), value: truncate(lines.join('\n'), 1024) });
  });
  return { embed, page: current, totalPages };
}

/** Page buttons: previous, page number, next. No buttons for one page. */
function buildComponents(token, page, totalPages) {
  if (totalPages <= 1) return [];
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`punish:${token}:prev`)
      .setLabel('Previous')
      .setEmoji('◀')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(page <= 0),
    new ButtonBuilder()
      .setCustomId(`punish:${token}:page`)
      .setLabel(`Page ${page + 1} of ${totalPages}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(true),
    new ButtonBuilder()
      .setCustomId(`punish:${token}:next`)
      .setLabel('Next')
      .setEmoji('▶')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(page >= totalPages - 1)
  );
  return [row];
}

function plainEmbed(title, description, color) {
  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: 'ObsidianNetwork', iconURL: LOGO })
    .setTitle(title)
    .setDescription(description)
    .setFooter(FOOTER)
    .setTimestamp();
}

async function respondError(interaction, description) {
  const payload = { embeds: [plainEmbed(TITLE, description, RED)], components: [] };
  if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
  else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
}

async function fetchRows(db, playerName) {
  if (!db) return [];
  const { data, error } = await db
    .from('punishments')
    .select('*')
    .ilike('player_name', playerName)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  const wanted = playerName.toLowerCase();
  return (data || []).filter((r) => String(r && r.player_name || '').trim().toLowerCase() === wanted);
}

async function fetchChannelMessages(channel, maxPages = MAX_CHANNEL_PAGES) {
  const out = [];
  let before = null;
  for (let i = 0; i < maxPages; i++) {
    const options = { limit: 100 };
    if (before) options.before = before;
    const batch = await channel.messages.fetch(options);
    const list = Array.isArray(batch) ? batch : [...(batch ? batch.values() : [])];
    if (!list.length) break;
    out.push(...list);
    before = list[list.length - 1].id;
    if (list.length < 100) break;
  }
  return out;
}

/** Only members who can view #server-punishments (staff) or the guild owner may use the command. */
function canLookup(interaction, channel) {
  if (!interaction || !interaction.guild || !interaction.inGuild) return false;
  const user = interaction.user;
  if (user && interaction.guild.ownerId && user.id === interaction.guild.ownerId) return true;
  let member = interaction.member;
  if (interaction.guild.members && typeof interaction.guild.members.resolve === 'function' && user) {
    const resolved = interaction.guild.members.resolve(user.id);
    if (resolved) member = resolved;
  }
  if (!channel || typeof channel.permissionsFor !== 'function' || !member) return false;
  try {
    const perms = channel.permissionsFor(member);
    if (!perms) return false;
    if (typeof perms.has === 'function') return Boolean(perms.has(PermissionFlagsBits.ViewChannel));
    return Boolean(perms);
  } catch (_) {
    return false;
  }
}

async function handlePunishmentCommand(interaction, { client, settings, db, log, deleteAfterMs } = {}) {
  const logger = log || console;
  try {
    const raw = interaction.options.getString('player', true);
    const playerName = String(raw == null ? '' : raw).trim();
    if (!/^[A-Za-z0-9_]{1,16}$/.test(playerName)) {
      await respondError(interaction, 'Enter a Minecraft username (letters, numbers and _ only).');
      return;
    }
    if (!interaction.inGuild || !interaction.guild) {
      await respondError(interaction, 'Use this command inside the Discord server.');
      return;
    }
    let channel = null;
    try {
      channel = await client.channels.fetch(settings.punishChannelId);
    } catch (e) {
      logger.warn(`[Punishments] Could not fetch channel ${settings.punishChannelId}: ${e.message}`);
    }
    if (!channel || !channel.messages) {
      await respondError(interaction, 'Could not read the punishment log channel.');
      return;
    }
    if (!canLookup(interaction, channel)) {
      await interaction.reply({
        embeds: [plainEmbed(TITLE, 'Only staff can use this command.', RED)],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    await interaction.deferReply();
    let rows = [];
    try {
      rows = await fetchRows(db, playerName);
    } catch (e) {
      logger.warn(`[Punishments] Supabase read failed: ${e.message}`);
    }
    let messages;
    try {
      messages = await fetchChannelMessages(channel);
    } catch (e) {
      logger.warn(`[Punishments] Channel read failed: ${e.message}`);
      await respondError(interaction, 'Could not read the punishment log right now. Try again later.');
      return;
    }

    const entries = mergePunishments(rows, messages, { playerName, now: Date.now() });
    const displayName = (entries[0] && entries[0].player) || playerName;
    const token = crypto.randomBytes(6).toString('hex');
    const view = (page) => {
      const built = buildEmbed(displayName, entries, page, PAGE_SIZE);
      return { embeds: [built.embed], components: buildComponents(token, built.page, built.totalPages) };
    };
    const lifetime = Number.isFinite(Number(deleteAfterMs)) && Number(deleteAfterMs) > 0 ? Number(deleteAfterMs) : DELETE_AFTER_MS;
    const removeReply = async () => {
      try {
        await interaction.deleteReply();
      } catch (_) { /* the message is already gone or the token expired */ }
    };
    const first = buildEmbed(displayName, entries, 0, PAGE_SIZE);
    const reply = await interaction.editReply(view(0));
    const actor = interaction.user ? (interaction.user.tag || interaction.user.id) : interaction.userId;
    logger.log(`[Bot] /punishment ${displayName} by ${actor}: ${entries.length} result(s)`);
    if (first.totalPages <= 1 || !reply || typeof reply.createMessageComponentCollector !== 'function') {
      const timer = setTimeout(removeReply, lifetime);
      if (timer && typeof timer.unref === 'function') timer.unref();
      return;
    }

    let page = 0;
    const prefix = `punish:${token}:`;
    const collector = reply.createMessageComponentCollector({ time: lifetime });
    collector.on('collect', async (button) => {
      try {
        if (!button || !button.user || button.user.id !== interaction.user.id) {
          if (button && typeof button.reply === 'function') {
            await button.reply({ content: 'Only the staff member who ran this lookup can turn the pages.', flags: MessageFlags.Ephemeral });
          }
          return;
        }
        const id = String(button.customId || '');
        if (!id.startsWith(prefix)) return;
        const action = id.slice(prefix.length);
        if (action === 'prev') page = Math.max(0, page - 1);
        else if (action === 'next') page = Math.min(first.totalPages - 1, page + 1);
        await button.update(view(page));
      } catch (e) {
        logger.warn(`[Punishments] Page button failed: ${e && e.message ? e.message : e}`);
      }
    });
    collector.on('end', async () => {
      await removeReply();
    });
  } catch (e) {
    logger.error(`[Bot] /punishment error: ${e && e.message ? e.message : e}`);
    try {
      await respondError(interaction, 'Could not load punishments right now. Try again later.');
    } catch (_) { /* ignore */ }
  }
}

module.exports = {
  PAGE_SIZE,
  DELETE_AFTER_MS,
  TITLE,
  parseChannelMessage,
  fromRow,
  mergePunishments,
  buildEmbed,
  buildComponents,
  canLookup,
  fetchRows,
  fetchChannelMessages,
  handlePunishmentCommand,
  COLORS: { GOLD, RED }
};
