'use strict';

/**
 * Gives the Member role to new members on join (replaces the Carl-bot autorole,
 * 30 Dec 2026). Bots, the server owner and members who already have the role
 * are skipped, so the sweep never changes an existing member's roles unless
 * the Member role is missing.
 */
async function handleMember(member, { settings = {}, log = console } = {}) {
  const roleId = settings.memberRoleId;
  if (!member || !roleId) return false;
  if (!member.guild || (settings.guildId && member.guild.id !== settings.guildId)) return false;
  const user = member.user || {};
  if (user.bot) return false;
  if (member.id && member.guild.ownerId && member.id === member.guild.ownerId) return false;
  const roles = member.roles;
  if (!roles || typeof roles.add !== 'function') return false;
  if (roles.cache && typeof roles.cache.has === 'function' && roles.cache.has(roleId)) return false;
  try {
    await roles.add(roleId, 'Member role on join');
    if (log && log.log) log.log(`[MemberRole] Gave the Member role to ${user.tag || user.username || member.id}.`);
    return true;
  } catch (e) {
    if (log && log.warn) log.warn('[MemberRole] Could not give the Member role: ' + (e && e.message ? e.message : e));
    return false;
  }
}

/** Add the Member role to cached human members who do not have it yet. */
async function sweep(guild, { settings = {}, log = console } = {}) {
  if (!guild || !settings.memberRoleId) return 0;
  const cache = guild.members && guild.members.cache;
  const list = cache && typeof cache.values === 'function' ? [...cache.values()] : [];
  let added = 0;
  for (const member of list) {
    if (await handleMember(member, { settings, log })) added++;
  }
  return added;
}

module.exports = {
  handleMember,
  sweep
};
