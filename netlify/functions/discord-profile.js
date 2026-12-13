'use strict';

// Return the Discord link of the signed-in player.
// The browser sends its Supabase access token. The function reads the user with
// the secret key, so a visitor can never fake another player's Discord id.

const { createClient } = require('@supabase/supabase-js');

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

  try {
    const { data, error } = await adminClient().auth.getUser(token);
    if (error || !data?.user) {
      return json(401, { error: 'Invalid or expired session' });
    }

    const identities = Array.isArray(data.user.identities) ? data.user.identities : [];
    const discord = identities.find((identity) => identity.provider === 'discord');
    if (!discord) {
      return json(200, { linked: false, methods: identities.length });
    }

    const info = discord.identity_data || {};
    const meta = data.user.user_metadata || {};
    const claims = meta.custom_claims || {};
    const username = info.preferred_username || info.username || '';
    // Discord sends the clean display name in the user metadata.
    const name = meta.display_name || claims.global_name || info.global_name || info.full_name || info.name || username;

    return json(200, {
      linked: true,
      id: String(info.sub || discord.id || ''),
      username,
      name,
      methods: identities.length
    });
  } catch (error) {
    console.error('discord-profile failed:', error);
    return json(500, { error: 'Could not read the Discord link' });
  }
};
