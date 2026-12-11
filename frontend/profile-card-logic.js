import { getUserMetadata, renderBadges, safeImageUrl } from './user-metadata-logic.js?v=20261211c';
import { rankLevel, caseStatus, durationText, uploadProof, issuePunishment, liftPunishment } from './moderation-client.js?v=20261211c';

let isOverlayCreated = false;
let lastTrigger = null;
let activeCard = null;

const MODERATION_TIMES = [
    [10, '10 minutes'], [60, '1 hour'], [360, '6 hours'], [1440, '1 day'],
    [10080, '7 days'], [43200, '30 days'], [0, 'Permanent']
];

/**
 * Initializes listeners for profile card triggers.
 */
export function initProfileCardTriggers() {
    const TRIGGER = '.post-author-pfp, .post-author-name, [data-user-uid], .thread-avatar';

    document.addEventListener('click', (e) => {
        // A player picture, a name or any element with a user id opens the card.
        const trigger = e.target.closest(TRIGGER);
        if (!trigger) return;

        const uid = resolveUid(trigger);
        if (!uid) return;

        e.preventDefault();
        e.stopPropagation();
        showProfileCard(uid, trigger);
    });

    // Keyboard: Enter or Space on a focused picture or name.
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const trigger = e.target.closest(TRIGGER);
        if (!trigger || trigger.tagName === 'A' || trigger.tagName === 'BUTTON') return;

        const uid = resolveUid(trigger);
        if (!uid) return;

        e.preventDefault();
        showProfileCard(uid, trigger);
    });
}

function resolveUid(trigger) {
    const holder = trigger.closest('[data-user-uid]') || trigger.closest('.post-sidebar[data-author-uid]');
    return trigger.dataset.userUid || (holder && (holder.dataset.userUid || holder.dataset.authorUid)) || null;
}

async function showProfileCard(uid, opener) {
    lastTrigger = opener || document.activeElement;
    if (!isOverlayCreated) {
        createOverlay();
    }

    const overlay = document.getElementById('profile-card-overlay');
    const cardContent = document.getElementById('mini-profile-card');
    
    // Show loading state or clear previous
    cardContent.innerHTML = '<div style="padding: 40px; text-align: center; color: white;">Loading Profile...</div>';
    overlay.classList.add('active');

    const meta = await getUserMetadata(uid);
    if (!meta) {
        cardContent.innerHTML = '<div style="padding: 40px; text-align: center; color: white;">Failed to load profile.</div>';
        return;
    }

    const badgesHtml = renderBadges(meta);
    const name = meta.username || meta.email?.split('@')[0] || 'Anonymous';

    // A moderator and the ranks above them see a Moderate button on a lower rank.
    const viewerUser = (window.supabaseApp && window.supabaseApp.auth && window.supabaseApp.auth.currentUser) || null;
    let viewerMeta = null;
    if (viewerUser) {
        viewerMeta = await getUserMetadata(viewerUser.uid).catch(() => null);
    }
    const viewerRole = viewerMeta?.rank || 'user';
    const viewerName = viewerMeta?.username || (viewerUser && viewerUser.email) || 'Staff';
    const canModerate = Boolean(viewerUser)
        && rankLevel(viewerRole) >= 50
        && rankLevel(meta.rank) < rankLevel(viewerRole)
        && uid !== viewerUser.uid;

    activeCard = { uid, meta, name, canModerate, viewerRole, viewerName };

    const fallbackPfp = meta.username ? `https://minotar.net/avatar/${encodeURIComponent(meta.username)}/100` : 'https://cdn.pfps.gg/pfps/2331-minecraft-cat.png';
    const pfp = safeImageUrl(meta.pfpUrl, fallbackPfp);
    const banner = safeImageUrl(meta.bannerUrl);
    const bio = meta.bio && meta.bio !== 'No bio yet.' ? meta.bio : '';
    const [presence, playerData] = await Promise.all([
        fetchPresence(meta.email),
        fetchPlayerData(meta.username)
    ]);
    const online = Boolean(presence && presence.online && Date.now() - Number(presence.lastSeen || 0) < 3 * 60 * 1000);
    const coins = Number(playerData.gold || 0);
    const points = Number(playerData.points || 0);

    cardContent.innerHTML = `
        <div class="mini-card-hero${banner ? ' has-banner' : ''}">
            <button type="button" class="close-mini-card" onclick="window.closeProfileCard()" aria-label="Close">&times;</button>
            <div class="mini-card-hero-top">
                <img src="${pfp}" class="mini-card-pfp" alt="">
                <div class="mini-card-id">
                    <div class="mini-card-username">${escapeHtml(name)}${online ? '<span class="mini-card-online" title="Online now"></span>' : ''}</div>
                    <div class="mini-card-ranks">${badgesHtml}</div>
                </div>
            </div>
            <div class="mini-card-meta">
                <div class="mini-card-meta-row"><span class="mini-card-meta-lbl">Joined</span><span>${escapeHtml(meta.joined || 'Unknown')}</span></div>
                <div class="mini-card-meta-row"><span class="mini-card-meta-lbl">Last seen</span><span>${escapeHtml(lastSeenText(presence))}</span></div>
            </div>
        </div>
        ${bio ? `<p class="mini-card-bio">${escapeHtml(bio)}</p>` : ''}
        <div class="mini-card-stats">
            <div class="mini-card-stat"><span class="mini-stat-val">${escapeHtml(String(meta.messageCount || 0))}</span><span class="mini-stat-lbl">Posts</span></div>
            <div class="mini-card-stat"><span class="mini-stat-val">${coins.toLocaleString()}</span><span class="mini-stat-lbl">Coins</span></div>
            <div class="mini-card-stat"><span class="mini-stat-val">${points.toLocaleString()}</span><span class="mini-stat-lbl">Points</span></div>
        </div>
        <div class="mini-card-actions">
            <a href="profile.html?user=${uid}" class="mini-card-btn">View full profile</a>
            ${canModerate ? `<button type="button" class="mini-card-btn mini-card-moderate" onclick="window.openMiniModeration()"><i class="fas fa-gavel" aria-hidden="true"></i> Moderate</button>` : ''}
        </div>
    `;

    if (banner) {
        const hero = cardContent.querySelector('.mini-card-hero');
        if (hero) hero.style.setProperty('--card-banner', `url("${banner}")`);
    }

    // The skin service can return an empty picture for a new name.
    const pfpImg = cardContent.querySelector('.mini-card-pfp');
    if (pfpImg) {
        pfpImg.addEventListener('error', () => {
            pfpImg.src = initialAvatar(name);
        }, { once: true });
        if (pfpImg.complete && pfpImg.naturalWidth === 0) pfpImg.src = initialAvatar(name);
    }

    // Move the keyboard focus into the card, without a gold ring on the close button.
    cardContent.tabIndex = -1;
    cardContent.focus({ preventScroll: true });
}

// ── Moderation from the mini profile card ─────────────────────────────────

function moderationPanelHtml(card) {
    const name = escapeHtml(card.name);
    const options = MODERATION_TIMES
        .map(([minutes, label]) => `<option value="${minutes}"${minutes === 60 ? ' selected' : ''}>${label}</option>`)
        .join('');

    return `
        <div class="mini-mod">
            <div class="mini-mod-top">
                <button type="button" class="mini-mod-back" id="mini-mod-back">&larr; Back</button>
                <span class="mini-mod-title">Moderate ${name}</span>
            </div>
            <p class="mini-mod-lead">A proof picture and a description are required. The proof is posted in the staff forum.</p>

            <div class="mini-mod-cases" id="mini-mod-cases">
                <p class="mini-mod-none">Loading cases...</p>
            </div>

            <div class="mini-mod-grid">
                <label class="mini-mod-label">Action
                    <select id="mini-mod-type">
                        <option value="mute">Mute</option>
                        <option value="ban">Ban</option>
                    </select>
                </label>
                <label class="mini-mod-label">Time
                    <select id="mini-mod-time">${options}</select>
                </label>
            </div>

            <label class="mini-mod-label">Rule the player broke
                <input type="text" id="mini-mod-reason" maxlength="200" placeholder="For example: insults in chat">
            </label>

            <label class="mini-mod-label">Proof picture (required)
                <input type="file" id="mini-mod-file" accept="image/png,image/jpeg,image/webp">
            </label>
            <img class="mini-mod-preview" id="mini-mod-preview" alt="Proof preview">
            <p class="mini-mod-hint">A screenshot works best. Large pictures are made smaller for you.</p>

            <label class="mini-mod-label">What does the picture show? (required)
                <textarea id="mini-mod-note" rows="3" maxlength="500" placeholder="The player wrote this at 20:14, after one warning."></textarea>
            </label>

            <p class="mini-mod-error" id="mini-mod-error"></p>
            <div class="mini-mod-actions">
                <button type="button" class="mini-mod-cancel" id="mini-mod-cancel">Cancel</button>
                <button type="button" class="mini-mod-submit" id="mini-mod-submit"><i class="fas fa-gavel" aria-hidden="true"></i> Save punishment</button>
            </div>
        </div>`;
}

async function openMiniModeration() {
    const card = activeCard;
    const content = document.getElementById('mini-profile-card');
    if (!card || !card.canModerate || !content) return;

    content.innerHTML = moderationPanelHtml(card);
    content.focus({ preventScroll: true });

    const back = document.getElementById('mini-mod-back');
    if (back) back.onclick = () => showProfileCard(card.uid);

    const cancel = document.getElementById('mini-mod-cancel');
    if (cancel) cancel.onclick = () => window.closeProfileCard();

    const fileInput = document.getElementById('mini-mod-file');
    const preview = document.getElementById('mini-mod-preview');
    let previewUrl = null;

    if (fileInput && preview) {
        fileInput.addEventListener('change', () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = null;
            preview.style.display = 'none';
            const file = fileInput.files && fileInput.files[0];
            if (!file) return;
            if (!file.type || !file.type.startsWith('image/')) {
                setMiniError('Choose a picture file (PNG, JPG or WebP).');
                fileInput.value = '';
                return;
            }
            previewUrl = URL.createObjectURL(file);
            preview.src = previewUrl;
            preview.style.display = 'block';
        });
    }

    const submit = document.getElementById('mini-mod-submit');
    if (submit) submit.onclick = () => saveMiniPunishment();

    loadMiniCases();
}

function setMiniError(message) {
    const box = document.getElementById('mini-mod-error');
    if (box) box.textContent = message || '';
}

async function loadMiniCases() {
    const host = document.getElementById('mini-mod-cases');
    if (!host || !activeCard) return;

    try {
        const { db, ref, get } = window.supabaseApp;
        const snap = await get(ref(db, 'punishments'));
        const all = snap && snap.exists()
            ? Object.entries(snap.val() || {}).map(([id, value]) => ({ id, ...(value || {}) }))
            : [];

        const target = String(activeCard.meta.username || activeCard.name).toLowerCase();
        const rows = all
            .filter((item) => String(item.playerName || item.player_name || '').toLowerCase() === target)
            .filter((item) => caseStatus(item).key === 'active')
            .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0));

        if (!rows.length) {
            host.innerHTML = '<p class="mini-mod-none">No active punishment for this player.</p>';
            return;
        }

        host.innerHTML = rows.map((item) => {
            const type = item.type === 'ban' ? 'Ban' : 'Mute';
            const time = item.permanent || !item.expiresAt ? 'Permanent' : durationText(item.durationMinutes);
            const id = escapeHtml(String(item.id));
            return `
                <div class="mini-mod-case">
                    <div>
                        <span class="mini-mod-pill ${item.type === 'ban' ? 'ban' : 'mute'}">${type}</span>
                        <span class="mini-mod-case-text">${escapeHtml(item.reason || 'No rule written')} &middot; ${escapeHtml(time)}</span>
                    </div>
                    <button type="button" class="mini-mod-lift" data-lift="${id}">Lift</button>
                </div>`;
        }).join('');

        host.querySelectorAll('[data-lift]').forEach((button) => {
            button.addEventListener('click', async () => {
                const ask = `Lift this punishment for ${activeCard.name}?`;
                const yes = window.tnConfirm
                    ? await window.tnConfirm(ask, { title: 'Lift the punishment?', confirmText: 'Lift', danger: true })
                    : window.confirm(ask);
                if (!yes) return;
                try {
                    await liftPunishment(button.dataset.lift);
                    await loadMiniCases();
                } catch (err) {
                    setMiniError(err.message || 'The punishment was not lifted.');
                }
            });
        });
    } catch (err) {
        host.innerHTML = '<p class="mini-mod-none">Could not load the cases for this player.</p>';
    }
}

async function saveMiniPunishment() {
    const card = activeCard;
    if (!card) return;

    const type = document.getElementById('mini-mod-type')?.value === 'ban' ? 'ban' : 'mute';
    const minutes = Number(document.getElementById('mini-mod-time')?.value) || 0;
    const reason = (document.getElementById('mini-mod-reason')?.value || '').trim();
    const note = (document.getElementById('mini-mod-note')?.value || '').trim();
    const fileInput = document.getElementById('mini-mod-file');
    const file = fileInput && fileInput.files ? fileInput.files[0] : null;

    if (!file) { setMiniError('Upload the proof picture first.'); return; }
    if (reason.length < 3) { setMiniError('Write the rule that the player broke.'); return; }
    if (note.length < 10) { setMiniError('Write at least 10 characters that describe the proof.'); return; }

    const button = document.getElementById('mini-mod-submit');
    const original = button ? button.innerHTML : '';
    if (button) { button.disabled = true; button.textContent = 'Saving...'; }
    setMiniError('');

    try {
        const proofUrl = await uploadProof(file);
        const result = await issuePunishment({
            player: card.meta.username || card.name,
            type,
            reason,
            proofUrl,
            proofNote: note,
            permanent: minutes < 1,
            durationMinutes: minutes < 1 ? null : minutes,
            staffName: card.viewerName
        });

        const panel = document.querySelector('.mini-mod');
        if (panel) {
            const box = document.createElement('div');
            box.className = 'mini-mod-success';
            box.innerHTML = `Case <b>${escapeHtml(result.caseId || 'saved')}</b> is saved. ` +
                (result.threadError
                    ? `<span class="mini-mod-warn">The staff forum post failed: ${escapeHtml(result.threadError)}</span>`
                    : 'The proof is in the staff forum.') +
                ` <a href="threads.html?forum=moderate">Open the staff forum</a>.`;
            panel.insertBefore(box, panel.children[1] || null);
        }

        const reasonInput = document.getElementById('mini-mod-reason');
        const noteInput = document.getElementById('mini-mod-note');
        if (reasonInput) reasonInput.value = '';
        if (noteInput) noteInput.value = '';
        if (fileInput) fileInput.value = '';
        const preview = document.getElementById('mini-mod-preview');
        if (preview) { preview.removeAttribute('src'); preview.style.display = 'none'; }

        await loadMiniCases();
    } catch (err) {
        setMiniError(err.message || 'The punishment was not saved. Try again.');
    } finally {
        if (button) { button.disabled = false; button.innerHTML = original; }
    }
}

window.openMiniModeration = openMiniModeration;

async function fetchPresence(email) {
    if (!email) return null;
    try {
        const { db, ref, get } = window.supabaseApp;
        const key = email.toLowerCase().replace(/\./g, '_');
        const snap = await get(ref(db, `online-users/${key}`));
        return snap.exists() ? snap.val() : null;
    } catch (err) {
        return null;
    }
}

async function fetchPlayerData(name) {
    if (!name) return {};
    try {
        const { db, ref, get } = window.supabaseApp;
        const snap = await get(ref(db, `playerData/${name}`));
        return snap.exists() ? (snap.val() || {}) : {};
    } catch (err) {
        return {};
    }
}

function lastSeenText(presence) {
    if (!presence || !presence.lastSeen) return 'Not seen yet';
    const ms = Date.now() - Number(presence.lastSeen);
    if (presence.online && ms < 3 * 60 * 1000) return 'Online now';
    const min = Math.max(1, Math.floor(ms / 60000));
    if (min < 60) return `${min} min ago`;
    const hours = Math.floor(min / 60);
    if (hours < 24) return `${hours} h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'Yesterday';
    if (days < 30) return `${days} days ago`;
    return 'Long ago';
}

function initialAvatar(name) {
    const letter = String(name || '?').trim().charAt(0).toUpperCase().replace(/[^A-Z0-9]/g, '') || '?';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#26262a"/><text x="50" y="54" font-family="monospace" font-size="44" font-weight="bold" fill="#e9b949" text-anchor="middle">${letter}</text></svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
}

window.showProfileCard = showProfileCard;

function createOverlay() {
    const overlay = document.createElement('div');
    overlay.id = 'profile-card-overlay';
    overlay.className = 'profile-card-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Player preview');
    overlay.innerHTML = '<div id="mini-profile-card" class="mini-profile-card"></div>';
    
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            closeProfileCard();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeProfileCard();
    });

    window.closeProfileCard = closeProfileCard;
    isOverlayCreated = true;
}

function closeProfileCard() {
    const overlay = document.getElementById('profile-card-overlay');
    if (!overlay || !overlay.classList.contains('active')) return;
    overlay.classList.remove('active');

    // Put the keyboard focus back on the picture that opened the card.
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
        try { lastTrigger.focus(); } catch (err) { /* ignore */ }
    }
}
