'use strict';
// Offline checks for /punishment (no Discord/Supabase needed).
const assert = require('assert');
const {
  PAGE_SIZE, parseChannelMessage, fromRow, mergePunishments, buildEmbed, buildComponents, handlePunishmentCommand
} = require('../src/punishments');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra).slice(0, 300)); }
}

function embedMessage(title, fields, timestamp, id) {
  return {
    id: id || 'm-' + timestamp,
    createdTimestamp: Date.parse(timestamp),
    embeds: [{ title, fields: Object.entries(fields).map(([name, value]) => ({ name, value })) }]
  };
}
const kickPost = (player, reason, timestamp, staff) => embedMessage(
  'Punishment · Kick',
  { Player: `**${player}**`, Staff: staff || 'Server console', Reason: reason },
  timestamp
);
const warnPost = (player, reason, staff, timestamp) => embedMessage(
  'Punishment · Warning',
  { Player: `**${player}**`, Staff: staff, Reason: reason },
  timestamp
);
const mutePost = (player, id, reason, staff, timestamp) => embedMessage(
  'Punishment · Mute',
  { Player: `**${player}**`, Staff: staff, Duration: '10 minutes', Case: '#' + id, Reason: reason },
  timestamp
);
const liftPost = (kind, player, id, timestamp) => embedMessage(
  `Punishment Lifted · ${kind}`,
  { Player: `**${player}**`, 'Lifted by': 'Admin', Case: id ? '#' + id : '—', Reason: 'Appeal accepted' },
  timestamp
);

function fakeDb(rows) {
  const builder = {
    select() { return builder; },
    ilike() { return builder; },
    order() { return builder; },
    limit() { return builder; },
    then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject); }
  };
  return { from(table) { assert.strictEqual(table, 'punishments'); return builder; } };
}

function fakeChannel(messages, canView) {
  const pages = [messages];
  return {
    permissionsFor: () => ({ has: () => Boolean(canView) }),
    messages: {
      fetch: async ({ limit, before }) => {
        const idx = before ? pages.findIndex((p) => p.some((m) => m.id === before)) + 1 : 0;
        const batch = pages[idx] || [];
        return new Map(batch.slice(0, limit).map((m) => [m.id, m]));
      }
    }
  };
}

function fakeCollector() {
  const handlers = {};
  const collector = {
    on(event, fn) { handlers[event] = fn; return collector; },
    async emit(event, arg) { if (handlers[event]) await handlers[event](arg); }
  };
  return collector;
}

async function main() {
  // ---- parseChannelMessage
  const parsedKick = parseChannelMessage(kickPost('Steve', 'Griefing spawn', '2026-12-29T22:05:47Z'));
  check('parse kick embed', parsedKick && parsedKick.action === 'issued' && parsedKick.kind === 'kick' && parsedKick.player === 'Steve' && parsedKick.staff === 'Server console' && parsedKick.reason === 'Griefing spawn', parsedKick);
  const parsedLift = parseChannelMessage(liftPost('Ban', 'Steve', 'abc123', '2026-12-29T23:00:00Z'));
  check('parse lift embed', parsedLift && parsedLift.action === 'lift' && parsedLift.kind === 'ban' && parsedLift.caseId === 'abc123' && parsedLift.staff === 'Admin', parsedLift);
  check('ignore other embeds', parseChannelMessage({ createdTimestamp: 1, embeds: [{ title: 'Server Online', fields: [] }] }) === null);
  check('ignore no embed', parseChannelMessage({ createdTimestamp: 1, embeds: [] }) === null);

  // ---- merge
  const rows = [{
    id: 'abc123', player_name: 'Steve', type: 'mute', reason: 'Spam in chat', issued_by_name: 'OblivionKingX',
    duration_minutes: 10, permanent: false, status: 'active', lifted_at: null, created_at: '2026-12-27T19:49:13Z', expires_at: '2099-01-01T00:00:00Z',
    data: { proofs: ['https://imgur.com/proof.png'] }
  }];
  const messages = [
    kickPost('Steve', 'Timed out', '2026-12-29T22:05:47Z'),
    kickPost('Steve', 'Rude to staff', '2026-12-29T21:00:00Z', 'ModA'),
    kickPost('Steve', 'Spam', '2026-12-29T20:00:00Z', 'ModA'),
    kickPost('Steve', 'Advertising', '2026-12-29T19:00:00Z', 'ModC'),
    warnPost('Steve', 'Rule 3', 'ModB', '2026-12-28T12:00:00Z'),
    mutePost('Steve', 'abc123', 'Spam in chat', 'OblivionKingX (website)', '2026-12-27T19:49:15Z'),
    liftPost('Mute', 'Steve', 'abc123', '2026-12-27T20:10:00Z'),
    kickPost('Alex', 'Other player kick', '2026-12-29T22:30:00Z')
  ];
  const merged = mergePunishments(rows, messages, { playerName: 'steve', now: Date.parse('2026-12-30T00:00:00Z') });
  check('merge keeps one mute for row + channel post', merged.filter((e) => e.kind === 'mute').length === 1, merged);
  const mute = merged.find((e) => e.kind === 'mute');
  check('merge mute uses row staff/reason and channel duration', mute && mute.staff === 'OblivionKingX' && mute.reason === 'Spam in chat' && mute.duration === '10 minutes' && mute.caseId === 'abc123', mute);
  check('merge mute keeps the proof link from the row', mute && mute.proofs.length === 1 && mute.proofs[0] === 'https://imgur.com/proof.png', mute && mute.proofs);
  check('merge keeps every kick and warning', merged.filter((e) => e.kind === 'kick').length === 4 && merged.filter((e) => e.kind === 'warn').length === 1, merged);
  check('merge excludes other players', merged.every((e) => e.player.toLowerCase() === 'steve'), merged);
  check('merge sorts newest first', merged[0].kind === 'kick' && merged[0].reason === 'Timed out' && merged[merged.length - 1].kind === 'mute', merged.map((e) => e.reason));
  check('row status active', mute && mute.status === 'Active', mute);
  check('warning staff recorded', merged.find((e) => e.kind === 'warn').staff === 'ModB');

  const liftedRows = [Object.assign({}, rows[0], { status: 'lifted', lifted_at: '2026-12-27T20:10:00Z' })];
  const lifted = mergePunishments(liftedRows, messages, { playerName: 'Steve', now: Date.parse('2026-12-30T00:00:00Z') });
  check('row lifted status', lifted.find((e) => e.kind === 'mute').status === 'Lifted');
  const channelOnlyLift = mergePunishments([], messages, { playerName: 'Steve', now: Date.parse('2026-12-30T00:00:00Z') });
  check('lift post marks channel-only mute lifted', channelOnlyLift.find((e) => e.kind === 'mute').status === 'Lifted');
  const expired = fromRow(Object.assign({}, rows[0], { expires_at: '2026-12-27T20:00:00Z' }), Date.parse('2026-12-30T00:00:00Z'));
  check('expired row status', expired.status === 'Expired', expired);
  const perm = fromRow(Object.assign({}, rows[0], { permanent: true, duration_minutes: null, expires_at: null }), 0);
  check('permanent duration', perm.duration === 'Permanent' && perm.status === 'Active', perm);
  const banRow = fromRow(Object.assign({}, rows[0], { type: 'ban', permanent: true, duration_minutes: null }), 0);
  check('ban row kind', banRow.kind === 'ban' && banRow.status === 'Active', banRow);

  // ---- pages + buttons
  const many = [];
  for (let i = 0; i < 12; i++) many.push({ kind: i % 4 === 3 ? 'warn' : 'kick', player: 'Steve', reason: 'Reason ' + i, staff: 'Mod', duration: '', caseId: '', status: '', at: Date.parse('2026-12-29T00:00:00Z') + i * 1000 });
  const page0 = buildEmbed('Steve', many, 0, PAGE_SIZE);
  const page2 = buildEmbed('Steve', many, 2, PAGE_SIZE);
  const pageClamp = buildEmbed('Steve', many, 99, PAGE_SIZE);
  check('page 1 has 5 entries, 3 pages', page0.embed.data.fields.length === 5 && page0.totalPages === 3 && page0.page === 0, { fields: page0.embed.data.fields.length, totalPages: page0.totalPages });
  check('last page has 2 entries', page2.embed.data.fields.length === 2 && page2.page === 2, page2.embed.data.fields.length);
  check('page number clamps to last page', pageClamp.page === 2);
  check('title and player head thumbnail', page0.embed.data.title === 'Punishment History · Steve' && page0.embed.data.thumbnail.url === 'https://mc-heads.net/avatar/Steve/128', page0.embed.data);
  check('summary line has counts and range', page0.embed.data.description.includes('**12** punishments') && page0.embed.data.description.includes('**0** active') && page0.embed.data.description.includes('Showing **1–5** of **12**') && page0.embed.data.description.includes('**Kicks:** 9') && page0.embed.data.description.includes('**Warnings:** 3'), page0.embed.data.description);
  check('field name has number, kind and UTC date', page0.embed.data.fields[0].name === '1. Kick · 29 Dec 2026, 00:00 UTC', page0.embed.data.fields[0].name);
  check('multi-page footer shows page', page0.embed.data.footer.text === 'Page 1 of 3 · ObsidianNetwork · obsidiannetwork.sryze.cc', page0.embed.data.footer);
  const onePageEmbed = buildEmbed('Steve', many.slice(0, 1), 0, PAGE_SIZE);
  check('single-page footer has no page prefix', onePageEmbed.embed.data.footer.text === 'ObsidianNetwork · obsidiannetwork.sryze.cc', onePageEmbed.embed.data.footer);
  const detailEntry = mergePunishments(rows, messages, { playerName: 'Steve', now: Date.parse('2026-12-30T00:00:00Z') }).find((e) => e.kind === 'mute');
  const detailEmbed = buildEmbed('Steve', [detailEntry], 0, PAGE_SIZE).embed.data;
  const detailValue = detailEmbed.fields[0].value;
  check('ban/mute field shows duration, active status with expiry and code-style case', detailValue.includes('**Duration:** 10 minutes') && detailValue.includes('**Status:** Active · ends <t:') && detailValue.includes('**Case:** `#abc123`'), detailValue);
  check('ban/mute field shows clickable proof', detailValue.includes('**Proof:** [View proof](https://imgur.com/proof.png)'), detailValue);
  const expiredDetail = buildEmbed('Steve', [expired], 0, PAGE_SIZE).embed.data.fields[0].value;
  check('expired field shows ended time', expiredDetail.includes('**Status:** Expired · ended <t:'), expiredDetail);
  const comps = buildComponents('tok', 0, 3);
  const buttons = comps[0].toJSON().components;
  check('3 page buttons in one row', comps.length === 1 && buttons.length === 3, buttons);
  check('left button is Previous, disabled on first page', buttons[0].label === 'Previous' && buttons[0].disabled === true && buttons[0].custom_id === 'punish:tok:prev' && buttons[0].style === 2, buttons[0]);
  check('middle button shows page number and is disabled', buttons[1].label === 'Page 1 of 3' && buttons[1].disabled === true && buttons[1].style === 2, buttons[1]);
  check('right button is Next, enabled, primary', buttons[2].label === 'Next' && !buttons[2].disabled && buttons[2].custom_id === 'punish:tok:next' && buttons[2].style === 1, buttons[2]);
  const compsLast = buildComponents('tok', 2, 3)[0].toJSON().components;
  check('Next disabled on last page, Previous enabled', compsLast[2].disabled === true && compsLast[0].disabled === false && compsLast[1].label === 'Page 3 of 3', compsLast);
  check('no buttons for one page', buildComponents('tok', 0, 1).length === 0);
  const solo = buildEmbed('Steve', many.slice(0, 5), 0, PAGE_SIZE);
  check('5 entries fit on one page', solo.totalPages === 1 && buildComponents('tok', 0, solo.totalPages).length === 0);
  const empty = buildEmbed('Nobody', [], 0, PAGE_SIZE);
  check('empty embed has title and no punishments text', empty.embed.data.title === 'Punishment History · Nobody' && empty.embed.data.description.includes('No punishments found') && empty.embed.data.fields === undefined && empty.embed.data.color === 0xed4245, empty.embed.data);

  // ---- handler
  const makeInteraction = (player, opts) => {
    const out = { replies: [], edits: [], deleted: 0, deferred: false, replied: false, options: { getString: () => player } };
    const o = Object.assign({
      inGuild: true, guild: { ownerId: 'owner1' }, user: { id: 'u1', tag: 'staff#1' }, userId: 'u1',
      member: { id: 'u1' },
      reply: async (p) => { out.replies.push(p); out.replied = true; },
      deferReply: async (p) => { out.deferred = true; out.deferOpts = p; },
      editReply: async (p) => { out.edits.push(p); return out.replyMessage; },
      deleteReply: async () => { out.deleted++; },
      options: out.options
    }, opts || {});
    return Object.assign(out, o);
  };
  const logger = { log() {}, warn() {}, error() {} };

  const replyCollector = fakeCollector();
  const replyMessage = { createMessageComponentCollector: () => replyCollector };
  const channel = fakeChannel(messages, true);
  const client = { channels: { fetch: async () => channel } };
  const interaction = makeInteraction('Steve');
  interaction.replyMessage = replyMessage;
  await handlePunishmentCommand(interaction, { client, settings: { punishChannelId: 'c-punish' }, db: fakeDb(rows), log: logger });
  check('handler defers a public reply', interaction.deferred === true && interaction.deferOpts === undefined, interaction.deferOpts);
  check('handler sends one embed page and buttons', interaction.edits.length === 1 && interaction.edits[0].embeds.length === 1 && interaction.edits[0].components.length === 1, interaction.edits[0]);
  const firstEmbed = interaction.edits[0].embeds[0].data;
  check('handler first page has 5 fields and page footer', firstEmbed.fields.length === 5 && firstEmbed.footer.text.startsWith('Page 1 of 2 · '), firstEmbed.footer);

  const nextBtn = { user: { id: 'u1' }, customId: interaction.edits[0].components[0].toJSON().components[2].custom_id, updates: [], update: async (p) => { nextBtn.updates.push(p); } };
  const prevId = interaction.edits[0].components[0].toJSON().components[0].custom_id;
  const pageId = interaction.edits[0].components[0].toJSON().components[1].custom_id;
  const nextId = interaction.edits[0].components[0].toJSON().components[2].custom_id;
  await replyCollector.emit('collect', nextBtn);
  check('Next click shows page 2', nextBtn.updates.length === 1 && nextBtn.updates[0].embeds[0].data.fields.length === 1 && nextBtn.updates[0].embeds[0].data.description.includes('Showing **6–6** of **6**'), nextBtn.updates[0] && nextBtn.updates[0].embeds[0].data.description);
  const page2Embed = nextBtn.updates[0].embeds[0].data;
  check('page 2 footer and buttons update', page2Embed.footer.text.startsWith('Page 2 of 2 · ') && nextBtn.updates[0].components[0].toJSON().components[1].label === 'Page 2 of 2', page2Embed.footer);
  const lastFieldValue = page2Embed.fields[0].value;
  check('handler mute field has status, case and proof', /\*\*Status:\*\* Active · ends <t:/.test(lastFieldValue) && lastFieldValue.includes('**Case:** `#abc123`') && lastFieldValue.includes('[View proof](https://imgur.com/proof.png)'), lastFieldValue);
  const prevBtn = { user: { id: 'u1' }, customId: prevId, update: async (p) => { prevBtn.payload = p; } };
  await replyCollector.emit('collect', prevBtn);
  check('Previous click returns to page 1', prevBtn.payload && prevBtn.payload.embeds[0].data.fields.length === 5, prevBtn.payload && prevBtn.payload.embeds[0].data.fields.length);
  const pageBtn = { user: { id: 'u1' }, customId: pageId, update: async () => { throw new Error('disabled button should not update'); } };
  await replyCollector.emit('collect', pageBtn);
  check('middle page button does nothing', true);
  const otherUser = { user: { id: 'u2' }, customId: nextId, reply: async (p) => { otherUser.notice = p; }, update: async () => { throw new Error('other user should not change the page'); } };
  await replyCollector.emit('collect', otherUser);
  check('other user click only gets an ephemeral notice', otherUser.notice && otherUser.notice.flags === 64 && otherUser.notice.content.includes('Only the staff member'), otherUser.notice);
  check('collector end deletes the public message', interaction.deleted === 0, interaction.deleted);
  await replyCollector.emit('end');
  check('collector end deletes the reply', interaction.deleted === 1, interaction.deleted);

  // canonical player name from the records
  const canonical = makeInteraction('steve');
  canonical.replyMessage = { createMessageComponentCollector: () => fakeCollector() };
  await handlePunishmentCommand(canonical, { client: { channels: { fetch: async () => fakeChannel(messages, true) } }, settings: { punishChannelId: 'c' }, db: fakeDb(rows), log: logger });
  check('handler shows the stored player name casing', canonical.edits[0].embeds[0].data.title === 'Punishment History · Steve', canonical.edits[0].embeds[0].data.title);

  // one page -> no collector
  const onePage = makeInteraction('Alex');
  onePage.replyMessage = { createMessageComponentCollector: () => { throw new Error('no collector for one page'); } };
  const channelAlex = fakeChannel([kickPost('Alex', 'One kick', '2026-12-29T22:30:00Z')], true);
  await handlePunishmentCommand(onePage, { client: { channels: { fetch: async () => channelAlex } }, settings: { punishChannelId: 'c' }, db: fakeDb([]), log: logger });
  check('single result has no buttons and no collector', onePage.edits.length === 1 && onePage.edits[0].components.length === 0, onePage.edits[0]);

  // single-page reply is deleted after the time limit
  const timed = makeInteraction('Alex');
  const channelTimed = fakeChannel([kickPost('Alex', 'One kick', '2026-12-29T22:30:00Z')], true);
  await handlePunishmentCommand(timed, { client: { channels: { fetch: async () => channelTimed } }, settings: { punishChannelId: 'c' }, db: fakeDb([]), log: logger, deleteAfterMs: 20 });
  check('single-page reply is still there at first', timed.deleted === 0, timed.deleted);
  await new Promise((resolve) => setTimeout(resolve, 80));
  check('single-page reply is deleted after the time limit', timed.deleted === 1, timed.deleted);

  // no results
  const none = makeInteraction('NoSuchPlayer');
  const channelNone = fakeChannel([], true);
  await handlePunishmentCommand(none, { client: { channels: { fetch: async () => channelNone } }, settings: { punishChannelId: 'c' }, db: fakeDb([]), log: logger });
  check('empty result shows no punishments embed', none.edits[0].embeds[0].data.description.includes('No punishments found for **NoSuchPlayer**') && none.edits[0].components.length === 0, none.edits[0]);

  // staff gate
  const nonStaff = makeInteraction('Steve');
  await handlePunishmentCommand(nonStaff, { client: { channels: { fetch: async () => fakeChannel(messages, false) } }, settings: { punishChannelId: 'c' }, db: fakeDb(rows), log: logger });
  check('non-staff is denied ephemerally', nonStaff.replies.length === 1 && nonStaff.replies[0].flags === 64 && nonStaff.replies[0].embeds[0].data.description.includes('Only staff') && nonStaff.deferred === false, nonStaff.replies[0]);
  const owner = makeInteraction('Steve', { user: { id: 'owner1', tag: 'owner#1' }, member: { id: 'owner1' } });
  owner.replyMessage = { createMessageComponentCollector: () => fakeCollector() };
  await handlePunishmentCommand(owner, { client: { channels: { fetch: async () => fakeChannel(messages, false) } }, settings: { punishChannelId: 'c' }, db: fakeDb(rows), log: logger });
  check('guild owner is allowed even without channel perms', owner.edits.length === 1 && owner.replies.length === 0, owner);

  // bad name
  const bad = makeInteraction('bad name!');
  await handlePunishmentCommand(bad, { client: { channels: { fetch: async () => channel } }, settings: { punishChannelId: 'c' }, db: fakeDb(rows), log: logger });
  check('invalid username is rejected', bad.replies.length === 1 && bad.replies[0].embeds[0].data.description.includes('Minecraft username'), bad.replies[0]);

  // channel unavailable
  const noChannel = makeInteraction('Steve');
  await handlePunishmentCommand(noChannel, { client: { channels: { fetch: async () => null } }, settings: { punishChannelId: 'c' }, db: fakeDb(rows), log: logger });
  check('missing punish channel shows error', noChannel.replies.length === 1 && noChannel.replies[0].embeds[0].data.description.includes('punishment log channel'), noChannel.replies[0]);

  console.log(`\nRESULT PASS=${pass} FAIL=${fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error('TEST ERROR', e); process.exit(1); });
