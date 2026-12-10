// Uploads shop-items.json to the Supabase shop_items table.
// Usage: node seed-shop.js
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment or .env.

require('dotenv').config({ quiet: true });
const { createClient } = require('@supabase/supabase-js');
const items = require('./shop-items.json');

async function seed() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

  if (!url || !key) {
    console.error('[Seed] Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
    process.exit(1);
  }

  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const rows = Array.isArray(items)
    ? items.map((item) => ({ id: String(item.id), data: item }))
    : Object.entries(items).map(([id, data]) => ({ id, data }));

  console.log(`[Seed] Uploading ${rows.length} shop items to Supabase (shop_items)...`);

  const { error } = await supabase.from('shop_items').upsert(rows, { onConflict: 'id' });
  if (error) {
    console.error('[Seed] Failed:', error.message);
    process.exit(1);
  }

  console.log('[Seed] Success. Shop items are in Supabase.');
}

seed();
