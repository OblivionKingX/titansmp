exports.handler = async (event, context) => {
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: 'Method Not Allowed' };
  }

  const STORE_URL = process.env.TEBEX_STORE_URL;
  if (!STORE_URL) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "TEBEX_STORE_URL not set in environment variables. (e.g. https://store.titannetwork.eu)" })
    };
  }

  try {
    const { ign, packageId } = JSON.parse(event.body);

    if (!ign || !packageId) {
      return { statusCode: 400, body: JSON.stringify({ error: "Missing ign or packageId" }) };
    }

    // Generate a direct checkout URL for the Tebex webstore that includes the package and the entered IGN
    const checkoutUrl = `${STORE_URL}/checkout/packages/add/${packageId}/single?ign=${encodeURIComponent(ign)}`;

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ checkoutUrl })
    };
  } catch (error) {
    console.error("Tebex Checkout Error:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message })
    };
  }
};
