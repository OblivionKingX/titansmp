'use strict';

// One place for the Discord copy. The greeting and the standing how-to message
// must show the same steps, so both read this file.
//
// The pretty version is an embed. Discord only accepts an embed from the bot if
// the bot holds **Embed Links** in that channel. Until the server owner grants
// it, the same copy goes out as formatted text with the same link buttons.

const SITE = 'https://obsidiannetwork.sryze.cc';
const SETTINGS = `${SITE}/profile-settings.html`;
const LOGO = `${SITE}/obsidiannetwork-logo.png?v=6`;
const GOLD = 0xfeca2d; // site accent colour
const FOOTER = { text: 'ObsidianNetwork · obsidiannetwork.sryze.cc' };
const SMALL = `-# ${FOOTER.text}`;

const STEPS = [
  { label: 'Open the site', value: `[obsidiannetwork.sryze.cc](${SITE})` },
  { label: 'Log in', value: 'Log in, or make a new account.' },
  { label: 'Link Discord', value: '**Account settings** → **Link Discord**' },
  { label: 'Get chat access', value: 'Press **Get chat access**. The **Verified** role arrives in one second.' }
];

const STANDING_DESC =
  '**Welcome to ObsidianNetwork!** Glad you are here.\n\nThis server is closed to accounts that are not linked. Link your Discord to **obsidiannetwork.sryze.cc** and you can write here. Voice works too when voice channels are open.\n\n**It takes about one minute.**';

const WELCOME_DESC =
  'You can read the server now. **Link your Discord to the site to write here.** Voice works too when voice channels are open.';

// One step list, two shapes: embed fields and text lines.
function fields() {
  return STEPS.map((step, index) => ({ name: `${index + 1} · ${step.label}`, value: step.value }));
}

function textSteps() {
  const lines = STEPS.map(
    (step, index) => `**${index + 1} · ${step.label}** — ${step.value}`
  );
  return lines.concat(SMALL).join('\n');
}

// Link buttons under the message. A bot needs no permission for these.
function buttons() {
  return [
    {
      type: 1,
      components: [
        { type: 2, style: 5, label: 'Open the site', url: SITE },
        { type: 2, style: 5, label: 'Account settings', url: SETTINGS }
      ]
    }
  ];
}

function embed(title, description, withTime) {
  const value = {
    color: GOLD,
    author: { name: 'ObsidianNetwork', icon_url: LOGO },
    title,
    description,
    fields: fields(),
    thumbnail: { url: LOGO },
    footer: FOOTER
  };
  if (withTime) value.timestamp = new Date().toISOString();
  return value;
}

function who(name) {
  return String(name || 'friend').slice(0, 60);
}

// The standing message in #general, as an embed. It has no timestamp, so it
// never looks old.
function standingMessage() {
  return {
    content: '', // clears the text of an earlier edit
    allowed_mentions: { parse: [] },
    embeds: [embed('How to get chat access', STANDING_DESC, false)],
    components: buttons()
  };
}

// The same standing message as formatted text, for a bot with no Embed Links.
function standingText() {
  return {
    content: `## How to get chat access\n${STANDING_DESC}\n\n${textSteps()}`,
    allowed_mentions: { parse: [] },
    components: buttons()
  };
}

// The greeting for one new member, as an embed. The ping is part of the body.
function greeting(userId, name) {
  return {
    content: `<@${userId}>`,
    allowed_mentions: { parse: [], users: [userId] },
    embeds: [embed(`Welcome, ${who(name)}!`, WELCOME_DESC, true)],
    components: buttons()
  };
}

// The same greeting as formatted text. The ping stays.
function greetingText(userId, name) {
  return {
    content: `<@${userId}>\n\n**Welcome, ${who(name)}!**\n${WELCOME_DESC}\n\n${textSteps()}`,
    allowed_mentions: { parse: [], users: [userId] },
    components: buttons()
  };
}

module.exports = { standingMessage, standingText, greeting, greetingText };
