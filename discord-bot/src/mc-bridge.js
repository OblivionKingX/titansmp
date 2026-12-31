'use strict';

/**
 * Minecraft <-> Discord bridge for the ObsidianNetwork bot.
 *
 * The Minecraft plugin (ObsidianCore DiscordBridge) sends JSON events with
 * POST /mc/event and the shared secret in the X-MC-Secret header. This module
 * turns each event into an ObsidianNetwork gold embed and sends it to the right
 * channel:
 *   chat               -> #minecraft-chat (the whole in-game chat line)
 *   console            -> #console
 *   punish             -> #server-punishments
 *   boss_spawn, boss_defeat -> #bosses (every message pings the Events role)
 *   event_start, event_end -> #events (every message pings the Events role)
 *   server_start, server_stop -> #server-status
 *
 * It also runs the other direction: an Admin / Developer / Owner message in
 * #console is executed on the server over RCON and the output is posted as an
 * embed. A message typed in #minecraft-chat is relayed to the game chat as
 * [Discord] Name » message with an RCON tellraw command. The Events
 * announcement button adds or removes the Events role.
 *
 * The status monitor polls RCON `list`; when the server goes away without a
 * stop event (crash, host outage) it posts the offline embed after two misses.
 * The same poll keeps one pinned public Server Status message up to date in
 * the public #server-status channel (online/offline, server IP, players
 * online and version), so every member can see how to join.
 */
const crypto = require('crypto');
const { EmbedBuilder, MessageFlags } = require('discord.js');
const { Rcon } = require('rcon-client');

const GOLD = 0xfeca2d;
const RED = 0xed4245;
const GREEN = 0x57f287;
const LOGO = 'https://obsidiannetwork.sryze.cc/obsidiannetwork-logo.png?v=6';
const FOOTER = { text: 'ObsidianNetwork · obsidiannetwork.sryze.cc' };
const MAX_BODY = 64 * 1024;
const EVENTS_BUTTON_ID = 'events_role_toggle';
const PUBLIC_STATUS_TITLE = 'Server Status';
const DEFAULT_SERVER_IP = 'play.obsidiannetwork.sryze.cc';
const DEFAULT_BEDROCK_IP = 'bedrock.obsidiannetwork.sryze.cc';
const DEFAULT_BEDROCK_PORT = '443';
const PUBLIC_STATUS_REFRESH_MS = 5 * 60 * 1000; // refresh the pinned public status at least this often
const ALLOWED_TYPES = new Set([
  'chat', 'console', 'punish', 'boss_spawn', 'boss_defeat',
  'event_start', 'event_end', 'server_start', 'server_stop'
]);
const KINDS = { ban: 'Ban', mute: 'Mute', kick: 'Kick', warn: 'Warning' };

function clean(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanLines(value, max) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function stripColors(value) {
  return String(value == null ? '' : value)
    .replace(/\u00A7x(\u00A7.){6}/g, '')
    .replace(/\u00A7./g, '');
}

function int(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(30000000, Math.max(-30000000, n)) : 0;
}

function sanitizePayload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const type = typeof input.type === 'string' ? input.type : '';
  if (!ALLOWED_TYPES.has(type)) return null;
  const out = { type };
  switch (type) {
    case 'chat': {
      out.player = clean(input.player, 32);
      out.message = clean(input.message, 600);
      out.line = clean(stripColors(input.line), 600);
      // line = the whole chat line (rank, name, tag, level, text); older plugins send only player + message.
      return out.line || (out.player && out.message) ? out : null;
    }
    case 'console': {
      if (!Array.isArray(input.lines)) return null;
      out.lines = input.lines.filter((l) => typeof l === 'string').map((l) => clean(l, 450)).filter(Boolean).slice(0, 60);
      return out.lines.length ? out : null;
    }
    case 'punish': {
      out.action = input.action === 'lift' ? 'lift' : 'issued';
      out.kind = KINDS[input.kind] ? input.kind : '';
      out.player = clean(input.player, 40);
      if (!out.kind || !out.player) return null;
      out.staff = clean(input.staff, 40);
      out.reason = clean(input.reason, 400);
      out.duration = clean(input.duration, 60);
      out.caseId = clean(input.caseId, 40);
      out.via = clean(input.via, 20);
      out.proofs = Array.isArray(input.proofs)
        ? input.proofs.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim())).map((u) => clean(u, 300)).slice(0, 3)
        : [];
      return out;
    }
    case 'boss_spawn': {
      out.boss = clean(input.boss, 80);
      if (!out.boss) return null;
      out.id = clean(input.id, 40);
      out.arena = clean(input.arena, 80);
      out.world = clean(input.world, 40);
      out.x = int(input.x); out.y = int(input.y); out.z = int(input.z);
      out.difficulty = clean(input.difficulty, 12).toLowerCase() === 'hard' ? 'hard' : 'normal';
      out.mode = ['open', 'arena', 'totem'].includes(input.mode) ? input.mode : 'arena';
      return out;
    }
    case 'boss_defeat': {
      out.boss = clean(input.boss, 80);
      if (!out.boss) return null;
      out.killer = clean(input.killer, 40);
      return out;
    }
    case 'event_start': {
      out.name = clean(input.name, 80);
      if (!out.name) return null;
      out.minutes = Math.min(1440, Math.max(1, int(input.minutes)));
      return out;
    }
    case 'event_end': {
      out.name = clean(input.name, 80);
      return out.name ? out : null;
    }
    case 'server_start': {
      out.version = clean(input.version, 80);
      return out;
    }
    case 'server_stop':
      return out;
    default:
      return null;
  }
}

function embed(color, title, description) {
  const e = new EmbedBuilder().setColor(color).setAuthor({ name: 'ObsidianNetwork', iconURL: LOGO }).setFooter(FOOTER).setTimestamp();
  if (title) e.setTitle(title);
  if (description) e.setDescription(description);
  return e;
}

function codeBlock(text, max) {
  const safe = String(text || '').replace(/```/g, "'''").replace(/\u0000/g, '').trim();
  const cut = safe.length > max ? safe.slice(0, max - 24) + '\n... (output cut)' : safe;
  return '```\n' + cut + '\n```';
}

/** Build the event message (embed + target channel + ping flag). No side effects. */
function buildEventMessage(p) {
  switch (p.type) {
    case 'chat': {
      const text = p.line || `**${p.player}** » ${p.message}`;
      const e = embed(GOLD, null, text);
      return { target: 'chatChannelId', ping: false, embed: e };
    }
    case 'console': {
      const e = embed(GOLD, 'Server Console', codeBlock(p.lines.join('\n'), 3600));
      return { target: 'consoleChannelId', ping: false, embed: e };
    }
    case 'punish': {
      const kind = KINDS[p.kind] || 'Punishment';
      const lifted = p.action === 'lift';
      const e = embed(lifted ? GREEN : RED, lifted ? `Punishment Lifted · ${kind}` : `Punishment · ${kind}`);
      e.setDescription(lifted ? `The ${kind.toLowerCase()} for **${p.player}** was lifted.` : `**${p.player}** received a ${kind.toLowerCase()}.`);
      e.addFields({ name: 'Player', value: `**${p.player}**`, inline: true });
      e.addFields({ name: lifted ? 'Lifted by' : 'Staff', value: p.staff || 'Server console', inline: true });
      if (!lifted && p.duration && (p.kind === 'ban' || p.kind === 'mute')) e.addFields({ name: 'Duration', value: p.duration, inline: true });
      if (p.caseId) e.addFields({ name: 'Case', value: `#${p.caseId}`, inline: true });
      if (p.via === 'website') e.addFields({ name: 'Source', value: 'Website moderation', inline: true });
      if (p.reason) e.addFields({ name: 'Reason', value: p.reason, inline: false });
      if (p.proofs && p.proofs.length) e.addFields({ name: 'Proof', value: p.proofs[0] + (p.proofs.length > 1 ? ` (+${p.proofs.length - 1} more)` : ''), inline: false });
      return { target: 'punishChannelId', ping: false, embed: e };
    }
    case 'boss_spawn': {
      const where = p.mode === 'open' ? 'in the open world' : p.mode === 'totem' ? 'from a Boss Totem' : 'in the arena';
      const e = embed(GOLD, 'Boss Spawned', `**${p.boss}** has awakened ${where}!`);
      e.addFields({ name: 'Arena', value: p.arena || '—', inline: true });
      e.addFields({ name: 'Difficulty', value: p.difficulty === 'hard' ? 'Hard' : 'Normal', inline: true });
      e.addFields({ name: 'Mode', value: p.mode === 'open' ? 'Open world' : p.mode === 'totem' ? 'Boss Totem' : 'Arena fight', inline: true });
      e.addFields({ name: 'Location', value: `${p.x}, ${p.y}, ${p.z} · ${p.world || '—'}`, inline: true });
      if (p.id) e.addFields({ name: 'Join the fight', value: '`/boss join ' + p.id + '`', inline: true });
      return { target: 'bossChannelId', ping: true, embed: e };
    }
    case 'boss_defeat': {
      const e = embed(GOLD, 'Boss Defeated', `**${p.boss}** was defeated${p.killer ? ` by **${p.killer}**` : ''}.`);
      return { target: 'bossChannelId', ping: true, embed: e };
    }
    case 'event_start': {
      const e = embed(GOLD, 'Server Event Started', `**${p.name}** is live for the next ${p.minutes} minute${p.minutes === 1 ? '' : 's'}!\nJoin in game with **/ob event status** and **/ob event top**.`);
      e.addFields({ name: 'Event', value: p.name, inline: true });
      e.addFields({ name: 'Duration', value: `${p.minutes} minute${p.minutes === 1 ? '' : 's'}`, inline: true });
      return { target: 'eventsChannelId', ping: true, embed: e };
    }
    case 'event_end': {
      const e = embed(GOLD, 'Server Event Ended', `**${p.name}** has ended.`);
      return { target: 'eventsChannelId', ping: true, embed: e };
    }
    default:
      return null;
  }
}

function onlineEmbed(players, version) {
  const e = embed(GREEN, 'Server Online', 'The Minecraft server is online.');
  if (version) e.addFields({ name: 'Version', value: version, inline: true });
  if (players != null) e.addFields({ name: 'Players online', value: String(players), inline: true });
  return e;
}

function offlineEmbed(description) {
  return embed(RED, 'Server Offline', description || 'The Minecraft server is offline.');
}

/** Public status embed for the public #server-status channel: status, Java IP, Bedrock IP, players and version. */
function buildPublicStatusEmbed({ online, players, version, ip, bedrockIp, bedrockPort, now = Date.now() } = {}) {
  const isOnline = Boolean(online);
  const address = clean(String(ip || DEFAULT_SERVER_IP), 100) || DEFAULT_SERVER_IP;
  const bedrockAddress = clean(String(bedrockIp || DEFAULT_BEDROCK_IP), 100) || DEFAULT_BEDROCK_IP;
  const bedrockPortNumber = clean(String(bedrockPort || DEFAULT_BEDROCK_PORT), 10) || DEFAULT_BEDROCK_PORT;
  const text = isOnline
    ? '**Online** · The server is open. Copy the IP and join the game!'
    : '**Offline** · The server is offline or restarting. Try again soon.';
  const e = embed(isOnline ? GREEN : RED, PUBLIC_STATUS_TITLE, `${text}\nUpdated <t:${Math.floor(Number(now) / 1000)}:R>`);
  e.addFields(
    { name: 'Server IP', value: `\`${address}\``, inline: true },
    { name: 'Bedrock IP', value: `\`${bedrockAddress}\` · port \`${bedrockPortNumber}\``, inline: true },
    { name: 'Players online', value: isOnline && players != null ? String(players) : '—', inline: true }
  );
  if (isOnline && version) e.addFields({ name: 'Version', value: clean(String(version), 60), inline: true });
  return e;
}

function parsePlayerCount(text) {
  const plain = stripColors(text);
  const m = plain.match(/There are (\d+)(?: of a max of \d+| out of maximum \d+)? players online/i);
  return m ? Number(m[1]) : null;
}

/** "Paper 1.21.11" from the Paper `version` console line, or '' when it cannot be read. */
function parseServerVersion(text) {
  const plain = stripColors(text);
  const m = /Paper version\s+([0-9]+(?:\.[0-9]+)+)/i.exec(plain) || /MC:\s*([0-9]+(?:\.[0-9]+)+)/i.exec(plain);
  return m ? `Paper ${m[1]}` : '';
}

function secretMatches(provided, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(provided == null ? '' : provided), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

/** Turn a Discord message into one plain chat line for Minecraft (no mentions, no color codes). */
function discordChatText(message) {
  let text = String(message.content || '');
  const m = message.mentions || {};
  text = text.replace(/<@!?(\d+)>/g, (match, id) => {
    const u = m.users && typeof m.users.get === 'function' ? m.users.get(id) : null;
    return u ? '@' + (u.globalName || u.username || 'user') : '@user';
  });
  text = text.replace(/<#(\d+)>/g, (match, id) => {
    const ch = m.channels && typeof m.channels.get === 'function' ? m.channels.get(id) : null;
    return ch && ch.name ? '#' + ch.name : '#channel';
  });
  text = text.replace(/<@&(\d+)>/g, (match, id) => {
    const r = m.roles && typeof m.roles.get === 'function' ? m.roles.get(id) : null;
    return r && r.name ? '@' + r.name : '@role';
  });
  text = text.replace(/<a?:([A-Za-z0-9_]+):\d+>/g, ':$1:');
  return clean(stripColors(text), 240);
}

/** RCON command that shows a Discord message in the chat of every online player. */
function buildDiscordTellraw(author, text) {
  const parts = [
    { text: '[Discord] ', color: 'aqua' },
    { text: author, color: 'white' },
    { text: ' » ', color: 'gray' },
    { text: text, color: 'white' }
  ];
  return 'tellraw @a ' + JSON.stringify(parts);
}

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function createRconSender() {
  let client = null;
  let chain = Promise.resolve();
  async function connect() {
    if (client && client.socket && !client.socket.destroyed) return client;
    const c = new Rcon({
      host: process.env.RCON_HOST,
      port: Number(process.env.RCON_PORT),
      password: process.env.RCON_PASSWORD,
      timeout: 12000
    });
    c.on('error', () => {});
    await c.connect();
    client = c;
    return c;
  }
  function send(command) {
    const run = chain.then(async () => {
      const c = await connect();
      try {
        return await c.send(command);
      } catch (e) {
        try { await c.end(); } catch (_) { /* ignore */ }
        client = null;
        throw e;
      }
    });
    chain = run.then(() => {}, () => {});
    return run;
  }
  async function close() {
    if (!client) return;
    const c = client;
    client = null;
    try { await c.end(); } catch (_) { /* ignore */ }
  }
  return { send, close };
}

function createMcBridge({ client, settings, sendRcon, closeRcon, log: logTarget }) {
  // Keep the option apart from the local log() helper below, or the helper hides the logger.
  const logger = logTarget || console;
  const ownRcon = sendRcon ? null : createRconSender();
  const rconSend = sendRcon || ownRcon.send;
  const rconClose = closeRcon || (ownRcon ? ownRcon.close : async () => {});
  let chain = Promise.resolve();
  let serverOnline = null;
  let statusFails = 0;
  let statusBusy = false;
  let statusTimer = null;
  let initialTimer = null;
  const lastCommandAt = new Map();
  const lastChatAt = new Map();
  let serverVersion = '';
  let lastPlayerCount = null;
  let publicStatusMessageId = null;
  let publicStatusSignature = '';
  let lastPublicStatusAt = 0;
  let publicStatusChain = Promise.resolve();

  function log(msg) {
    const fn = logger.info || logger.log;
    if (typeof fn === 'function') fn.call(logger, msg);
  }
  function warn(msg) {
    const fn = logger.warn || logger.error || logger.log;
    if (typeof fn === 'function') fn.call(logger, msg);
  }
  function error(msg) {
    const fn = logger.error || logger.warn || logger.log;
    if (typeof fn === 'function') fn.call(logger, msg);
  }

  async function getChannel(id) {
    if (!id) return null;
    const cached = client.channels.cache.get(id);
    if (cached && typeof cached.isTextBased === 'function' && cached.isTextBased()) return cached;
    try {
      const ch = await client.channels.fetch(id);
      return ch && typeof ch.isTextBased === 'function' && ch.isTextBased() ? ch : null;
    } catch (e) {
      warn(`[Minecraft] Channel ${id} not found: ${e.message}`);
      return null;
    }
  }

  async function sendPayload(targetKey, options, label) {
    const ch = await getChannel(settings[targetKey]);
    if (!ch) return null;
    try {
      return await ch.send(options);
    } catch (e) {
      error(`[Minecraft] Could not post ${label} in ${targetKey}: ${e.message}`);
      return null;
    }
  }

  async function sendStatus(embedObj, label) {
    return sendPayload('statusChannelId', { embeds: [embedObj], allowedMentions: { parse: [] } }, label);
  }

  async function dispatch(targetKey, embedObj, label, ping) {
    const options = { embeds: [embedObj], allowedMentions: { parse: [], roles: [], users: [] } };
    // buildEventMessage marks boss and big-event embeds with ping: true; only they ping the Events role.
    if (ping && settings.eventsRoleId) {
      options.content = `<@&${settings.eventsRoleId}>`;
      options.allowedMentions.roles = [settings.eventsRoleId];
    }
    return sendPayload(targetKey, options, label);
  }

  async function processEvent(p) {
    if (p.type === 'server_start') {
      const was = serverOnline;
      serverOnline = true;
      statusFails = 0;
      lastPlayerCount = null;
      if (p.version) serverVersion = p.version;
      if (was !== true) {
        await sendStatus(onlineEmbed(null, p.version), 'server online');
        log('[Minecraft] Server started (status posted).');
      }
      await queuePublicStatus();
      return;
    }
    if (p.type === 'server_stop') {
      const was = serverOnline;
      serverOnline = false;
      statusFails = 0;
      lastPlayerCount = null;
      if (was !== false) {
        await sendStatus(offlineEmbed('The Minecraft server is stopping or restarting.'), 'server offline');
        log('[Minecraft] Server stopping (status posted).');
      }
      await queuePublicStatus();
      return;
    }
    const built = buildEventMessage(p);
    if (!built) return;
    const sent = await dispatch(built.target, built.embed, p.type, built.ping);
    if (sent && (p.type === 'chat' || p.type === 'punish' || p.type === 'boss_spawn' || p.type === 'boss_defeat' || p.type === 'event_start' || p.type === 'event_end')) {
      log(`[Minecraft] ${p.type} posted${p.type === 'chat' ? ` (${p.player})` : p.player ? ` (${p.player})` : ''}.`);
    }
  }

  function enqueue(p) {
    chain = chain.then(() => processEvent(p)).catch((e) => error('[Minecraft] Event failed: ' + (e && e.message ? e.message : e)));
    return chain;
  }

  function handleHttp(req, res) {
    if (!settings.bridgeSecret) {
      json(res, 503, { ok: false, error: 'bridge_disabled' });
      return;
    }
    if (!secretMatches(req.headers['x-mc-secret'], settings.bridgeSecret)) {
      warn('[Minecraft] Rejected a bridge request with a bad secret.');
      json(res, 401, { ok: false, error: 'unauthorized' });
      return;
    }
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => {
      try { res.destroy(); } catch (_) { /* ignore */ }
    });
    req.on('end', () => {
      if (tooLarge) {
        json(res, 413, { ok: false, error: 'body_too_large' });
        return;
      }
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch (_) {
        json(res, 400, { ok: false, error: 'invalid_json' });
        return;
      }
      const payload = sanitizePayload(parsed);
      if (!payload) {
        json(res, 400, { ok: false, error: 'invalid_event' });
        return;
      }
      enqueue(payload);
      json(res, 202, { ok: true });
    });
  }

  function isPublicStatusMessage(message) {
    if (!message) return false;
    const meId = client.user && client.user.id;
    if (meId && message.author && message.author.id && message.author.id !== meId) return false;
    const raw = Array.isArray(message.embeds) ? message.embeds[0] : null;
    const data = raw && typeof raw.toJSON === 'function' ? raw.toJSON() : raw;
    if (!data || data.title !== PUBLIC_STATUS_TITLE) return false;
    return (data.fields || []).some((f) => f && f.name === 'Server IP');
  }

  // One pinned message in the public #server-status channel: create and pin it once,
  // then edit it when the state, player count or version changes.
  async function syncPublicStatusNow({ force = false } = {}) {
    const channelId = settings.publicStatusChannelId;
    if (!channelId) return;
    const online = serverOnline === true;
    const players = online && lastPlayerCount != null ? lastPlayerCount : null;
    const version = online ? serverVersion : '';
    const ip = settings.serverIp || DEFAULT_SERVER_IP;
    const bedrockIp = settings.bedrockIp || DEFAULT_BEDROCK_IP;
    const bedrockPort = String(settings.bedrockPort || DEFAULT_BEDROCK_PORT);
    const signature = `${online ? 'online' : 'offline'}|${players == null ? '' : players}|${version}|${ip}|${bedrockIp}|${bedrockPort}`;
    const stale = Date.now() - lastPublicStatusAt > PUBLIC_STATUS_REFRESH_MS;
    if (!force && !stale && publicStatusMessageId && signature === publicStatusSignature) return;
    const ch = await getChannel(channelId);
    if (!ch || !ch.messages) return;

    const embedObj = buildPublicStatusEmbed({ online, players, version, ip, bedrockIp, bedrockPort });
    let message = null;
    if (publicStatusMessageId) {
      try {
        const found = await ch.messages.fetch(publicStatusMessageId);
        if (isPublicStatusMessage(found)) message = found;
      } catch (e) {
        if (e && e.code !== 10008) warn(`[Minecraft] Could not fetch the public status message: ${e.message}`);
      }
      if (!message) publicStatusMessageId = null;
    }
    if (!message && typeof ch.messages.fetchPinned === 'function') {
      // After a bot restart: reuse the status message that is already pinned in the channel.
      try {
        const pins = await ch.messages.fetchPinned();
        const list = pins ? [...(pins.values ? pins.values() : pins)] : [];
        const existing = list.find(isPublicStatusMessage) || null;
        if (existing) {
          message = existing;
          publicStatusMessageId = existing.id;
        }
      } catch (e) {
        warn(`[Minecraft] Could not read pinned messages in the public status channel: ${e.message}`);
      }
    }
    if (message) {
      try {
        await message.edit({ embeds: [embedObj], allowedMentions: { parse: [] } });
        log(`[Minecraft] Public server status updated (${online ? `online, ${players == null ? '?' : players} players` : 'offline'}).`);
      } catch (e) {
        if (e && e.code === 10008) {
          // The message was deleted: post a new one below.
          publicStatusMessageId = null;
          message = null;
        } else {
          throw e;
        }
      }
    }
    if (!message) {
      const sent = await ch.send({ embeds: [embedObj], allowedMentions: { parse: [] } });
      publicStatusMessageId = sent && sent.id ? sent.id : null;
      let pinned = false;
      if (sent && typeof sent.pin === 'function') {
        try {
          await sent.pin('ObsidianNetwork server status');
          pinned = true;
        } catch (e) {
          warn(`[Minecraft] Could not pin the public status message: ${e.message}`);
        }
      }
      log(`[Minecraft] Public server status posted in #${ch.name || channelId}${pinned ? ' and pinned' : ''}.`);
    }
    publicStatusSignature = signature;
    lastPublicStatusAt = Date.now();
  }

  function queuePublicStatus(options) {
    publicStatusChain = publicStatusChain
      .then(() => syncPublicStatusNow(options))
      .catch((e) => warn('[Minecraft] Public status update failed: ' + (e && e.message ? e.message : e)));
    return publicStatusChain;
  }

  async function pollStatus(initial) {
    if (statusBusy) return null;
    statusBusy = true;
    try {
      let ok = false;
      let count = null;
      try {
        const out = await rconSend('list');
        count = parsePlayerCount(out);
        ok = count !== null || /players online/i.test(stripColors(out)) || (typeof out === 'string' && out.trim().length > 0);
      } catch (_) {
        ok = false;
      }
      if (ok) {
        const was = serverOnline;
        serverOnline = true;
        statusFails = 0;
        lastPlayerCount = count;
        if (!serverVersion) {
          // The Paper `version` command answers right away over RCON; read it once for the public status.
          try {
            const v = parseServerVersion(await rconSend('version'));
            if (v) serverVersion = v;
          } catch (_) { /* try again on the next poll */ }
        }
        if (was === false && !initial) {
          await sendStatus(onlineEmbed(count), 'server online');
          log(`[Minecraft] Server is back online (players=${count == null ? '?' : count}).`);
        }
        await queuePublicStatus();
      } else {
        statusFails += 1;
        if (serverOnline === true && statusFails >= 2) {
          serverOnline = false;
          lastPlayerCount = null;
          await sendStatus(offlineEmbed('The Minecraft server is not responding. It may be offline or restarting.'), 'server offline');
          log('[Minecraft] Server is not responding (offline alert posted).');
          await queuePublicStatus();
        } else if (serverOnline === null) {
          serverOnline = false;
          lastPlayerCount = null;
          await queuePublicStatus();
        }
      }
      return { online: ok, players: count };
    } finally {
      statusBusy = false;
    }
  }

  function startStatusMonitor({ initialDelayMs = 4000, intervalMs } = {}) {
    const every = Math.max(10, Number(intervalMs || settings.statusPollSeconds * 1000 || 30000));
    initialTimer = setTimeout(() => {
      pollStatus(true).catch((e) => warn('[Minecraft] Status check failed: ' + e.message));
    }, initialDelayMs);
    statusTimer = setInterval(() => {
      pollStatus(false).catch((e) => warn('[Minecraft] Status check failed: ' + e.message));
    }, every);
    return { stop() { clearTimeout(initialTimer); clearInterval(statusTimer); } };
  }

  async function relayChatMessage(message) {
    if (message.webhookId || message.system) return false;
    const text = discordChatText(message);
    if (!text) return true; // attachment or sticker only
    const member = message.member;
    const author = clean(stripColors(
      (member && (member.nickname || member.displayName)) ||
      (message.author && (message.author.globalName || message.author.username)) || 'Discord'), 32) || 'Discord';
    const userId = message.author.id || author;
    const now = Date.now();
    if (now - (lastChatAt.get(userId) || 0) < 1000) return true; // one line per second per user
    lastChatAt.set(userId, now);
    if (lastChatAt.size > 200) lastChatAt.clear();
    try {
      await rconSend(buildDiscordTellraw(author, text));
      log(`[Minecraft] Discord chat relayed (${message.author.username || author}).`);
    } catch (e) {
      warn(`[Minecraft] Could not relay Discord chat (${message.author.username || author}): ${e && e.message ? e.message : e}`);
    }
    return true;
  }

  async function handleMessage(message) {
    if (!message || !message.author || message.author.bot) return false;
    if (!message.inGuild || !message.guild || message.guild.id !== settings.guildId) return false;
    if (message.webhookId) return false;
    if (message.channelId === settings.chatChannelId) return relayChatMessage(message);
    if (message.channelId !== settings.consoleChannelId) return false;

    const member = message.member;
    const authorId = message.author.id;
    const allowed = Boolean(member) && (authorId === message.guild.ownerId || settings.consoleRoleIds.some((id) => member.roles.cache.has(id)));
    if (!allowed) {
      const deny = embed(RED, 'Console Access', 'Only **Admin**, **Developer** and **Owner** roles can run console commands.');
      try { await message.reply({ embeds: [deny], allowedMentions: { parse: [], users: [], roles: [] } }); } catch (_) { /* ignore */ }
      return true;
    }

    const raw = String(message.content || '').trim();
    let cmd = raw.replace(/^\//, '').trim();
    if (!cmd) return true;
    const invalid = cmd.length > 500 || /[\u0000-\u001F\u007F]/.test(cmd);
    if (invalid) {
      const bad = embed(RED, 'Console Command', 'The command is empty, too long (max 500) or has more than one line.');
      try { await message.reply({ embeds: [bad], allowedMentions: { parse: [], users: [], roles: [] } }); } catch (_) { /* ignore */ }
      return true;
    }
    const now = Date.now();
    const last = lastCommandAt.get(authorId) || 0;
    if (now - last < 1000) return true; // one command per second per user
    lastCommandAt.set(authorId, now);
    if (lastCommandAt.size > 200) lastCommandAt.clear();

    let output = '';
    try {
      output = stripColors(await rconSend(cmd));
    } catch (e) {
      const err = embed(RED, 'Console Command', 'Could not run the command: ' + clean(e && e.message ? e.message : String(e), 300));
      err.addFields({ name: 'Staff', value: `<@${authorId}>`, inline: true }, { name: 'Command', value: '`' + cmd.replace(/`/g, '') + '`', inline: false });
      try { await message.reply({ embeds: [err], allowedMentions: { parse: [], users: [], roles: [] } }); } catch (_) { /* ignore */ }
      warn(`[Minecraft] Console command failed for ${message.author.tag || authorId}: ${e.message}`);
      return true;
    }
    const outText = cleanLines(output, 4000);
    const e = embed(GOLD, 'Console Command', outText ? codeBlock(outText, 3600) : 'The command was sent. The console returned no output.');
    e.addFields(
      { name: 'Staff', value: `<@${authorId}>`, inline: true },
      { name: 'Command', value: '`' + cmd.replace(/`/g, '').slice(0, 500) + '`', inline: false }
    );
    try {
      await message.reply({ embeds: [e], allowedMentions: { parse: [], users: [], roles: [] } });
      log(`[Minecraft] Console command by ${message.author.tag || authorId}: ${cmd.slice(0, 120)}`);
    } catch (err) {
      error('[Minecraft] Could not post the console result: ' + err.message);
    }
    return true;
  }

  async function handleButton(interaction) {
    if (!interaction || typeof interaction.isButton !== 'function' || !interaction.isButton()) return false;
    if (interaction.customId !== EVENTS_BUTTON_ID) return false;
    try {
      if (!interaction.inGuild || !interaction.guild || !settings.eventsRoleId) {
        const bad = embed(RED, 'Events Role', 'Use the button inside the server.');
        await interaction.reply({ embeds: [bad], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
        return true;
      }
      const member = interaction.member;
      const roleId = settings.eventsRoleId;
      const hasRole = member.roles.cache.has(roleId);
      let added;
      if (hasRole) {
        await member.roles.remove(roleId, 'Events role button');
        added = false;
      } else {
        await member.roles.add(roleId, 'Events role button');
        added = true;
      }
      const e = added
        ? embed(GOLD, 'Events Role Added', 'You now have the **Events** role. You will be pinged for every big event in the events channel and every boss spawn and defeat in the bosses channel.')
        : embed(GOLD, 'Events Role Removed', 'The **Events** role was removed. Click the button again to get it back.');
      await interaction.reply({ embeds: [e], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      log(`[Minecraft] Events role ${added ? 'given to' : 'removed from'} ${interaction.user ? interaction.user.tag : interaction.userId}.`);
    } catch (e) {
      error('[Minecraft] Events role button failed: ' + (e && e.message ? e.message : e));
      try {
        const err = embed(RED, 'Events Role', 'Could not change the Events role. Ask an admin to check the bot role position.');
        if (interaction.deferred || interaction.replied) await interaction.editReply({ embeds: [err] });
        else await interaction.reply({ embeds: [err], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      } catch (_) { /* ignore */ }
    }
    return true;
  }

  async function close() {
    if (initialTimer) clearTimeout(initialTimer);
    if (statusTimer) clearInterval(statusTimer);
    await rconClose();
  }

  return {
    handleHttp,
    handleMessage,
    handleButton,
    startStatusMonitor,
    pollStatus,
    close,
    processEvent,
    get serverOnline() { return serverOnline; }
  };
}

module.exports = {
  createMcBridge,
  buildEventMessage,
  buildPublicStatusEmbed,
  sanitizePayload,
  parsePlayerCount,
  parseServerVersion,
  secretMatches,
  stripColors,
  discordChatText,
  buildDiscordTellraw,
  EVENTS_BUTTON_ID,
  COLORS: { GOLD, RED, GREEN }
};
