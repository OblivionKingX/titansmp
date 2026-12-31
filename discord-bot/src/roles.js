'use strict';

/**
 * Role buttons in #information and the old ? prefix commands.
 * Replaces the Dyno role buttons and Dyno custom commands (30 Dec 2026).
 *
 * Role buttons: a click gives the role, a second click takes it away.
 * Prefix commands (?ip, ?rules, ?tickets, ?info, ?verify, ?help) answer
 * with a short gold embed.
 */
const { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } = require('discord.js');
const { brandEmbed, COLORS } = require('./brand');

const ROLE_PREFIX = 'role:';
const PREFIX_COOLDOWN_MS = 3000;
const lastPrefixAt = new Map();

const DEFAULT_ROLE_BUTTONS = [
  { id: 'role:java', roleId: '1581317784091107441', label: 'Java', emoji: '☕' },
  { id: 'role:bedrock', roleId: '1581318482971205713', label: 'Bedrock', emoji: '🪨' },
  { id: 'role:announcements', roleId: '1581015556457238660', label: 'Announcements', emoji: '📢' },
  { id: 'role:giveaways', roleId: '1581015555282964571', label: 'Giveaways', emoji: '🎁' },
  { id: 'role:updates', roleId: '1581015560010076223', label: 'Updates', emoji: '📣' }
];

const ROLE_PANELS = [
  {
    key: 'platform',
    content: '**Which version do you play?**\nClick a button to get your platform role. Click it again to remove it.\n\nJava — for the Java Edition\nBedrock — for mobile, console or Windows Edition',
    buttons: ['role:java', 'role:bedrock']
  },
  {
    key: 'ping',
    content: '**Pick your ping roles**\nClick a button to get a ping role. Click it again to remove it.\n\n• Announcements — news and important posts\n• Giveaways — new giveaways\n• Updates — server changes\n\nYou can take all three.',
    buttons: ['role:announcements', 'role:giveaways', 'role:updates']
  }
];

const PREFIX_DEFAULTS = {
  rulesChannelId: '1581015587851604089',
  ticketsChannelId: '1581015613013368933',
  suggestionsChannelId: '1581015609771032678',
  verifyChannelId: '1587499529090113626',
  infoChannelId: '1581015589458280579',
  statusChannelId: '1581015591173496842',
  serverIp: 'play.obsidiannetwork.sryze.cc',
  bedrockIp: 'bedrock.obsidiannetwork.sryze.cc',
  bedrockPort: '443'
};

function roleButtons(settings = {}) {
  return Array.isArray(settings.roleButtons) && settings.roleButtons.length ? settings.roleButtons : DEFAULT_ROLE_BUTTONS;
}

/** The two role panel messages for #information (platform roles and ping roles). */
function buildRolePanels(settings = {}) {
  const defs = roleButtons(settings);
  return ROLE_PANELS.map((panel) => {
    const row = new ActionRowBuilder();
    for (const id of panel.buttons) {
      const def = defs.find((x) => x.id === id);
      if (!def) continue;
      const button = new ButtonBuilder().setCustomId(def.id).setLabel(def.label).setStyle(ButtonStyle.Secondary);
      if (def.emoji) button.setEmoji(def.emoji);
      row.addComponents(button);
    }
    return { content: panel.content, components: [row], allowedMentions: { parse: [] } };
  });
}

/** Copy for the ? prefix commands. Returns null for an unknown command. */
function prefixReplyText(command, settings = {}) {
  const s = Object.assign({}, PREFIX_DEFAULTS, settings || {});
  switch (String(command || '').toLowerCase()) {
    case 'ip':
      return {
        title: 'Server IP',
        description: `**Server:** ObsidianNetwork\n\n**Java IP:** \`${s.serverIp}\`\n**Bedrock IP:** \`${s.bedrockIp}\` (port \`${s.bedrockPort}\`)\n**Version:** Java 1.21.11 · Bedrock cross-play\n\nLive status and players online: <#${s.statusChannelId}>`
      };
    case 'rules':
      return { title: 'Server Rules', description: `Read the server rules here: <#${s.rulesChannelId}>.\nYou must accept them before you can chat.` };
    case 'ticket':
    case 'tickets':
      return { title: 'Support Tickets', description: `Need help? Go to <#${s.ticketsChannelId}> and press the **Open a Ticket** button. Staff will answer there.` };
    case 'info':
      return { title: 'Server Information', description: `Read <#${s.infoChannelId}> to see how to join.\nServer status and IP: <#${s.statusChannelId}>` };
    case 'verify':
      return { title: 'Verify', description: `Go to <#${s.verifyChannelId}> and follow the steps to get access to the server.` };
    case 'suggest':
    case 'suggestions':
      return { title: 'Suggestions', description: `Have an idea for the server? Use \`/suggest\` in <#${s.suggestionsChannelId}>.` };
    case 'help':
      return {
        title: 'Commands',
        description: '**Prefix commands:** `?ip` · `?rules` · `?tickets` · `?info` · `?verify`\n**Slash commands:** `/info` · `/rank` · `/suggest` · `/punishment`'
      };
    default:
      return null;
  }
}

async function replyEphemeral(interaction, embed) {
  try {
    if (interaction.deferred || interaction.replied) await interaction.editReply({ embeds: [embed] });
    else await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  } catch (_) { /* ignore */ }
}

/** Handle a click on a role button. Returns true when the button belongs to this module. */
async function handleRoleButton(interaction, { settings = {}, log = console } = {}) {
  if (!interaction || typeof interaction.isButton !== 'function' || !interaction.isButton()) return false;
  const customId = interaction.customId || '';
  if (!customId.startsWith(ROLE_PREFIX)) return false;
  const def = roleButtons(settings).find((x) => x.id === customId);
  if (!def) return false;

  try {
    if (!interaction.inGuild || !interaction.member || !interaction.member.roles) {
      await replyEphemeral(interaction, brandEmbed('Roles', 'Use the role buttons inside the server.', COLORS.RED));
      return true;
    }
    const member = interaction.member;
    const hasRole = member.roles.cache.has(def.roleId);
    if (hasRole) await member.roles.remove(def.roleId, 'Role button');
    else await member.roles.add(def.roleId, 'Role button');
    const embed = hasRole
      ? brandEmbed('Role Removed', `The **${def.label}** role was removed. Click the button again to get it back.`)
      : brandEmbed('Role Added', `You now have the **${def.label}** role.`);
    await replyEphemeral(interaction, embed);
    const who = interaction.user ? (interaction.user.tag || interaction.user.username || interaction.user.id) : 'member';
    if (log && log.log) log.log(`[Roles] ${def.label} role ${hasRole ? 'removed from' : 'added to'} ${who}.`);
  } catch (e) {
    if (log && log.warn) log.warn('[Roles] Role button failed: ' + (e && e.message ? e.message : e));
    await replyEphemeral(interaction, brandEmbed('Roles', 'Could not change the role. Ask an admin to check the bot role position.', COLORS.RED));
  }
  return true;
}

/** Answer the old Dyno ? commands (?ip, ?rules, ?tickets, ?info, ?verify, ?help). */
async function handlePrefixCommand(message, { settings = {}, log = console } = {}) {
  if (!message || !message.author || message.author.bot) return false;
  if (!message.guild || (settings.guildId && message.guild.id !== settings.guildId)) return false;
  if (message.webhookId || message.system) return false;
  const ignore = Array.isArray(settings.ignoreChannelIds) ? settings.ignoreChannelIds : [];
  if (ignore.includes(message.channelId)) return false;
  const match = /^\?(\w+)\b/i.exec(String(message.content || '').trim());
  if (!match) return false;
  const command = match[1].toLowerCase();
  const text = prefixReplyText(command, settings);
  if (!text) return false;

  const userId = message.author.id;
  const now = Date.now();
  if (now - (lastPrefixAt.get(userId) || 0) < PREFIX_COOLDOWN_MS) return true;
  lastPrefixAt.set(userId, now);
  if (lastPrefixAt.size > 500) lastPrefixAt.clear();

  try {
    await message.reply({ embeds: [brandEmbed(text.title, text.description)], allowedMentions: { parse: [] } });
  } catch (e) {
    if (log && log.warn) log.warn('[Roles] Prefix command reply failed: ' + (e && e.message ? e.message : e));
  }
  return true;
}

function _reset() {
  lastPrefixAt.clear();
}

module.exports = {
  ROLE_PREFIX,
  DEFAULT_ROLE_BUTTONS,
  ROLE_PANELS,
  PREFIX_COOLDOWN_MS,
  roleButtons,
  buildRolePanels,
  prefixReplyText,
  handleRoleButton,
  handlePrefixCommand,
  _reset
};
