// discord-auth.js
// Discord sign-in, account linking and the linked-name lookup.
// Supabase runs the OAuth flow, so no Discord secret touches the browser.

// Same module URL as the rest of the site, so one Supabase client is shared.
import { supabase } from './supabase-client.js?v=20261211c';

const LOGIN_FLAG = 'vn_discord_login';

function currentPageUrl() {
  return window.location.origin + window.location.pathname;
}

function readParams() {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const pick = (key) => query.get(key) || hash.get(key) || '';
  return {
    error: pick('error'),
    code: pick('error_code'),
    description: pick('error_description')
  };
}

// Start the normal "log in with Discord" flow. Supabase sends the player to
// Discord, then back to this page with a session.
export async function signInWithDiscord() {
  sessionStorage.setItem(LOGIN_FLAG, '1');
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'discord',
    options: {
      redirectTo: currentPageUrl(),
      scopes: 'identify email'
    }
  });
  if (error) {
    sessionStorage.removeItem(LOGIN_FLAG);
    throw error;
  }
}

// Attach Discord to the account that is signed in now. Works for e-mail and
// Google accounts too, so staff can match a site account to a Discord user.
export async function linkDiscord() {
  const target = new URL('profile-settings.html', window.location.href);
  target.searchParams.set('discord', 'linked');
  const { error } = await supabase.auth.linkIdentity({
    provider: 'discord',
    options: {
      redirectTo: target.href,
      scopes: 'identify email'
    }
  });
  if (error) throw error;
}

export async function unlinkDiscord() {
  const { data, error } = await supabase.auth.getUserIdentities();
  if (error) throw error;
  const identity = (data?.identities || []).find((item) => item.provider === 'discord');
  if (!identity) return false;
  const { error: unlinkError } = await supabase.auth.unlinkIdentity(identity);
  if (unlinkError) throw unlinkError;
  return true;
}

// Read the Discord link of the signed-in player. The Netlify function has the
// secret key and returns the clean name; the local preview has no functions,
// so we fall back to the session's own identity list.
export async function readDiscord() {
  const { data } = await supabase.auth.getSession();
  const session = data?.session;
  if (!session) return { linked: false, methods: 0 };

  try {
    const res = await fetch('/.netlify/functions/discord-profile', {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.access_token}` }
    });
    if (res.ok) {
      const body = await res.json();
      if (body && typeof body.linked === 'boolean') return body;
    }
  } catch (_) {
    // No functions on a plain local server. Use the session data below.
  }
  return readFromSession();
}

async function readFromSession() {
  const { data } = await supabase.auth.getUserIdentities();
  const identities = data?.identities || [];
  const identity = identities.find((item) => item.provider === 'discord');
  const info = identity?.identity_data || {};
  const session = (await supabase.auth.getSession())?.data?.session;
  const meta = session?.user?.user_metadata || {};
  const claims = meta.custom_claims || {};
  return {
    linked: Boolean(identity),
    id: String(info.sub || identity?.id || ''),
    username: info.preferred_username || info.username || '',
    // Discord sends the clean display name in the user metadata.
    name: meta.display_name || claims.global_name || info.global_name || info.full_name || info.name || '',
    methods: identities.length
  };
}

// Give the player the Discord role that opens the chat channels, or take it
// away again. The function holds the bot token, so the browser cannot do this
// by itself. Returns { ok, reason }.
export async function syncDiscordRole(action = 'grant') {
  const { data } = await supabase.auth.getSession();
  const session = data?.session;
  if (!session) return { ok: false, reason: 'not_linked' };

  try {
    const res = await fetch('/.netlify/functions/discord-verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`
      },
      body: JSON.stringify({ action })
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body && typeof body.ok === 'boolean') return body;
    return { ok: false, reason: body?.reason || 'failed' };
  } catch (_) {
    return { ok: false, reason: 'offline' };
  }
}

// True once, right after a Discord login comes back, so the page can finish
// the account setup. A failed login keeps the flag for the error message.
export function consumeDiscordLoginFlag() {
  if (sessionStorage.getItem(LOGIN_FLAG) !== '1') return false;
  sessionStorage.removeItem(LOGIN_FLAG);
  return true;
}

// Read the error that Discord or Supabase put in the URL. Returns null when
// the return was clean.
export function readDiscordReturn() {
  const { error, code, description } = readParams();
  if (!error && !code && !description) return null;

  const key = code || error;
  const messages = {
    access_denied: 'You cancelled the Discord window. Nothing changed.',
    identity_already_exists: 'That Discord account is already linked to another site account.',
    identity_not_found: 'That Discord account is not linked to this site account.',
    email_exists: 'An account with this email already exists. Log in to it first, then link Discord.',
    user_already_exists: 'An account with this email already exists. Log in to it first, then link Discord.',
    invalid_credentials: 'Discord did not accept the login. Try again.',
    server_error: 'Discord could not finish the sign-in. Try again.',
    validation_failed: 'Discord did not send the account details the site needs. Try again.'
  };

  return {
    code: key,
    message: messages[key] || String(description || error).replace(/\+/g, ' ') || 'Discord sign-in did not finish. Try again.'
  };
}

// Remove the one-time OAuth values from the address bar.
export function clearDiscordParams() {
  const url = new URL(window.location.href);
  ['code', 'state', 'error', 'error_code', 'error_description', 'discord'].forEach((key) => {
    url.searchParams.delete(key);
  });
  const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
  ['access_token', 'refresh_token', 'expires_in', 'token_type', 'type', 'provider_token', 'error', 'error_code', 'error_description'].forEach((key) => {
    hash.delete(key);
  });
  url.hash = hash.toString() ? `#${hash.toString()}` : '';
  const clean = url.pathname + (url.search || '') + (url.hash || '');
  window.history.replaceState({}, '', clean);
}
