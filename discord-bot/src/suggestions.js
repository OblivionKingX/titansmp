'use strict';

/**
 * /suggest in #suggestions (replaces the Carl-bot suggestion module, 30 Dec 2026).
 *
 * - /suggest idea:<text> posts a gold embed in #suggestions.
 * - Members vote with the 👍 and 👎 reactions.
 * - Staff press Approve, Deny or Done on the message; the embed gets a Status
 *   field with the staff member and the colour changes.
 */
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  MessageFlags
} = require('discord.js');
const { brandEmbed, COLORS, LOGO, FOOTER, memberHasStaffRole } = require('./brand');

const BUTTON_PREFIX = 'suggest:';
const COOLDOWN_MS = 30 * 1000;
const lastSuggestAt = new Map();

const ACTIONS = {
  approve: { emoji: '✅', style: ButtonStyle.Success, status: 'Approved', color: COLORS.GREEN },
  deny: { emoji: '❌', style: ButtonStyle.Danger, status: 'Denied', color: COLORS.RED },
  done: { emoji: '☑️', style: ButtonStyle.Secondary, status: 'Done', color: COLORS.GOLD }
};

function buttonsRow() {
  const row = new ActionRowBuilder();
  row.addComponents(
    new ButtonBuilder().setCustomId(BUTTON_PREFIX + 'approve').setLabel('Approve').setEmoji('✅').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(BUTTON_PREFIX + 'deny').setLabel('Deny').setEmoji('❌').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(BUTTON_PREFIX + 'done').setLabel('Done').setEmoji('☑️').setStyle(ButtonStyle.Secondary)
  );
  return row;
}

function displayNameOf(user, member) {
  if (member && member.displayName) return member.displayName;
  if (user && (user.globalName || user.username)) return user.globalName || user.username;
  return 'Member';
}

function buildSuggestionEmbed(idea, user, member) {
  const name = displayNameOf(user, member);
  const embed = new EmbedBuilder()
    .setColor(COLORS.GOLD)
    .setTitle('Suggestion')
    .setDescription(String(idea).slice(0, 4000))
    .setFooter({ text: FOOTER })
    .setTimestamp();
  let avatar;
  try {
    if (user && typeof user.displayAvatarURL === 'function') avatar = user.displayAvatarURL({ extension: 'png', size: 64 });
  } catch (_) { /* no avatar */ }
  if (avatar) embed.setAuthor({ name, iconURL: avatar });
  else embed.setAuthor({ name });
  return embed;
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

async function replyEphemeral(interaction, embed, components) {
  try {
    const payload = { embeds: [embed] };
    if (components) payload.components = components;
    if (interaction.deferred || interaction.replied) await interaction.editReply(payload);
    else await interaction.reply(Object.assign({ flags: MessageFlags.Ephemeral }, payload));
  } catch (_) { /* ignore */ }
}

/** Slash command /suggest idea:<text>. */
async function handleSuggestCommand(interaction, { client, settings = {}, log = console } = {}) {
  try {
    if (!interaction.inGuild || !interaction.guild) {
      await replyEphemeral(interaction, brandEmbed('Suggestions', 'Use `/suggest` inside the server.', COLORS.RED));
      return;
    }
    if (interaction.channelId !== settings.suggestionsChannelId) {
      await replyEphemeral(interaction, brandEmbed('Suggestions', `Use \`/suggest\` in <#${settings.suggestionsChannelId}> to post an idea.`, COLORS.RED));
      return;
    }
    const idea = String(interaction.options.getString('idea', true) || '').trim();
    if (idea.length < 5) {
      await replyEphemeral(interaction, brandEmbed('Suggestions', 'Write a little more about your idea (at least 5 characters).', COLORS.RED));
      return;
    }
    if (idea.length > 500) {
      await replyEphemeral(interaction, brandEmbed('Suggestions', 'Keep your idea short: at most 500 characters.', COLORS.RED));
      return;
    }
    const userId = interaction.user.id;
    const now = Date.now();
    if (now - (lastSuggestAt.get(userId) || 0) < COOLDOWN_MS) {
      await replyEphemeral(interaction, brandEmbed('Suggestions', `You can post one suggestion every ${COOLDOWN_MS / 1000} seconds.`, COLORS.RED));
      return;
    }
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const channel = await fetchChannel(client, settings.suggestionsChannelId);
    if (!channel) throw new Error('suggestions channel not found');
    const message = await channel.send({
      embeds: [buildSuggestionEmbed(idea, interaction.user, interaction.member)],
      components: [buttonsRow()],
      allowedMentions: { parse: [] }
    });
    try {
      await message.react('👍');
      await message.react('👎');
    } catch (_) { /* votes still work with buttons if reactions fail */ }
    lastSuggestAt.set(userId, now);
    if (lastSuggestAt.size > 500) lastSuggestAt.clear();
    const link = `https://discord.com/channels/${interaction.guild.id}/${settings.suggestionsChannelId}/${message.id}`;
    const confirm = brandEmbed('Suggestion Posted', `Your suggestion is now in <#${settings.suggestionsChannelId}>. Vote with 👍 or 👎.`);
    const linkRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('View suggestion').setURL(link)
    );
    await interaction.editReply({ embeds: [confirm], components: [linkRow] });
    if (log && log.log) log.log(`[Suggest] New suggestion from ${interaction.user.tag || userId} (${message.id}).`);
  } catch (e) {
    if (log && log.error) log.error('[Suggest] Could not post the suggestion: ' + (e && e.message ? e.message : e));
    await replyEphemeral(interaction, brandEmbed('Suggestions', 'Could not post your suggestion right now. Try again later.', COLORS.RED));
  }
}

/** Handle Approve / Deny / Done buttons on a suggestion message. */
async function handleSuggestionButton(interaction, { settings = {}, log = console } = {}) {
  if (!interaction || typeof interaction.isButton !== 'function' || !interaction.isButton()) return false;
  const id = interaction.customId || '';
  if (!id.startsWith(BUTTON_PREFIX)) return false;
  const action = ACTIONS[id.slice(BUTTON_PREFIX.length)];
  if (!action) return false;

  const deny = async (text) => {
    try {
      if (interaction.deferred || interaction.replied) await interaction.editReply({ embeds: [brandEmbed('Suggestions', text, COLORS.RED)] });
      else await interaction.reply({ embeds: [brandEmbed('Suggestions', text, COLORS.RED)], flags: MessageFlags.Ephemeral });
    } catch (_) { /* ignore */ }
  };

  try {
    if (!memberHasStaffRole(interaction.member, settings)) {
      await deny('Only staff can mark suggestions.');
      return true;
    }
    const message = interaction.message;
    const existing = message && message.embeds && message.embeds[0];
    if (!existing) {
      await deny('The suggestion message was not found.');
      return true;
    }
    const embed = EmbedBuilder.from(existing).setColor(action.color);
    const fields = ((embed.data && embed.data.fields) || []).filter((f) => f.name !== 'Status');
    embed.setFields(fields.concat([{ name: 'Status', value: `${action.emoji} ${action.status} by <@${interaction.user.id}>`, inline: false }]));
    await message.edit({ embeds: [embed] });
    await interaction.reply({
      embeds: [brandEmbed('Suggestions', `Suggestion marked as **${action.status.toLowerCase()}**.`)],
      flags: MessageFlags.Ephemeral
    });
    if (log && log.log) log.log(`[Suggest] ${interaction.user.tag || interaction.user.id} marked suggestion ${message.id} as ${action.status}.`);
  } catch (e) {
    if (log && log.error) log.error('[Suggest] Could not update the suggestion: ' + (e && e.message ? e.message : e));
    await deny('Could not update the suggestion right now.');
  }
  return true;
}

function _reset() {
  lastSuggestAt.clear();
}

module.exports = {
  BUTTON_PREFIX,
  ACTIONS,
  COOLDOWN_MS,
  LOGO,
  buttonsRow,
  buildSuggestionEmbed,
  handleSuggestCommand,
  handleSuggestionButton,
  _reset
};
