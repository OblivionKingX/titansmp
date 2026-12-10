// Supabase Edge Function: send-webhook
// Replacement for the old Firebase Cloud Function of the same name.
// Forwards staff applications, reports, appeals and media applications to the
// Discord webhooks. The URLs stay secret on the server.
//
// Deploy:  supabase functions deploy send-webhook
// Secrets: supabase secrets set WEBHOOK_MEDIA_APP=... WEBHOOK_REPORT_PLAYER=...
//          WEBHOOK_STAFF_APPLY=... WEBHOOK_UNBAN_APPEAL=...

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const WEBHOOK_ENV = {
  MEDIA_APP: 'WEBHOOK_MEDIA_APP',
  REPORT_PLAYER: 'WEBHOOK_REPORT_PLAYER',
  STAFF_APPLY: 'WEBHOOK_STAFF_APPLY',
  UNBAN_APPEAL: 'WEBHOOK_UNBAN_APPEAL'
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' }
  });

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const authorization = request.headers.get('Authorization') || '';
  const token = authorization.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Missing token' }, 401);

  const authClient = createClient(
    Deno.env.get('SUPABASE_URL'),
    Deno.env.get('SUPABASE_ANON_KEY'),
    { global: { headers: { Authorization: `Bearer ${token}` } } }
  );

  const { data: userData, error: userError } = await authClient.auth.getUser();
  if (userError || !userData?.user) return json({ error: 'Unauthorized' }, 401);

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }

  const { type, payload: body } = payload || {};
  const envName = WEBHOOK_ENV[type];
  if (!envName) return json({ error: 'Unknown webhook type' }, 404);

  const url = Deno.env.get(envName);
  if (!url) return json({ error: `Missing ${envName}` }, 500);

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    return json({ error: `Discord returned ${response.status}` }, 502);
  }
  return json({ success: true });
});
