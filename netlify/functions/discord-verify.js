'use strict';

// Give or take the Discord "verified" role for the signed-in player.
// The browser sends its Supabase access token. The function reads the Discord
// id with the secret key, so a visitor can never pick another player.
// Members without the role cannot write in the server channels.

const { createClient } = require('@supabase/supabase-js');

const API = 'https://discord.com/api/v10';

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

function json(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store'
    },
    body: JSON.stringify(body)
  };
}

exports.handler = async (event) => {
  if ((event.httpMethod || '').toUpperCase() !== 'POST') {
    return json(405, { error: 'Method Not Allowed' });
  }

  const header = event.headers.authorization || event.headers.Authorization || '';
  if (!header.startsWith('Bearer ')) {
    return json(401, { error: 'Missing session token' });
  }

  const token = header.slice('Bearer '.length).trim();
  if (!token) return json(401, { error: 'Missing session token' });

  const guild = process.env.DISCORD_GUILD_ID;
  const roleId = process.env.DISCORD_VERIFIED_ROLE_ID;
  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!guild || !roleId || !botToken) {
    console.error('[Discord verify] Missing DISCORD_GUILD_ID, DISCORD_VERIFIED_ROLE_ID or DISCORD_BOT_TOKEN');
    return json(500, { ok: false, reason: 'not_configured' });
  }

  let action = 'grant';
  try {
    const body = event.body ? JSON.parse(event.body) : {};
    if (body && body.action === 'revoke') action = 'revoke';
  } catch (_) {
    // A plain body with no action means grant.
  }

  try {
    const { data, error } = await adminClient().auth.getUser(token);
    if (error || !data?.user) {
      return json(401, { error: 'Invalid or expired session' });
    }

    const identities = Array.isArray(data.user.identities) ? data.user.identities : [];
    const discord = identities.find((identity) => identity.provider === 'discord');
    if (!discord) {
      return json(200, { ok: false, reason: 'not_linked' });
    }

    const userId = String(discord.identity_data?.sub || discord.id || '');
    if (!userId) {
      return json(200, { ok: false, reason: 'not_linked' });
    }

    const response = await fetch(`${API}/guilds/${guild}/members/${userId}/roles/${roleId}`, {
      method: action === 'revoke' ? 'DELETE' : 'PUT',
      headers: { Authorization: `Bot ${botToken}` }
    });

    if (response.status === 204 || response.status === 200) {
      return json(200, { ok: true, action });
    }
    if (response.status === 404) {
      // Discord sends 404 for a missing member and for a missing role. Check
      // the member so the page can tell the two apart.
      const check = await fetch(`${API}/guilds/${guild}/members/${userId}`, {
        headers: { Authorization: `Bot ${botToken}` }
      });
      if (check.status === 404) {
        return json(200, { ok: false, reason: 'not_in_server' });
      }
      console.error('[Discord verify] role not found in the server');
      return json(200, { ok: false, reason: 'role_missing' });
    }

    const text = await response.text();
    console.error(`[Discord verify] status=${response.status} body=${text}`);
    return json(502, { ok: false, reason: 'discord_error', status: response.status });
  } catch (error) {
    console.error('discord-verify failed:', error);
    return json(500, { ok: false, reason: 'failed' });
  }
};
