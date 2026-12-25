'use strict';

// Keep the website rank and the Discord staff roles in step.
// Discord has no webhook for a role change, so this function reads the guild
// member list on a schedule (every two minutes, see netlify.toml) and writes
// only the rows that differ.
//
// A player must link Discord on the site once (Account settings -> Link
// Discord). The link is a Supabase Discord identity; the bot token stays in
// this function.

const { adminClient } = require('./_lib/supabase');
const { rankFromRoles, titleForRank } = require('./_lib/discord-ranks');

const API = 'https://discord.com/api/v10';
const GUILD = process.env.DISCORD_GUILD_ID;
const TOKEN = process.env.DISCORD_BOT_TOKEN;

function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body)
  };
}

async function discord(path) {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bot ${TOKEN}` }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Discord ${path} ${response.status}: ${text.slice(0, 200)}`);
  }
  return response.json();
}

async function listMembers() {
  const members = [];
  let after = '0';
  for (let page = 0; page < 20; page += 1) {
    const batch = await discord(`/guilds/${GUILD}/members?limit=1000&after=${after}`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    members.push(...batch);
    after = batch[batch.length - 1].user.id;
    if (batch.length < 1000) break;
  }
  return members;
}

async function listAuthUsers(db) {
  const users = [];
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const batch = data?.users || [];
    users.push(...batch);
    if (batch.length < 1000) break;
  }
  return users;
}

// The admin list call leaves identities empty. Read the whole user only when
// its provider list names Discord. The list already says which providers an
// account has, so this stays one request per linked account.
async function withDiscordIdentities(db, users) {
  const out = [];
  for (let index = 0; index < users.length; index += 8) {
    const batch = users.slice(index, index + 8);
    const full = await Promise.all(batch.map(async (user) => {
      const providers = user.app_metadata?.providers;
      if (Array.isArray(providers) && !providers.includes('discord')) return user;
      try {
        const { data, error } = await db.auth.admin.getUserById(user.id);
        if (error) return user;
        return { ...user, identities: data?.user?.identities || [] };
      } catch (_) {
        return user;
      }
    }));
    out.push(...full);
  }
  return out;
}

function discordIdOf(user) {
  const identities = Array.isArray(user.identities) ? user.identities : [];
  for (const identity of identities) {
    if (identity.provider !== 'discord') continue;
    const info = identity.identity_data || {};
    const id = String(info.sub || identity.provider_id || identity.id || '');
    if (id) return id;
  }
  return '';
}

function displayName(member) {
  return member.nick || member.user?.global_name || member.user?.username || '';
}

function discordAvatar(member) {
  const avatar = member?.user?.avatar;
  if (!avatar) return null;
  return `https://cdn.discordapp.com/avatars/${member.user.id}/${avatar}.png?size=128`;
}

// Verified is a badge, not a staff role. Keep every other tag in place.
function mergeRanks(ranks, verified) {
  const others = (Array.isArray(ranks) ? ranks : [])
    .filter((rank) => String(rank).toLowerCase() !== 'verified');
  return verified ? ['Verified', ...others] : others;
}

function sameList(a, b) {
  return Array.isArray(a) && Array.isArray(b)
    && a.length === b.length
    && a.every((value, index) => value === b[index]);
}

function sameDiscordState(state, linked, verified, inServer) {
  if (!state || typeof state !== 'object') return false;
  return state.linked === linked && state.verified === verified && state.in_server === inServer;
}

exports.handler = async () => {
  if (!GUILD || !TOKEN) {
    console.error('[Role sync] Missing DISCORD_GUILD_ID or DISCORD_BOT_TOKEN');
    return json(500, { ok: false, error: 'not_configured' });
  }

  try {
    const db = adminClient();

    const [roles, members, listedUsers] = await Promise.all([
      discord(`/guilds/${GUILD}/roles`),
      listMembers(),
      listAuthUsers(db)
    ]);
    const authUsers = await withDiscordIdentities(db, listedUsers);

    const roleNameById = new Map((roles || []).map((role) => [role.id, role.name]));
    const verifiedRoleId = process.env.DISCORD_VERIFIED_ROLE_ID
      || (roles || []).find((role) => String(role.name).toLowerCase() === 'verified')?.id
      || '';

    const membersById = new Map(
      members
        .filter((member) => member.user && !member.user.bot)
        .map((member) => [member.user.id, member])
    );

    const { data: profiles, error: profileError } = await db
      .from('profiles')
      .select('id,email,username,rank,ranks,pfp_url,data');
    if (profileError) throw profileError;

    const { data: teamRows, error: teamError } = await db
      .from('team')
      .select('email,username,role,ranks,pfp,data');
    if (teamError) throw teamError;

    const { data: emailRoles, error: emailError } = await db
      .from('email_roles')
      .select('email,role,ranks');
    if (emailError) throw emailError;

    const profileById = new Map((profiles || []).map((profile) => [profile.id, profile]));
    const teamByEmail = new Map((teamRows || []).map((row) => [String(row.email).toLowerCase(), row]));
    const emailRoleByEmail = new Map((emailRoles || []).map((row) => [String(row.email).toLowerCase(), row]));

    let linked = 0;
    let profilesChanged = 0;
    let emailRolesChanged = 0;
    let teamAdded = 0;
    let teamUpdated = 0;
    let teamRemoved = 0;
    const errors = [];
    const linkedProfileIds = new Set();

    for (const user of authUsers) {
      const discordId = discordIdOf(user);
      if (!discordId) continue;
      linked += 1;

      const profile = profileById.get(user.id);
      if (!profile) continue;
      linkedProfileIds.add(user.id);

      const member = membersById.get(discordId);
      const inServer = Boolean(member);
      const roleNames = member
        ? (member.roles || []).map((id) => roleNameById.get(id)).filter(Boolean)
        : [];
      const staffRank = rankFromRoles(roleNames);
      const verified = Boolean(member && verifiedRoleId && (member.roles || []).includes(verifiedRoleId));
      // A member who left the server keeps the rank they had. A member who is
      // in the server but has no staff role is a normal member on the site.
      const nextRank = inServer ? (staffRank || 'member') : (profile.rank || 'member');
      const nextRanks = mergeRanks(profile.ranks, verified);
      const nextData = {
        ...(profile.data || {}),
        discord: { linked: true, verified, in_server: inServer }
      };

      const profilePatch = {};
      if (profile.rank !== nextRank) profilePatch.rank = nextRank;
      if (!sameList(profile.ranks, nextRanks)) profilePatch.ranks = nextRanks;
      if (!sameDiscordState(profile.data?.discord, true, verified, inServer)) profilePatch.data = nextData;

      if (Object.keys(profilePatch).length) {
        const { error } = await db.from('profiles').update(profilePatch).eq('id', user.id);
        if (error) {
          errors.push(`profile ${user.id}: ${error.message}`);
        } else {
          profilesChanged += 1;
        }
      }

      const email = String(user.email || profile.email || '').toLowerCase();
      if (!email) continue;

      // Keep the e-mail role in step too: it wins over the profile rank in a
      // few old screens, so a stale row would show the old rank.
      const existingEmailRole = emailRoleByEmail.get(email);
      if (existingEmailRole) {
        const nextEmailRanks = mergeRanks(existingEmailRole.ranks, verified);
        if (existingEmailRole.role !== nextRank || !sameList(existingEmailRole.ranks, nextEmailRanks)) {
          const { error } = await db
            .from('email_roles')
            .upsert({ email, role: nextRank, ranks: nextEmailRanks, updated_at: new Date().toISOString() }, { onConflict: 'email' });
          if (error) errors.push(`email_roles ${email}: ${error.message}`);
          else emailRolesChanged += 1;
        }
      } else if (staffRank) {
        const { error } = await db
          .from('email_roles')
          .insert({ email, role: nextRank, ranks: nextRanks });
        if (error) errors.push(`email_roles ${email}: ${error.message}`);
        else emailRolesChanged += 1;
      }

      const existingTeam = teamByEmail.get(email);
      if (staffRank) {
        const nextTeamRanks = mergeRanks(existingTeam?.ranks, verified);
        const nextTeamData = {
          ...(existingTeam?.data || {}),
          discord: { linked: true, verified, in_server: inServer }
        };
        const username = existingTeam?.username || profile.username || displayName(member) || email.split('@')[0];
        const pfp = existingTeam?.pfp || profile.pfp_url || discordAvatar(member) || null;

        if (!existingTeam) {
          const { error } = await db.from('team').insert({
            email,
            username,
            role: titleForRank(staffRank),
            ranks: nextTeamRanks,
            pfp,
            data: nextTeamData
          });
          if (error) errors.push(`team add ${email}: ${error.message}`);
          else teamAdded += 1;
        } else {
          const teamPatch = {};
          if (existingTeam.role !== titleForRank(staffRank)) teamPatch.role = titleForRank(staffRank);
          if (!sameList(existingTeam.ranks, nextTeamRanks)) teamPatch.ranks = nextTeamRanks;
          if (!sameDiscordState(existingTeam.data?.discord, true, verified, inServer)) teamPatch.data = nextTeamData;
          if (!existingTeam.username && username) teamPatch.username = username;
          if (!existingTeam.pfp && pfp) teamPatch.pfp = pfp;
          if (Object.keys(teamPatch).length) {
            teamPatch.updated_at = new Date().toISOString();
            const { error } = await db.from('team').update(teamPatch).eq('email', existingTeam.email);
            if (error) errors.push(`team ${email}: ${error.message}`);
            else teamUpdated += 1;
          }
        }
      } else if (existingTeam && inServer) {
        // The staff role is gone on Discord, so the card leaves the team page.
        const { error } = await db.from('team').delete().eq('email', existingTeam.email);
        if (error) errors.push(`team remove ${email}: ${error.message}`);
        else teamRemoved += 1;
      } else if (existingTeam) {
        // The member left the server. Keep the last rank for the owner to
        // review, but drop Verified and mark the card as Left Discord.
        const nextTeamRanks = mergeRanks(existingTeam.ranks, false);
        const nextTeamData = {
          ...(existingTeam.data || {}),
          discord: { linked: true, verified: false, in_server: false }
        };
        const teamPatch = {};
        if (!sameList(existingTeam.ranks, nextTeamRanks)) teamPatch.ranks = nextTeamRanks;
        if (!sameDiscordState(existingTeam.data?.discord, true, false, false)) teamPatch.data = nextTeamData;
        if (Object.keys(teamPatch).length) {
          teamPatch.updated_at = new Date().toISOString();
          const { error } = await db.from('team').update(teamPatch).eq('email', existingTeam.email);
          if (error) errors.push(`team left ${email}: ${error.message}`);
          else teamUpdated += 1;
        }
      }
    }

    // A player may unlink Discord. The identity is gone, so clear the marker
    // on the profile and keep the staff rank as it was.
    for (const profile of profiles || []) {
      if (linkedProfileIds.has(profile.id)) continue;
      if (!profile.data?.discord?.linked) continue;

      const nextRanks = mergeRanks(profile.ranks, false);
      const patch = { data: { ...(profile.data || {}), discord: { linked: false, verified: false, in_server: false } } };
      if (!sameList(profile.ranks, nextRanks)) patch.ranks = nextRanks;
      const { error } = await db.from('profiles').update(patch).eq('id', profile.id);
      if (error) errors.push(`unlink profile ${profile.id}: ${error.message}`);

      const email = String(profile.email || '').toLowerCase();
      const existingTeam = email ? teamByEmail.get(email) : null;
      if (existingTeam) {
        const teamPatch = {
          ranks: mergeRanks(existingTeam.ranks, false),
          data: { ...(existingTeam.data || {}), discord: { linked: false, verified: false, in_server: false } },
          updated_at: new Date().toISOString()
        };
        const { error: teamUnlinkError } = await db.from('team').update(teamPatch).eq('email', existingTeam.email);
        if (teamUnlinkError) errors.push(`unlink team ${email}: ${teamUnlinkError.message}`);
      }

      // The e-mail role is merged into the badge list by getUserMetadata, so
      // an old Verified tag there would survive the unlink.
      const emailRole = email ? emailRoleByEmail.get(email) : null;
      if (emailRole) {
        const nextEmailRanks = mergeRanks(emailRole.ranks, false);
        if (!sameList(emailRole.ranks, nextEmailRanks)) {
          const { error: emailUnlinkError } = await db
            .from('email_roles')
            .update({ ranks: nextEmailRanks })
            .eq('email', emailRole.email);
          if (emailUnlinkError) errors.push(`unlink email_roles ${email}: ${emailUnlinkError.message}`);
        }
      }
    }

    console.log(`[Role sync] members=${membersById.size} linked=${linked} profiles=${profilesChanged} emailRoles=${emailRolesChanged} team=+${teamAdded}/~${teamUpdated}/-${teamRemoved}`);
    if (errors.length) {
      console.error(`[Role sync] ${errors.length} write error(s): ${errors.join(' | ')}`);
    }
    return json(200, {
      ok: true,
      members: membersById.size,
      linked,
      profilesChanged,
      emailRolesChanged,
      teamAdded,
      teamUpdated,
      teamRemoved,
      errors
    });
  } catch (error) {
    console.error('[Role sync] failed:', error);
    return json(500, { ok: false, error: error.message });
  }
};
