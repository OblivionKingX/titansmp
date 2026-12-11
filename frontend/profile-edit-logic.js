// Edit profile panel, opened from the profile page.
import './supabase-global.js?v=20261211c';
import { getUserMetadata } from './user-metadata-logic.js?v=20261211c';
import { updateProfile } from './supabase-global.js?v=20261211c';

const { auth, db, ref, update } = window.supabaseApp;

const DEFAULT_PFP = 'https://cdn.pfps.gg/pfps/2331-minecraft-cat.png';
const MAX_BANNER_CHARS = 900000;

const state = {
    meta: null,
    pfpMode: 'skin',
    pfpFile: null,
    banner: null,
    bannerFocus: 0.5,
    bannerSource: null,
    bannerRemove: false,
    bannerDirty: false,
    bannerJob: null
};

const $ = (id) => document.getElementById(id);

function skinUrl(name) {
    return name ? `https://minotar.net/avatar/${encodeURIComponent(name)}/100` : DEFAULT_PFP;
}

function compressBanner(file, maxW = 1600, maxH = 525, focus = 0.5) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const ratio = Math.max(maxW / img.width, maxH / img.height);
                const w = Math.round(img.width * ratio);
                const h = Math.round(img.height * ratio);
                const canvas = document.createElement('canvas');
                canvas.width = maxW;
                canvas.height = maxH;
                const ctx = canvas.getContext('2d');
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'high';
                const dy = (maxH - h) * Math.min(1, Math.max(0, focus));
                ctx.drawImage(img, (maxW - w) / 2, dy, w, h);
                let out = canvas.toDataURL('image/jpeg', 0.86);
                if (out.length > MAX_BANNER_CHARS) out = canvas.toDataURL('image/jpeg', 0.72);
                if (out.length > MAX_BANNER_CHARS) out = canvas.toDataURL('image/jpeg', 0.6);
                resolve(out);
            };
            img.onerror = () => reject(new Error('Could not read that image.'));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('Could not read that file.'));
        reader.readAsDataURL(file);
    });
}

function compressImage(file, maxSize = 256, quality = 0.8) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let w = img.width, h = img.height;
                if (w > h) { h = Math.round(h * maxSize / w); w = maxSize; }
                else { w = Math.round(w * maxSize / h); h = maxSize; }
                canvas.width = w;
                canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = () => reject(new Error('Could not read that image.'));
            img.src = e.target.result;
        };
        reader.onerror = () => reject(new Error('Could not read that file.'));
        reader.readAsDataURL(file);
    });
}

function say(text, good = false) {
    const box = $('edit-msg');
    if (!box) return;
    box.textContent = text || '';
    box.style.color = good ? '#8fd18a' : '#e9b949';
}

function setBannerPreview(url, focus = 0.5) {
    const box = $('edit-banner');
    if (!box) return;
    box.classList.toggle('has-image', Boolean(url));
    box.style.backgroundImage = url ? `url("${url}")` : 'none';
    box.style.backgroundPosition = `50% ${Math.round(focus * 100)}%`;
    $('edit-banner-up').hidden = !state.bannerSource;
    $('edit-banner-down').hidden = !state.bannerSource;
}

function setPfp(url, mode) {
    state.pfpMode = mode;
    $('edit-pfp').src = url || DEFAULT_PFP;
}

function buildModal() {
    if ($('edit-profile-overlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'edit-profile-overlay';
    overlay.className = 'edit-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Edit profile');
    overlay.innerHTML = `
      <div class="edit-card">
        <div class="edit-head">
          <h2>Edit profile</h2>
          <button type="button" class="edit-close" id="edit-close" aria-label="Close">&times;</button>
        </div>
        <div class="edit-body">
          <div>
            <div class="edit-label">Banner</div>
            <div class="edit-banner" id="edit-banner">
              <span class="edit-banner-empty">No banner yet</span>
              <div class="edit-banner-head">
                <img id="edit-banner-head" alt="">
                <span id="edit-banner-name">Your name</span>
              </div>
              <button type="button" class="edit-banner-btn" id="edit-banner-pick"><i class="fas fa-image"></i> Change image</button>
            </div>
            <input type="file" id="edit-banner-file" accept="image/*" hidden>
            <div class="edit-row" style="margin-top:8px">
              <button type="button" class="edit-btn" id="edit-banner-up" hidden>Move up</button>
              <button type="button" class="edit-btn" id="edit-banner-down" hidden>Move down</button>
              <button type="button" class="edit-btn" id="edit-banner-remove">Remove banner</button>
            </div>
          </div>

          <div>
            <label class="edit-label" for="edit-name">Minecraft name</label>
            <input id="edit-name" class="edit-input" maxlength="16" autocomplete="off" spellcheck="false" placeholder="Your name">
          </div>

          <div>
            <div class="edit-label">Picture</div>
            <div class="edit-pfp-row">
              <img id="edit-pfp" class="edit-pfp" alt="">
              <div class="edit-pfp-actions">
                <button type="button" class="edit-btn" id="edit-pfp-skin">Use my skin</button>
                <button type="button" class="edit-btn" id="edit-pfp-upload">Upload picture</button>
              </div>
            </div>
            <input type="file" id="edit-pfp-file" accept="image/*" hidden>
          </div>

          <div>
            <label class="edit-label" for="edit-bio">About me</label>
            <textarea id="edit-bio" class="edit-textarea" maxlength="300" placeholder="Tell people about you"></textarea>
          </div>

          <div class="edit-msg" id="edit-msg"></div>
        </div>
        <div class="edit-foot">
          <button type="button" class="edit-btn" id="edit-cancel">Cancel</button>
          <button type="button" class="edit-btn primary" id="edit-save">Save changes</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) closeEditor();
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && overlay.classList.contains('active')) closeEditor();
    });

    $('edit-close').onclick = closeEditor;
    $('edit-cancel').onclick = closeEditor;
    $('edit-save').onclick = saveProfile;

    $('edit-banner-pick').onclick = () => $('edit-banner-file').click();
    $('edit-banner-file').onchange = (e) => handleBannerFile(e.target.files[0]);
    $('edit-banner-up').onclick = () => nudgeBanner(-0.1);
    $('edit-banner-down').onclick = () => nudgeBanner(0.1);
    $('edit-banner-remove').onclick = () => {
        state.banner = null;
        state.bannerRemove = true;
        state.bannerSource = null;
        state.bannerDirty = false;
        setBannerPreview(null);
        say('The banner will be removed when you save.');
    };

    $('edit-pfp-upload').onclick = () => {
        state.pfpFile = null;
        $('edit-pfp-file').value = '';
        $('edit-pfp-file').click();
    };
    $('edit-pfp-file').onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
            say('That picture is too large. Max 2MB.');
            $('edit-pfp-file').value = '';
            return;
        }
        state.pfpFile = file;
        const reader = new FileReader();
        reader.onload = (re) => {
            setPfp(re.target.result, 'upload');
            $('edit-banner-head').src = re.target.result;
        };
        reader.readAsDataURL(file);
    };
    $('edit-pfp-skin').onclick = () => {
        state.pfpFile = null;
        $('edit-pfp-file').value = '';
        const name = $('edit-name').value.trim() || state.meta?.username || '';
        setPfp(skinUrl(name), 'skin');
        $('edit-banner-head').src = skinUrl(name);
        say('Your Minecraft skin will be used.');
    };

    $('edit-name').addEventListener('input', () => {
        const name = $('edit-name').value.trim();
        $('edit-banner-name').textContent = name || 'Your name';
        if (state.pfpMode === 'skin') {
            setPfp(skinUrl(name), 'skin');
            $('edit-banner-head').src = skinUrl(name);
        }
    });
}

async function handleBannerFile(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
        say('Choose an image file.');
        return;
    }
    if (file.size > 8 * 1024 * 1024) {
        say('That picture is too large. Max 8MB.');
        return;
    }
    state.bannerSource = file;
    state.bannerFocus = 0.5;
    state.bannerDirty = false;
    say('Preparing the banner...', true);

    state.bannerJob = (async () => {
        try {
            const dataUrl = await compressBanner(file, 1600, 525, state.bannerFocus);
            if (dataUrl.length > MAX_BANNER_CHARS) {
                state.banner = null;
                say('That picture is too detailed. Try a smaller one.');
                return;
            }
            state.banner = dataUrl;
            state.bannerRemove = false;
            setBannerPreview(dataUrl, state.bannerFocus);
            say('Banner ready.', true);
        } catch (err) {
            say(err.message || 'Could not read that image.');
        } finally {
            $('edit-banner-file').value = '';
        }
    })();

    await state.bannerJob;
    state.bannerJob = null;
}

function nudgeBanner(delta) {
    if (!state.bannerSource) return;
    state.bannerFocus = Math.min(1, Math.max(0, state.bannerFocus + delta));
    state.bannerDirty = true;
    setBannerPreview(state.banner, state.bannerFocus);
}

export function initProfileEditor() {
    buildModal();
    const btn = document.getElementById('edit-profile-btn');
    if (btn) btn.onclick = () => openProfileEditor();
}

export async function openProfileEditor() {
    buildModal();
    const user = auth.currentUser;
    if (!user) return;

    const overlay = $('edit-profile-overlay');
    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
    say('');
    $('edit-close').focus();

    const meta = (await getUserMetadata(user.uid)) || {};
    state.meta = meta;
    state.banner = meta.bannerUrl || null;
    state.bannerRemove = false;
    state.bannerSource = null;
    state.bannerFocus = 0.5;
    state.bannerDirty = false;
    state.pfpFile = null;

    const name = meta.username || '';
    const bio = meta.bio && meta.bio !== 'No bio yet.' ? meta.bio : '';
    $('edit-name').value = name;
    $('edit-bio').value = bio;
    $('edit-banner-name').textContent = name || 'Your name';

    const pfp = meta.pfpUrl || skinUrl(name);
    setPfp(pfp, pfp.includes('minotar.net') ? 'skin' : 'upload');
    $('edit-banner-head').src = pfp;
    setBannerPreview(meta.bannerUrl || null, 0.5);
}

export function closeEditor() {
    const overlay = $('edit-profile-overlay');
    if (!overlay) return;
    overlay.classList.remove('active');
    document.body.style.overflow = '';
}

async function saveProfile() {
    const user = auth.currentUser;
    if (!user) return;
    const name = $('edit-name').value.trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
        say('Use 3 to 16 letters, numbers or underscores for your name.');
        $('edit-name').focus();
        return;
    }

    const btn = $('edit-save');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    say('Saving...', true);

    try {
        if (state.bannerJob) await state.bannerJob;
        if (state.bannerSource && (state.bannerDirty || !state.banner)) {
            const dataUrl = await compressBanner(state.bannerSource, 1600, 525, state.bannerFocus);
            if (dataUrl.length <= MAX_BANNER_CHARS) {
                state.banner = dataUrl;
                state.bannerRemove = false;
            }
        }

        let pfp = $('edit-pfp').src;
        if (state.pfpFile) {
            pfp = await compressImage(state.pfpFile);
        }
        if (pfp && pfp.startsWith('data:image') && pfp.length > 600000) {
            throw new Error('That picture is too large. Choose a smaller one.');
        }

        const updates = {};
        updates[`users/${user.uid}/username`] = name;
        updates[`users/${user.uid}/bio`] = $('edit-bio').value.trim();
        updates[`pfp/${user.uid}`] = pfp || DEFAULT_PFP;
        if (state.banner) updates[`banners/${user.uid}`] = state.banner;
        else if (state.bannerRemove) updates[`banners/${user.uid}`] = null;

        await update(ref(db), updates);

        try {
            await updateProfile(user, { displayName: name });
        } catch (nameErr) {
            console.warn('Could not update the auth name:', nameErr.message);
        }

        // Keep the team card in step for staff members.
        try {
            const { fs, doc, setDoc, fsTimestamp } = window.supabaseApp;
            const STAFF_ROLES = ['owner', 'co-owner', 'admin', 'manager', 'mod', 'moderator', 'staff', 'helper', 'developer', 'lead developer', 'builder'];
            const meta = state.meta || {};
            const isStaff = STAFF_ROLES.includes((meta.rank || '').toLowerCase())
                || (meta.ranks || []).some((r) => STAFF_ROLES.includes(r.toLowerCase()));
            if (isStaff && user.email) {
                await setDoc(doc(fs, 'team', user.email.toLowerCase()), {
                    pfp, username: name, role: meta.rank || 'Staff', updatedAt: fsTimestamp()
                }, { merge: true });
            }
        } catch (syncErr) {
            console.warn('Could not update the team card:', syncErr.message);
        }

        closeEditor();
        say('Saved.', true);
        setTimeout(() => window.location.reload(), 500);
    } catch (err) {
        console.error('Profile save failed:', err);
        const duplicate = /duplicate key|profiles_username_key|unique/i.test(err.message || '');
        say(duplicate ? 'That Minecraft name is already taken.' : (err.message || 'Could not save.'));
        btn.disabled = false;
        btn.textContent = 'Save changes';
    }
}
