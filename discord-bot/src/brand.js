'use strict';

/**
 * Shared look and permission helpers for the ObsidianNetwork bot.
 * Every embed uses the same gold style, logo, footer and timestamp.
 */
const { EmbedBuilder, PermissionFlagsBits } = require('discord.js');

const LOGO = 'https://obsidiannetwork.sryze.cc/obsidiannetwork-logo.png?v=6';
const FOOTER = 'ObsidianNetwork · obsidiannetwork.sryze.cc';
const GOLD = 0xfeca2d;
const RED = 0xed4245;
const GREEN = 0x57f287;

/** Gold ObsidianNetwork embed with the standard author, footer and time. */
function brandEmbed(title, description, color = GOLD) {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setAuthor({ name: 'ObsidianNetwork', iconURL: LOGO })
    .setFooter({ text: FOOTER })
    .setTimestamp();
  if (title) embed.setTitle(title);
  if (description) embed.setDescription(description);
  return embed;
}

function memberHasRoleId(member, roleId) {
  const roles = member && member.roles;
  if (!roles) return false;
  if (roles.cache && typeof roles.cache.has === 'function') return roles.cache.has(roleId);
  return false;
}

/** Staff = server owner, a role in settings.staffRoleIds, or Manage Messages / Manage Server. */
function memberHasStaffRole(member, settings = {}) {
  if (!member) return false;
  const guild = member.guild;
  if (guild && guild.ownerId && member.id === guild.ownerId) return true;
  const ids = Array.isArray(settings.staffRoleIds) ? settings.staffRoleIds : [];
  if (ids.some((id) => memberHasRoleId(member, id))) return true;
  try {
    if (member.permissions && typeof member.permissions.has === 'function') {
      return member.permissions.has(PermissionFlagsBits.ManageMessages) || member.permissions.has(PermissionFlagsBits.ManageGuild);
    }
  } catch (_) { /* ignore */ }
  return false;
}

module.exports = { LOGO, FOOTER, COLORS: { GOLD, RED, GREEN }, brandEmbed, memberHasStaffRole };
