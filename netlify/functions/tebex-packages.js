// Node 18+ gives a global fetch. Do not require node-fetch here: v3 is ESM
// only and the bundle fails to load, which returned 502 to the shop page.
exports.handler = async (event, context) => {
  const TEBEX_SECRET = process.env.TEBEX_SECRET;

  if (!TEBEX_SECRET) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "TEBEX_SECRET not set in environment variables." })
    };
  }

  try {
    // We use the Tebex Plugin API to fetch all packages
    const response = await fetch('https://plugin.tebex.io/packages', {
      method: 'GET',
      headers: {
        'X-Tebex-Secret': TEBEX_SECRET,
        'Accept': 'application/json'
      }
    });

    if (!response.ok) {
      throw new Error(`Tebex API error: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();

    // Map Tebex packages to the format expected by the frontend shop-logic.js
    const formattedItems = data.map(pkg => ({
      id: pkg.id,
      name: pkg.name,
      description: pkg.description ? pkg.description.replace(/<[^>]*>?/gm, '') : "Premium Store Item", // Strip HTML
      priceGold: pkg.price, // Reusing priceGold as the real-money price
      currencyType: "real_money", // Custom type to indicate real money
      category: pkg.category ? pkg.category.name.toLowerCase() : 'items',
      image: pkg.image || null,
      icon: "fa-box-open" // Default icon if no image
    }));

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(formattedItems)
    };
  } catch (error) {
    console.error("Tebex Packages Error:", error);
    return {
      statusCode: 500,
      body: JSON.stringify({ error: error.message })
    };
  }
};
