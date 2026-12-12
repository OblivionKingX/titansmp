// supabase-client.js
// Core Supabase client plus small compatibility helpers that replace the
// Firebase Auth / Storage / Functions / Firestore calls used by the site.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_BUCKET, FIREBASE_WEB_CONFIG } from './supabase-config.js?v=20261211c';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    flowType: 'pkce'
  },
  realtime: { params: { eventsPerSecond: 20 } }
});

export const app = { name: 'VireonNetwork', supabase };
export const db = { __type: 'supabase-db', client: supabase };
export const fs = { __type: 'supabase-firestore', client: supabase };
export const storage = { __type: 'supabase-storage', bucket: SUPABASE_BUCKET };
export const functions = { __type: 'supabase-functions', url: `${SUPABASE_URL}/functions/v1` };

export function initializeApp() { return app; }
export function getApps() { return [app]; }
export function getApp() { return app; }
export function getAuth() { return auth; }
export function getDatabase() { return db; }
export function getFirestore() { return fs; }
export function getStorage() { return storage; }
export function getFunctions() { return functions; }

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const AUTH_ERROR_CODES = {
  invalid_credentials: 'auth/invalid-credential',
  invalid_grant: 'auth/invalid-credential',
  user_not_found: 'auth/user-not-found',
  email_not_confirmed: 'auth/email-not-confirmed',
  otp_expired: 'auth/otp-expired',
  invalid_otp: 'auth/invalid-otp',
  weak_password: 'auth/weak-password',
  user_already_exists: 'auth/email-already-in-use',
  email_exists: 'auth/email-already-in-use',
  email_address_invalid: 'auth/invalid-email',
  validation_failed: 'auth/invalid-email',
  over_email_send_rate_limit: 'auth/too-many-requests',
  over_request_rate_limit: 'auth/too-many-requests',
  rate_limit_exceeded: 'auth/too-many-requests'
};

function authError(error) {
  if (!error) return error;
  const mapped = AUTH_ERROR_CODES[error.code] || AUTH_ERROR_CODES[error.error_code] || null;
  const err = new Error(error.message || 'Authentication failed');
  err.code = mapped || `auth/${error.code || 'unknown'}`;
  err.status = error.status;
  err.original = error;
  return err;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

let currentSession = null;
let currentUser = null;
const authListeners = new Set();

function toUser(user) {
  if (!user) return null;
  const meta = user.user_metadata || {};
  return {
    uid: user.id,
    id: user.id,
    email: user.email,
    emailRaw: user.email,
    displayName: meta.display_name || meta.full_name || meta.name || null,
    photoURL: meta.avatar_url || meta.picture || null,
    emailVerified: Boolean(user.email_confirmed_at || user.confirmed_at),
    phoneNumber: user.phone || null,
    raw: user,
    getIdToken: async () => currentSession?.access_token || null,
    getIdTokenResult: async () => ({ token: currentSession?.access_token || null }),
    reload: async () => { await refreshSession(); },
    getIdTokenRaw: () => currentSession?.access_token || null
  };
}

function emitAuth() {
  authListeners.forEach((cb) => {
    try { cb(currentUser); } catch (err) { console.error('[Auth] listener failed', err); }
  });
}

async function refreshSession() {
  const { data } = await supabase.auth.getSession();
  currentSession = data?.session || null;
  currentUser = toUser(currentSession?.user);
  return currentUser;
}

supabase.auth.onAuthStateChange((_event, session) => {
  currentSession = session || null;
  currentUser = toUser(currentSession?.user);
  // Defer so listeners that call other Supabase APIs are not blocked by the
  // internal auth lock.
  setTimeout(emitAuth, 0);
});

export const auth = {
  get currentUser() { return currentUser; },
  get session() { return currentSession; },
  get ready() { return readyPromise; },
  onAuthStateChanged(_a, maybeCb) { return onAuthStateChanged(_a, maybeCb); },
  signOut() { return signOut(); },
  signInWithEmailAndPassword(_a, email, password) { return signInWithEmailAndPassword(_a, email, password); },
  createUserWithEmailAndPassword(_a, email, password, metadata) { return createUserWithEmailAndPassword(_a, email, password, metadata); },
  verifySignupCode(email, token) { return verifySignupCode(email, token); },
  resendSignupCode(email) { return resendSignupCode(email); },
  updateProfile(user, profile) { return updateProfile(user, profile); },
  signInWithPopup(_a, provider) { return signInWithPopup(_a, provider); },
  get currentUserToken() { return currentSession?.access_token || null; }
};

const readyPromise = refreshSession();

export function onAuthStateChanged(_authOrCb, maybeCb) {
  const cb = typeof _authOrCb === 'function' ? _authOrCb : maybeCb;
  if (typeof cb !== 'function') return () => {};
  authListeners.add(cb);
  readyPromise.then(() => { try { cb(currentUser); } catch (err) { console.error(err); } });
  return () => authListeners.delete(cb);
}

export async function signInWithEmailAndPassword(_auth, email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw authError(error);
  await refreshSession();
  return { user: currentUser, credential: data };
}

export async function createUserWithEmailAndPassword(_auth, email, password, metadata = {}) {
  const options = Object.keys(metadata).length ? { data: metadata } : undefined;
  const { data, error } = await supabase.auth.signUp({ email, password, options });
  if (error) throw authError(error);
  await refreshSession();
  return { user: toUser(data.user), session: data.session };
}

// Check the code from the "Confirm sign up" email. On success Supabase
// returns a session, so the new account is signed in and can save its profile.
export async function verifySignupCode(email, token) {
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'signup' });
  if (error) throw authError(error);
  await refreshSession();
  return { user: toUser(data.user), session: data.session };
}

// Send the sign-up code again. Supabase limits this to one mail each minute.
export async function resendSignupCode(email) {
  const { error } = await supabase.auth.resend({ type: 'signup', email });
  if (error) throw authError(error);
  return true;
}

export async function updateProfile(user, profile) {
  const data = {};
  if (profile.displayName !== undefined) data.display_name = profile.displayName;
  if (profile.photoURL !== undefined) data.avatar_url = profile.photoURL;
  const { error } = await supabase.auth.updateUser({ data });
  if (error) throw authError(error);
  await refreshSession();
  return { user: currentUser };
}

export async function signOut(_auth) {
  const { error } = await supabase.auth.signOut();
  if (error) throw authError(error);
  currentSession = null;
  currentUser = null;
  emitAuth();
}

export class GoogleAuthProvider {
  constructor() { this.providerId = 'google.com'; this.params = {}; }
  setCustomParameters(params) { this.params = params || {}; return this; }
  addScope(scope) { this.scope = scope; return this; }
}

const FIREBASE_SDK_VERSION = '10.12.5';
let firebaseAuthPromise = null;

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') { resolve(); return; }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Could not load ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => { script.dataset.loaded = 'true'; resolve(); };
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

async function getFirebaseAuth() {
  if (!firebaseAuthPromise) {
    firebaseAuthPromise = (async () => {
      if (!window.firebase?.auth) {
        await loadScriptOnce(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app-compat.js`);
        await loadScriptOnce(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth-compat.js`);
      }
      if (!window.firebase?.auth) throw new Error('Google sign-in is not available right now.');
      const appName = 'titan-google';
      const firebaseApp = window.firebase.apps.find((item) => item.name === appName)
        || window.firebase.initializeApp(FIREBASE_WEB_CONFIG, appName);
      return firebaseApp.auth();
    })().catch((error) => {
      firebaseAuthPromise = null;
      throw error;
    });
  }
  return firebaseAuthPromise;
}

function firebaseAuthError(error) {
  const err = new Error(error?.message || 'Google sign-in failed.');
  err.code = error?.code || 'auth/unknown';
  err.original = error;
  return err;
}

/**
 * Google sign-in. The Firebase popup runs the Google account picker for the
 * project's OAuth client and returns a Google ID token. Supabase verifies that
 * token, so the client secret is never used in the browser.
 */
export async function signInWithPopup(_auth, provider) {
  let firebaseAuth;
  try {
    firebaseAuth = await getFirebaseAuth();
  } catch (error) {
    throw firebaseAuthError(error);
  }

  const googleProvider = new window.firebase.auth.GoogleAuthProvider();
  const hint = provider?.params?.login_hint;
  if (hint) googleProvider.setCustomParameters({ login_hint: hint });

  let result;
  try {
    result = await firebaseAuth.signInWithPopup(googleProvider);
  } catch (error) {
    throw firebaseAuthError(error);
  }

  const idToken = result?.credential?.idToken;
  if (!idToken) {
    try { await firebaseAuth.signOut(); } catch (_) { /* ignore */ }
    const err = new Error('Google did not return an ID token.');
    err.code = 'auth/no-id-token';
    throw err;
  }

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'google',
    token: idToken
  });

  // The Firebase session is only a bridge to the Google token.
  try { await firebaseAuth.signOut(); } catch (_) { /* ignore */ }

  if (error) throw authError(error);
  await refreshSession();
  return { user: currentUser || data.user, credential: result.credential };
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export function sRef(_storage, path) {
  return { __type: 'storage-ref', bucket: SUPABASE_BUCKET, path };
}

export async function uploadBytes(storageRef, file, _meta) {
  const path = storageRef.path;
  const { error } = await supabase.storage
    .from(storageRef.bucket || SUPABASE_BUCKET)
    .upload(path, file, { upsert: true, contentType: file?.type || undefined });
  if (error) throw error;
  return { ref: storageRef, metadata: { fullPath: path } };
}

export async function getDownloadURL(storageRef) {
  const { data } = supabase.storage
    .from(storageRef.bucket || SUPABASE_BUCKET)
    .getPublicUrl(storageRef.path);
  if (!data?.publicUrl) throw new Error('Could not build the public URL');
  return data.publicUrl;
}

// ---------------------------------------------------------------------------
// Callable functions
// ---------------------------------------------------------------------------

const ROLE_ACTIONS = ['getUserRole', 'setUserRole', 'listUsers'];

function kebab(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export function httpsCallable(_functionsOrName, maybeName) {
  const name = typeof _functionsOrName === 'string' ? _functionsOrName : maybeName;

  return async (payload = {}) => {
    if (ROLE_ACTIONS.includes(name)) {
      const { data, error } = await supabase.rpc('role_admin', { p_action: name, p_payload: payload });
      if (error) throw error;
      return { data };
    }

    const token = currentSession?.access_token || SUPABASE_ANON_KEY;
    const response = await fetch(`${functions.url}/${kebab(name)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) { json = { raw: text }; }

    if (!response.ok) {
      const err = new Error(json?.error || `Function ${name} failed (${response.status})`);
      err.status = response.status;
      err.details = json;
      throw err;
    }
    return { data: json };
  };
}

// ---------------------------------------------------------------------------
// Firestore-compatible layer
// ---------------------------------------------------------------------------

export const serverTimestamp = () => ({ __op: 'timestamp' });
export const fsTimestamp = serverTimestamp;

export function collection(_fs, name) {
  return { __type: 'collection', name };
}

export function doc(fsOrCollection, name, id) {
  if (fsOrCollection && fsOrCollection.__type === 'collection') {
    return { __type: 'doc', name: fsOrCollection.name, id };
  }
  return { __type: 'doc', name, id };
}

export function where(field, op, value) {
  return { __type: 'where', field, op, value };
}

export function orderBy(field, direction = 'asc') {
  return { __type: 'order', field, direction };
}

export function limit(n) {
  return { __type: 'limit', n };
}

export function fQuery(collectionRef, ...constraints) {
  return { ...collectionRef, constraints };
}

export const fOrderBy = orderBy;
export const fQueryFn = fQuery;

class DocSnapshot {
  constructor(id, data) { this.id = id; this._data = data ?? null; }
  exists() { return this._data !== null; }
  data() { return this._data === null ? undefined : clone(this._data); }
  get(field) { return this._data ? this._data[field] : undefined; }
}

class QuerySnapshot {
  constructor(docs) { this.docs = docs; }
  forEach(cb) { this.docs.forEach(cb); }
  get empty() { return this.docs.length === 0; }
  get size() { return this.docs.length; }
}

function clone(value) {
  if (value === undefined || value === null) return value;
  if (typeof structuredClone === 'function') {
    try { return structuredClone(value); } catch (_) { /* fall through */ }
  }
  return JSON.parse(JSON.stringify(value));
}

function toIso(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return new Date(value).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Collection definitions for the Firestore-compatible API.
const FS_COLLECTIONS = {
  users: {
    table: 'profiles',
    pk: 'id',
    toDoc: (row) => {
      // Extra JSON can hold anything the player typed. It must never win over
      // the real columns, and it must never carry a role. A player was able to
      // store data.role = 'owner' and show it in the site.
      const extra = { ...(row.data || {}) };
      ['role', 'rank', 'ranks', 'email', 'username', 'pfp', 'photoURL', 'avatar'].forEach((key) => {
        delete extra[key];
      });
      return {
        ...extra,
        username: row.username || null,
        email: row.email || null,
        role: row.rank || 'member',
        ranks: row.ranks || [],
        pfp: row.pfp_url || null,
        photoURL: row.pfp_url || null,
        avatar: row.pfp_url || null,
        updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null
      };
    },
    fromDoc: (data) => {
      const patch = {};
      if (data.role !== undefined) patch.rank = String(data.role).toLowerCase();
      if (data.rank !== undefined) patch.rank = String(data.rank).toLowerCase();
      if (data.ranks !== undefined) patch.ranks = Array.isArray(data.ranks) ? data.ranks : [];
      if (data.username !== undefined) patch.username = data.username;
      if (data.email !== undefined) patch.email = String(data.email).toLowerCase();
      if (data.pfp !== undefined) patch.pfp_url = data.pfp;
      if (data.photoURL !== undefined) patch.pfp_url = data.photoURL;
      if (data.bio !== undefined) patch.bio = data.bio;
      if (data.updatedAt !== undefined) patch.updated_at = toIso(data.updatedAt);
      return patch;
    }
  },
  team: {
    table: 'team',
    pk: 'email',
    toDoc: (row) => ({
      username: row.username || null,
      role: row.role || null,
      pfp: row.pfp || null,
      ranks: row.ranks || [],
      email: row.email,
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null,
      ...(row.data || {})
    }),
    fromDoc: (data) => {
      const patch = {};
      const map = { username: 'username', role: 'role', pfp: 'pfp', ranks: 'ranks' };
      Object.entries(map).forEach(([key, col]) => {
        if (data[key] !== undefined) patch[col] = data[key];
      });
      if (data.updatedAt !== undefined) patch.updated_at = toIso(data.updatedAt);
      return patch;
    }
  },
  email_roles: {
    table: 'email_roles',
    pk: 'email',
    toDoc: (row) => ({
      role: row.role || null,
      ranks: row.ranks || [],
      email: row.email,
      updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : null
    }),
    fromDoc: (data) => {
      const patch = {};
      if (data.role !== undefined) patch.role = String(data.role).toLowerCase();
      if (data.ranks !== undefined) patch.ranks = Array.isArray(data.ranks) ? data.ranks : [];
      if (data.updatedAt !== undefined) patch.updated_at = toIso(data.updatedAt);
      return patch;
    }
  }
};

function fsCollectionDef(name) {
  const def = FS_COLLECTIONS[name];
  if (!def) throw new Error(`Unknown collection "${name}"`);
  return def;
}

async function fsFetchAll(def) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(def.table)
      .select('*')
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return rows;
}

export async function getDoc(docRef) {
  if (!docRef || docRef.__type !== 'doc') throw new Error('getDoc expects a document reference');
  const def = fsCollectionDef(docRef.name);
  if (def.pk === 'id' && !UUID_RE.test(String(docRef.id))) return new DocSnapshot(docRef.id, null);

  const { data, error } = await supabase
    .from(def.table)
    .select('*')
    .eq(def.pk, docRef.id)
    .maybeSingle();
  if (error) throw error;
  return new DocSnapshot(docRef.id, data ? def.toDoc(data) : null);
}

export async function setDoc(docRef, data, options = {}) {
  return writeDoc(docRef, data, options, false);
}

export async function updateDoc(docRef, data) {
  return writeDoc(docRef, data, { merge: true }, true);
}

function resolveOps(value) {
  if (Array.isArray(value)) return value.map(resolveOps);
  if (value && typeof value === 'object') {
    if (value.__op === 'timestamp') return new Date().toISOString();
    if (typeof value.__op === 'string') return null;
    const out = {};
    Object.entries(value).forEach(([key, entry]) => { out[key] = resolveOps(entry); });
    return out;
  }
  return value;
}

async function writeDoc(docRef, data, options, mustExist) {
  if (!docRef || docRef.__type !== 'doc') throw new Error('Expected a document reference');
  const def = fsCollectionDef(docRef.name);
  const patch = def.fromDoc(resolveOps(data || {}));

  if (mustExist) {
    const existing = await getDoc(docRef);
    if (!existing.exists()) throw new Error('No document to update');
  }

  if (def.pk === 'id' && !UUID_RE.test(String(docRef.id))) {
    throw new Error(`Invalid document id "${docRef.id}"`);
  }

  // Update first, insert only when the row is missing. An upsert would need
  // INSERT rights even for rows the caller may only update (RLS).
  if (Object.keys(patch).length) {
    const { data: updated, error: updateError } = await supabase
      .from(def.table)
      .update(patch)
      .eq(def.pk, docRef.id)
      .select(def.pk);
    if (updateError) throw updateError;
    if (updated && updated.length) return undefined;
  } else {
    const existing = await getDoc(docRef);
    if (existing.exists()) return undefined;
  }

  const { error } = await supabase
    .from(def.table)
    .insert({ [def.pk]: docRef.id, ...patch });
  if (error) throw error;

  if (def.table === 'profiles' && patch.username) {
    // Keep the auth display name in sync.
    supabase.auth.updateUser({ data: { display_name: patch.username } }).catch(() => {});
  }
  return undefined;
}

export async function deleteDoc(docRef) {
  const def = fsCollectionDef(docRef.name);
  if (def.pk === 'id' && !UUID_RE.test(String(docRef.id))) return;
  const { error } = await supabase.from(def.table).delete().eq(def.pk, docRef.id);
  if (error) throw error;
}

export async function getDocs(target) {
  if (!target) throw new Error('getDocs expects a collection or query reference');
  const def = fsCollectionDef(target.name);
  const rows = await fsFetchAll(def);
  let docs = rows.map((row) => new DocSnapshot(row[def.pk], def.toDoc(row)));

  (target.constraints || []).forEach((constraint) => {
    if (constraint.__type === 'where') {
      const { field, op, value } = constraint;
      docs = docs.filter((d) => {
        const current = d._data ? d._data[field] : undefined;
        switch (op) {
          case '==': return current === value;
          case '!=': return current !== value;
          case '>': return current > value;
          case '>=': return current >= value;
          case '<': return current < value;
          case '<=': return current <= value;
          case 'in': return Array.isArray(value) && value.includes(current);
          case 'array-contains': return Array.isArray(current) && current.includes(value);
          default: return false;
        }
      });
    } else if (constraint.__type === 'order') {
      const dir = constraint.direction === 'desc' ? -1 : 1;
      docs = docs.sort((a, b) => {
        const av = a._data?.[constraint.field];
        const bv = b._data?.[constraint.field];
        if (av === bv) return 0;
        return av > bv ? dir : -dir;
      });
    } else if (constraint.__type === 'limit') {
      docs = docs.slice(0, constraint.n);
    }
  });

  return new QuerySnapshot(docs);
}

// Shorthands used by a few admin screens.
export const fsDoc = doc;
export const fsGetDoc = getDoc;
export const fsSetDoc = setDoc;
export const fsUpdateDoc = updateDoc;
export const fsDeleteDoc = deleteDoc;
export const fsCollection = collection;
export const fsGetDocs = getDocs;
export const fsWhere = where;
export const fsLimit = limit;

export { toIso, clone, UUID_RE };
