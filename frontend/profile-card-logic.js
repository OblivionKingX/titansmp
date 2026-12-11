import { getUserMetadata, renderBadges, safeImageUrl } from './user-metadata-logic.js?v=20261211b';

let isOverlayCreated = false;
let lastTrigger = null;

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
        <a href="profile.html?user=${uid}" class="mini-card-btn">View full profile</a>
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
