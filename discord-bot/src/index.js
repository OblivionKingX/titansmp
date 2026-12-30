'use strict';

/**
 * ObsidianNetwork Discord bot.
 *
 * Keeps the existing /info player:<name> command, adds /punishment player:<name>
 * for staff (every ban, mute, kick and warning of one player, with page buttons)
 * and runs the jobs that the old setup did in other places (Netlify scheduled
 * functions, SCNX custom bot, GitHub Actions):
 *   - welcome greeting for new members in #welcome only (same copy as the site)
 *   - Member role for new members on join (replaces the Carl-bot autorole)
 *   - Discord rank sync for linked accounts (netlify/functions/discord-role-sync.js)
 *   - website sync: players table (ob playerinfo) and leaderboards (rcon-bridge)
 *   - anti-nuke protection with the SCNX thresholds (on when the bot role can
 *     read the audit log; rank sync job on when it has Manage Roles)
 *   - Minecraft <-> Discord bridge (mc-bridge.js): Minecraft chat, console,
 *     punishments, server status and boss/server events as embeds, console
 *     commands from #console, the Events role button and the offline monitor
 *   - Community modules that replace the other server bots (Phase 98): role
 *     buttons in #information and ? prefix commands (roles.js, Dyno), tickets
 *     (tickets.js, Ticket Tool), /suggest in #suggestions and the server log
 *     in #channel_logs (suggestions.js + logging.js, Carl-bot), leveling
 *     (levels.js, AmariBot) and the daily backup snapshot (backup.js, Xenon)
 *
 * Required environment variables (discord-bot/.env):
 *   DISCORD_BOT_TOKEN, DISCORD_APPLICATION_ID, RCON_HOST, RCON_PORT, RCON_PASSWORD
 * Root .env:
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * Required for the Minecraft bridge (Render env / dashboard):
 *   MC_BRIDGE_SECRET (same secret as plugins/ObsidianCore/discord.yml)
 * Optional (see .env.example):
 *   DISCORD_GUILD_ID, DISCORD_GENERAL_CHANNEL_ID, DISCORD_WELCOME_CHANNEL_ID, DISCORD_VERIFIED_ROLE_ID,
 *   DISCORD_INFO_CHANNEL_ID, PLAYER_SYNC_MINUTES, BRIDGE_SYNC_MINUTES,
 *   ROLE_SYNC_MINUTES, WELCOME_SWEEP_MINUTES, ANTINUKE_POLL_SECONDS,
 *   MC_STATUS_POLL_SECONDS, DISCORD_MC_*_CHANNEL_ID, DISCORD_EVENTS_ROLE_ID
 */
const config = require('./config');
const http = require('http');
const {
  Client,
  GatewayIntentBits,
  Events,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  PermissionFlagsBits
} = require('discord.js');
const { fetchPlayerStats, buildEmbedPayload } = require('./stats');
const { createAntiNuke } = require('./antinuke');
const siteSync = require('./site-sync');
const messages = require('../../netlify/functions/_lib/discord-messages.js');
const { createMcBridge } = require('./mc-bridge');
const { handlePunishmentCommand } = require('./punishments');
const roles = require('./roles');
const tickets = require('./tickets');
const suggestions = require('./suggestions');
const logging = require('./logging');
const levels = require('./levels');
const backup = require('./backup');
const welcomeGuard = require('./welcome-guard');
const memberRole = require('./member-role');

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const APP_ID = process.env.DISCORD_APPLICATION_ID;
const GUILD_ID = config.GUILD_ID;
const WELCOME_CHANNEL_ID = config.WELCOME_CHANNEL_ID;
const VERIFIED_ROLE_ID = config.VERIFIED_ROLE_ID;
const MEMBER_ROLE_ID = config.MEMBER_ROLE_ID;
const INFO_CHANNEL_ID = config.INFO_CHANNEL_ID;
const COMMUNITY = config.COMMUNITY;
const WELCOME_GUARD = {
  generalChannelId: config.GENERAL_CHANNEL_ID,
  welcomeChannelId: WELCOME_CHANNEL_ID,
  verifiedRoleId: VERIFIED_ROLE_ID
};
const MEMBER_ROLE_SETTINGS = { guildId: GUILD_ID, memberRoleId: MEMBER_ROLE_ID };

if (!TOKEN || !APP_ID) {
  console.error('[Bot] Missing DISCORD_BOT_TOKEN or DISCORD_APPLICATION_ID in discord-bot/.env.');
  process.exit(1);
}
if (!process.env.RCON_HOST || !process.env.RCON_PORT || !process.env.RCON_PASSWORD) {
  console.error('[Bot] Missing RCON_HOST / RCON_PORT / RCON_PASSWORD in discord-bot/.env.');
  process.exit(1);
}

const HAS_SUPABASE = Boolean(
  process.env.SUPABASE_URL && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)
);
if (!HAS_SUPABASE) {
  console.warn('[Bot] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set (root .env). Website sync, welcome claim and rank sync are off.');
}

function getDb() {
  if (!HAS_SUPABASE) return null;
  try {
    return require('../../netlify/functions/_lib/supabase.js').adminClient();
  } catch (e) {
    console.error('[Bot] Supabase:', e.message);
    return null;
  }
}

// GuildMembers (Server Members intent): welcome greeting + rank sync member list.
// GuildMessages + MessageContent: console commands in #console and chat in #minecraft-chat.
// Anti-nuke reads the audit log with REST, so it needs no extra intent.
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const mcBridge = createMcBridge({ client, settings: config.MC });
const serverLogger = logging.createLogger({ client, settings: COMMUNITY, log: console });
serverLogger.attach();

const infoCommand = new SlashCommandBuilder()
  .setName('info')
  .setDescription('Show ObsidianNetwork statistics for a Minecraft player')
  .addStringOption((option) =>
    option.setName('player')
      .setDescription('Minecraft player name')
      .setRequired(true)
      .setMaxLength(16))
  .toJSON();

const punishmentCommand = new SlashCommandBuilder()
  .setName('punishment')
  .setDescription('Show all punishments for a Minecraft player')
  .addStringOption((option) =>
    option.setName('player')
      .setDescription('Minecraft player name')
      .setRequired(true)
      .setMaxLength(16))
  .toJSON();

const suggestCommand = new SlashCommandBuilder()
  .setName('suggest')
  .setDescription('Post an idea for the server in the suggestions channel')
  .addStringOption((option) =>
    option.setName('idea')
      .setDescription('Your idea (5 to 500 characters)')
      .setRequired(true)
      .setMaxLength(500))
  .toJSON();

const rankCommand = new SlashCommandBuilder()
  .setName('rank')
  .setDescription('Show the level and XP of a member')
  .addUserOption((option) =>
    option.setName('user')
      .setDescription('Member to show (default: you)'))
  .toJSON();

const backupCommand = new SlashCommandBuilder()
  .setName('backup')
  .setDescription('Save a backup of the server settings (owner or managers)')
  .toJSON();

const slashCommands = [infoCommand, punishmentCommand, suggestCommand, rankCommand, backupCommand];

async function registerCommands(c) {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  const body = slashCommands;
  const guildIds = new Set(c.guilds.cache.keys());
  if (GUILD_ID) guildIds.add(GUILD_ID);

  for (const guildId of guildIds) {
    try {
      await rest.put(Routes.applicationGuildCommands(APP_ID, guildId), { body });
      const guild = c.guilds.cache.get(guildId);
      console.log(`[Bot] Registered /info, /punishment, /suggest, /rank and /backup in guild ${guild ? guild.name : guildId} (${guildId}).`);
    } catch (e) {
      console.error(`[Bot] Failed to register guild command in ${guildId}:`, e.message);
    }
  }
}

function inAllowedChannel(channelId) {
  return !INFO_CHANNEL_ID || channelId === INFO_CHANNEL_ID;
}

// Short bot replies (command hints and errors) use the same ObsidianNetwork style as the other embeds.
function brandEmbed(title, description, color = 0xfeca2d) {
  return new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: 'ObsidianNetwork', iconURL: 'https://obsidiannetwork.sryze.cc/obsidiannetwork-logo.png?v=6' })
    .setTitle(title)
    .setDescription(description)
    .setFooter({ text: 'ObsidianNetwork · obsidiannetwork.sryze.cc' })
    .setTimestamp();
}

async function makeReply(playerName) {
  const result = await fetchPlayerStats(playerName);
  if (!result.found) return { embeds: [brandEmbed('Player Info', result.error || 'Player data is unavailable right now.', 0xed4245)] };
  return { embeds: [new EmbedBuilder(buildEmbedPayload(result.stats))] };
}

// ---- Welcome greeting -------------------------------------------------------

// netlify/functions/_lib/discord-messages.js returns Discord REST payloads
// (allowed_mentions); discord.js wants the camelCase option name.
function toSendOptions(payload) {
  const p = payload || {};
  const mentions = p.allowed_mentions || {};
  return {
    content: p.content || '',
    embeds: p.embeds || [],
    components: p.components || [],
    allowedMentions: { parse: mentions.parse || [], roles: mentions.roles || [], users: mentions.users || [] }
  };
}

const greetingInFlight = new Set();

// Greet a new member right away. The claim row in discord_greets is shared
// with netlify/functions/discord-welcome.js, so only one bot sends it.
async function greetMember(member) {
  if (!member || !member.guild || member.guild.id !== GUILD_ID) return;
  if (member.user.bot) return;
  if (VERIFIED_ROLE_ID && member.roles.cache.has(VERIFIED_ROLE_ID)) return;
  if (!HAS_SUPABASE) return;
  if (greetingInFlight.has(member.id)) return;
  greetingInFlight.add(member.id);
  try {
    const db = getDb();
    if (!db) return;
    const { data: claim, error } = await db
      .from('discord_greets')
      .upsert({ discord_id: member.id }, { onConflict: 'discord_id', ignoreDuplicates: true })
      .select('discord_id');
    if (error) {
      console.error('[Welcome] claim failed:', error.message); // the sweep tries again
      return;
    }
    if (!claim || claim.length === 0) return; // already greeted

    const channel = await client.channels.fetch(WELCOME_CHANNEL_ID).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      console.error(`[Welcome] welcome channel ${WELCOME_CHANNEL_ID} not found or not a text channel.`);
      return;
    }
    const name = member.nickname || member.user.globalName || member.user.username;
    try {
      await channel.send(toSendOptions(messages.greeting(member.id, name)));
      console.log(`[Welcome] greeted ${member.user.tag} (${member.id}) in #${channel.name || WELCOME_CHANNEL_ID}`);
    } catch (e) {
      console.warn('[Welcome] embed message failed, sending text:', e.message);
      try {
        await channel.send(toSendOptions(messages.greetingText(member.id, name)));
        console.log(`[Welcome] greeted ${member.user.tag} (${member.id}) with the text fallback`);
      } catch (e2) {
        console.error('[Welcome] text message failed:', e2.message);
        await db.from('discord_greets').delete().eq('discord_id', member.id);
      }
    }
  } catch (e) {
    console.error('[Welcome] error:', e && e.message ? e.message : e);
  } finally {
    greetingInFlight.delete(member.id);
  }
}

// ---- Jobs -------------------------------------------------------------------

const timers = [];
const botPermissions = { viewAuditLog: false, manageRoles: false };
let antiNuke = null;
let backupJob = null;

function schedule(label, ms, fn, delayMs) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const info = await fn();
      if (info !== undefined && info !== null && info !== '') {
        console.log(`[Job] ${label}: ${typeof info === 'string' ? info : JSON.stringify(info)}`);
      }
    } catch (e) {
      console.error(`[Job] ${label} failed:`, e && e.message ? e.message : e);
    } finally {
      running = false;
    }
  };
  timers.push(setInterval(run, ms));
  if (delayMs != null) timers.push(setTimeout(run, delayMs));
  return run;
}

// Same sweep as the Netlify schedule: greet members who joined while the bot
// was off. The discord_greets claim keeps it in step with greetMember().
async function runWelcomeSweep() {
  const { handler } = require('../../netlify/functions/discord-welcome.js');
  const res = await handler({});
  return res && res.body ? String(res.body) : 'ok';
}

// Same sync as the Netlify schedule: give linked members their Discord ranks.
async function runRoleSync() {
  const { handler } = require('../../netlify/functions/discord-role-sync.js');
  const res = await handler({});
  const body = res && res.body ? String(res.body) : '{}';
  try {
    const j = JSON.parse(body);
    return `members=${j.members} linked=${j.linked} changed=${j.profilesChanged} errors=${(j.errors || []).length}`;
  } catch (_) {
    return body.slice(0, 200);
  }
}

async function reportPermissions(c) {
  try {
    const guild = c.guilds.cache.get(GUILD_ID);
    if (!guild) {
      console.warn(`[Bot] Guild ${GUILD_ID} not found. Check DISCORD_GUILD_ID.`);
      return;
    }
    const me = guild.members.me || await guild.members.fetch(c.user.id);
    const p = me.permissions;
    botPermissions.viewAuditLog = p.has(PermissionFlagsBits.ViewAuditLog);
    botPermissions.manageRoles = p.has(PermissionFlagsBits.ManageRoles);
    console.log(`[Bot] Bot role "${me.roles.highest.name}" position ${me.roles.highest.position}: `
      + `Administrator=${p.has(PermissionFlagsBits.Administrator)} `
      + `ViewAuditLog=${p.has(PermissionFlagsBits.ViewAuditLog)} `
      + `ManageRoles=${p.has(PermissionFlagsBits.ManageRoles)}`);
    const welcome = guild.channels.cache.get(WELCOME_CHANNEL_ID);
    if (welcome) {
      const wp = welcome.permissionsFor(me);
      console.log(`[Bot] #${welcome.name}: ViewChannel=${wp.has(PermissionFlagsBits.ViewChannel)} `
        + `SendMessages=${wp.has(PermissionFlagsBits.SendMessages)} `
        + `EmbedLinks=${wp.has(PermissionFlagsBits.EmbedLinks)}`);
    } else {
      console.warn(`[Bot] Welcome channel ${WELCOME_CHANNEL_ID} not found. Check DISCORD_WELCOME_CHANNEL_ID.`);
    }
  } catch (e) {
    console.warn('[Bot] Permission check failed:', e.message);
  }
}

client.once(Events.ClientReady, async (c) => {
  console.log(`[Bot] Logged in as ${c.user.tag}. Serving ${c.guilds.cache.size} guild(s).`);
  await registerCommands(c);
  await reportPermissions(c);
  mcBridge.startStatusMonitor({ initialDelayMs: 4000, intervalMs: config.MC.statusPollSeconds * 1000 });
  if (config.MC.bridgeSecret) {
    console.log(`[Minecraft] Event bridge ready on POST /mc/event; server status check every ${config.MC.statusPollSeconds}s.`);
  } else {
    console.warn('[Minecraft] Event bridge is off: set MC_BRIDGE_SECRET (Render env, same value as plugins/ObsidianCore/discord.yml).');
  }

  if (HAS_SUPABASE) {
    schedule('welcome sweep', config.WELCOME_SWEEP_MINUTES * 60000, runWelcomeSweep, 5000);
    schedule('welcome guard', config.WELCOME_SWEEP_MINUTES * 60000, () => welcomeGuard.sweep(c, { settings: WELCOME_GUARD, log: console }), 6000);
    schedule('member role sweep', config.WELCOME_SWEEP_MINUTES * 60000, () => {
      const guild = c.guilds.cache.get(GUILD_ID);
      return guild ? memberRole.sweep(guild, { settings: MEMBER_ROLE_SETTINGS, log: console }) : 0;
    }, 7000);
    schedule('player sync', config.PLAYER_SYNC_MINUTES * 60000, () => siteSync.syncPlayers(), 8000);
    if (botPermissions.manageRoles) {
      schedule('rank sync', config.ROLE_SYNC_MINUTES * 60000, runRoleSync, 12000);
    } else {
      console.warn('[Bot] Rank sync job is off: the bot role needs Manage Roles (Server Settings -> Roles). Restart the bot after the change.');
    }
    schedule('leaderboard sync', config.BRIDGE_SYNC_MINUTES * 60000, () => siteSync.syncBridge(), 20000);
    backupJob = backup.startBackup({ client: c, db: getDb(), settings: COMMUNITY, hours: config.BACKUP_HOURS, log: console });
  } else {
    console.warn('[Bot] Jobs that need Supabase are off.');
  }

  if (botPermissions.viewAuditLog) {
    antiNuke = createAntiNuke({
      client: c,
      guildId: GUILD_ID,
      settings: config.ANTI_NUKE,
      pollMs: config.ANTINUKE_POLL_SECONDS * 1000
    });
    antiNuke.start();
    console.log(`[Bot] Anti-nuke protection on (audit log poll every ${config.ANTINUKE_POLL_SECONDS}s).`);
    if (!botPermissions.manageRoles) {
      console.warn('[Bot] Anti-nuke can alert but cannot remove roles until the bot role has Manage Roles and sits above the member roles.');
    }
  } else {
    console.warn('[Bot] Anti-nuke protection is off: the bot role needs View Audit Log (or Administrator) and Manage Roles, and must sit above the roles it should manage. Restart the bot after the change.');
  }
});

client.on(Events.GuildCreate, async (guild) => {
  try {
    const rest = new REST({ version: '10' }).setToken(TOKEN);
    await rest.put(Routes.applicationGuildCommands(APP_ID, guild.id), { body: slashCommands });
    console.log(`[Bot] Registered /info, /punishment, /suggest, /rank and /backup in new guild ${guild.name} (${guild.id}).`);
  } catch (e) {
    console.error(`[Bot] Failed to register guild command in ${guild.id}:`, e.message);
  }
});

client.on(Events.GuildMemberAdd, (member) => {
  memberRole.handleMember(member, { settings: MEMBER_ROLE_SETTINGS, log: console }).catch((e) => console.error('[MemberRole] error:', e && e.message ? e.message : e));
  greetMember(member).catch((e) => console.error('[Welcome] error:', e && e.message ? e.message : e));
});

client.on(Events.MessageCreate, (message) => {
  welcomeGuard.handleMessage(message, { client, settings: WELCOME_GUARD, log: console }).catch((e) => console.error('[Welcome] Guard error:', e && e.message ? e.message : e));
  mcBridge.handleMessage(message).catch((e) => console.error('[Minecraft] Message error:', e && e.message ? e.message : e));
  roles.handlePrefixCommand(message, { settings: COMMUNITY, log: console }).catch((e) => console.error('[Roles] Prefix command error:', e && e.message ? e.message : e));
  levels.handleMessage(message, { db: getDb(), settings: COMMUNITY, log: console }).catch((e) => console.error('[Levels] Message error:', e && e.message ? e.message : e));
});

async function replyWithError(interaction, content, ephemeral) {
  const embeds = [brandEmbed('Player Info', content, 0xed4245)];
  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ embeds });
    } else {
      await interaction.reply({ embeds, ephemeral });
    }
  } catch (e) {
    console.error('[Bot] Could not send error reply:', e.message);
  }
}

client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isButton()) {
    try {
      if (await mcBridge.handleButton(interaction)) return;
      if (await roles.handleRoleButton(interaction, { settings: COMMUNITY, log: console })) return;
      if (await tickets.handleTicketButton(interaction, { client, settings: COMMUNITY, log: console })) return;
      if (await suggestions.handleSuggestionButton(interaction, { settings: COMMUNITY, log: console })) return;
    } catch (e) {
      console.error('[Bot] Button error:', e && e.message ? e.message : e);
    }
    return;
  }
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === 'punishment') {
    await handlePunishmentCommand(interaction, { client, settings: config.MC, db: getDb(), log: console });
    return;
  }
  if (interaction.commandName === 'suggest') {
    await suggestions.handleSuggestCommand(interaction, { client, settings: COMMUNITY, log: console });
    return;
  }
  if (interaction.commandName === 'rank') {
    await levels.handleRankCommand(interaction, { db: getDb(), settings: COMMUNITY, log: console });
    return;
  }
  if (interaction.commandName === 'backup') {
    await backup.handleBackupCommand(interaction, { client, db: getDb(), settings: COMMUNITY, log: console });
    return;
  }
  if (interaction.commandName !== 'info') return;
  try {
    if (!inAllowedChannel(interaction.channelId)) {
      const hint = INFO_CHANNEL_ID ? `Please use <#${INFO_CHANNEL_ID}> for player statistics.` : 'This command is not enabled here.';
      await interaction.reply({ embeds: [brandEmbed('Player Info', hint)], ephemeral: true });
      return;
    }
    const playerName = interaction.options.getString('player', true);
    const where = interaction.guild ? interaction.guild.name : 'DM';
    console.log(`[Bot] /info ${playerName} by ${interaction.user.tag} in ${where}`);
    await interaction.deferReply();
    const reply = await makeReply(playerName);
    await interaction.editReply(reply);
  } catch (e) {
    console.error('[Bot] /info error:', e.message);
    await replyWithError(interaction, 'Could not fetch player statistics right now. Try again later.', true);
  }
});

client.on(Events.Error, (e) => console.error('[Bot] Client error:', e.message));
client.on(Events.Warn, (w) => console.warn('[Bot] Client warning:', w));

// ---- Keep-alive web server (Render free web service) -----------------------
// A Render free web service must listen on $PORT and sleeps after 15 minutes
// without incoming web traffic. When PORT is set (Render sets it), answer
// GET / with 200 so an uptime monitor can keep the service awake.
let keepAliveServer = null;
function startKeepAliveServer() {
  const port = Number(process.env.PORT || 0);
  if (!port) return;
  keepAliveServer = http.createServer((req, res) => {
    const path = String(req.url || '/').split('?')[0];
    if (req.method === 'POST' && path === '/mc/event') {
      mcBridge.handleHttp(req, res);
      return;
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(`ObsidianNetwork bot ${client.user ? 'is online' : 'is starting'}\n`);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found\n');
  });
  keepAliveServer.on('error', (e) => console.error('[Web] HTTP server error:', e.message));
  keepAliveServer.listen(port, '0.0.0.0', () => console.log(`[Web] Keep-alive server listening on port ${port}.`));
}
startKeepAliveServer();

client.login(TOKEN).catch((e) => {
  console.error('[Bot] Login failed:', e.message);
  process.exit(1);
});

process.on('unhandledRejection', (e) => {
  console.error('[Bot] Unhandled rejection:', e && e.message ? e.message : e);
});

function shutdown() {
  for (const t of timers) clearInterval(t);
  timers.length = 0;
  if (antiNuke) antiNuke.stop();
  if (backupJob) backupJob.stop();
  try { mcBridge.close(); } catch (_) { /* ignore */ }
  if (keepAliveServer) keepAliveServer.close();
  try {
    require('../../rcon-bridge/src/rcon.js').disconnect();
  } catch (_) { /* ignore */ }
  try { client.destroy(); } catch (_) { /* ignore */ }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
