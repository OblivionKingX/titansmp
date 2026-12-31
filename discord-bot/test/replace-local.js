'use strict';
// Offline checks for the modules that replace the other Discord bots
// (roles + prefix commands, tickets, suggestions, logging, leveling, backups).
// No Discord connection and no Supabase connection are used.
const assert = require('assert');
const { ChannelType, Events, OverwriteType, PermissionOverwrites } = require('discord.js');
const roles = require('../src/roles');
const tickets = require('../src/tickets');
const suggestions = require('../src/suggestions');
const levels = require('../src/levels');
const logging = require('../src/logging');
const backup = require('../src/backup');
const welcomeGuard = require('../src/welcome-guard');
const memberRole = require('../src/member-role');
const { memberHasStaffRole, COLORS } = require('../src/brand');

let pass = 0;
let fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : JSON.stringify(extra, (k, v) => (typeof v === 'bigint' ? v.toString() + 'n' : v)).slice(0, 400)); }
}

const quiet = { log() {}, warn() {}, error() {} };

// ---- Fake Supabase documents table -----------------------------------------
function makeDb() {
  const rows = new Map();
  return {
    rows,
    from(table) {
      assert.strictEqual(table, 'documents');
      const state = { op: 'select' };
      const api = {
        select() { state.op = 'select'; return api; },
        eq(col, val) { state.eq = [col, val]; return api; },
        like(col, pattern) { state.likePrefix = String(pattern).replace(/%$/, ''); return api; },
        maybeSingle: async () => {
          const key = state.eq ? state.eq[1] : null;
          const row = rows.get(key);
          return { data: row ? { value: row.value } : null, error: null };
        },
        upsert: async (row) => { rows.set(row.path, row); return { error: null }; },
        delete() { state.op = 'delete'; return api; },
        in(col, list) { state.inList = list; return api; },
        then(resolve) {
          if (state.op === 'select' && state.likePrefix !== undefined) {
            const data = [...rows.values()]
              .filter((r) => String(r.path).startsWith(state.likePrefix))
              .map((r) => ({ path: r.path, value: r.value }));
            resolve({ data, error: null });
          } else if (state.op === 'delete' && state.inList) {
            for (const p of state.inList) rows.delete(p);
            resolve({ error: null });
          } else {
            resolve({ data: [], error: null });
          }
        }
      };
      return api;
    }
  };
}

function embedJson(embed) {
  return embed && typeof embed.toJSON === 'function' ? embed.toJSON() : embed;
}
function fieldValue(embed, name) {
  const json = embedJson(embed);
  const f = (json.fields || []).find((x) => x.name === name);
  return f ? f.value : undefined;
}

// ===========================================================================
async function testRoles() {
  const panels = roles.buildRolePanels({});
  check('roles: two panels', panels.length === 2);
  const p0 = panels[0].components[0].toJSON().components;
  check('roles: platform panel text', panels[0].content.includes('Which version do you play?'));
  check('roles: platform buttons Java + Bedrock', p0.length === 2 && p0[0].custom_id === 'role:java' && p0[0].label === 'Java' && p0[1].custom_id === 'role:bedrock' && p0[1].label === 'Bedrock', p0);
  check('roles: button emojis', p0[0].emoji && p0[0].emoji.name === '☕' && p0[1].emoji.name === '🪨', p0);
  const p1 = panels[1].components[0].toJSON().components;
  check('roles: ping panel text', panels[1].content.includes('Pick your ping roles'));
  check('roles: ping buttons', p1.map((b) => b.custom_id).join(',') === 'role:announcements,role:giveaways,role:updates', p1.map((b) => b.custom_id));
  check('roles: ping labels', p1.map((b) => b.label).join(',') === 'Announcements,Giveaways,Updates');

  // Role button toggle
  const added = [];
  const removed = [];
  const has = new Set();
  const member = {
    id: 'u1',
    roles: {
      cache: { has: (id) => has.has(id) },
      add: async (id) => { has.add(id); added.push(id); },
      remove: async (id) => { has.delete(id); removed.push(id); }
    }
  };
  const makeInteraction = (customId) => ({
    customId,
    inGuild: true,
    member,
    user: { id: 'u1', tag: 'User#0001' },
    deferred: false,
    replied: false,
    replies: [],
    isButton: () => true,
    async reply(opts) { this.replies.push(opts); this.replied = true; },
    async editReply(opts) { this.replies.push(opts); }
  });
  const settings = { roleButtons: roles.DEFAULT_ROLE_BUTTONS };
  const i1 = makeInteraction('role:java');
  const h1 = await roles.handleRoleButton(i1, { settings, log: quiet });
  check('roles: click adds role', h1 === true && added.length === 1 && added[0] === '1581317784091107441', added);
  check('roles: added reply is ephemeral', i1.replies[0].flags && i1.replies[0].embeds[0].data.title === 'Role Added' && i1.replies[0].embeds[0].data.description.includes('**Java**'), i1.replies[0].embeds[0].data);
  const i2 = makeInteraction('role:java');
  has.add('1581317784091107441');
  await roles.handleRoleButton(i2, { settings, log: quiet });
  check('roles: click removes role', removed.length === 1 && i2.replies[0].embeds[0].data.title === 'Role Removed' && i2.replies[0].embeds[0].data.description.includes('removed'));
  check('roles: other button id is ignored', (await roles.handleRoleButton(makeInteraction('something:else'), { settings, log: quiet })) === false);
  const i3 = makeInteraction('role:bedrock');
  i3.inGuild = false; i3.member = null;
  await roles.handleRoleButton(i3, { settings, log: quiet });
  check('roles: DM click gets a private notice', i3.replies[0].embeds[0].data.description.includes('inside the server'));

  // Prefix commands
  check('prefix: ?ip has Java IP, Bedrock IP, port and status channel', roles.prefixReplyText('ip', {}).description.includes('`play.obsidiannetwork.sryze.cc`') && roles.prefixReplyText('ip', {}).description.includes('`bedrock.obsidiannetwork.sryze.cc`') && roles.prefixReplyText('ip', {}).description.includes('`443`') && roles.prefixReplyText('ip', {}).description.includes('<#1581015591173496842>') && !roles.prefixReplyText('ip', {}).description.includes('is online!'));
  check('prefix: ?rules points to #rules', roles.prefixReplyText('rules', {}).description.includes('<#1581015587851604089>'));
  check('prefix: ?ticket and ?tickets', roles.prefixReplyText('ticket', {}).description.includes('<#1581015613013368933>') && roles.prefixReplyText('tickets', {}).description.includes('Open a Ticket'));
  check('prefix: ?info updated text', roles.prefixReplyText('info', {}).description.includes('<#1581015589458280579>') && roles.prefixReplyText('info', {}).description.includes('status'));
  check('prefix: ?verify and ?help', roles.prefixReplyText('verify', {}).description.includes('<#1587499529090113626>') && roles.prefixReplyText('help', {}).description.includes('`?ip`'));
  check('prefix: unknown command is null', roles.prefixReplyText('nope', {}) === null);

  roles._reset();
  const replies = [];
  const msg = {
    author: { id: 'u2', bot: false },
    guild: { id: 'g1' },
    channelId: 'c1',
    content: '?ip',
    reply: async (opts) => { replies.push(opts); }
  };
  const handled = await roles.handlePrefixCommand(msg, { settings: { guildId: 'g1' }, log: quiet });
  check('prefix: ?ip replies with Server IP embed and both addresses', handled === true && replies.length === 1 && replies[0].embeds[0].data.title === 'Server IP' && replies[0].embeds[0].data.description.includes('play.obsidiannetwork.sryze.cc') && replies[0].embeds[0].data.description.includes('bedrock.obsidiannetwork.sryze.cc') && replies[0].embeds[0].data.description.includes('443'), replies[0] && replies[0].embeds[0].data);
  await roles.handlePrefixCommand(msg, { settings: { guildId: 'g1' }, log: quiet });
  check('prefix: cooldown stops a second reply', replies.length === 1);
  check('prefix: bot messages ignored', (await roles.handlePrefixCommand(Object.assign({}, msg, { author: { id: 'b1', bot: true } }), { settings: { guildId: 'g1' }, log: quiet })) === false);
  check('prefix: unknown word ignored', (await roles.handlePrefixCommand(Object.assign({}, msg, { content: '?what' }), { settings: { guildId: 'g1' }, log: quiet })) === false);
  check('prefix: other guild ignored', (await roles.handlePrefixCommand(Object.assign({}, msg, { guild: { id: 'g2' } }), { settings: { guildId: 'g1' }, log: quiet })) === false);
  roles._reset();
  const ignored = await roles.handlePrefixCommand(Object.assign({}, msg, { channelId: 'c-console' }), { settings: { guildId: 'g1', ignoreChannelIds: ['c-console'] }, log: quiet });
  check('prefix: ignored channel skipped', ignored === false);
  roles._reset();
}

// ===========================================================================
async function testTickets() {
  const panel = tickets.panelPayload();
  const row = panel.components[0].toJSON().components;
  check('tickets: panel embed title', panel.embeds[0].data.title === 'Support Tickets' && panel.embeds[0].data.description.includes('Open a Ticket'));
  check('tickets: panel button', row.length === 1 && row[0].custom_id === 'ticket:open' && row[0].label === 'Open a Ticket' && row[0].style === 1, row);
  const control = tickets.closeControlPayload();
  check('tickets: old ticket control has close button', control.components[0].toJSON().components[0].custom_id === 'ticket:close');

  check('tickets: owner from topic', tickets.ticketOwnerOf({ topic: 'ticketOwner:12345' }, 'bot1') === '12345');
  check('tickets: owner from overwrites', tickets.ticketOwnerOf({ topic: '', permissionOverwrites: { cache: new Map([['bot1', { id: 'bot1', type: 1 }], ['u9', { id: 'u9', type: 1 }], ['r1', { id: 'r1', type: 0 }]]) } }, 'bot1') === 'u9');
  check('tickets: no owner gives null', tickets.ticketOwnerOf({ topic: '', permissionOverwrites: { cache: new Map() } }, 'bot1') === null);
  const settings = {
    guildId: 'g1',
    ticketsCategoryId: 'cat1',
    ticketStaffRoleId: 'staff1',
    ticketLogChannelId: 'log1',
    staffRoleIds: ['staff1'],
    suggestionsChannelId: 'sugg1'
  };
  check('tickets: channel check', tickets.isTicketChannel({ parentId: 'cat1', name: 'ticket-0010' }, settings) === true && tickets.isTicketChannel({ parentId: 'cat1', name: 'general' }, settings) === false && tickets.isTicketChannel({ parentId: 'other', name: 'ticket-0010' }, settings) === false);
  check('tickets: renamed or moved ticket found by topic', tickets.isTicketChannel({ parentId: 'other', name: 'renamed', topic: 'ticketOwner:42' }, settings) === true && tickets.isTicketChannel({ parentId: 'other', name: 'renamed', topic: 'general chat' }, settings) === false);

  const existing = { id: 'old10', name: 'ticket-0010', parentId: 'cat1', topic: 'ticketOwner:1199', permissionOverwrites: { cache: new Map() } };
  const otherCat = { id: 'x1', name: 'general', parentId: 'other', permissionOverwrites: { cache: new Map() } };
  const fakeGuild = {
    id: 'g1',
    name: 'ObsidianNetwork',
    ownerId: 'owner1',
    roles: { everyone: { id: 'g1' } },
    channels: {
      cache: new Map([['old10', existing], ['x1', otherCat]]),
      create: async (opts) => {
        const created = {
          id: 'new11',
          name: opts.name,
          parentId: opts.parent,
          topic: opts.topic,
          sent: [],
          send: async (payload) => { created.sent.push(payload); return { id: 'welcome1' }; }
        };
        fakeGuild.created = Object.assign({}, opts, { channel: created });
        return created;
      }
    }
  };
  check('tickets: next name after ticket-0010', tickets.nextTicketName(fakeGuild, settings) === 'ticket-0011');
  check('tickets: finds open ticket by owner', tickets.findOpenTicket(fakeGuild, '1199', settings, 'bot1') === existing && tickets.findOpenTicket(fakeGuild, '42', settings, 'bot1') === null);

  // Open a new ticket for user 42
  const iOpen = {
    customId: 'ticket:open',
    inGuild: true,
    guild: fakeGuild,
    user: { id: '42', tag: 'Player#0042' },
    member: { id: '42', guild: fakeGuild, roles: { cache: new Map() }, permissions: { has: () => false } },
    deferred: false,
    replied: false,
    replies: [],
    isButton: () => true,
    async deferReply(opts) { this.deferred = true; this.deferOpts = opts; },
    async reply(opts) { this.replies.push(opts); this.replied = true; },
    async editReply(opts) { this.replies.push(opts); }
  };
  await tickets.handleTicketButton(iOpen, { client: { user: { id: 'bot1' } }, settings, log: quiet });
  const created = fakeGuild.created;
  const newChannel = created.channel;
  check('tickets: creates ticket-0011 in category', created && created.name === 'ticket-0011' && created.parent === 'cat1' && created.type === ChannelType.GuildText);
  check('tickets: topic has owner', created.topic === 'ticketOwner:42');
  const ow = created.permissionOverwrites;
  const everyoneOw = ow.find((o) => o.id === 'g1');
  const userOw = ow.find((o) => o.id === '42');
  const staffOw = ow.find((o) => o.id === 'staff1');
  const botOw = ow.find((o) => o.id === 'bot1');
  check('tickets: @everyone cannot view', everyoneOw && everyoneOw.deny.includes(1024n), everyoneOw);
  check('tickets: owner can view and write', userOw && userOw.allow.includes(1024n) && userOw.allow.includes(2048n) && userOw.allow.includes(32768n), userOw);
  check('tickets: staff role can view', staffOw && staffOw.allow.includes(1024n) && staffOw.allow.includes(2048n), staffOw);
  check('tickets: bot can manage', botOw && botOw.allow.includes(1024n) && botOw.allow.includes(16n), botOw);
  check('tickets: overwrites have explicit type', everyoneOw.type === OverwriteType.Role && staffOw.type === OverwriteType.Role && userOw.type === OverwriteType.Member && botOw.type === OverwriteType.Member, { everyoneOw, userOw, staffOw, botOw });
  let rawOverwrites = null;
  try { rawOverwrites = ow.map((o) => PermissionOverwrites.resolve(o, null)); } catch (e) { rawOverwrites = { error: e.message }; }
  const rawOwner = Array.isArray(rawOverwrites) && rawOverwrites.find((o) => o.id === '42');
  check('tickets: discord.js resolves overwrites without a user cache', Array.isArray(rawOverwrites) && rawOverwrites.length === 4 && rawOwner && Number(rawOwner.type) === 1 && (BigInt(rawOwner.allow) & 1024n) === 1024n, rawOverwrites);
  const welcome = newChannel.sent[0];
  check('tickets: welcome message pings owner', welcome.content === '<@42>' && welcome.allowedMentions.users.includes('42'));
  check('tickets: welcome embed + close button', welcome.embeds[0].data.title === 'Support Ticket' && welcome.components[0].toJSON().components[0].custom_id === 'ticket:close');
  check('tickets: open reply is private and links channel', iOpen.deferOpts.flags && iOpen.replies[0].embeds[0].data.title === 'Ticket Opened' && iOpen.replies[0].embeds[0].data.description.includes('<#new11>'));

  // Same user opens again -> already open
  fakeGuild.channels.cache.set('new11', { id: 'new11', name: 'ticket-0011', parentId: 'cat1', topic: 'ticketOwner:42', permissionOverwrites: { cache: new Map() } });
  const iAgain = Object.assign({}, iOpen, { deferred: false, replied: false, replies: [], deferReply: async function () { this.deferred = true; }, reply: async function (o) { this.replies.push(o); this.replied = true; }, editReply: async function (o) { this.replies.push(o); } });
  await tickets.handleTicketButton(iAgain, { client: { user: { id: 'bot1' } }, settings, log: quiet });
  check('tickets: second open blocked', iAgain.replies[0].embeds[0].data.title === 'Ticket Already Open' && iAgain.replies[0].embeds[0].data.description.includes('<#new11>') && iAgain.replies[0].flags);

  // Close as owner
  const m1 = { id: 'm1', author: { id: '42', username: 'Player' }, content: 'Hello <script>alert(1)</script>', createdTimestamp: Date.UTC(2026, 11, 30, 12, 0, 0), embeds: [], attachments: new Map() };
  const m2 = { id: 'm2', author: { id: 'bot1', username: 'ObsidianNetwork', bot: true }, content: '', embeds: [{ title: 'Support Ticket', description: 'Welcome' }], attachments: new Map(), createdTimestamp: Date.UTC(2026, 11, 30, 12, 0, 5) };
  const logChannel = { sent: [], send: async (payload) => { logChannel.sent.push(payload); return { id: 'logmsg' }; } };
  const ticketChannel = {
    id: 'new11',
    name: 'ticket-0011',
    parentId: 'cat1',
    topic: 'ticketOwner:42',
    permissionOverwrites: { cache: new Map() },
    deleted: null,
    messages: { fetch: async () => new Map([['m2', m2], ['m1', m1]]) },
    delete: async (reason) => { ticketChannel.deleted = reason; }
  };
  const fakeClient = {
    user: { id: 'bot1' },
    channels: { cache: new Map([['log1', logChannel]]), fetch: async (id) => (id === 'log1' ? logChannel : null) }
  };
  const makeClose = (userId, staff) => ({
    customId: 'ticket:close',
    inGuild: true,
    guild: fakeGuild,
    channel: ticketChannel,
    user: { id: userId, tag: userId === '42' ? 'Player#0042' : 'Other#0077' },
    member: { id: userId, guild: fakeGuild, roles: { cache: new Map(staff ? [['staff1', {}]] : []) }, permissions: { has: () => false } },
    deferred: false,
    replied: false,
    replies: [],
    isButton: () => true,
    async deferReply(opts) { this.deferred = true; this.deferOpts = opts; },
    async reply(opts) { this.replies.push(opts); this.replied = true; },
    async editReply(opts) { this.replies.push(opts); }
  });
  const iDeny = makeClose('77', false);
  await tickets.handleTicketButton(iDeny, { client: fakeClient, settings, log: quiet });
  check('tickets: other member cannot close', iDeny.replies[0].embeds[0].data.description.includes('Only the ticket owner or staff') && ticketChannel.deleted === null);
  const iClose = makeClose('42', false);
  await tickets.handleTicketButton(iClose, { client: fakeClient, settings, log: quiet });
  check('tickets: close by owner posts log', logChannel.sent.length === 1 && logChannel.sent[0].embeds[0].data.title === 'Ticket Closed');
  check('tickets: log fields', fieldValue(logChannel.sent[0].embeds[0], 'Opened by') === '<@42>' && fieldValue(logChannel.sent[0].embeds[0], 'Closed by') === '<@42>' && fieldValue(logChannel.sent[0].embeds[0], 'Messages') === '2', logChannel.sent[0].embeds[0].data.fields);
  const file = logChannel.sent[0].files[0];
  check('tickets: transcript file attached', file && file.name === 'ticket-0011.html' && Buffer.isBuffer(file.attachment));
  const html = file.attachment.toString('utf8');
  check('tickets: transcript has escaped messages', html.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !html.includes('<script>alert(1)</script>') && html.includes('Welcome') && html.includes('Player'));
  check('tickets: channel deleted after close', typeof ticketChannel.deleted === 'string' && ticketChannel.deleted.includes('Ticket closed'));
  check('tickets: close reply mentions transcript', iClose.replies[iClose.replies.length - 1].embeds[0].data.title === 'Ticket Closed');

  // Close as staff (not owner)
  ticketChannel.deleted = null;
  logChannel.sent.length = 0;
  const iStaff = makeClose('staff9', true);
  await tickets.handleTicketButton(iStaff, { client: fakeClient, settings, log: quiet });
  check('tickets: staff can close', logChannel.sent.length === 1 && typeof ticketChannel.deleted === 'string');
  check('tickets: non-ticket channel rejected', (await (async () => {
    const iBad = makeClose('42', false);
    iBad.channel = { id: 'c2', name: 'general', parentId: 'cat1' };
    await tickets.handleTicketButton(iBad, { client: fakeClient, settings, log: quiet });
    return iBad.replies[0] && iBad.replies[0].embeds[0].data.description === 'This is not a ticket channel.';
  })()) === true);

  // HUGE escaping
  const html2 = tickets.buildTranscriptHtml({ guildName: 'G', channelName: 'ticket-1', ownerId: '1', closedBy: 'a', messages: [{ author: { id: '1', username: '<b>x</b>' }, content: '"><img onerror=1>', createdTimestamp: 1, embeds: [], attachments: [] }] });
  check('tickets: html escapes names and quotes', html2.includes('&lt;b&gt;x&lt;/b&gt;') && html2.includes('&quot;&gt;&lt;img onerror=1&gt;'));
}

// ===========================================================================
async function testSuggestions() {
  const settings = { guildId: 'g1', suggestionsChannelId: 'sugg1', staffRoleIds: ['staff1'] };
  const sent = [];
  const suggChannel = {
    sent,
    send: async (payload) => {
      const msg = { id: 's1', payload, reactions: [], edits: [], react: async (emoji) => { msg.reactions.push(emoji); }, edit: async (p) => { msg.edits.push(p); msg.payload.embeds = p.embeds; } };
      sent.push(msg);
      return msg;
    }
  };
  const fakeClient = { channels: { cache: new Map([['sugg1', suggChannel]]), fetch: async (id) => (id === 'sugg1' ? suggChannel : null) } };
  const makeCommand = (channelId, idea) => ({
    inGuild: true,
    guild: { id: 'g1' },
    channelId,
    user: { id: 'u1', tag: 'User#0001', username: 'user', globalName: 'User' },
    member: { displayName: 'User' },
    deferred: false,
    replied: false,
    replies: [],
    options: { getString: () => idea },
    async deferReply(opts) { this.deferred = true; this.deferOpts = opts; },
    async reply(opts) { this.replies.push(opts); this.replied = true; },
    async editReply(opts) { this.replies.push(opts); }
  });
  suggestions._reset();
  const wrong = makeCommand('general1', 'Add a new boss arena');
  await suggestions.handleSuggestCommand(wrong, { client: fakeClient, settings, log: quiet });
  check('suggest: wrong channel hint', wrong.replies[0].embeds[0].data.description.includes('Use `/suggest` in <#sugg1>') && sent.length === 0);
  const short = makeCommand('sugg1', 'hey');
  await suggestions.handleSuggestCommand(short, { client: fakeClient, settings, log: quiet });
  check('suggest: too short rejected', short.replies[0].embeds[0].data.description.includes('at least 5 characters') && sent.length === 0);
  const ok = makeCommand('sugg1', 'Add a new boss arena in the nether');
  await suggestions.handleSuggestCommand(ok, { client: fakeClient, settings, log: quiet });
  check('suggest: posts message', sent.length === 1 && sent[0].payload.embeds[0].data.title === 'Suggestion' && sent[0].payload.embeds[0].data.description === 'Add a new boss arena in the nether');
  check('suggest: embed author is member', sent[0].payload.embeds[0].data.author.name === 'User');
  const buttons = sent[0].payload.components[0].toJSON().components;
  check('suggest: approve/deny/done buttons', buttons.map((b) => b.custom_id).join(',') === 'suggest:approve,suggest:deny,suggest:done', buttons.map((b) => b.custom_id));
  check('suggest: votes added', sent[0].reactions.join(',') === '👍,👎');
  check('suggest: private confirmation with link', ok.deferOpts.flags && ok.replies[0].embeds[0].data.title === 'Suggestion Posted' && ok.replies[0].components[0].toJSON().components[0].url === 'https://discord.com/channels/g1/sugg1/s1');
  const again = makeCommand('sugg1', 'Another idea right now');
  await suggestions.handleSuggestCommand(again, { client: fakeClient, settings, log: quiet });
  check('suggest: 30 s cooldown', again.replies[0].embeds[0].data.description.includes('one suggestion every 30 seconds') && sent.length === 1);
  suggestions._reset();

  // Staff buttons
  const apiEmbed = sent[0].payload.embeds[0].toJSON();
  const makeButton = (customId, staff) => {
    const message = { id: 's1', embeds: [JSON.parse(JSON.stringify(apiEmbed))], edits: [] };
    message.edit = async (p) => { message.edits.push(p); message.embeds = p.embeds; };
    return {
      customId,
      isButton: () => true,
      member: { id: staff ? 'staff9' : 'u2', guild: { ownerId: 'owner1' }, roles: { cache: new Map(staff ? [['staff1', {}]] : []) }, permissions: { has: () => false } },
      user: { id: staff ? 'staff9' : 'u2', tag: staff ? 'Staff#9' : 'User#2' },
      message,
      replies: [],
      deferred: false,
      replied: false,
      async reply(opts) { this.replies.push(opts); this.replied = true; },
      async editReply(opts) { this.replies.push(opts); }
    };
  };
  const nonStaff = makeButton('suggest:approve', false);
  await suggestions.handleSuggestionButton(nonStaff, { settings, log: quiet });
  check('suggest: non-staff cannot mark', nonStaff.replies[0].embeds[0].data.description === 'Only staff can mark suggestions.' && nonStaff.message.edits.length === 0);
  const approve = makeButton('suggest:approve', true);
  await suggestions.handleSuggestionButton(approve, { settings, log: quiet });
  const edited = embedJson(approve.message.edits[0].embeds[0]);
  check('suggest: approve adds status', fieldValue(approve.message.edits[0].embeds[0], 'Status') === '✅ Approved by <@staff9>' && edited.color === COLORS.GREEN);
  check('suggest: approve reply is private', approve.replies[0].flags && approve.replies[0].embeds[0].data.description.includes('**approved**'));
  const deny = makeButton('suggest:deny', true);
  deny.message.embeds = [edited];
  await suggestions.handleSuggestionButton(deny, { settings, log: quiet });
  const edited2 = embedJson(deny.message.edits[0].embeds[0]);
  const statusFields = (edited2.fields || []).filter((f) => f.name === 'Status');
  check('suggest: deny replaces status', statusFields.length === 1 && statusFields[0].value === '❌ Denied by <@staff9>' && edited2.color === COLORS.RED);
  check('suggest: unknown button ignored', (await suggestions.handleSuggestionButton({ isButton: () => true, customId: 'other:1' }, { settings, log: quiet })) === false);
}

// ===========================================================================
async function testLevels() {
  check('levels: xp curve', levels.xpForLevel(0) === 0 && levels.xpForLevel(1) === 55 && levels.xpForLevel(2) === 120 && levels.xpForLevel(10) === 1000);
  check('levels: level from xp', levels.levelForXp(0) === 0 && levels.levelForXp(54) === 0 && levels.levelForXp(55) === 1 && levels.levelForXp(119) === 1 && levels.levelForXp(120) === 2);
  const p = levels.progressForXp(87);
  check('levels: progress', p.level === 1 && p.cur === 55 && p.next === 120 && p.into === 32 && p.need === 65 && Math.abs(p.pct - 32 / 65) < 1e-9, p);
  const bar = levels.progressBar(0.5);
  check('levels: progress bar', bar.length === 10 && bar === '▰▰▰▰▰▱▱▱▱▱', bar);
  check('levels: path', levels.levelPath('g1', 'u1') === 'discord_levels/g1/u1');

  levels._reset();
  const db = makeDb();
  const r1 = await levels.addXp(db, 'g1', 'u1', 20, 'Alice');
  check('levels: addXp stores row', r1.profile.xp === 20 && r1.profile.messages === 1 && r1.saved === true && db.rows.get('discord_levels/g1/u1').value.xp === 20 && db.rows.get('discord_levels/g1/u1').value.name === 'Alice');
  const r2 = await levels.addXp(db, 'g1', 'u2', 55, 'Bob');
  check('levels: level up detected', r2.before === 0 && r2.after === 1 && r2.leveledUp === true);

  // handleMessage
  const settings = { guildId: 'g1', ticketsCategoryId: 'cat1', consoleChannelId: 'c-console', chatChannelId: 'c-chat' };
  const makeMsg = (content, userId, now, extra = {}) => {
    const sent = [];
    const msg = Object.assign({
      author: { id: userId, username: 'Steve', bot: false },
      member: { displayName: 'Steve' },
      guild: { id: 'g1' },
      channelId: 'c1',
      channel: { id: 'c1', parentId: null, send: async (payload) => { sent.push(payload); return { id: 'm' }; } },
      content,
      replies: [],
      reply: async (o) => { msg.replies.push(o); },
      sent
    }, extra);
    return msg;
  };
  levels._reset();
  const freshDb = makeDb();
  const m1 = makeMsg('hello world', 'u3', 1_000_000);
  const res1 = await levels.handleMessage(m1, { db: freshDb, settings, log: quiet, random: () => 0, now: 1_000_000 });
  check('levels: message gives XP', res1 && res1.xpGained === 15 && res1.xp === 15 && res1.level === 0 && res1.leveledUp === false && res1.saved === true, res1);
  const m2 = makeMsg('hello again', 'u3', 1_030_000);
  const res2 = await levels.handleMessage(m2, { db: freshDb, settings, log: quiet, random: () => 0, now: 1_030_000 });
  check('levels: 60 s cooldown', res2 && res2.skipped === 'cooldown' && freshDb.rows.get('discord_levels/g1/u3').value.xp === 15, res2);
  const m3 = makeMsg('hello third', 'u3', 1_061_000);
  const res3 = await levels.handleMessage(m3, { db: freshDb, settings, log: quiet, random: () => 0, now: 1_061_000 });
  check('levels: XP after cooldown', res3 && res3.xpGained === 15 && res3.xp === 30 && freshDb.rows.get('discord_levels/g1/u3').value.messages === 2 && freshDb.rows.get('discord_levels/g1/u3').value.xp === 30, res3);

  // Third gain reaches 45 XP; the fourth gain reaches 60 XP = level 1 (55 XP needed)
  const sent = [];
  const m4 = makeMsg('ding', 'u3', 1_122_000);
  const res4 = await levels.handleMessage(m4, { db: freshDb, settings, log: quiet, random: () => 0, now: 1_122_000 });
  check('levels: 45 XP is still level 0', res4 && res4.leveledUp === false && res4.level === 0 && res4.xp === 45, res4);
  const m5 = makeMsg('ding again', 'u3', 1_183_000);
  m5.channel.send = async (payload) => { sent.push(payload); return { id: 'lu' }; };
  const res5 = await levels.handleMessage(m5, { db: freshDb, settings, log: quiet, random: () => 0, now: 1_183_000 });
  check('levels: level up at 55 XP', res5 && res5.leveledUp === true && res5.level === 1 && res5.xp === 60, res5);
  check('levels: level-up message sent', sent.length === 1 && sent[0].content === '<@u3>' && sent[0].embeds[0].data.title === 'Steve leveled up!' && sent[0].embeds[0].data.description.includes('level **1**') && sent[0].allowedMentions.users.includes('u3'), sent[0] && sent[0].embeds[0].data);

  // Level-ups go only to the level-up channel, never to the channel where the member wrote
  levels._reset();
  const lvlDb = makeDb();
  await levels.addXp(lvlDb, 'g1', 'u20', 45, 'Alex');
  const lvlSent = [];
  const lvlChannel = { id: 'c-level', send: async (payload) => { lvlSent.push(payload); return { id: 'lu2' }; } };
  const lvlSettings = Object.assign({}, settings, { levelUpChannelId: 'c-level' });
  const mSrc = makeMsg('almost there', 'u20', 6_000_000, {
    client: { channels: { cache: new Map([['c-level', lvlChannel]]), fetch: async () => null } }
  });
  const lvlRes = await levels.handleMessage(mSrc, { db: lvlDb, settings: lvlSettings, log: quiet, random: () => 0, now: 6_000_000 });
  check('levels: level up goes to level-up channel only', lvlRes && lvlRes.leveledUp === true && lvlRes.level === 1 && mSrc.sent.length === 0 && lvlSent.length === 1 && lvlSent[0].embeds[0].data.title === 'Steve leveled up!' && lvlSent[0].allowedMentions.users.includes('u20'), { lvlRes, sourceSent: mSrc.sent.length, targetSent: lvlSent.length });

  // Channel missing from the cache is fetched once
  levels._reset();
  const fetchDb = makeDb();
  await levels.addXp(fetchDb, 'g1', 'u21', 45, 'Sam');
  const fetchSent = [];
  const mFetch = makeMsg('fetch test', 'u21', 6_100_000, {
    client: { channels: { cache: new Map(), fetch: async (id) => (id === 'c-level' ? { id, send: async (p) => { fetchSent.push(p); } } : null) } }
  });
  const fetchRes = await levels.handleMessage(mFetch, { db: fetchDb, settings: lvlSettings, log: quiet, random: () => 0, now: 6_100_000 });
  check('levels: level-up channel fetched when not cached', fetchRes && fetchRes.leveledUp === true && mFetch.sent.length === 0 && fetchSent.length === 1, { fetchRes, sourceSent: mFetch.sent.length, targetSent: fetchSent.length });

  // If the level-up channel is missing, no message goes anywhere else
  levels._reset();
  const missDb = makeDb();
  await levels.addXp(missDb, 'g1', 'u22', 45, 'Jo');
  const warnings = [];
  const missLog = { warn: (m) => warnings.push(String(m)), error: () => {} };
  const mMiss = makeMsg('miss test', 'u22', 6_200_000, {
    client: { channels: { cache: new Map(), fetch: async () => { throw new Error('Unknown Channel'); } } }
  });
  const missRes = await levels.handleMessage(mMiss, { db: missDb, settings: lvlSettings, log: missLog, random: () => 0, now: 6_200_000 });
  check('levels: missing level-up channel sends nowhere', missRes && missRes.leveledUp === true && mMiss.sent.length === 0 && warnings.some((w) => w.includes('level-up')), { missRes, sourceSent: mMiss.sent.length, warnings });

  // max random roll
  levels._reset();
  const maxDb = makeDb();
  const mMax = makeMsg('max roll', 'u7', 2_000_000);
  const resMax = await levels.handleMessage(mMax, { db: maxDb, settings, log: quiet, random: () => 0.999999, now: 2_000_000 });
  check('levels: XP max 25', resMax && resMax.xpGained === 25, resMax);

  // Ignored messages
  check('levels: bot ignored', (await levels.handleMessage(makeMsg('hi', 'b1', 3_000_000, { author: { id: 'b1', bot: true } }), { db: freshDb, settings, log: quiet, now: 3_000_000 })) === null);
  check('levels: command ignored', (await levels.handleMessage(makeMsg('?ip', 'u8', 3_000_000), { db: freshDb, settings, log: quiet, now: 3_000_000 })) === null);
  check('levels: slash-like ignored', (await levels.handleMessage(makeMsg('/rank', 'u8', 3_000_000), { db: freshDb, settings, log: quiet, now: 3_000_000 })) === null);
  check('levels: console channel ignored', (await levels.handleMessage(makeMsg('list', 'u8', 3_000_000, { channelId: 'c-console' }), { db: freshDb, settings, log: quiet, now: 3_000_000 })) === null);
  check('levels: ticket channel ignored', (await levels.handleMessage(makeMsg('help', 'u8', 3_000_000, { channel: { id: 'c9', parentId: 'cat1', send: async () => ({}) }, channelId: 'c9' }), { db: freshDb, settings, log: quiet, now: 3_000_000 })) === null);
  check('levels: no db skips XP', (await levels.handleMessage(makeMsg('hi', 'u9', 3_000_000), { db: null, settings, log: quiet, now: 3_000_000 })).skipped === 'no-db');

  // :?rank and :?top
  levels._reset();
  const rankDb = makeDb();
  await levels.addXp(rankDb, 'g1', 'u1', 70, 'Alice');
  await levels.addXp(rankDb, 'g1', 'u2', 20, 'Bob');
  const mRank = makeMsg(':?rank', 'u1', 4_000_000);
  const rankRes = await levels.handleMessage(mRank, { db: rankDb, settings, log: quiet, now: 4_000_000 });
  const rankEmbed = mRank.replies[0].embeds[0];
  check('levels: :?rank command', rankRes.command === 'rank' && rankEmbed.data.title === 'Rank · Alice' && fieldValue(rankEmbed, 'Rank') === '#1 of 2' && fieldValue(rankEmbed, 'Level') === '**1**' && fieldValue(rankEmbed, 'Messages') === '1', rankEmbed.data);
  const mTop = makeMsg(':?top', 'u1', 4_000_000);
  const topRes = await levels.handleMessage(mTop, { db: rankDb, settings, log: quiet, now: 4_000_000 });
  const topDesc = mTop.replies[0].embeds[0].data.description;
  check('levels: :?top command', topRes.command === 'top' && mTop.replies[0].embeds[0].data.title === 'Level Leaderboard' && topDesc.indexOf('Alice') < topDesc.indexOf('Bob') && topDesc.includes('Level **1**'), topDesc);

  // /rank slash
  const iRank = {
    deferred: false, replied: false, edits: [],
    user: { id: 'u1', username: 'Alice', tag: 'Alice#1' },
    member: { displayName: 'Alice' },
    guild: { id: 'g1', members: { cache: new Map([['u1', { displayName: 'Alice' }]]) } },
    options: { getUser: () => null },
    async deferReply() { this.deferred = true; },
    async editReply(o) { this.edits.push(o); },
    async reply(o) { this.edits.push(o); }
  };
  await levels.handleRankCommand(iRank, { db: rankDb, settings, log: quiet });
  check('levels: /rank works', iRank.deferred === true && iRank.edits[0].embeds[0].data.title === 'Rank · Alice');
  const iRankNone = Object.assign({}, iRank, { edits: [], deferred: false });
  await levels.handleRankCommand(iRankNone, { db: null, settings, log: quiet });
  check('levels: /rank without db shows error', iRankNone.edits[0].embeds[0].data.title === 'Rank' && iRankNone.edits[0].embeds[0].data.description.includes('not available'));

  // A database read error must not cache a zero profile or overwrite real XP
  levels._reset();
  const realDb = makeDb();
  realDb.rows.set('discord_levels/g1/u11', { path: 'discord_levels/g1/u11', value: { xp: 70, messages: 5, name: 'Real' } });
  let badUpserts = 0;
  const failDb = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => ({ data: null, error: { code: '57014', message: 'canceling statement' } }),
        upsert: async () => { badUpserts++; return { error: null }; }
      };
    }
  };
  const errRes = await levels.handleMessage(makeMsg('hello', 'u11', 5_000_000), { db: failDb, settings, log: quiet, random: () => 0, now: 5_000_000 });
  check('levels: db read error skips save', errRes && errRes.skipped === 'db-error' && badUpserts === 0, errRes);
  const loadedReal = await levels.loadProfile(realDb, 'g1', 'u11');
  check('levels: db read error does not cache zero profile', loadedReal && loadedReal.xp === 70, loadedReal);
  const okRes = await levels.handleMessage(makeMsg('hello again', 'u11', 5_061_000), { db: realDb, settings, log: quiet, random: () => 0, now: 5_061_000 });
  check('levels: real XP kept after read error', okRes && okRes.xp === 85 && realDb.rows.get('discord_levels/g1/u11').value.xp === 85, okRes);

  // Default time path (no now option, like the live handler)
  levels._reset();
  const liveDb = makeDb();
  const live1 = await levels.handleMessage(makeMsg('live one', 'u12', 0), { db: liveDb, settings, log: quiet, random: () => 0 });
  const live2 = await levels.handleMessage(makeMsg('live two', 'u12', 0), { db: liveDb, settings, log: quiet, random: () => 0 });
  check('levels: works without now override', live1 && live1.xpGained === 15 && live2 && live2.skipped === 'cooldown' && liveDb.rows.get('discord_levels/g1/u12').value.xp === 15, { live1, live2 });
  levels._reset();
}

// ===========================================================================
async function testLogging() {
  const ow = (id, type, allow, deny) => ({ id, type, allow: { bitfield: allow }, deny: { bitfield: deny } });
  const oldCh = { id: 'c1', name: 'general', type: ChannelType.GuildText, parentId: 'cat1', topic: 'old', permissionOverwrites: { cache: new Map([['r1', ow('r1', 0, 1024n, 0n)]]) } };
  const newCh = { id: 'c1', name: 'general', type: ChannelType.GuildText, parentId: 'cat1', topic: 'old', permissionOverwrites: { cache: new Map([['r1', ow('r1', 0, 3072n, 0n)], ['g1', ow('g1', 0, 0n, 1024n)]]) } };
  const diff = logging.describeOverwriteDiff(oldCh, newCh, 'g1');
  check('logging: overwrite updated + created', diff.length === 2, diff);
  const updated = diff.find((d) => d.verb === 'updated');
  const created = diff.find((d) => d.verb === 'created');
  check('logging: overwrite update text', updated && updated.description.includes('Overwrites for <@&r1> in <#c1> updated') && updated.description.includes('**Send messages:** ⬜ ➜ ✅'), updated);
  check('logging: overwrite create text', created && created.description.includes('Overwrites for @everyone in <#c1> created') && created.description.includes('**View channel:** ❌'), created);
  const removedDiff = logging.describeOverwriteDiff(newCh, { id: 'c1', permissionOverwrites: { cache: new Map([['g1', ow('g1', 0, 0n, 1024n)]]) } }, 'g1');
  check('logging: overwrite removed', removedDiff.length === 1 && removedDiff[0].verb === 'removed' && removedDiff[0].description.includes('Overwrites for <@&r1> in <#c1> removed'), removedDiff);

  const chUpd = logging.channelUpdateEntries(Object.assign({}, oldCh, { name: 'general-old' }), newCh, 'g1');
  check('logging: channel name + overwrite entries', chUpd.length === 3 && chUpd[0].title === 'Text channel updated' && chUpd[0].description === '**Name:** general-old ➜ general', chUpd.map((e) => e.description));
  const noChange = logging.channelUpdateEntries(oldCh, Object.assign({}, oldCh, { permissionOverwrites: { cache: new Map([['r1', ow('r1', 0, 1024n, 0n)]]) } }), 'g1');
  check('logging: no change gives no entries', noChange.length === 0);

  const guild = { id: 'g1', channels: { cache: new Map([['cat1', { id: 'cat1', name: 'COMMUNITY' }]]) } };
  const chCreate = logging.channelCreateEntry({ id: 'c2', name: 'new-channel', type: ChannelType.GuildText, parentId: 'cat1' }, guild);
  check('logging: channel create entry', chCreate.title === 'Text channel created' && chCreate.description.includes('**Name:** new-channel') && chCreate.description.includes('**Category:** COMMUNITY'));
  const chDelete = logging.channelDeleteEntry({ id: 'c2', name: 'old-channel', type: ChannelType.GuildVoice, parentId: 'cat1' }, guild);
  check('logging: voice channel delete entry', chDelete.title === 'Voice channel deleted' && chDelete.color === COLORS.RED && chDelete.description.includes('**Name:** old-channel'));

  // Roles
  const oldRole = { id: 'r2', name: 'Mod', color: 0, hoist: false, mentionable: false, managed: false, permissions: { bitfield: 1024n } };
  const newRole = { id: 'r2', name: 'Mods', color: 0xfeca2d, hoist: true, mentionable: true, managed: false, permissions: { bitfield: 1024n | 2048n | 8192n } };
  const roleUpd = logging.roleUpdateEntries(oldRole, newRole);
  check('logging: role update entry', roleUpd.length === 1 && roleUpd[0].title === 'Role "Mods" updated' && roleUpd[0].description.includes('**Name:** Mod ➜ Mods') && roleUpd[0].description.includes('**Permissions added:** Send messages, Manage messages'), roleUpd[0]);
  check('logging: managed role ignored', logging.roleUpdateEntries(oldRole, Object.assign({}, newRole, { managed: true })).length === 0 && logging.roleCreateEntry({ name: 'Dyno', managed: true }) === null && logging.roleDeleteEntry({ name: 'Dyno', managed: true }) === null);
  const roleNew = logging.roleCreateEntry({ id: 'r3', name: 'Events', color: 0xfeca2d, hoist: false, mentionable: true, managed: false });
  check('logging: role create entry', roleNew.title === 'New role created' && roleNew.description.includes('**Name:** Events') && roleNew.description.includes('**Mentionable:** true'));
  const roleDel = logging.roleDeleteEntry({ id: 'r3', name: 'Events', color: 0, hoist: false, mentionable: false, managed: false });
  check('logging: role delete entry', roleDel.title === 'Role "Events" deleted' && roleDel.color === COLORS.RED);

  // Members
  const human = { id: 'u1', user: { bot: false, createdTimestamp: Date.UTC(2025, 0, 1), avatar: 'a1', username: 'Steve' }, guild: { id: 'g1', memberCount: 41 }, roles: { cache: new Map([['g1', { id: 'g1' }], ['r1', { id: 'r1' }]]) } };
  const join = logging.memberJoinEntry(human);
  check('logging: member joined entry', join.title === 'Member joined' && join.description.includes('<@u1> is member **#41**') && join.description.includes('Account created <t:'), join);
  check('logging: bot join ignored', logging.memberJoinEntry({ id: 'b1', user: { bot: true, createdTimestamp: 1 }, guild: { id: 'g1' } }) === null);
  const leave = logging.memberLeaveEntry(human);
  check('logging: member left entry', leave.title === 'Member left' && leave.color === COLORS.RED && leave.description.includes('<@&r1>') && !leave.description.includes('<@&g1>'));
  check('logging: bot leave ignored', logging.memberLeaveEntry({ id: 'b1', user: { bot: true } }) === null);

  const oldMember = { id: 'u1', user: { bot: false, avatar: 'a1', username: 'Steve' }, nickname: 'Old', communicationDisabledUntilTimestamp: null, roles: { cache: new Map([['g1', {}], ['r1', {}]]) } };
  const newMember = { id: 'u1', guild: { id: 'g1' }, user: { bot: false, avatar: 'a2', username: 'Steve2' }, nickname: 'New', communicationDisabledUntilTimestamp: Date.now() + 60000, roles: { cache: new Map([['g1', {}], ['r1', {}], ['r2', {}]]) } };
  const upd = logging.memberUpdateEntries(oldMember, newMember);
  const titles = upd.map((e) => e.title);
  check('logging: member update titles', ['Role added', 'Avatar update', 'Username updated', 'Nickname updated', 'Member Timeout'].every((t) => titles.includes(t)), titles);
  check('logging: role added detail', upd.find((e) => e.title === 'Role added').description === '<@&r2>');
  check('logging: nickname detail', upd.find((e) => e.title === 'Nickname updated').description === '**Old** ➜ **New**');
  check('logging: bot member update ignored', logging.memberUpdateEntries({}, { id: 'b1', user: { bot: true } }).length === 0);

  // Messages
  const del = logging.messageDeleteEntry({ id: 'm1', guild: { id: 'g1' }, author: { id: 'u1', bot: false }, content: 'secret message', attachments: new Map(), channel: { name: 'general', parentId: 'other' } }, { ticketsCategoryId: 'cat1' });
  check('logging: message delete entry', del.title === 'Message deleted in #general' && del.description.includes('secret message') && del.description.includes('Author: <@u1>') && del.description.includes('Message ID: m1') && del.color === COLORS.RED, del);
  check('logging: bot message delete ignored', logging.messageDeleteEntry({ id: 'm2', guild: { id: 'g1' }, author: { id: 'b1', bot: true }, content: 'x', channel: {} }) === null);
  check('logging: ticket message delete ignored', logging.messageDeleteEntry({ id: 'm3', guild: { id: 'g1' }, author: { id: 'u1', bot: false }, content: 'x', channel: { name: 'ticket-0011', parentId: 'cat1' } }, { ticketsCategoryId: 'cat1' }) === null);
  const bulkHuman = { id: 'mb1', author: { id: 'u1', bot: false }, content: 'x' };
  const bulkBot = { id: 'mb2', author: { id: 'b1', bot: true }, content: 'y' };
  const bulk = logging.messageBulkDeleteEntry(new Map([['mb1', bulkHuman], ['mb2', bulkBot]]), { name: 'general', parentId: 'other' }, { ticketsCategoryId: 'cat1' });
  check('logging: bulk delete entry counts human messages', bulk && bulk.title === 'Messages bulk deleted in #general' && bulk.description.includes('**Deleted messages:** 1') && bulk.description.includes('skipped: 1') && bulk.color === COLORS.RED, bulk);
  check('logging: bulk delete ignored for bots and tickets', logging.messageBulkDeleteEntry(new Map([['mb2', bulkBot]]), { name: 'general', parentId: 'other' }, {}) === null && logging.messageBulkDeleteEntry(new Map([['mb1', bulkHuman]]), { name: 'ticket-0011', parentId: 'cat1' }, { ticketsCategoryId: 'cat1' }) === null);
  const edit = logging.messageUpdateEntry({ content: 'old text', partial: false }, { id: 'm1', guild: { id: 'g1' }, channelId: 'c1', author: { id: 'u1', bot: false }, content: 'new text', channel: { name: 'general', parentId: 'other' } }, { ticketsCategoryId: 'cat1' });
  check('logging: message edit entry', edit && edit.title === 'Message edited in #general' && edit.description.includes('**Before:** old text') && edit.description.includes('**After:** new text') && edit.description.includes('discord.com/channels/g1/c1/m1'), edit);
  check('logging: same content is not logged', logging.messageUpdateEntry({ content: 'same', partial: false }, { id: 'm1', guild: { id: 'g1' }, author: { id: 'u1', bot: false }, content: 'same', channel: {} }) === null);
  check('logging: partial old message skipped', logging.messageUpdateEntry({ partial: true, content: '' }, { id: 'm1', guild: { id: 'g1' }, author: { id: 'u1', bot: false }, content: 'x', channel: {} }) === null);

  // post + attach
  const logCh = { sent: [], send: async (p) => { logCh.sent.push(p); return {}; } };
  const handlers = {};
  const fakeClient = {
    channels: { cache: new Map([['log1', logCh]]), fetch: async () => null },
    on: (ev, fn) => { handlers[ev] = fn; }
  };
  const logger = logging.createLogger({ client: fakeClient, settings: { guildId: 'g1', logChannelId: 'log1', ticketsCategoryId: 'cat1' }, log: quiet });
  logger.attach();
  check('logging: attach registers member join', typeof handlers[Events.GuildMemberAdd] === 'function' && typeof handlers[Events.MessageDelete] === 'function' && typeof handlers[Events.MessageBulkDelete] === 'function' && typeof handlers[Events.ChannelUpdate] === 'function');
  handlers[Events.GuildMemberAdd](human);
  await new Promise((r) => setTimeout(r, 20));
  check('logging: member join posts embed', logCh.sent.length === 1 && logCh.sent[0].embeds[0].data.title === 'Member joined' && logCh.sent[0].allowedMentions.parse.length === 0, logCh.sent[0] && logCh.sent[0].embeds[0].data);
  handlers[Events.GuildMemberAdd]({ id: 'b2', user: { bot: true, createdTimestamp: 1 }, guild: { id: 'g1' }, roles: { cache: new Map() } });
  handlers[Events.GuildMemberAdd]({ id: 'u2', user: { bot: false, createdTimestamp: 1 }, guild: { id: 'other' } });
  await new Promise((r) => setTimeout(r, 20));
  check('logging: bot and other guild joins not posted', logCh.sent.length === 1);
  const missing = logging.createLogger({ client: { channels: { cache: new Map(), fetch: async () => null } }, settings: { logChannelId: 'nope' }, log: quiet });
  check('logging: missing log channel returns false', (await missing.post([{ title: 'x', description: 'y' }])) === false);
  check('logging: empty entries ignored', (await logger.post([null, null])) === false);
}

// ===========================================================================
async function testBackup() {
  const mkOverwrite = (id, type, allow, deny) => ({ id, type, allow: { bitfield: allow }, deny: { bitfield: deny } });
  const guild = {
    id: 'g1',
    name: 'ObsidianNetwork',
    ownerId: 'owner1',
    verificationLevel: 2,
    explicitContentFilter: 1,
    systemChannelId: null,
    rulesChannelId: 'rules1',
    publicUpdatesChannelId: null,
    afkTimeout: 300,
    roles: {
      cache: new Map([
        ['r-low', { id: 'r-low', name: 'Member', position: 1, color: 0, hoist: false, mentionable: false, managed: false, permissions: { bitfield: 65536n } }],
        ['r-high', { id: 'r-high', name: 'Admin', position: 5, color: 0xfeca2d, hoist: true, mentionable: false, managed: false, permissions: { bitfield: 8n } }]
      ])
    },
    channels: {
      cache: new Map([
        ['c1', {
          id: 'c1', type: ChannelType.GuildText, name: 'general', parentId: null, position: 1, topic: 'hello', nsfw: false, bitrate: undefined, userLimit: undefined, rateLimitPerUser: 5,
          permissionOverwrites: { cache: new Map([['r-high', mkOverwrite('r-high', 0, 1024n, 0n)]]) }
        }],
        ['c2', { id: 'c2', type: ChannelType.GuildVoice, name: 'Voice', parentId: null, position: 2, bitrate: 64000, userLimit: 10, permissionOverwrites: { cache: new Map() } }]
      ])
    },
    emojis: { cache: new Map([['e1', { id: 'e1', name: 'gold', animated: false, url: 'https://cdn/e1.png' }]]) }
  };
  const snap = backup.snapshotGuild(guild, Date.UTC(2026, 11, 30, 15, 0, 0));
  check('backup: snapshot header', snap.version === 1 && snap.createdAt === '2026-12-30T15:00:00.000Z' && snap.guild.name === 'ObsidianNetwork' && snap.guild.rulesChannelId === 'rules1');
  check('backup: roles sorted high first', snap.roles.length === 2 && snap.roles[0].id === 'r-high' && snap.roles[0].permissions === '8' && snap.roles[0].hoist === true, snap.roles);
  const general = snap.channels.find((c) => c.id === 'c1');
  check('backup: channel data + overwrites', general && general.topic === 'hello' && general.rateLimitPerUser === 5 && general.permissionOverwrites.length === 1 && general.permissionOverwrites[0].allow === '1024' && general.permissionOverwrites[0].deny === '0', general);
  check('backup: voice fields', snap.channels.find((c) => c.id === 'c2').bitrate === 64000 && snap.channels.find((c) => c.id === 'c2').userLimit === 10);
  check('backup: emojis', snap.emojis.length === 1 && snap.emojis[0].name === 'gold' && snap.emojis[0].url === 'https://cdn/e1.png');
  check('backup: path format', backup.backupPath('g1', Date.UTC(2026, 11, 30, 15, 0, 0)) === 'discord_backups/g1/2026-12-30T15-00-00-000Z');

  const db = makeDb();
  const fakeClient = { guilds: { cache: new Map([['g1', guild]]) } };
  const logs = [];
  const log = { log: (m) => logs.push(m), warn: (m) => logs.push('WARN ' + m), error: (m) => logs.push('ERR ' + m) };
  const info = await backup.runBackup({ client: fakeClient, db, settings: { guildId: 'g1' }, log, now: Date.UTC(2026, 11, 30, 15, 0, 0) });
  check('backup: runBackup saves snapshot', info && info.roles === 2 && info.channels === 2 && info.emojis === 1 && info.removed === 0 && db.rows.has('discord_backups/g1/2026-12-30T15-00-00-000Z'), info);
  check('backup: log line written', logs.some((l) => l.includes('[Backup] Saved 2 roles, 2 channels and 1 emojis')), logs);
  check('backup: no db returns null', (await backup.runBackup({ client: fakeClient, db: null, settings: { guildId: 'g1' }, log: quiet })) === null);
  check('backup: missing guild returns null', (await backup.runBackup({ client: { guilds: { cache: new Map() } }, db, settings: { guildId: 'g9' }, log: quiet })) === null);

  // prune keeps 14
  const pruneDb = makeDb();
  for (let i = 0; i < 16; i++) {
    await backup.saveSnapshot(pruneDb, 'g1', { version: 1, n: i }, Date.UTC(2026, 11, 30, 10, i, 0));
  }
  check('backup: 16 rows stored', pruneDb.rows.size === 16);
  const removedCount = await backup.pruneSnapshots(pruneDb, 'g1', 14);
  const remaining = [...pruneDb.rows.keys()].sort();
  check('backup: prune keeps newest 14', removedCount === 2 && remaining.length === 14 && !remaining.includes('discord_backups/g1/2026-12-30T10-00-00-000Z') && !remaining.includes('discord_backups/g1/2026-12-30T10-01-00-000Z') && remaining.includes('discord_backups/g1/2026-12-30T10-15-00-000Z'), { removedCount, remaining });

  // scheduler runs once and can stop
  const schedDb = makeDb();
  const job = backup.startBackup({ client: fakeClient, db: schedDb, settings: { guildId: 'g1' }, log: quiet, hours: 24, initialDelayMs: 5, now: () => Date.UTC(2026, 11, 30, 16, 0, 0) });
  await new Promise((r) => setTimeout(r, 40));
  job.stop();
  check('backup: scheduler saves on start', schedDb.rows.size === 1 && [...schedDb.rows.keys()][0] === 'discord_backups/g1/2026-12-30T16-00-00-000Z', [...schedDb.rows.keys()]);

  // /backup command
  const cmdDb = makeDb();
  const makeCmd = (perm) => ({
    guild: { id: 'g1', ownerId: 'owner1' },
    user: { id: 'm1', tag: 'Manager#1' },
    member: { id: 'm1', permissions: { has: () => perm } },
    deferred: false,
    replied: false,
    replies: [],
    async deferReply(o) { this.deferred = true; this.deferOpts = o; },
    async reply(o) { this.replies.push(o); this.replied = true; },
    async editReply(o) { this.replies.push(o); }
  });
  const noPerm = makeCmd(false);
  await backup.handleBackupCommand(noPerm, { client: fakeClient, db: cmdDb, settings: { guildId: 'g1' }, log: quiet });
  check('backup: /backup blocks non-managers', noPerm.replies[0].embeds[0].data.description.includes('Only the server owner or managers') && cmdDb.rows.size === 0 && noPerm.replies[0].flags);
  const manager = makeCmd(true);
  await backup.handleBackupCommand(manager, { client: fakeClient, db: cmdDb, settings: { guildId: 'g1' }, log: quiet });
  check('backup: /backup saves snapshot', cmdDb.rows.size === 1 && manager.replies[0].embeds[0].data.title === 'Backup Saved' && fieldValue(manager.replies[0].embeds[0], 'Roles') === '2' && fieldValue(manager.replies[0].embeds[0], 'Channels') === '2', manager.replies[0] && manager.replies[0].embeds[0].data);
}

// ===========================================================================
async function testMemberRole() {
  const settings = { guildId: 'g1', memberRoleId: 'role-member' };
  const mkMember = (extra = {}) => {
    const roles = extra.roles || { cache: new Map(), add: async () => {} };
    return Object.assign({
      id: 'u1', user: { id: 'u1', bot: false, username: 'Steve', tag: 'Steve#1' },
      guild: { id: 'g1', ownerId: 'o1' },
      roles
    }, extra, { roles });
  };
  const added = [];
  const newMember = mkMember({ roles: { cache: new Map(), add: async (id, reason) => { added.push([id, reason]); } } });
  check('member role: new member gets Member', (await memberRole.handleMember(newMember, { settings, log: quiet })) === true && added.length === 1 && added[0][0] === 'role-member', added);
  const botMember = mkMember({ id: 'b1', user: { id: 'b1', bot: true, username: 'Bot' } });
  check('member role: bots skipped', (await memberRole.handleMember(botMember, { settings, log: quiet })) === false && added.length === 1);
  const owner = mkMember({ id: 'o1', user: { id: 'o1', bot: false, username: 'Owner' } });
  check('member role: server owner skipped', (await memberRole.handleMember(owner, { settings, log: quiet })) === false && added.length === 1);
  const hasRole = mkMember({ roles: { cache: new Map([['role-member', {}]]), add: async () => { added.push(['dup']); } } });
  check('member role: existing role skipped', (await memberRole.handleMember(hasRole, { settings, log: quiet })) === false && added.length === 1);
  const otherGuild = mkMember({ guild: { id: 'g2', ownerId: 'o1' } });
  check('member role: other guild skipped', (await memberRole.handleMember(otherGuild, { settings, log: quiet })) === false && added.length === 1);
  const failing = mkMember({ id: 'u2', roles: { cache: new Map(), add: async () => { throw new Error('Missing Permissions'); } } });
  check('member role: missing permission returns false', (await memberRole.handleMember(failing, { settings, log: quiet })) === false);
  const cache = new Map([
    ['u3', mkMember({ id: 'u3', user: { id: 'u3', bot: false, username: 'New' }, roles: { cache: new Map(), add: async (id) => { added.push(['sweep', id]); } } })],
    ['u4', mkMember({ id: 'u4', roles: { cache: new Map([['role-member', {}]]), add: async () => { added.push(['dup']); } } })],
    ['b2', mkMember({ id: 'b2', user: { id: 'b2', bot: true }, roles: { cache: new Map(), add: async () => { added.push(['bot']); } } })]
  ]);
  const n = await memberRole.sweep({ id: 'g1', ownerId: 'o1', members: { cache } }, { settings, log: quiet });
  check('member role: sweep adds only to members without it', n === 1 && added.some((a) => a[0] === 'sweep' && a[1] === 'role-member') && !added.some((a) => a[0] === 'bot' || (a[0] === 'dup')), added);
}

// ===========================================================================
async function testWelcomeGuard() {
  const settings = { generalChannelId: 'gen1', welcomeChannelId: 'wel1', verifiedRoleId: 'ver1' };
  const sent = [];
  const welcomeCh = { id: 'wel1', send: async (p) => { sent.push(p); return {}; } };
  const client = { user: { id: 'ourbot' }, channels: { cache: new Map([['wel1', welcomeCh]]), fetch: async () => null } };
  const mk = (extra = {}) => {
    const deleted = [];
    return Object.assign({
      id: 'm1', channelId: 'gen1', content: '', embeds: [],
      author: { id: 'oldbot', bot: true },
      guild: { members: { cache: new Map(), fetch: async () => null } },
      delete: async function () { deleted.push(this.id); },
      deleted
    }, extra);
  };
  const oldMsg = mk({ embeds: [{ title: 'Welcome, Bob!' }], content: '<@42>' });
  const r1 = await welcomeGuard.handleMessage(oldMsg, { client, settings, log: quiet });
  check('guard: old bot welcome deleted from #general', r1 === true && oldMsg.deleted.length === 1 && sent.length === 0);
  const human = mk({ author: { id: 'u1', bot: false }, content: 'Welcome!', embeds: [] });
  check('guard: human message in #general untouched', (await welcomeGuard.handleMessage(human, { client, settings, log: quiet })) === false && human.deleted.length === 0);
  const other = mk({ channelId: 'c2', embeds: [{ title: 'Welcome, Bob!' }] });
  check('guard: other channel ignored', (await welcomeGuard.handleMessage(other, { client, settings, log: quiet })) === false && other.deleted.length === 0);
  const member = { id: '42', nickname: 'Bob', user: { id: '42', bot: false, username: 'bob' }, roles: { cache: new Map() } };
  const netMsg = mk({ author: { id: 'ourbot', bot: true }, content: '<@42>', embeds: [{ title: 'Welcome, Bob!' }], guild: { members: { cache: new Map([['42', member]]), fetch: async () => member } } });
  const r4 = await welcomeGuard.handleMessage(netMsg, { client, settings, log: quiet });
  check('guard: old Netlify welcome deleted and moved to #welcome', r4 === true && netMsg.deleted.length === 1 && sent.length === 1 && sent[0].content === '<@42>' && sent[0].embeds[0].title === 'Welcome, Bob!' && sent[0].allowedMentions.users.includes('42'), sent[0] && sent[0].embeds[0]);
  const verifiedMember = Object.assign({}, member, { roles: { cache: new Map([['ver1', {}]]) } });
  const netMsg2 = mk({ id: 'm2', author: { id: 'ourbot', bot: true }, content: '<@42>', embeds: [{ title: 'Welcome, Bob!' }], guild: { members: { cache: new Map([['42', verifiedMember]]), fetch: async () => verifiedMember } } });
  const r5 = await welcomeGuard.handleMessage(netMsg2, { client, settings, log: quiet });
  check('guard: verified member is not welcomed again', r5 === true && netMsg2.deleted.length === 1 && sent.length === 1);
  const list = new Map([['a', mk({ id: 'a', embeds: [{ title: 'Welcome, Old!' }] })], ['b', mk({ id: 'b', author: { id: 'u2', bot: false }, content: 'hello' })], ['c', mk({ id: 'c', content: 'Welcome <@42>! You can read this server now.' })]]);
  const genCh = { id: 'gen1', messages: { fetch: async () => list } };
  const client2 = { user: { id: 'ourbot' }, channels: { cache: new Map([['gen1', genCh], ['wel1', welcomeCh]]), fetch: async () => null } };
  const n = await welcomeGuard.sweep(client2, { settings, log: quiet });
  check('guard: sweep deletes old welcomes but keeps human messages', n === 2 && list.get('a').deleted.length === 1 && list.get('c').deleted.length === 1 && list.get('b').deleted.length === 0, { n });
}

// ===========================================================================
async function testBrand() {
  check('brand: staff role check', memberHasStaffRole({ id: 'u1', guild: { ownerId: 'o1' }, roles: { cache: new Map([['staff1', {}]]) }, permissions: { has: () => false } }, { staffRoleIds: ['staff1'] }) === true);
  check('brand: owner check', memberHasStaffRole({ id: 'o1', guild: { ownerId: 'o1' }, roles: { cache: new Map() }, permissions: { has: () => false } }, { staffRoleIds: [] }) === true);
  check('brand: plain member is not staff', memberHasStaffRole({ id: 'u2', guild: { ownerId: 'o1' }, roles: { cache: new Map() }, permissions: { has: () => false } }, { staffRoleIds: ['staff1'] }) === false);
  check('brand: Manage Messages gives staff', memberHasStaffRole({ id: 'u3', guild: { ownerId: 'o1' }, roles: { cache: new Map() }, permissions: { has: () => true } }, { staffRoleIds: [] }) === true);
}

(async () => {
  await testBrand();
  await testRoles();
  await testTickets();
  await testSuggestions();
  await testLevels();
  await testLogging();
  await testBackup();
  await testWelcomeGuard();
  await testMemberRole();
  console.log(`\n${pass}/${pass + fail} checks passed${fail ? `, ${fail} FAILED` : ''}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('TEST ERROR', e && e.stack ? e.stack : e); process.exit(1); });
