/* Local check for stats.js without Discord authentication (uses RCON). */
const path = require('path');
const assert = require('assert');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { fetchPlayerStats, buildEmbedPayload } = require('../src/stats');

let failed = 0;
function check(label, fn) {
  try {
    fn();
    console.log('PASS', label);
  } catch (e) {
    failed++;
    console.error('FAIL', label, '-', e.message);
  }
}

(async () => {
  for (const name of ['OblivionKingX', 'ProbeAlt', 'WatchBot']) {
    const res = await fetchPlayerStats(name);
    console.log('---', name, 'found=' + res.found);
    check(`${name} is found`, () => {
      assert.strictEqual(res.found, true, res.error || 'not found');
      assert.strictEqual(res.stats.name.toLowerCase(), name.toLowerCase());
      assert.ok(Number.isFinite(res.stats.level), 'level is a number');
      if (name !== 'WatchBot') {
        // WatchBot is an economy-only account with no ObsidianCore player file.
        assert.ok(Number.isFinite(res.stats.firstJoin) && res.stats.firstJoin > 0, 'firstJoin is set');
      }
      assert.ok(res.stats.rankPrefix || res.stats.rank, 'rank is set');
      assert.ok(typeof res.stats.playtime === 'string' && res.stats.playtime.length > 0, 'playtime is set');
    });
    check(`${name} embed`, () => {
      const embed = buildEmbedPayload(res.stats);
      assert.strictEqual(embed.title, res.stats.name);
      assert.strictEqual(embed.fields.length, 8);
      assert.ok(!embed.fields.some((f) => /Quest|Achievement/i.test(f.name)), 'no quests or achievements field');
      assert.ok(embed.description.includes(res.stats.online ? 'Online' : 'Offline'));
      assert.strictEqual(embed.footer, undefined);
      assert.strictEqual(embed.author.name, 'ObsidianNetwork');
      assert.ok(embed.thumbnail.url.includes('mc-heads.net/avatar/'));
      assert.strictEqual(embed.color, 0xe67e22);
      const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
      assert.ok(!emoji.test(embed.description), 'description has no emoji');
      assert.ok(!emoji.test(embed.author.name), 'author has no emoji');
      for (const f of embed.fields) {
        assert.ok(f.name && f.value && f.value.length <= 1024, `field ${f.name} is valid`);
        assert.ok(/^[\x20-\x7E]+$/.test(f.name), `field name ${f.name} has no emoji`);
        assert.ok(!emoji.test(f.value), `field ${f.name} value has no emoji`);
      }
    });
  }

  const bad = await fetchPlayerStats('bad name!');
  check('invalid name is rejected', () => {
    assert.strictEqual(bad.found, false);
    assert.match(bad.error, /valid Minecraft player name/);
  });

  const missing = await fetchPlayerStats('NoSuchPlayerZZZ');
  check('missing player is reported', () => {
    assert.strictEqual(missing.found, false);
    assert.match(missing.error, /No player named/);
  });

  if (failed > 0) {
    console.error(`${failed} check(s) failed.`);
    process.exit(1);
  }
  console.log('All stats checks passed.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
