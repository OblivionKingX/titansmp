'use strict';
// Offline checks for the Minecraft <-> Discord bridge (no Discord/RCON needed).
const http = require('http');
const assert = require('assert');
const {
  createMcBridge, buildEventMessage, sanitizePayload, parsePlayerCount, secretMatches, COLORS
} = require('../src/mc-bridge');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)); }
}

const SETTINGS = {
  guildId: 'g1',
  consoleChannelId: 'c-console',
  chatChannelId: 'c-chat',
  punishChannelId: 'c-punish',
  statusChannelId: 'c-status',
  eventsChannelId: 'c-events',
  bossChannelId: 'c-boss',
  eventsRoleId: 'r-events',
  consoleRoleIds: ['r-admin'],
  statusPollSeconds: 30,
  bridgeSecret: 'test-secret'
};

function makeClient() {
  const sent = {};
  const channels = new Map();
  for (const id of ['c-console', 'c-chat', 'c-punish', 'c-status', 'c-events', 'c-boss']) {
    sent[id] = [];
    channels.set(id, {
      isTextBased: () => true,
      send: async (opts) => { sent[id].push(opts); return { id: 'msg-' + sent[id].length }; }
    });
  }
  return { sent, channels: { cache: channels, fetch: async () => null } };
}

async function main() {
  // ---- sanitizePayload
  check('reject unknown type', sanitizePayload({ type: 'nope' }) === null);
  check('reject non object', sanitizePayload(null) === null && sanitizePayload([]) === null);
  const chat = sanitizePayload({ type: 'chat', player: 'Steve', message: 'hello\nworld' });
  check('chat clean', chat && chat.player === 'Steve' && chat.message === 'hello world', chat);
  const fullChat = sanitizePayload({ type: 'chat', player: 'kHOLYk', message: 'tt', line: 'kOwnerk OblivionKingX kHOLYk [4] » tt' });
  check('chat keeps whole line', fullChat && fullChat.line === 'kOwnerk OblivionKingX kHOLYk [4] » tt', fullChat);
  check('chat line only accepted', (sanitizePayload({ type: 'chat', line: 'Whole line' }) || {}).line === 'Whole line');
  check('chat empty rejected', sanitizePayload({ type: 'chat', player: 'A', message: '' }) === null);
  check('console lines', (sanitizePayload({ type: 'console', lines: ['one', '', 5, 'two'] }) || {}).lines.length === 2);
  const punish = sanitizePayload({ type: 'punish', action: 'issued', kind: 'ban', player: 'Steve', staff: 'Admin', reason: 'Griefing', duration: '7 days', caseId: 'abc123', proofs: ['https://imgur.com/x.png', 'javascript:alert(1)'] });
  check('punish proofs filtered', punish && punish.proofs.length === 1 && punish.caseId === 'abc123', punish);
  check('punish bad kind', sanitizePayload({ type: 'punish', action: 'issued', kind: 'nuke', player: 'Steve' }) === null);
  const boss = sanitizePayload({ type: 'boss_spawn', boss: '&6Obsidian King', id: 'obsidian_king', arena: 'Fortress', world: 'world', x: 1.4, y: 64.6, z: -2, difficulty: 'HARD', mode: 'open' });
  check('boss spawn fields', boss && boss.x === 1 && boss.y === 65 && boss.difficulty === 'hard' && boss.mode === 'open', boss);
  check('event start minutes clamp', (sanitizePayload({ type: 'event_start', name: 'Mining Event', minutes: 99999 }) || {}).minutes === 1440);

  // ---- buildEventMessage
  const chatMsg = buildEventMessage(chat);
  check('chat target + gold', chatMsg.target === 'chatChannelId' && chatMsg.embed.data.color === COLORS.GOLD && !chatMsg.ping, chatMsg.embed.data);
  const chatJson = chatMsg.embed.toJSON();
  check('chat footer/author', chatJson.footer.text.includes('ObsidianNetwork') && chatJson.author.name === 'ObsidianNetwork');
  check('chat fallback shows bold player and message', chatJson.description === '**Steve** » hello world', chatJson.description);
  const fullChatMsg = buildEventMessage(fullChat);
  check('chat embed shows whole line', fullChatMsg.embed.data.description === 'kOwnerk OblivionKingX kHOLYk [4] » tt' && fullChatMsg.target === 'chatChannelId', fullChatMsg.embed.data);
  const bossMsg = buildEventMessage(boss);
  check('boss spawn goes to bosses channel with ping', bossMsg.target === 'bossChannelId' && bossMsg.ping === true && bossMsg.embed.data.title === 'Boss Spawned');
  check('boss difficulty label', JSON.stringify(bossMsg.embed.data.fields).includes('Hard'));
  const bossName = sanitizePayload({ type: 'boss_spawn', boss: 'Obsidian King', id: 'obsidian_king', arena: 'Fortress', world: 'world', x: 0, y: 0, z: 0, difficulty: 'normal', mode: 'arena' });
  check('boss normal label', JSON.stringify(buildEventMessage(bossName).embed.data.fields).includes('Normal'));
  const pmsg = buildEventMessage(punish);
  check('punish red + fields', pmsg.target === 'punishChannelId' && pmsg.embed.data.color === COLORS.RED && pmsg.embed.data.title === 'Punishment · Ban' && !pmsg.ping);
  const lift = buildEventMessage(sanitizePayload({ type: 'punish', action: 'lift', kind: 'ban', player: 'Steve', staff: 'Admin', caseId: 'abc123' }));
  check('lift green', lift.embed.data.color === COLORS.GREEN && lift.embed.data.title === 'Punishment Lifted · Ban');
  const conMsg = buildEventMessage(sanitizePayload({ type: 'console', lines: ['[12:00:00] INFO Steve joined the game'] }));
  check('console code block', conMsg.target === 'consoleChannelId' && conMsg.embed.data.description.startsWith('```') && conMsg.embed.data.title === 'Server Console');
  const evMsg = buildEventMessage(sanitizePayload({ type: 'event_start', name: 'Mining Event', minutes: 30 }));
  check('event_start ping', evMsg.ping === true && evMsg.target === 'eventsChannelId');
  check('event_end ping', buildEventMessage(sanitizePayload({ type: 'event_end', name: 'Mining Event' })).ping === true);
  const bossDefeatMsg = buildEventMessage(sanitizePayload({ type: 'boss_defeat', boss: 'Obsidian King', killer: 'Steve' }));
  check('boss_defeat goes to bosses channel with ping', bossDefeatMsg.ping === true && bossDefeatMsg.target === 'bossChannelId');
  check('parse player count (colored)', parsePlayerCount('§6There are §c3§6 out of maximum §c20§6 players online.') === 3);
  check('secret compare', secretMatches('test-secret', 'test-secret') && !secretMatches('bad', 'test-secret') && !secretMatches('', 'test-secret'));

  // ---- HTTP endpoint + dispatch
  const client = makeClient();
  const rconCalls = [];
  let rconOnline = true;
  const bridge = createMcBridge({
    client, settings: SETTINGS, log: { info() {}, warn() {}, error() {} },
    sendRcon: async (cmd) => { rconCalls.push(cmd); if (!rconOnline) throw new Error('connect ECONNREFUSED'); return 'There are 2 of a max of 20 players online.'; },
    closeRcon: async () => {}
  });
  const server = http.createServer((req, res) => bridge.handleHttp(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const post = async (body, secret) => {
    const res = await fetch(`http://127.0.0.1:${port}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MC-Secret': secret === undefined ? 'test-secret' : secret },
      body: JSON.stringify(body)
    });
    const text = await res.text();
    return { status: res.status, text };
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  check('http bad secret 401', (await post({ type: 'chat', player: 'A', message: 'hi' }, 'wrong')).status === 401);
  check('http invalid json 400', (await post({ type: 'nope' })).status === 400);
  check('http unknown type 400', (await post({ type: 'unknown' })).status === 400);
  check('http chat accepted 202', (await post({ type: 'chat', player: 'Steve', message: 'Hello Discord' })).status === 202);
  await wait(80);
  const chatOut = client.sent['c-chat'][0];
  check('chat posted as embed', chatOut && chatOut.embeds && chatOut.embeds.length === 1 && chatOut.allowedMentions.parse.length === 0, chatOut);
  check('http boss spawn 202', (await post(bossName)).status === 202);
  await wait(80);
  const bossOut = client.sent['c-boss'][0];
  check('boss spawn goes to bosses channel and pings only Events role', bossOut && bossOut.content === '<@&r-events>' && bossOut.allowedMentions.roles.length === 1 && bossOut.allowedMentions.roles[0] === 'r-events' && bossOut.allowedMentions.parse.length === 0 && bossOut.embeds.length === 1 && bossOut.embeds[0].data.title === 'Boss Spawned', bossOut);
  check('boss spawn not posted in events', client.sent['c-events'].length === 0, client.sent['c-events']);
  check('http boss defeat 202', (await post({ type: 'boss_defeat', boss: 'Obsidian King', killer: 'Steve' })).status === 202);
  check('http event start 202', (await post({ type: 'event_start', name: 'Mining Event', minutes: 30 })).status === 202);
  check('http event end 202', (await post({ type: 'event_end', name: 'Mining Event' })).status === 202);
  await wait(80);
  const TITLES = { boss_defeat: 'Boss Defeated', event_start: 'Server Event Started', event_end: 'Server Event Ended' };
  for (const key of ['boss_defeat', 'event_start', 'event_end']) {
    const channelKey = key === 'boss_defeat' ? 'c-boss' : 'c-events';
    const out = client.sent[channelKey].find((m) => m.embeds[0].data.title === TITLES[key]);
    check(`${key} goes to ${channelKey} and pings only Events role`, out && out.content === '<@&r-events>' && out.allowedMentions.roles.length === 1 && out.allowedMentions.roles[0] === 'r-events' && out.allowedMentions.parse.length === 0 && out.embeds.length === 1, out);
  }
  check('events channel has only big events', client.sent['c-events'].length === 2 && client.sent['c-events'].every((m) => ['Server Event Started', 'Server Event Ended'].includes(m.embeds[0].data.title)), client.sent['c-events'].map((m) => m.embeds[0].data.title));
  check('bosses channel has spawn and defeat', client.sent['c-boss'].length === 2 && client.sent['c-boss'].some((m) => m.embeds[0].data.title === 'Boss Spawned') && client.sent['c-boss'].some((m) => m.embeds[0].data.title === 'Boss Defeated'), client.sent['c-boss'].map((m) => m.embeds[0].data.title));
  check('http punish 202', (await post(punish)).status === 202);
  await wait(80);
  check('punish posted as embed', client.sent['c-punish'].length === 1 && client.sent['c-punish'][0].embeds.length === 1);
  check('http console 202', (await post({ type: 'console', lines: ['[12:00] INFO test'] })).status === 202);
  await wait(80);
  check('console posted as embed', client.sent['c-console'].length === 1 && client.sent['c-console'][0].embeds[0].data.description.includes('INFO test'));

  // ---- server status transitions
  await bridge.processEvent({ type: 'server_start', version: 'Paper 1.21.11' });
  check('server_start posts online embed', client.sent['c-status'].length === 1 && client.sent['c-status'][0].embeds[0].data.title === 'Server Online' && client.sent['c-status'][0].embeds[0].data.color === COLORS.GREEN);
  await bridge.processEvent({ type: 'server_start', version: 'Paper 1.21.11' });
  check('duplicate server_start ignored', client.sent['c-status'].length === 1);
  await bridge.processEvent({ type: 'server_stop' });
  check('server_stop posts offline embed', client.sent['c-status'].length === 2 && client.sent['c-status'][1].embeds[0].data.title === 'Server Offline' && client.sent['c-status'][1].embeds[0].data.color === COLORS.RED);
  await bridge.processEvent({ type: 'server_stop' });
  check('duplicate server_stop ignored', client.sent['c-status'].length === 2);
  const st1 = await bridge.pollStatus(false);
  check('poll back online posts online embed', st1 && st1.online === true && client.sent['c-status'].length === 3 && client.sent['c-status'][2].embeds[0].data.title === 'Server Online');
  rconOnline = false;
  await bridge.pollStatus(false);
  check('one failed poll does not alert', client.sent['c-status'].length === 3);
  await bridge.pollStatus(false);
  check('two failed polls post offline embed', client.sent['c-status'].length === 4 && client.sent['c-status'][3].embeds[0].data.title === 'Server Offline');
  rconOnline = true;
  await bridge.pollStatus(false);
  check('poll recovery posts online embed', client.sent['c-status'].length === 5 && client.sent['c-status'][4].embeds[0].data.title === 'Server Online');

  // ---- console command from Discord
  function fakeMessage(roleIds, content) {
    const out = { replies: [] };
    const msg = {
      out,
      author: { id: 'u1', bot: false, username: 'tester', tag: 'tester#1' },
      inGuild: true, guild: { id: 'g1', ownerId: 'owner1' }, channelId: 'c-console',
      webhookId: null,
      member: { roles: { cache: { has: (id) => roleIds.includes(id) } } },
      content,
      reply: async (o) => { out.replies.push(o); return { id: 'r' }; }
    };
    return msg;
  }
  rconCalls.length = 0;
  const allowedMsg = fakeMessage(['r-admin'], 'say Hello from Discord');
  await bridge.handleMessage(allowedMsg);
  check('console runs RCON command', rconCalls[0] === 'say Hello from Discord' && allowedMsg.out.replies.length === 1, rconCalls);
  check('console result is gold embed', allowedMsg.out.replies[0].embeds[0].data.color === COLORS.GOLD && allowedMsg.out.replies[0].embeds[0].data.title === 'Console Command' && allowedMsg.out.replies[0].embeds[0].data.description.includes('players online'));
  const slashMsg = fakeMessage(['owner1'], '/list');
  slashMsg.author.id = 'owner1';
  await new Promise((r) => setTimeout(r, 1100));
  await bridge.handleMessage(slashMsg);
  check('console strips leading slash', rconCalls[rconCalls.length - 1] === 'list', rconCalls);
  const deniedMsg = fakeMessage(['r-other'], 'list');
  await bridge.handleMessage(deniedMsg);
  check('console denies non-admin role', deniedMsg.out.replies.length === 1 && deniedMsg.out.replies[0].embeds[0].data.title === 'Console Access');
  check('console ignores other channels', (await bridge.handleMessage(Object.assign(fakeMessage(['r-admin'], 'list'), { channelId: 'c-other' }))) === false);
  check('console ignores bots', (await bridge.handleMessage(Object.assign(fakeMessage(['r-admin'], 'list'), { author: { id: 'b', bot: true } }))) === false);

  // ---- chat from Discord -> Minecraft chat (tellraw over RCON)
  let chatSeq = 0;
  function fakeChatMessage(content, extra) {
    return Object.assign({
      author: { id: 'u2-' + (++chatSeq), bot: false, username: 'tester', globalName: 'Tester', tag: 'tester#2' },
      inGuild: true, guild: { id: 'g1', ownerId: 'owner1' }, channelId: 'c-chat',
      webhookId: null, system: false,
      member: { nickname: 'Tester', displayName: 'Tester', roles: { cache: { has: () => true } } },
      mentions: { users: { get: () => null }, channels: { get: () => null }, roles: { get: () => null } },
      content,
      reply: async () => ({ id: 'r' })
    }, extra || {});
  }
  function tellrawParts(command) {
    if (typeof command !== 'string' || !command.startsWith('tellraw @a ')) return null;
    try { return JSON.parse(command.slice('tellraw @a '.length)); } catch (_) { return null; }
  }
  rconCalls.length = 0;
  check('chat relay handled', (await bridge.handleMessage(fakeChatMessage('Hello Minecraft'))) === true);
  const relayParts = tellrawParts(rconCalls[rconCalls.length - 1]);
  check('chat relay runs one tellraw @a', rconCalls.length === 1 && Array.isArray(relayParts) && relayParts.length === 4, rconCalls);
  check('chat relay shows [Discord] name and text', relayParts && relayParts[0].text === '[Discord] ' && relayParts[0].color === 'aqua' && relayParts[1].text === 'Tester' && relayParts[2].text === ' » ' && relayParts[3].text === 'Hello Minecraft' && relayParts[3].color === 'white', relayParts);
  await bridge.handleMessage(fakeChatMessage('Hi <@123> in <#456> with <@&789> <:party:111>', {
    mentions: {
      users: { get: (id) => (id === '123' ? { username: 'mate', globalName: 'Mate' } : null) },
      channels: { get: (id) => (id === '456' ? { name: 'general' } : null) },
      roles: { get: (id) => (id === '789' ? { name: 'Events' } : null) }
    }
  }));
  check('chat relay cleans mentions and emoji', (tellrawParts(rconCalls[rconCalls.length - 1]) || [])[3].text === 'Hi @Mate in #general with @Events :party:', rconCalls[rconCalls.length - 1]);
  await bridge.handleMessage(fakeChatMessage('§cRED §kX \nnext line'));
  check('chat relay strips color codes and newlines', (tellrawParts(rconCalls[rconCalls.length - 1]) || [])[3].text === 'RED X next line', rconCalls[rconCalls.length - 1]);
  await bridge.handleMessage(fakeChatMessage('x'.repeat(400)));
  const longParts = tellrawParts(rconCalls[rconCalls.length - 1]);
  check('chat relay cuts long text', longParts && longParts[3].text.length === 240, longParts && longParts[3].text.length);
  const firstChat = fakeChatMessage('first quick line');
  const secondChat = fakeChatMessage('second quick line', { author: firstChat.author });
  rconCalls.length = 0;
  await bridge.handleMessage(firstChat);
  await bridge.handleMessage(secondChat);
  check('chat relay allows one line per second per user', rconCalls.length === 1 && (tellrawParts(rconCalls[0]) || [])[3].text === 'first quick line', rconCalls);
  rconCalls.length = 0;
  check('chat relay ignores empty text', (await bridge.handleMessage(fakeChatMessage('   '))) === true && rconCalls.length === 0);
  check('chat relay ignores bots', (await bridge.handleMessage(fakeChatMessage('bot text', { author: { id: 'b', bot: true, username: 'bot' } }))) === false && rconCalls.length === 0);
  check('chat relay ignores webhooks', (await bridge.handleMessage(fakeChatMessage('hook text', { webhookId: 'wh1' }))) === false && rconCalls.length === 0);
  check('chat relay ignores system messages', (await bridge.handleMessage(fakeChatMessage('pinned', { system: true }))) === false && rconCalls.length === 0);
  rconOnline = false;
  check('chat relay survives RCON error', (await bridge.handleMessage(fakeChatMessage('no server'))) === true);
  rconOnline = true;

  // ---- Events role button
  const roleState = { has: true, added: 0, removed: 0 };
  const replies = [];
  const fakeInteraction = {
    isButton: () => true, customId: 'events_role_toggle', inGuild: true, guild: {}, userId: 'u1',
    user: { tag: 'tester#1' },
    member: { roles: { cache: { has: () => roleState.has }, add: async () => { roleState.added++; roleState.has = true; }, remove: async () => { roleState.removed++; roleState.has = false; } } },
    deferred: false, replied: false,
    reply: async (o) => { replies.push(o); }, editReply: async (o) => { replies.push(o); }
  };
  await bridge.handleButton(fakeInteraction);
  check('button removes role when present', roleState.removed === 1 && replies[0].flags && replies[0].embeds[0].data.title === 'Events Role Removed', replies[0]);
  await bridge.handleButton(fakeInteraction);
  check('button adds role when missing', roleState.added === 1 && replies[1].embeds[0].data.title === 'Events Role Added');
  check('role added reply mentions events and bosses channels', replies[1].embeds[0].data.description.includes('big event in the events channel') && replies[1].embeds[0].data.description.includes('boss spawn and defeat in the bosses channel'), replies[1].embeds[0].data.description);
  check('button ignores other ids', (await bridge.handleButton({ isButton: () => true, customId: 'other' })) === false);

  await bridge.close();
  await new Promise((resolve) => server.close(resolve));

  console.log(`\nRESULT PASS=${pass} FAIL=${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('TEST ERROR', e); process.exit(1); });
