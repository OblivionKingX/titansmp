import { getAuth, onAuthStateChanged, updateProfile } from "./supabase-global.js?v=20261210b";
import { getDatabase, ref, update } from "./supabase-global.js?v=20261210b";
import './supabase-global.js?v=20261210b';
import { getUserMetadata } from "./user-metadata-logic.js?v=20261210b";
import './navbar-logic.js?v=20261210b';

const { auth, db } = window.supabaseApp;

/**
 * Compresses an image File to a JPEG dataURL at max 256x256px.
 */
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
                // focus 0 shows the top of the picture, 1 shows the bottom.
                const dy = (maxH - h) * Math.min(1, Math.max(0, focus));
                ctx.drawImage(img, (maxW - w) / 2, dy, w, h);

                // Keep the banner sharp but small enough for the database.
                let out = canvas.toDataURL('image/jpeg', 0.86);
                if (out.length > 900000) out = canvas.toDataURL('image/jpeg', 0.72);
                if (out.length > 900000) out = canvas.toDataURL('image/jpeg', 0.6);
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
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = reject;
            img.src = e.target.result;
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

let currentMode = 'upload';
let currentUser = null;
let selectedFile = null;
let selectedBanner = null;
let removeBanner = false;
let bannerSource = null;   // the file the player picked
let bannerFocus = 0.5;     // which part of the picture shows
let bannerDirty = false;   // the player moved the picture
let bannerJob = null;      // compression still running

const optCustom = document.getElementById('opt-custom');
const optMC = document.getElementById('opt-mc');
const inputCustom = document.getElementById('input-custom');
const inputMC = document.getElementById('input-mc');
const pfpFile = document.getElementById('pfp-file');
const previewImg = document.getElementById('preview-img');
const bioInput = document.getElementById('bio-input');
const mcNameInput = document.getElementById('mc-name-input');
const bannerFile = document.getElementById('banner-file');
const bannerClear = document.getElementById('banner-clear');
const bannerPreview = document.getElementById('banner-preview');
const bannerDrop = document.getElementById('banner-drop');
const bannerPick = document.getElementById('banner-pick');
const bannerUp = document.getElementById('banner-up');
const bannerDown = document.getElementById('banner-down');
const bannerHead = document.getElementById('banner-preview-pfp');
const bannerName = document.getElementById('banner-preview-name');

// Show the banner in a small copy of the real profile head.
function setBannerPreview(url, focus = 0.5) {
    bannerPreview.classList.toggle('has-image', Boolean(url));
    bannerPreview.style.backgroundImage = url ? `url("${url}")` : 'none';
    bannerPreview.style.backgroundPosition = `50% ${Math.round(focus * 100)}%`;
}

function setBannerHead(pfpUrl, name) {
    if (bannerHead && pfpUrl) bannerHead.src = pfpUrl;
    if (bannerName && typeof name === 'string' && name.trim()) bannerName.textContent = name.trim();
}

// A real button opens the picker on every phone browser.
bannerPick.onclick = () => bannerFile.click();

function showNudge(show) {
    bannerUp.hidden = !show;
    bannerDown.hidden = !show;
}

function nudgeBanner(delta) {
    if (!bannerSource) return;
    bannerFocus = Math.min(1, Math.max(0, bannerFocus + delta));
    bannerDirty = true;
    bannerPreview.style.backgroundPosition = `50% ${Math.round(bannerFocus * 100)}%`;
}

bannerUp.onclick = () => nudgeBanner(-0.1);
bannerDown.onclick = () => nudgeBanner(0.1);

async function handleBannerFile(file) {
    if (!file) return;
    if (!file.type || !file.type.startsWith('image/')) {
        showNotif("Choose an image file", "error");
        return;
    }
    if (file.size > 8 * 1024 * 1024) {
        showNotif("Banner is too large (max 8MB)", "error");
        bannerFile.value = '';
        return;
    }
    bannerSource = file;
    bannerFocus = 0.5;
    bannerDirty = false;
    showNudge(true);

    // Keep the job, so Save can wait for it.
    bannerJob = (async () => {
        try {
            showNotif("Preparing banner...", "success");
            const dataUrl = await compressBanner(file, 1600, 525, bannerFocus);
            if (dataUrl.length > 900000) {
                selectedBanner = null;
                showNotif("That image is too detailed. Try a smaller picture.", "error");
                return;
            }
            selectedBanner = dataUrl;
            removeBanner = false;
            setBannerPreview(dataUrl, bannerFocus);
            showNotif("Banner ready. Press Save Changes.", "success");
        } catch (err) {
            console.error('Banner error:', err);
            showNotif(err.message || "Could not read that image", "error");
        } finally {
            bannerFile.value = '';
        }
    })();

    try {
        await bannerJob;
    } finally {
        bannerJob = null;
    }
}
const saveBtn = document.getElementById('save-btn');
const notif = document.getElementById('notification');

// Settings live inside the profile page now.
onAuthStateChanged(auth, async (user) => {
    if (!user) {
        window.location.href = 'index.html';
        return;
    }
    window.location.replace(`profile.html?user=${user.uid}&edit=1`);
});

const DEFAULT_PFP = 'https://cdn.pfps.gg/pfps/2331-minecraft-cat.png';

async function loadSettings() {
    let meta = null;
    try {
        meta = await getUserMetadata(currentUser.uid);
    } catch (err) {
        console.warn('Could not load profile metadata:', err);
    }
    meta = meta || {};

    // Fill read-only
    document.getElementById('email-val').textContent = currentUser.email || 'Unknown';
    document.getElementById('joined-val').textContent = meta.joined || 'Unknown';
    document.getElementById('posts-val').textContent = meta.messageCount || 0;

    // Fill editable
    mcNameInput.value = meta.username || '';
    setBannerPreview(meta.bannerUrl || null);
    showNudge(false);
    bioInput.value = meta.bio && meta.bio !== 'No bio yet.' ? meta.bio : '';
    const pfpUrl = meta.pfpUrl || (meta.username ? `https://minotar.net/avatar/${encodeURIComponent(meta.username)}/100` : DEFAULT_PFP);
    previewImg.src = pfpUrl;
    setBannerHead(pfpUrl, meta.username || 'Your name');

    // Check if it's a minotar URL or other
    if (pfpUrl.includes('minotar.net')) {
        setMode('mc');
        const username = pfpUrl.split('/').pop();
        if (username && username !== '100') {
            document.getElementById('mc-username').value = username;
        }
    } else {
        setMode('upload');
    }

    document.getElementById('settings-loading').style.display = 'none';
    document.getElementById('settings-form-content').style.display = 'block';
}

function setMode(mode) {
    currentMode = mode;
    optCustom.classList.toggle('active', mode === 'upload');
    optMC.classList.toggle('active', mode === 'mc');
    inputCustom.style.display = mode === 'upload' ? 'block' : 'none';
    inputMC.style.display = mode === 'mc' ? 'block' : 'none';
}

optCustom.onclick = () => setMode('upload');
optMC.onclick = () => setMode('mc');

// Handle file selection and preview
pfpFile.onchange = (e) => {
    const file = e.target.files[0];
    if (file) {
        if (file.size > 2 * 1024 * 1024) {
            showNotif("File too large (max 2MB)", "error");
            pfpFile.value = '';
            return;
        }
        selectedFile = file;
        const reader = new FileReader();
        reader.onload = (re) => {
            previewImg.src = re.target.result;
            setBannerHead(re.target.result);
        };
        reader.readAsDataURL(file);
    }
};

document.getElementById('mc-username').oninput = (e) => {
    const user = e.target.value.trim();
    if (user) {
        const url = `https://minotar.net/avatar/${encodeURIComponent(user)}/100`;
        previewImg.src = url;
        setBannerHead(url);
    }
};

bannerFile.onchange = (e) => handleBannerFile(e.target.files[0]);

// Desktop: drop a picture on the preview.
if (bannerDrop) {
    ['dragenter', 'dragover'].forEach((ev) => bannerDrop.addEventListener(ev, (e) => {
        e.preventDefault();
        bannerDrop.classList.add('is-drop');
    }));
    ['dragleave', 'dragend'].forEach((ev) => bannerDrop.addEventListener(ev, () => {
        bannerDrop.classList.remove('is-drop');
    }));
    bannerDrop.addEventListener('drop', (e) => {
        e.preventDefault();
        bannerDrop.classList.remove('is-drop');
        handleBannerFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
    });
}

bannerClear.onclick = () => {
    selectedBanner = null;
    removeBanner = true;
    bannerSource = null;
    bannerDirty = false;
    bannerFile.value = '';
    showNudge(false);
    setBannerPreview(null);
    showNotif("Banner will be removed on save", "success");
};

// Drag the picture up or down to choose the part that shows.
let dragStartY = 0;
let dragStartFocus = 0.5;
let isDraggingBanner = false;

bannerPreview.addEventListener('pointerdown', (e) => {
    if (!bannerSource || e.pointerType !== 'mouse') return;
    isDraggingBanner = true;
    dragStartY = e.clientY;
    dragStartFocus = bannerFocus;
    if (bannerPreview.setPointerCapture) bannerPreview.setPointerCapture(e.pointerId);
});

bannerPreview.addEventListener('pointermove', (e) => {
    if (!isDraggingBanner) return;
    const next = Math.min(1, Math.max(0, dragStartFocus - (e.clientY - dragStartY) / 160));
    if (Math.abs(next - bannerFocus) < 0.005) return;
    bannerFocus = next;
    bannerDirty = true;
    bannerPreview.style.backgroundPosition = `50% ${Math.round(bannerFocus * 100)}%`;
});

['pointerup', 'pointercancel'].forEach((ev) => bannerPreview.addEventListener(ev, () => {
    isDraggingBanner = false;
}));

// The skin preview follows the Minecraft username when no skin name is typed.
mcNameInput.addEventListener('input', () => {
    const user = mcNameInput.value.trim();
    if (user) setBannerHead(null, user);
    if (currentMode !== 'mc') return;
    if (document.getElementById('mc-username').value.trim()) return;
    if (user) {
        const url = `https://minotar.net/avatar/${encodeURIComponent(user)}/100`;
        previewImg.src = url;
        setBannerHead(url, user);
    }
});

saveBtn.onclick = async () => {
    const mcName = mcNameInput.value.trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(mcName)) {
        showNotif('Use 3 to 16 letters, numbers or underscores for your Minecraft name.', 'error');
        mcNameInput.focus();
        return;
    }

    saveBtn.disabled = true;
    saveBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Saving...';

    // Never save before the banner picture is ready.
    if (bannerJob) {
        showNotif('Finishing the banner...', 'success');
        try { await bannerJob; } catch (err) { console.warn('Banner job failed:', err); }
    }
    if (bannerSource && (bannerDirty || !selectedBanner)) {
        try {
            const dataUrl = await compressBanner(bannerSource, 1600, 525, bannerFocus);
            if (dataUrl.length <= 900000) {
                selectedBanner = dataUrl;
                removeBanner = false;
            }
        } catch (err) {
            console.warn('Banner crop failed:', err);
        }
    }

    console.log("Save initiated. Mode:", currentMode);
    const updates = {};
    updates[`users/${currentUser.uid}/username`] = mcName;
    updates[`users/${currentUser.uid}/bio`] = bioInput.value.trim();
    
    try {
        let finalPfp = previewImg.src;

        if (currentMode === 'mc') {
            console.log("Saving Minecraft Skin...");
            // No skin name means: use the Minecraft username from this page.
            const mcUser = document.getElementById('mc-username').value.trim() || mcName;
            finalPfp = mcUser ? `https://minotar.net/avatar/${mcUser}/100` : "https://cdn.pfps.gg/pfps/2331-minecraft-cat.png";
        } else if (currentMode === 'upload' && selectedFile) {
            console.log("Compressing and saving image...");
            showNotif("Compressing image...", "success");
            finalPfp = await compressImage(selectedFile);
            console.log("Image compressed, size:", Math.round(finalPfp.length / 1024) + 'KB');
        }

        // Never save a massive DataURL check - limit to ~500KB in the DB
        if (finalPfp.startsWith('data:image') && finalPfp.length > 600000) {
            throw new Error("Image is too large even after compression. Please choose a smaller image.");
        }

        console.log("Updating database with PFP:", finalPfp);
        updates[`pfp/${currentUser.uid}`] = finalPfp || "https://cdn.pfps.gg/pfps/2331-minecraft-cat.png";

        if (selectedBanner) updates[`banners/${currentUser.uid}`] = selectedBanner;
        else if (removeBanner) updates[`banners/${currentUser.uid}`] = null;

        await update(ref(db), updates);
        console.log("Database update successful.");

        // Keep the auth name in step, so older pages show the same name.
        try {
            await updateProfile(currentUser, { displayName: mcName });
        } catch (nameErr) {
            console.warn('Could not update the auth display name:', nameErr.message);
        }

        // SYNC TO TEAM COLLECTION (IF STAFF)
        try {
            const { fs, doc, setDoc, fsTimestamp } = window.supabaseApp;
            const meta = await getUserMetadata(currentUser.uid, true); // Get fresh rank
            const STAFF_ROLES = ['owner', 'co-owner', 'admin', 'manager', 'mod', 'moderator', 'staff', 'helper', 'developer', 'lead developer', 'builder'];
            const isStaff = STAFF_ROLES.includes((meta.rank || '').toLowerCase()) || 
                            (meta.ranks || []).some(r => STAFF_ROLES.includes(r.toLowerCase()));

            if (isStaff && currentUser.email) {
                console.log("Syncing PFP change to Team collection for staff member...");
                const emailLower = currentUser.email.toLowerCase();
                await setDoc(doc(fs, "team", emailLower), {
                    pfp: finalPfp,
                    username: mcName,
                    role: meta.rank || 'Staff',
                    updatedAt: fsTimestamp()
                }, { merge: true });
                console.log("Team collection sync successful.");
            }
        } catch (syncErr) {
            console.warn("Failed to sync PFP change to Team collection:", syncErr.message);
        }
        
        showNotif("Settings saved successfully!", "success");
        setTimeout(() => {
            window.location.href = `profile.html?user=${currentUser.uid}`;
        }, 1500);
    } catch (err) {
        console.error("Save Error:", err);
        const duplicate = /duplicate key|profiles_username_key|unique/i.test(err.message || '');
        showNotif(duplicate ? 'That Minecraft name is already taken.' : (err.message || "Error saving settings"), "error");
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Changes';
    }
};

document.getElementById('cancel-btn').onclick = () => {
    window.location.href = `profile.html?user=${currentUser.uid}`;
};

function showNotif(msg, type) {
    notif.textContent = msg;
    notif.className = `notif-${type}`;
    notif.style.display = 'block';
    setTimeout(() => { notif.style.display = 'none'; }, 3000);
}

