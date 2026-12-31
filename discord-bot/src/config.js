'use strict';

/**
 * Shared configuration for the ObsidianNetwork Discord bot.
 *
 * Env files, in order (a later file never replaces a value that is already set):
 *   1. discord-bot/.env  - Discord token, application id, RCON (existing file)
 *   2. .env (project root) - Supabase service key for the website tables
 *
 * The channel, role and user IDs below are the live ObsidianNetwork server
 * values. Set the matching environment variable to change one without a code
 * change.
 */
const path = require('path');
const dotenv = require('dotenv');

const BOT_DIR = path.join(__dirname, '..');
const ROOT_DIR = path.join(BOT_DIR, '..');

dotenv.config({ path: path.join(BOT_DIR, '.env') });
dotenv.config({ path: path.join(ROOT_DIR, '.env') });

// The Minecraft server RCON port moved from 21033 to 27298 in the Phase 89
// reset. Ignore the old closed port (Render still stores it) and use the new one.
const LEGACY_RCON_PORTS = new Set(['21033']);
if (process.env.RCON_PORT && LEGACY_RCON_PORTS.has(String(process.env.RCON_PORT).trim())) {
  console.warn(`[Config] RCON_PORT ${process.env.RCON_PORT} is closed; using 27298 instead.`);
  process.env.RCON_PORT = '27298';
}

const GUILD_ID = process.env.DISCORD_GUILD_ID || '1581013228098683022';
const GENERAL_CHANNEL_ID = process.env.DISCORD_GENERAL_CHANNEL_ID || '1581015604813496640'; // #general
const WELCOME_CHANNEL_ID = process.env.DISCORD_WELCOME_CHANNEL_ID || '1581015586513887446'; // 👑・welcome
const VERIFIED_ROLE_ID = process.env.DISCORD_VERIFIED_ROLE_ID || '1581463072596299887'; // Verified
const MEMBER_ROLE_ID = process.env.DISCORD_MEMBER_ROLE_ID || '1581015553353715893'; // Member (given on join)
const INFO_CHANNEL_ID = process.env.DISCORD_INFO_CHANNEL_ID || ''; // empty = /info works in every channel

// The two Netlify functions in netlify/functions/ read these names directly.
process.env.DISCORD_GUILD_ID = process.env.DISCORD_GUILD_ID || GUILD_ID;
process.env.DISCORD_GENERAL_CHANNEL_ID = process.env.DISCORD_GENERAL_CHANNEL_ID || GENERAL_CHANNEL_ID;
process.env.DISCORD_WELCOME_CHANNEL_ID = process.env.DISCORD_WELCOME_CHANNEL_ID || WELCOME_CHANNEL_ID;
process.env.DISCORD_VERIFIED_ROLE_ID = process.env.DISCORD_VERIFIED_ROLE_ID || VERIFIED_ROLE_ID;

// Sync schedule, in minutes / seconds.
const PLAYER_SYNC_MINUTES = Math.max(1, Number(process.env.PLAYER_SYNC_MINUTES || 2));
const BRIDGE_SYNC_MINUTES = Math.max(1, Number(process.env.BRIDGE_SYNC_MINUTES || 10));
const ROLE_SYNC_MINUTES = Math.max(1, Number(process.env.ROLE_SYNC_MINUTES || 2));
const WELCOME_SWEEP_MINUTES = Math.max(1, Number(process.env.WELCOME_SWEEP_MINUTES || 1));
const ANTINUKE_POLL_SECONDS = Math.max(5, Number(process.env.ANTINUKE_POLL_SECONDS || 10));

// Anti-nuke settings, copied from the SCNX "Anti-Nuke Protection" module of the
// old ObsidianNetwork custom bot (25 Dec 2026): alert ping roles Owner +
// Developer, response "strip all roles", exemptions owner + Kilian, log channel
// 1584980905615827148. The SCNX "webhookSpam" rule is not copied.
const ANTI_NUKE = {
  logChannelId: process.env.ANTINUKE_LOG_CHANNEL_ID || '1584980905615827148',
  alertPingRoles: ['1581015525142560881', '1581015534424686642'],
  exemptUsers: ['1294364510647353410', '1551631872545660958'],
  responseAction: 'strip-roles',
  thresholds: {
    channelDelete: { maxActions: 3, timeframeSeconds: 10 },
    channelCreate: { maxActions: 5, timeframeSeconds: 60 },
    roleDelete: { maxActions: 3, timeframeSeconds: 60 },
    roleCreate: { maxActions: 5, timeframeSeconds: 60 },
    memberBan: { maxActions: 5, timeframeSeconds: 120 },
    memberKick: { maxActions: 5, timeframeSeconds: 120 },
    webhookCreate: { maxActions: 3, timeframeSeconds: 60 },
    webhookDelete: { maxActions: 3, timeframeSeconds: 60 },
    emojiDelete: { maxActions: 5, timeframeSeconds: 60 },
    stickerDelete: { maxActions: 3, timeframeSeconds: 60 },
    permissionEscalation: { maxActions: 2, timeframeSeconds: 120 },
    massRoleRemoval: { maxActions: 5, timeframeSeconds: 120 },
    botAdd: { maxActions: 3, timeframeSeconds: 120 },
    guildUpdate: { maxActions: 3, timeframeSeconds: 60 },
    channelPermissionOverwrite: { maxActions: 5, timeframeSeconds: 60 },
    memberPrune: { maxActions: 1, timeframeSeconds: 120 },
    threadDelete: { maxActions: 5, timeframeSeconds: 60 },
    integrationCreate: { maxActions: 2, timeframeSeconds: 120 }
  }
};

// Minecraft <-> Discord bridge (Phase 69, 25 Dec 2026). The Minecraft plugin
// ObsidianCore (DiscordBridge) posts JSON events to POST /mc/event with the
// shared MC_BRIDGE_SECRET. The IDs below are the live #console, #minecraft-chat,
// #server-punishments, #server-status (staff), the public #server-status
// (Verified members), #events and #bosses channels plus the Events role.
// Set the matching env name to override one.
const MC = {
  guildId: GUILD_ID,
  consoleChannelId: process.env.DISCORD_MC_CONSOLE_CHANNEL_ID || '1586023105183228014',
  chatChannelId: process.env.DISCORD_MC_CHAT_CHANNEL_ID || '1586023107028844716',
  punishChannelId: process.env.DISCORD_MC_PUNISH_CHANNEL_ID || '1586023108853375129',
  statusChannelId: process.env.DISCORD_MC_STATUS_CHANNEL_ID || '1586023110690218096',
  publicStatusChannelId: process.env.DISCORD_MC_PUBLIC_STATUS_CHANNEL_ID || '1581015591173496842', // public #server-status (Verified members)
  serverIp: process.env.MC_SERVER_IP || 'play.obsidiannetwork.sryze.cc', // Java join address in the public status message and ?ip
  bedrockIp: process.env.MC_BEDROCK_IP || 'bedrock.obsidiannetwork.sryze.cc', // Bedrock join address in the public status message and ?ip
  bedrockPort: process.env.MC_BEDROCK_PORT || '443', // Bedrock port (Geyser)
  eventsChannelId: process.env.DISCORD_EVENTS_CHANNEL_ID || '1581015600426258515', // #events in NEWS (big events)
  bossChannelId: process.env.DISCORD_MC_BOSS_CHANNEL_ID || '1587284540194291813', // #bosses in NEWS (boss spawns and defeats)
  eventsRoleId: process.env.DISCORD_EVENTS_ROLE_ID || '1586023094252863568', // Events
  consoleRoleIds: (process.env.DISCORD_MC_CONSOLE_ROLES || '1584685102636601344,1581015534424686642,1581015525142560881')
    .split(',').map((s) => s.trim()).filter(Boolean), // Admin, Developer, Owner
  statusPollSeconds: Math.max(10, Number(process.env.MC_STATUS_POLL_SECONDS || 30)),
  bridgeSecret: process.env.MC_BRIDGE_SECRET || ''
};

// Community features that replace the other Discord bots (Phase 98, 30 Dec 2026):
// role buttons and ? commands in #information (Dyno), tickets (Ticket Tool),
// /suggest in #suggestions and the log in #channel_logs (Carl-bot), leveling
// (AmariBot) and the daily backup snapshot (Xenon).
const COMMUNITY = {
  guildId: GUILD_ID,
  serverIp: MC.serverIp,
  bedrockIp: MC.bedrockIp,
  bedrockPort: MC.bedrockPort,
  ticketsChannelId: process.env.DISCORD_TICKETS_CHANNEL_ID || '1581015613013368933', // #tickets panel
  ticketsCategoryId: process.env.DISCORD_TICKETS_CATEGORY_ID || '1584988151481634936', // TICKETS category
  ticketLogChannelId: process.env.DISCORD_TICKET_LOG_CHANNEL_ID || '1584988549525274735', // #log-tickets
  ticketStaffRoleId: process.env.DISCORD_TICKET_STAFF_ROLE_ID || '1581015538564341870', // Staff Team
  suggestionsChannelId: process.env.DISCORD_SUGGESTIONS_CHANNEL_ID || '1581015609771032678', // #suggestions
  levelUpChannelId: process.env.DISCORD_LEVEL_UP_CHANNEL_ID || '1587894744330010634', // 🏆・level-up (level-up messages only)
  logChannelId: process.env.DISCORD_LOG_CHANNEL_ID || '1581015637847843006', // #channel_logs
  rulesChannelId: '1581015587851604089', // #rules
  verifyChannelId: '1587499529090113626', // #verify
  statusChannelId: MC.publicStatusChannelId,
  ignoreChannelIds: [MC.consoleChannelId, MC.chatChannelId],
  staffRoleIds: [
    '1581015525142560881', // Owner
    '1584685283264176138', // Management
    '1581015534424686642', // Developer
    '1581015527369740452', // Head of Admin
    '1584685102636601344', // Admin
    '1581015529282478091', // Trial Admin
    '1581015530662264873', // Head of Mod
    '1581015531824226329', // Mod
    '1584684767725756518', // Trial Mod
    '1584686022795730985', // Head of Supporter
    '1584685846760529971', // Supporter
    '1584685709581746227', // Trial Supporter
    '1581015538564341870', // Staff Team
    '1581015567316549672', // Tickets Support
    '1581015533418184755' // Web Developer
  ],
  roleButtons: [
    { id: 'role:java', roleId: '1581317784091107441', label: 'Java', emoji: '☕' },
    { id: 'role:bedrock', roleId: '1581318482971205713', label: 'Bedrock', emoji: '🪨' },
    { id: 'role:announcements', roleId: '1581015556457238660', label: 'Announcements', emoji: '📢' },
    { id: 'role:giveaways', roleId: '1581015555282964571', label: 'Giveaways', emoji: '🎁' },
    { id: 'role:updates', roleId: '1581015560010076223', label: 'Updates', emoji: '📣' }
  ]
};
const BACKUP_HOURS = Math.max(1, Number(process.env.BACKUP_HOURS || 24));

module.exports = {
  BOT_DIR,
  ROOT_DIR,
  GUILD_ID,
  GENERAL_CHANNEL_ID,
  WELCOME_CHANNEL_ID,
  VERIFIED_ROLE_ID,
  MEMBER_ROLE_ID,
  INFO_CHANNEL_ID,
  PLAYER_SYNC_MINUTES,
  BRIDGE_SYNC_MINUTES,
  ROLE_SYNC_MINUTES,
  WELCOME_SWEEP_MINUTES,
  ANTINUKE_POLL_SECONDS,
  ANTI_NUKE,
  MC,
  COMMUNITY,
  BACKUP_HOURS
};
