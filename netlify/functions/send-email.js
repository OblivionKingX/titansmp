// netlify/functions/send-email.js
//
// Sends a staff email through Resend. Only a signed-in staff member may call
// it; an open endpoint would let anyone send mail from the domain and burn
// the free Resend quota.

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

const STAFF_RANKS = new Set([
  'owner', 'co-owner', 'manager', 'admin', 'lead developer', 'developer',
  'moderator', 'mod', 'helper', 'staff'
]);

async function readUser(event) {
  if (!SUPABASE_URL || !SERVICE_KEY) return null;
  const raw = event.headers.authorization || event.headers.Authorization || '';
  const token = raw.startsWith('Bearer ') ? raw.slice(7) : '';
  if (!token) return null;

  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${token}` }
  });
  if (!res.ok) return null;
  return res.json();
}

async function readRank(user) {
  if (!user?.id) return '';
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}&select=rank`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
  );
  if (!res.ok) return '';
  const rows = await res.json();
  return String(rows?.[0]?.rank || '').toLowerCase();
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  const user = await readUser(event);
  if (!user) {
    return { statusCode: 401, body: JSON.stringify({ error: 'Staff sign-in required.' }) };
  }
  const rank = await readRank(user);
  if (!STAFF_RANKS.has(rank)) {
    return { statusCode: 403, body: JSON.stringify({ error: 'Staff only.' }) };
  }

  try {
    const { to, subject, html, text, fromName } = JSON.parse(event.body);

    const apiKey = process.env.RESEND_API_KEY;
    const senderEmail = process.env.RESEND_SENDER_EMAIL || 'admin@titannetwork.eu';

    if (!apiKey) {
      return {
        statusCode: 500,
        body: JSON.stringify({ error: 'Resend API Key not configured.' })
      };
    }

    const recipients = Array.isArray(to) ? to : [to];

    // If sending to multiple people, use BCC to protect privacy.
    // If sending to one person, we can put them in the TO field.
    const payload = {
      from: `VireonNetwork <${senderEmail}>`,
      to: recipients.length === 1 ? recipients[0] : [senderEmail],
      bcc: recipients.length > 1 ? recipients : undefined,
      subject,
      html: html || text,
      text: text || (html ? html.replace(/<[^>]*>?/gm, '') : '')
    };

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    const responseData = await response.json();

    if (response.ok) {
      return {
        statusCode: 200,
        body: JSON.stringify({ success: true, data: responseData })
      };
    } else {
      console.error('[Resend Error]', responseData);
      return {
        statusCode: response.status,
        body: JSON.stringify({ error: responseData.message || 'Resend API Error' })
      };
    }
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: err.message })
    };
  }
};
