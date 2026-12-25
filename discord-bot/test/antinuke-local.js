/* Local check for antinuke.js (no Discord login, no RCON). */
const assert = require('assert');
const { Collection } = require('discord.js');
const { ANTI_NUKE } = require('../src/config');
const { createAntiNuke, keyForEntry, detectViolations } = require('../src/antinuke');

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
  // 1. SCNX settings copied into config.js
  check('18 SCNX thresholds are configured', () => {
    assert.strictEqual(Object.keys(ANTI_NUKE.thresholds).length, 18);
    assert.deepStrictEqual(ANTI_NUKE.thresholds.channelDelete, { maxActions: 3, timeframeSeconds: 10 });
    assert.deepStrictEqual(ANTI_NUKE.thresholds.memberPrune, { maxActions: 1, timeframeSeconds: 120 });
    assert.deepStrictEqual(ANTI_NUKE.thresholds.permissionEscalation, { maxActions: 2, timeframeSeconds: 120 });
    assert.strictEqual(ANTI_NUKE.responseAction, 'strip-roles');
    assert.deepStrictEqual(ANTI_NUKE.exemptUsers, ['1294364510647353410', '1551631872545660958']);
    assert.deepStrictEqual(ANTI_NUKE.alertPingRoles, ['1581015525142560881', '1581015534424686642']);
  });

  // 2. Audit log entry mapping
  check('entry mapping', () => {
    assert.strictEqual(keyForEntry({ action: 12, changes: [] }), 'channelDelete');
    assert.strictEqual(keyForEntry({ action: 13, changes: [] }), 'channelPermissionOverwrite');
    assert.strictEqual(keyForEntry({ action: 14, changes: [] }), 'channelPermissionOverwrite');
    assert.strictEqual(keyForEntry({ action: 15, changes: [] }), 'channelPermissionOverwrite');
    assert.strictEqual(keyForEntry({ action: 1, changes: [] }), 'guildUpdate');
    assert.strictEqual(keyForEntry({ action: 25, changes: [{ key: '$remove', new: [{ id: '1' }] }] }), 'massRoleRemoval');
    assert.strictEqual(keyForEntry({ action: 25, changes: [{ key: '$add', new: [{ id: '1' }] }] }), null);
    assert.strictEqual(keyForEntry({ action: 31, changes: [{ key: 'permissions', old: '0', new: '8' }] }), 'permissionEscalation');
    assert.strictEqual(keyForEntry({ action: 31, changes: [{ key: 'permissions', old: '8', new: '8' }] }), null);
    assert.strictEqual(keyForEntry({ action: 31, changes: [{ key: 'permissions', old: '8', new: '0' }] }), null);
    assert.strictEqual(keyForEntry({ action: 31, changes: [{ key: 'name', old: 'a', new: 'b' }] }), null);
    assert.strictEqual(keyForEntry({ action: 999, changes: [] }), null);
  });

  // 3. Sliding window counts
  check('sliding window detection', () => {
    const now = 1000000;
    const entries = [
      { key: 'channelDelete', executorId: 'u1', timestamp: now - 5000 },
      { key: 'channelDelete', executorId: 'u1', timestamp: now - 2000 },
      { key: 'channelDelete', executorId: 'u1', timestamp: now - 100 },
      { key: 'channelDelete', executorId: 'u2', timestamp: now - 100 },
      { key: 'channelDelete', executorId: 'u2', timestamp: now - 200 },
      { key: 'channelDelete', executorId: 'u3', timestamp: now - 20000 }, // outside 10 s
      { key: 'channelDelete', executorId: 'u3', timestamp: now - 100 },
      { key: 'channelDelete', executorId: 'u3', timestamp: now - 200 },
      { key: 'memberPrune', executorId: 'u4', timestamp: now - 1000 }
    ];
    const v = detectViolations(entries, ANTI_NUKE.thresholds, now);
    const key = (x) => `${x.key}:${x.executorId}:${x.count}`;
    assert.ok(v.some((x) => key(x) === 'channelDelete:u1:3'), 'u1 channelDelete x3');
    assert.ok(!v.some((x) => x.executorId === 'u2'), 'u2 below limit');
    assert.ok(!v.some((x) => x.executorId === 'u3'), 'u3 has an old entry');
    assert.ok(v.some((x) => key(x) === 'memberPrune:u4:1'), 'memberPrune x1');
    assert.strictEqual(v.length, 2);
  });

  // 4. Runner with a fake guild (first poll baseline, strip roles, alert, exempt, cooldown)
  const sent = [];
  const removed = [];
  const collector = new Collection();
  collector.set('roleLow', { id: 'roleLow', managed: false, position: 5, name: 'Low' });
  collector.set('roleHigh', { id: 'roleHigh', managed: false, position: 20, name: 'High' });
  collector.set('roleManaged', { id: 'roleManaged', managed: true, position: 4, name: 'Booster' });

  function fakeMember(id, isBot = false) {
    const roles = new Collection();
    const list = id === 'u1' ? [['roleLow', collector.get('roleLow')], ['roleHigh', collector.get('roleHigh')], ['roleManaged', collector.get('roleManaged')]] : [];
    for (const [k, v] of list) roles.set(k, v);
    const member = {
      id,
      user: { bot: isBot, tag: `${id}#0001` },
      roles: {
        cache: roles,
        highest: { position: roles.size ? Math.max(...roles.map((r) => r.position)) : 0 },
        remove: async (rolesToRemove, reason) => { removed.push({ id, roles: [...rolesToRemove.keys()], reason }); }
      }
    };
    return member;
  }

  const guild = {
    id: 'g1',
    ownerId: 'owner',
    channels: {
      cache: new Map([[ANTI_NUKE.logChannelId, { isTextBased: () => true, send: async (payload) => { sent.push(payload); } }]]),
      fetch: async () => null
    },
    members: {
      me: { roles: { highest: { position: 10 } } },
      fetch: async (id) => fakeMember(id, false)
    },
    fetchAuditLogs: async () => ({ entries: logEntries })
  };
  let logEntries = new Collection();
  const fakeClient = { guilds: { cache: new Map([['g1', guild]]), fetch: async () => guild }, user: { id: 'botUser' } };

  function entry(id, action, executorId) {
    return { id: String(id), action, executorId, createdTimestamp: Date.now(), changes: [] };
  }
  function setLog(rows) {
    logEntries = new Collection();
    for (const row of [...rows].sort((a, b) => Number(b.id) - Number(a.id))) logEntries.set(row.id, row);
  }

  const logs = [];
  const anti = createAntiNuke({
    client: fakeClient,
    guildId: 'g1',
    settings: ANTI_NUKE,
    pollMs: 60000,
    log: { warn: (m) => logs.push(String(m)) }
  });

  // old history: baseline only, no alert even with 4 deletes
  setLog([entry(1, 12, 'u1'), entry(2, 12, 'u1'), entry(3, 12, 'u1'), entry(4, 12, 'u1')]);
  await anti.poll();
  check('first poll only records the baseline', () => {
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(removed.length, 0);
  });

  // 3 new deletes by u1 -> alert + strip the 2 roles below the bot role
  setLog([entry(5, 12, 'u1'), entry(6, 12, 'u1'), entry(7, 12, 'u1'), entry(4, 12, 'u1')]);
  await anti.poll();
  check('threshold triggers strip-roles and alert', () => {
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(removed.length, 1);
    // roleHigh is above the bot role, roleManaged is managed: neither can be removed
    assert.deepStrictEqual(removed[0].roles.sort(), ['roleLow']);
    assert.match(removed[0].reason, /Anti-nuke: channelDelete x3 in 10s/);
    assert.match(sent[0].content, /<@&1581015525142560881>/);
    assert.match(sent[0].content, /<@&1581015534424686642>/);
    assert.deepStrictEqual(sent[0].allowedMentions.roles, ANTI_NUKE.alertPingRoles);
    assert.strictEqual(sent[0].embeds[0].data.title, 'Anti-Nuke triggered');
    const fields = Object.fromEntries(sent[0].embeds[0].data.fields.map((f) => [f.name, f.value]));
    assert.strictEqual(fields.Executor, '<@u1>');
    assert.match(fields.Response, /Removed 1 role\(s\)/);
  });

  // cooldown: 3 more deletes right away do not alert again
  setLog([entry(8, 12, 'u1'), entry(9, 12, 'u1'), entry(10, 12, 'u1'), entry(7, 12, 'u1')]);
  await anti.poll();
  check('cooldown stops a second alert', () => {
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(removed.length, 1);
  });

  // exempt user and the bot itself never trigger
  setLog([entry(11, 12, '1294364510647353410'), entry(12, 12, '1294364510647353410'), entry(13, 12, '1294364510647353410'), entry(14, 12, 'botUser')]);
  await anti.poll();
  check('exempt user is ignored', () => {
    assert.strictEqual(sent.length, 1);
  });

  // 3 new deletes by exempt + 3 by the bot would be needed for a real check; test a bot executor directly
  setLog([entry(15, 12, 'someBot'), entry(16, 12, 'someBot'), entry(17, 12, 'someBot'), entry(14, 12, 'botUser')]);
  guild.members.fetch = async (id) => fakeMember(id, id === 'someBot');
  await anti.poll();
  check('bot executor is ignored', () => {
    assert.strictEqual(sent.length, 1);
  });

  if (failed > 0) {
    console.error(`${failed} check(s) failed.`);
    process.exit(1);
  }
  console.log('All anti-nuke checks passed.');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
