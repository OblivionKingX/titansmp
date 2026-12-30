'use strict';

/**
 * Keeps old welcome messages out of #general (Phase 100, 30 Dec 2026).
 *
 * New members get their welcome in #welcome only. Two old senders can still
 * put a welcome in #general: the old SCNX ObsidianNetwork bot, and the old
 * Netlify scheduled function (same bot token; it targets #general and can win
 * a join while this bot restarts). This guard deletes bot welcome messages in
 * #general. If the message came from this bot's token (the Netlify function),
 * the member gets the normal welcome in #welcome instead.
 */
const messages = require('../../netlify/functions/_lib/discord-messages.js');

function embedTitle(embed) {
  return String((embed && (embed.title || (embed.data && embed.data.title))) || '');
}

function isWelcomeMessage(message) {
  if (!message || !message.author || !message.author.bot) return false;
  const embeds = Array.isArray(message.embeds) ? message.embeds : [];
  const embedWelcome = embeds.some((e) => /^welcome\b/i.test(embedTitle(e)));
  const textWelcome = /^welcome\b/i.test(String(message.content || '').trim());
  return embedWelcome || textWelcome;
}

function mentionedUserId(message) {
  const m = /<@!?(\d+)>/.exec(String((message && message.content) || ''));
  return m ? m[1] : null;
}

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

async function memberFor(message, userId) {
  const guild = message.guild;
  if (!guild || !guild.members) return null;
  try {
    if (guild.members.cache && typeof guild.members.cache.get === 'function') {
      const cached = guild.members.cache.get(userId);
      if (cached) return cached;
    }
    if (typeof guild.members.fetch === 'function') return await guild.members.fetch(userId);
  } catch (_) { /* unknown member */ }
  return null;
}

/** Delete one old welcome message in #general. Returns true when it was deleted. */
async function handleMessage(message, { client, settings = {}, log = console } = {}) {
  if (!message || !settings.generalChannelId || message.channelId !== settings.generalChannelId) return false;
  if (!isWelcomeMessage(message)) return false;
  const fromNetlify = Boolean(client && client.user && message.author && message.author.id === client.user.id);
  const userId = mentionedUserId(message);
  try {
    await message.delete();
    if (log && log.log) log.log(`[Welcome] Deleted an old welcome message (${message.id}) in #general.`);
  } catch (e) {
    if (log && log.warn) log.warn('[Welcome] Could not delete an old welcome in #general: ' + (e && e.message ? e.message : e));
    return false;
  }
  if (fromNetlify && userId && settings.welcomeChannelId) {
    try {
      const member = await memberFor(message, userId);
      if (!member) return true;
      if (member.user && member.user.bot) return true;
      if (settings.verifiedRoleId && member.roles && member.roles.cache && typeof member.roles.cache.has === 'function' && member.roles.cache.has(settings.verifiedRoleId)) return true;
      const name = member.nickname || (member.user && (member.user.globalName || member.user.username)) || 'friend';
      const channel = await fetchChannel(client, settings.welcomeChannelId);
      if (channel) await channel.send(toSendOptions(messages.greeting(userId, name)));
    } catch (e) {
      if (log && log.warn) log.warn('[Welcome] Could not move an old welcome to #welcome: ' + (e && e.message ? e.message : e));
    }
  }
  return true;
}

/** Delete old welcome messages in the last 50 messages of #general (startup + every minute). */
async function sweep(client, { settings = {}, log = console } = {}) {
  const channel = await fetchChannel(client, settings.generalChannelId);
  if (!channel || !channel.messages || typeof channel.messages.fetch !== 'function') return 0;
  let batch;
  try {
    batch = await channel.messages.fetch({ limit: 50 });
  } catch (_) {
    return 0;
  }
  const list = batch && typeof batch.values === 'function' ? [...batch.values()] : Array.isArray(batch) ? batch : [];
  let deleted = 0;
  for (const m of list) {
    if (await handleMessage(m, { client, settings, log })) deleted++;
  }
  return deleted;
}

module.exports = {
  isWelcomeMessage,
  mentionedUserId,
  handleMessage,
  sweep
};
