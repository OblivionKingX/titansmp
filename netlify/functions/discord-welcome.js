'use strict';

// Greet a member who has no Verified role yet, in #general, with the steps to
// connect Discord on the site. Runs on a schedule, because a Netlify function
// cannot hold the Discord gateway open. The greeting goes out once per member;
// the list of greeted members lives in Supabase.

const { createClient } = require('@supabase/supabase-js');

const API = 'https://discord.com/api/v10';
const SITE = 'https://titannetwork.eu';
const DEFAULT_CHANNEL = '1581015604813496640'; // 💬・general
const MAX_GREETS = 10; // keep a wiped table from flooding the channel

let cachedClient = null;

function adminClient() {
  if (cachedClient) return cachedClient;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  }

  cachedClient = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  return cachedClient;
}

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

function greeting(userId) {
  return [
    `Welcome <@${userId}>!`,
    '',
    'You can read this server now. To write here and to join voice, connect your Discord to the site:',
    `1. Open ${SITE}`,
    '2. Log in or make an account',
    '3. Open Account settings',
    '4. Press Get chat access',
    '',
    'The account must be linked to Discord. Then you can chat and talk.'
  ].join('\n');
}

async function sendGreeting(channelId, userId, botToken) {
  const response = await fetch(`${API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${botToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      content: greeting(userId),
      allowed_mentions: { parse: [], users: [userId] }
    })
  });
  return response.ok;
}

exports.handler = async () => {
  const guild = process.env.DISCORD_GUILD_ID;
  const roleId = process.env.DISCORD_VERIFIED_ROLE_ID;
  const botToken = process.env.DISCORD_BOT_TOKEN;
  const channelId = process.env.DISCORD_GENERAL_CHANNEL_ID || DEFAULT_CHANNEL;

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
      const ok = await sendGreeting(channelId, member.user.id, botToken);
      if (!ok) {
        console.error(`[Discord welcome] send failed for ${member.user.id}`);
        continue;
      }
      const { error: insertError } = await db
        .from('discord_greets')
        .insert({ discord_id: member.user.id });
      if (insertError) {
        console.error(`[Discord welcome] store failed for ${member.user.id}: ${insertError.message}`);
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
