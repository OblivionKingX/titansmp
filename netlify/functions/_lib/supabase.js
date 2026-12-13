'use strict';

// One Supabase client with the secret key, shared by the functions that must
// bypass row level security. The client is cached, so a warm function reuses
// the connection instead of making a new one.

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

module.exports = { adminClient };
