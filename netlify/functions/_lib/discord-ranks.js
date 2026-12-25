'use strict';

// One place for the Discord role -> website rank map.
// A Discord role is matched by name, and the highest match wins.
// Change a line here when a role on Discord gets a new name.
const RANK_BY_ROLE = {
  owner: 'owner',
  'co-owner': 'co-owner',
  'head admin': 'admin',
  'jr admin': 'manager',
  'head staff': 'manager',
  'sr mod': 'moderator',
  mod: 'moderator',
  'web developer': 'developer',
  developer: 'developer',
  staff: 'staff',
  'trial staff': 'helper',
  'dc staff': 'helper',
  helper: 'helper'
};

// Same levels as public.rank_level() in supabase/schema.sql.
const RANK_LEVELS = {
  owner: 100,
  'co-owner': 90,
  admin: 80,
  manager: 60,
  moderator: 50,
  'lead developer': 45,
  developer: 40,
  staff: 30,
  helper: 20,
  member: 0
};

const RANK_TITLES = {
  owner: 'Owner',
  'co-owner': 'Co-Owner',
  admin: 'Admin',
  manager: 'Manager',
  moderator: 'Moderator',
  'lead developer': 'Lead Developer',
  developer: 'Developer',
  staff: 'Staff',
  helper: 'Helper',
  member: 'Member'
};

// The website rank for a list of Discord role names, or null for no staff role.
function rankFromRoles(roleNames) {
  let best = null;
  for (const raw of roleNames || []) {
    const name = String(raw || '').trim().toLowerCase();
    const rank = RANK_BY_ROLE[name];
    if (!rank) continue;
    if (!best || RANK_LEVELS[rank] > RANK_LEVELS[best]) best = rank;
  }
  return best;
}

function titleForRank(rank) {
  return RANK_TITLES[rank] || 'Member';
}

module.exports = { rankFromRoles, titleForRank, RANK_LEVELS, RANK_TITLES };
