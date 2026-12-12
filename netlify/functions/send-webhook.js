exports.handler = async (event) => {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  try {
    if (!event.body) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Empty body' }) };
    }
    if (event.body.length > 60000) {
      return { statusCode: 413, headers, body: JSON.stringify({ error: 'Body too large' }) };
    }

    const { type, payload } = JSON.parse(event.body);

    const WEBHOOKS = {
      MEDIA_APP: process.env.WEBHOOK_MEDIA_APP,
      REPORT_PLAYER: process.env.WEBHOOK_REPORT_PLAYER,
      STAFF_APPLY: process.env.WEBHOOK_STAFF_APPLY,
      UNBAN_APPEAL: process.env.WEBHOOK_UNBAN_APPEAL
    };

    if (!Object.prototype.hasOwnProperty.call(WEBHOOKS, type)) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'Unknown webhook type' }) };
    }

    const url = WEBHOOKS[type];
    if (!url) {
      console.error(`[Webhook Error] URL not configured for ${type}`);
      return {
        statusCode: 500,
        headers,
        body: JSON.stringify({ error: `Webhook URL not configured for ${type}` })
      };
    }

    // The forms send embeds only. Drop everything else so nobody can post
    // plain text, ping @everyone or change the webhook name from the browser.
    const embeds = payload && payload.embeds;
    const safeEmbeds = Array.isArray(embeds)
      ? embeds.filter((embed) => embed && typeof embed === 'object').slice(0, 10)
      : [];
    if (!safeEmbeds.length) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'payload.embeds is required' }) };
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ embeds: safeEmbeds, allowed_mentions: { parse: [] } })
    });

    if (response.ok) {
      return { statusCode: 200, headers, body: JSON.stringify({ success: true }) };
    }

    const errText = await response.text();
    console.error(`[Discord Error] status=${response.status} body=${errText}`);
    return {
      statusCode: response.status,
      headers,
      body: JSON.stringify({ error: `Discord returned ${response.status}: ${errText}` })
    };
  } catch (err) {
    console.error('[Webhook Exception]', err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: err.message }) };
  }
};
