/**
 * ObsidianNetwork Discord bot - live player statistics from the Minecraft server.
 * Uses the ObsidianCore console command `ob playerinfo <name>` over RCON.
 */
const { Rcon } = require('rcon-client');

function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/^@/, '');
}

function isValidMinecraftName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_.]{1,16}$/.test(name);
}

async function queryServer(name) {
  const host = process.env.RCON_HOST;
  const port = Number(process.env.RCON_PORT || 0);
  const password = process.env.RCON_PASSWORD;
  if (!host || !port || !password) throw new Error('RCON is not configured');
  const rcon = await Rcon.connect({ host, port, password, timeout: 10000 });
  try {
    return await rcon.send('ob playerinfo ' + name);
  } finally {
    await rcon.end().catch(() => {});
  }
}

/**
 * Fetch a player's live profile from ObsidianCore.
 * @returns {Promise<{found:boolean, error?:string, stats?:object}>}
 */
async function fetchPlayerStats(rawName) {
  const name = cleanName(rawName);
  if (!name) return { found: false, error: 'Please give a Minecraft player name. Example: `/info player:OblivionKingX`' };
  if (!isValidMinecraftName(name)) return { found: false, error: 'That is not a valid Minecraft player name.' };

  let raw;
  try {
    raw = await queryServer(name);
  } catch (e) {
    return { found: false, error: 'The Minecraft server is offline or not reachable right now. Try again later.' };
  }

  const line = String(raw || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.startsWith('{') && s.endsWith('}'));
  if (!line) return { found: false, error: 'Could not read player data from the Minecraft server.' };

  let data;
  try {
    data = JSON.parse(line);
  } catch (e) {
    return { found: false, error: 'Could not read player data from the Minecraft server.' };
  }
  if (!data.found) {
    if (data.error === 'not_found') {
      return { found: false, error: `No player named **${name}** was found on ObsidianNetwork.` };
    }
    return { found: false, error: 'Could not read player data from the Minecraft server.' };
  }
  return { found: true, stats: data };
}

function toNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function formatInt(v) {
  return Math.round(toNumber(v)).toLocaleString('en-US');
}

// ObsidianCore prints some rank prefixes with colour codes and an obfuscated
// `k...k` wrapper (for example `kOwnerk` or `kDevk`). Remove the codes and turn
// the wrapper back into the readable rank name.
function cleanRankPrefix(rawPrefix, rank) {
  let text = String(rawPrefix || '')
    .replace(/§./g, '')
    .replace(/&[0-9a-fk-or]/gi, '')
    .replace(/[§&]/g, '')
    .trim();
  const wrapped = text.match(/^k([A-Za-z][A-Za-z ]*?)k$/);
  if (wrapped) text = wrapped[1].trim();
  if (/^[\s()[\]{}\-–—|]*$/.test(text)) text = ''; // empty brackets and separators only

  const key = String(rank || '').trim().toLowerCase();
  const known = {
    owner: 'Owner',
    'co-owner': 'Co-Owner',
    admin: 'Admin',
    manager: 'Manager',
    moderator: 'Moderator',
    developer: 'Developer',
    delevoper: 'Developer', // spelling used by the server rank
    staff: 'Staff',
    helper: 'Helper',
    royalty: 'Royalty',
    default: 'Squire',
    member: 'Squire'
  };
  const canonical = known[key];
  if (!text) {
    text = canonical || (key ? key[0].toUpperCase() + key.slice(1) : '');
  } else if (canonical && (wrapped || text.toLowerCase() === key || text.toLowerCase() === canonical.toLowerCase())) {
    text = canonical;
  }
  return text;
}

function rankLabel(stats) {
  const label = cleanRankPrefix(stats.rankPrefix, stats.rank);
  return label ? `**${label}**` : '—';
}

function levelValue(stats) {
  const level = Math.round(toNumber(stats.level));
  const name = String(stats.levelName || '').trim();
  return name ? `**${level}** · ${name}` : `**${level}**`;
}

function firstJoinValue(stats) {
  const ms = toNumber(stats.firstJoin);
  if (ms <= 0) return '—';
  return `<t:${Math.floor(ms / 1000)}:D>`;
}

/** Build the compact Discord embed payload for a player profile. */
function buildEmbedPayload(stats) {
  const online = Boolean(stats.online);
  const kills = toNumber(stats.kills);
  const deaths = toNumber(stats.deaths);
  const kd = deaths > 0 ? kills / deaths : kills;
  const avatar = `https://mc-heads.net/avatar/${encodeURIComponent(stats.name)}/256`;
  const balance = String(stats.balanceFormatted || '—');
  const title = String(stats.title || '').trim();
  const clan = String(stats.clan || '').trim();
  const description = [
    online ? '**Online**' : '**Offline**',
    title || null,
    clan ? `Clan ${clan}` : 'No clan'
  ].filter(Boolean).join(' · ');

  const fields = [
    { name: 'Level', value: levelValue(stats), inline: true },
    { name: 'Rank', value: rankLabel(stats), inline: true },
    { name: 'Balance', value: `**${balance}**`, inline: true },
    { name: 'First Join', value: firstJoinValue(stats), inline: true },
    { name: 'Playtime', value: `**${stats.playtime || '—'}**`, inline: true },
    { name: 'Kills / Deaths', value: `**${formatInt(kills)} / ${formatInt(deaths)}** · K/D ${kd.toFixed(2)}`, inline: true },
    { name: 'Blocks', value: `**${formatInt(stats.blocksMined)}** mined · **${formatInt(stats.blocksPlaced)}** placed`, inline: true },
    { name: 'Mob / Boss Kills', value: `**${formatInt(stats.mobKills)} / ${formatInt(stats.bossKills)}**`, inline: true }
  ];

  return {
    color: 0xe67e22,
    author: { name: 'ObsidianNetwork' },
    title: stats.name,
    description,
    thumbnail: { url: avatar },
    fields
  };
}

module.exports = {
  fetchPlayerStats,
  buildEmbedPayload,
  cleanRankPrefix
};
