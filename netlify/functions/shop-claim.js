const Rcon = require('rcon');
const { createClient } = require('@supabase/supabase-js');

// ── Supabase helpers (service role, server side only) ────────────────────────
let _supabase = null;

function getSupabase() {
  if (_supabase) return _supabase;

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

  if (!url || !serviceKey) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  }

  _supabase = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  return _supabase;
}

/** Verifies the caller's Supabase access token and returns the user id. */
async function verifyIdToken(idToken) {
  const supabase = getSupabase();
  const { data, error } = await supabase.auth.getUser(idToken);

  if (error) throw new Error(error.message || 'Invalid token');
  if (!data || !data.user) throw new Error('User not found');

  return data.user.id;
}

async function getPoints(ign) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('player_data')
    .select('points')
    .eq('ign', ign)
    .maybeSingle();

  if (error) throw error;
  return Number(data?.points || 0);
}

/** Atomically adds delta to the player's points. Returns the new balance. */
async function changePoints(ign, delta) {
  const supabase = getSupabase();
  const { data, error } = await supabase.rpc('add_player_balance', {
    p_ign: ign,
    p_column: 'points',
    p_delta: delta
  });

  if (error) throw error;
  return Number(data || 0);
}

async function logTransaction(ign, amount, itemId, pointsPrice) {
  const supabase = getSupabase();
  const entry = {
    player_name: ign,
    amount: -amount,
    type: 'shop_purchase',
    description: `Purchased ${itemId} for ${pointsPrice} Points.`,
    created_at: new Date().toISOString()
  };

  const { error } = await supabase.from('point_transactions').insert(entry);
  if (error) throw error;
}

async function logShopTransaction(buyerIgn, recipientIgn, itemId, goldDeducted, pointsDeducted, status) {
  try {
    const supabase = getSupabase();
    const entry = {
      buyer_ign: buyerIgn,
      recipient_ign: recipientIgn,
      item_id: itemId,
      gold_deducted: goldDeducted,
      points_deducted: pointsDeducted,
      status,
      created_at: new Date().toISOString()
    };

    const { error } = await supabase.from('shop_transactions').insert(entry);
    if (error) throw error;

    console.log(`[Shop] Logged shop transaction: ${buyerIgn} bought ${itemId} for ${recipientIgn}`);
  } catch (err) {
    console.error('[Shop] Failed to log shop transaction:', err.message);
  }
}

async function getBuyerIgn(uid) {
  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', uid)
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error('User not found in database');

  const username = data.username || null;
  if (!username) throw new Error('User has no IGN set');

  return username;
}

async function getShopItems() {
  const supabase = getSupabase();
  const { data, error } = await supabase.from('shop_items').select('id, data');
  if (error) throw error;

  return (data || []).map((row) => ({ id: row.id, ...(row.data || {}) }));
}

async function savePendingPurchase(entry) {
  const supabase = getSupabase();
  const { error } = await supabase.from('pending_purchases').insert(entry);
  if (error) throw error;
}

exports.handler = async (event) => {
  if (event.httpMethod.toUpperCase() !== 'POST') return { statusCode: 405, body: 'Method Not Allowed' };

  try {
    const authHeader = event.headers.authorization || event.headers.Authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return { statusCode: 401, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing or invalid Authorization header' }) };
    }
    const idToken = authHeader.split('Bearer ')[1];

    let uid;
    try {
      uid = await verifyIdToken(idToken);
    } catch (err) {
      return { statusCode: 401, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Unauthorized: ' + err.message }) };
    }

    const { ign, itemId, paymentMethod } = JSON.parse(event.body);

    if (!ign || !itemId) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Missing ign or itemId' }) };
    }

    let buyerIgn;
    try {
      buyerIgn = await getBuyerIgn(uid);
    } catch (err) {
      return { statusCode: 403, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Failed to authenticate buyer IGN: ' + err.message }) };
    }

    // Fetch shop items from the database
    let shopItems = [];
    try {
      shopItems = await getShopItems();
    } catch (dbErr) {
      console.error('[Shop] Failed to fetch shop config from Supabase:', dbErr.message);
      return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Failed to load shop configuration.' }) };
    }

    const item = shopItems.find((i) => i.id === itemId);
    if (!item) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Invalid itemId' }) };
    }

    const commandsArray = item.commands || (item.command ? [item.command] : []);
    if (commandsArray.length === 0) {
      return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Item has no command configured' }) };
    }
    const itemCurrencyType = item.currencyType || 'gold';

    // Determine prices based on currencyType
    let priceDef;
    if (itemCurrencyType === 'both' || itemCurrencyType === 'either') {
      priceDef = { gold: item.priceGold, points: item.pricePoints };
    } else if (itemCurrencyType === 'points') {
      priceDef = item.pricePoints;
    } else {
      priceDef = item.priceGold;
    }

    const host = process.env.RCON_HOST;
    const port = parseInt(process.env.RCON_PORT || '25575');
    const password = process.env.RCON_PASSWORD;

    if (!host || !password) {
      return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'RCON config missing on server' }) };
    }

    console.log(`[Shop] Processing purchase: ${itemId} for ${ign} (Buyer: ${buyerIgn}, ${itemCurrencyType})`);

    let needGoldDeduct = false;
    let needPointsDeduct = false;
    let goldPrice = 0;
    let pointsPrice = 0;

    if (itemCurrencyType === 'both') {
      needGoldDeduct = true;
      needPointsDeduct = true;
      goldPrice = priceDef.gold;
      pointsPrice = priceDef.points;
    } else if (itemCurrencyType === 'either') {
      if (paymentMethod === 'points') {
        needPointsDeduct = true;
        pointsPrice = priceDef.points;
      } else {
        needGoldDeduct = true;
        goldPrice = priceDef.gold;
      }
    } else if (itemCurrencyType === 'points') {
      needPointsDeduct = true;
      pointsPrice = priceDef;
    } else {
      needGoldDeduct = true;
      goldPrice = priceDef;
    }

    // 1. Process Points first (atomic balance change in Supabase)
    if (needPointsDeduct) {
      try {
        const currentPoints = await getPoints(buyerIgn);
        console.log(`[Shop] ${buyerIgn} has ${currentPoints} points, needs ${pointsPrice}`);

        if (currentPoints < pointsPrice) {
          return { statusCode: 400, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: `Not enough Points! You have ${currentPoints}` }) };
        }

        const remaining = await changePoints(buyerIgn, -pointsPrice);
        await logTransaction(buyerIgn, pointsPrice, itemId, pointsPrice);
        console.log(`[Shop] Deducted ${pointsPrice} points from ${buyerIgn}. Remaining: ${remaining}`);
      } catch (err) {
        console.error('[Shop] Points processing failed:', err.message);
        return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Failed to process points: ' + err.message }) };
      }
    }

    async function refundPoints() {
      if (!needPointsDeduct) return;
      try {
        await changePoints(buyerIgn, pointsPrice);
        console.log(`[Shop] Refunded ${pointsPrice} points to ${buyerIgn}.`);
      } catch (refundErr) {
        console.error('[Shop] Points refund failed:', refundErr.message);
      }
    }

    // 2. Connect to RCON to check balance, deduct gold, check online status, and deliver item
    return new Promise((resolve) => {
      const conn = new Rcon(host, port, password);
      let finished = false;
      let expectedResponses = 0;
      let receivedResponses = 0;
      let step = needGoldDeduct ? 'check_buyer_balance' : 'check_recipient_slots';
      let currentGold = 0;

      conn.on('auth', () => {
        if (step === 'check_buyer_balance') {
          conn.send(`papi parse ${buyerIgn} %coinsengine_balance_coins%`);
        } else {
          conn.send(`papi parse ${ign} %player_empty_slots%`);
        }
      }).on('response', async (str) => {
        if (finished) return;

        console.log(`[Shop] RCON Response (${step}): ${str}`);

        if (step === 'check_buyer_balance') {
          const cleanedStr = str.replace(/[§&]./g, '').replace(/,/g, '').replace(/[^\d.-]/g, '').trim();
          currentGold = parseInt(cleanedStr);

          if (isNaN(currentGold) || currentGold < goldPrice) {
            finished = true;
            conn.disconnect();

            await refundPoints();

            resolve({
              statusCode: 400,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ error: `Not enough Gold! You have ${isNaN(currentGold) ? 0 : currentGold}` }),
            });
            return;
          }

          step = 'check_recipient_slots';
          conn.send(`papi parse ${ign} %player_empty_slots%`);
        }
        else if (step === 'check_recipient_slots') {
          const emptySlotsStr = str.replace(/[§&]./g, '').trim();

          if (emptySlotsStr === '0') {
            finished = true;
            conn.disconnect();

            await refundPoints();

            resolve({
              statusCode: 400,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ error: `The recipient's inventory is full! Please tell them to clear at least one slot before purchasing.` }),
            });
            return;
          }

          if (needGoldDeduct) {
            step = 'deduct_gold';
            conn.send(`coins take ${buyerIgn} ${goldPrice}`);
          } else {
            step = 'check_online';
            conn.send(`list`);
          }
        }
        else if (step === 'deduct_gold') {
          step = 'check_online';
          conn.send(`list`);
        }
        else if (step === 'check_online') {
          // /list returns something like: "There are X of a max Y players online: Player1, Player2"
          const isOnline = str.toLowerCase().includes(ign.toLowerCase());

          if (!isOnline) {
            // Player is offline — save to pending queue and respond with success
            finished = true;
            conn.disconnect();
            try {
              await savePendingPurchase({
                ign,
                buyer_ign: buyerIgn,
                item_id: itemId,
                commands: commandsArray.map((c) => c.replace(/{player}/g, ign)),
                gold_deducted: goldPrice,
                delivered: false,
                created_at: new Date().toISOString()
              });
              await logShopTransaction(buyerIgn, ign, itemId, needGoldDeduct ? goldPrice : 0, needPointsDeduct ? pointsPrice : 0, 'queued_offline');
            } catch (pendingErr) {
              console.error('[Shop] Failed to save pending purchase or log transaction:', pendingErr.message);
            }
            resolve({
              statusCode: 200,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ success: true, message: `You were offline, so your item (${itemId}) has been queued and will be delivered automatically when you join the server!` }),
            });
            return;
          }

          // Player is online — deliver immediately
          step = 'deliver_item';
          expectedResponses = commandsArray.length;
          for (let cmd of commandsArray) {
            const finalCommand = cmd.replace(/{player}/g, ign);
            console.log(`[Shop] Executing RCON: ${finalCommand}`);
            conn.send(finalCommand);
          }
        }
        else if (step === 'deliver_item') {
          receivedResponses++;
          if (receivedResponses >= expectedResponses) {
            finished = true;
            conn.disconnect();
            logShopTransaction(buyerIgn, ign, itemId, needGoldDeduct ? goldPrice : 0, needPointsDeduct ? pointsPrice : 0, 'success').then(() => {
              resolve({
                statusCode: 200,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ success: true, message: 'Purchase successful!' }),
              });
            });
          }
        }
      }).on('error', (err) => {
        console.error('[Shop] RCON Error:', err.message);
        if (finished) return;
        finished = true;
        resolve({
          statusCode: 500,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: `Server Error: ${err.message}` }),
        });
      });

      conn.connect();

      setTimeout(() => {
        if (!finished) {
          finished = true;
          try { conn.disconnect(); } catch (e) {}
          resolve({
            statusCode: 500,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ error: 'Server connection timed out' }),
          });
        }
      }, 10000);
    });

  } catch (err) {
    return { statusCode: 500, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: err.message }) };
  }
};
