'use strict';

// Greet a member who has no Verified role yet, in the #welcome channel, with the steps to
// connect Discord on the site. Runs on a schedule, because a Netlify function
// cannot hold the Discord gateway open. The greeting goes out once per member;
// the list of greeted members lives in Supabase. The text and the embed live in
// _lib/discord-messages.js, together with the standing how-to message.

const { adminClient } = require('./_lib/supabase');
const { greeting, greetingText } = require('./_lib/discord-messages');

const API = 'https://discord.com/api/v10';
const DEFAULT_CHANNEL = '1581015586513887446'; // 👑・welcome
const MAX_GREETS = 10; // keep a wiped table from flooding the channel

async function listMembers(guild, botToken) {
  const members = [];
  let after = '0';

  for (let page = 0; page < 20; page += 1) {
    const response = await fetch(
      `${API}/guilds/${guild}/members?limit=1000&after=${after}`,
      { headers: { Authorization: `Bot ${botToken}` } }
    );
    if (!response.ok) {
      throw new Error(`member list ${response.status}`);
    }
    const batch = await response.json();
    if (!Array.isArray(batch) || batch.length === 0) break;
    members.push(...batch);
    after = batch[batch.length - 1].user.id;
    if (batch.length < 1000) break;
  }

  return members;
}

function displayName(member) {
  return member.nick || member.user?.global_name || member.user?.username || '';
}

function post(channelId, botToken, body) {
  return fetch(`${API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${botToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

async function sendGreeting(channelId, member, botToken) {
  const userId = member.user.id;
  const name = displayName(member);

  try {
    let response = await post(channelId, botToken, greeting(userId, name));
    if (response.ok) return true;

    const status = response.status;
    await response.text();
    if (status !== 403) {
      // A timeout or a server error may have sent the message. Do not send it
      // again. The claim goes back, and the next run tries once more.
      console.error(`[Discord welcome] send failed (${status}) for ${userId}`);
      return false;
    }

    // 403 means no Embed Links. Send the same steps as text then.
    console.warn(`[Discord welcome] embed refused (403) for ${userId}, trying text`);
    response = await post(channelId, botToken, greetingText(userId, name));
    if (!response.ok) console.error(`[Discord welcome] text refused (${response.status}) for ${userId}`);
    return response.ok;
  } catch (error) {
    console.error(`[Discord welcome] send error for ${userId}: ${error.message}`);
    return false;
  }
}

exports.handler = async () => {
  const guild = process.env.DISCORD_GUILD_ID;
  const roleId = process.env.DISCORD_VERIFIED_ROLE_ID;
  const botToken = process.env.DISCORD_BOT_TOKEN;
  const channelId = process.env.DISCORD_WELCOME_CHANNEL_ID || DEFAULT_CHANNEL;

  if (!guild || !roleId || !botToken) {
    console.error('[Discord welcome] Missing DISCORD_GUILD_ID, DISCORD_VERIFIED_ROLE_ID or DISCORD_BOT_TOKEN');
    return { statusCode: 500, body: 'not configured' };
  }

  try {
    const db = adminClient();
    const members = await listMembers(guild, botToken);

    const { data: rows, error } = await db.from('discord_greets').select('discord_id');
    if (error) throw error;
    const greeted = new Set((rows || []).map((row) => row.discord_id));

    const waiting = members.filter((member) => {
      if (member.user?.bot) return false;
      if (greeted.has(member.user.id)) return false;
      return !(member.roles || []).includes(roleId);
    }).slice(0, MAX_GREETS);

    let sent = 0;
    for (const member of waiting) {
      // Claim the member first. A unique key makes this atomic, so two runs
      // cannot both greet, and a member is never greeted twice by a retry.
      const { data: claim, error: claimError } = await db
        .from('discord_greets')
        .upsert({ discord_id: member.user.id }, { onConflict: 'discord_id', ignoreDuplicates: true })
        .select('discord_id');
      if (claimError) {
        console.error(`[Discord welcome] claim failed for ${member.user.id}: ${claimError.message}`);
        continue;
      }
      if (!claim || claim.length === 0) continue; // another run took it, or greeted before

      const ok = await sendGreeting(channelId, member, botToken);
      if (!ok) {
        // Give the claim back, so the next run can try again.
        console.error(`[Discord welcome] send failed for ${member.user.id}`);
        await db.from('discord_greets').delete().eq('discord_id', member.user.id);
        continue;
      }
      sent += 1;
    }

    console.log(`[Discord welcome] members=${members.length} greeted=${sent}`);
    return { statusCode: 200, body: `greeted ${sent}` };
  } catch (error) {
    console.error('[Discord welcome] failed:', error);
    return { statusCode: 500, body: 'failed' };
  }
};
