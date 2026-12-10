exports.handler = async (event) => {
  // Enable CORS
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
    const { type, payload } = JSON.parse(event.body);

    const WEBHOOKS = {
        MEDIA_APP: process.env.WEBHOOK_MEDIA_APP,
        REPORT_PLAYER: process.env.WEBHOOK_REPORT_PLAYER,
        STAFF_APPLY: process.env.WEBHOOK_STAFF_APPLY,
        UNBAN_APPEAL: process.env.WEBHOOK_UNBAN_APPEAL
    };

    const url = WEBHOOKS[type];
    if (!url) {
      console.error(`[Webhook Error] URL not configured for ${type}`);
      return { 
        statusCode: 404, 
        headers,
        body: JSON.stringify({ error: `Webhook URL not configured for ${type}` }) 
      };
    }

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (response.ok) {
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true })
      };
    } else {
      const errText = await response.text();
      console.error(`[Discord Error] status=${response.status} body=${errText}`);
      return {
        statusCode: response.status,
        headers,
        body: JSON.stringify({ error: `Discord returned ${response.status}: ${errText}` })
      };
    }
  } catch (err) {
    console.error("[Webhook Exception]", err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: err.message })
    };
  }
};
