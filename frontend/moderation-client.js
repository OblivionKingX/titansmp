// Shared steps for one punishment case.
// The mini profile card, the Moderation page and the staff forum all use this.
// Every case needs a proof picture, and the proof is copied into the staff-only
// "moderate" forum so the team can talk about it.

export const RANK_LEVEL = {
  owner: 100, 'co-owner': 90, coowner: 90, admin: 80, manager: 60,
  moderator: 50, mod: 50, 'lead developer': 45, developer: 40,
  staff: 30, helper: 20, builder: 20, banned: -10,
  user: 0, member: 0, player: 0
};

export const STAFF_FORUM_ID = 'moderate';

// These ranks may read the staff-only forum. It matches public.is_staff().
export const STAFF_FORUM_ROLES = [
  'owner', 'co-owner', 'coowner', 'admin', 'manager', 'moderator', 'mod',
  'staff', 'helper', 'developer', 'lead developer'
];

export function canReadStaffForum(role, extraRanks = []) {
  const list = [role, ...(Array.isArray(extraRanks) ? extraRanks : [])]
    .map((value) => String(value || '').toLowerCase());
  return list.some((value) => STAFF_FORUM_ROLES.includes(value));
}

export function rankLevel(role) {
  return RANK_LEVEL[String(role || 'member').toLowerCase()] ?? 0;
}

export function canModerateRank(role) {
  return rankLevel(role) >= 50;
}

export function durationText(minutes) {
  const n = Number(minutes);
  if (!n || n < 1) return 'Permanent';
  if (n < 60) return `${n} minute${n === 1 ? '' : 's'}`;
  if (n < 1440) {
    const hours = Math.round(n / 60);
    return `${hours} hour${hours === 1 ? '' : 's'}`;
  }
  const days = Math.round(n / 1440);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export function caseStatus(item) {
  if (!item) return { key: 'missing', label: 'Missing' };
  if (item.status === 'lifted') return { key: 'lifted', label: 'Lifted' };
  const end = item.expiresAt || item.expires_at;
  if (!item.permanent && end && Number(end) <= Date.now()) {
    return { key: 'expired', label: 'Ended' };
  }
  return { key: 'active', label: 'Active' };
}

function api() {
  const found = window.supabaseApp;
  if (!found) throw new Error('The site is not ready. Reload the page.');
  return found;
}

// Read the current user's name once, for the staff forum post.
export function currentStaffName() {
  try {
    const { auth } = api();
    const user = auth && auth.currentUser;
    return (user && (user.displayName || user.email)) || 'Staff';
  } catch (err) {
    return 'Staff';
  }
}

export async function uploadProof(file) {
  const { storage, sRef, uploadBytes, getDownloadURL } = api();
  if (!file) throw new Error('Upload the proof picture first.');
  if (!file.type || !file.type.startsWith('image/')) {
    throw new Error('The proof must be a picture file.');
  }

  const blob = await compressImage(file);
  const path = `proofs/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
  const proofRef = sRef(storage, path);
  await uploadBytes(proofRef, blob, { contentType: 'image/jpeg' });
  return getDownloadURL(proofRef);
}

function compressImage(file, maxSize = 1600, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('The picture could not be read. Try another one.'));
      }, 'image/jpeg', quality);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not a picture. Try another one.'));
    };
    image.src = url;
  });
}

function caseTitle(input, caseId) {
  const label = input.type === 'ban' ? 'Ban' : 'Mute';
  return `[${label}] ${input.player} - case ${caseId}`.slice(0, 140);
}

function caseBody(input, caseId) {
  const label = input.type === 'ban' ? 'Ban' : 'Mute';
  const time = input.permanent ? 'Permanent' : durationText(input.durationMinutes);
  return [
    `[b]Case:[/b] ${caseId}`,
    `[b]Action:[/b] ${label} - ${time}`,
    `[b]Player:[/b] ${input.player}`,
    `[b]Rule:[/b] ${input.reason}`,
    `[b]Proof note:[/b] ${input.proofNote}`,
    `[b]Staff:[/b] ${input.staffName || currentStaffName()}`,
    '',
    `[IMG]${input.proofUrl}[/IMG]`
  ].join('\n');
}

// Copy the case into the staff-only forum. A failure here must not undo the
// punishment, so the caller gets the error text back and shows a warning.
async function postStaffCase(caseId, input) {
  const { db, ref, push, auth } = api();
  const user = auth && auth.currentUser;
  if (!user) throw new Error('The proof was saved, but you must be signed in to open a staff thread.');

  await push(ref(db, `threads/${STAFF_FORUM_ID}`), {
    title: caseTitle(input, caseId),
    content: caseBody(input, caseId),
    authorUid: user.uid,
    authorName: input.staffName || currentStaffName(),
    timestamp: Date.now(),
    lastActivity: Date.now(),
    lastAuthorUid: user.uid,
    status: 'open'
  });
}

export async function issuePunishment(input) {
  const { supabase } = api();
  if (!input || !input.player) throw new Error('Enter the player name.');
  if (!input.proofUrl) throw new Error('Upload the proof picture first.');

  const { data, error } = await supabase.rpc('punish_admin', {
    p_action: 'issue',
    p_payload: {
      player: input.player,
      type: input.type,
      reason: input.reason,
      proofUrl: input.proofUrl,
      proofNote: input.proofNote,
      permanent: Boolean(input.permanent),
      durationMinutes: input.permanent ? null : input.durationMinutes
    }
  });
  if (error) throw new Error(error.message || 'The punishment was not saved.');

  const caseId = (data && (data.caseId || data.id)) || '';
  let threadError = '';
  if (caseId) {
    try {
      await postStaffCase(caseId, input);
    } catch (err) {
      threadError = err.message || 'The staff forum post failed.';
    }
  }

  return { caseId, threadError };
}

export async function liftPunishment(id) {
  const { supabase } = api();
  const { error } = await supabase.rpc('punish_admin', { p_action: 'lift', p_payload: { id } });
  if (error) throw new Error(error.message || 'The punishment was not lifted.');
  return true;
}

export async function decideAppeal(appealId, decision, note = '') {
  const { supabase } = api();
  const { error } = await supabase.rpc('punish_admin', {
    p_action: 'decide',
    p_payload: { appealId, decision, note }
  });
  if (error) throw new Error(error.message || 'The decision was not saved.');
  return true;
}
