import { getUserMetadata, renderBadges } from './user-metadata-logic.js?v=20261210a';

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
    const pfp = meta.pfpUrl || (meta.username ? `https://minotar.net/avatar/${encodeURIComponent(meta.username)}/100` : 'https://cdn.pfps.gg/pfps/2331-minecraft-cat.png');
    const banner = meta.bannerUrl
        ? `<div class="mini-card-banner" style="background-image: url('${meta.bannerUrl}')"></div>`
        : '<div class="mini-card-banner"></div>';
    const bio = meta.bio && meta.bio !== 'No bio yet.' ? meta.bio : 'No bio yet.';

    cardContent.innerHTML = `
        ${banner}
        <button type="button" class="close-mini-card" onclick="window.closeProfileCard()" aria-label="Close">&times;</button>
        <div class="mini-card-body">
            <img src="${pfp}" class="mini-card-pfp" alt="">
            <div class="mini-card-username">${escapeHtml(name)}</div>
            <div class="mini-card-ranks">${badgesHtml}</div>
            <p class="mini-card-bio">${escapeHtml(bio)}</p>
            <div class="mini-card-stats">
                <div class="mini-card-stat">
                    <span class="mini-stat-val">${escapeHtml(meta.joined || 'Unknown')}</span>
                    <span class="mini-stat-lbl">Joined</span>
                </div>
                <div class="mini-card-stat">
                    <span class="mini-stat-val">${meta.messageCount || 0}</span>
                    <span class="mini-stat-lbl">Posts</span>
                </div>
            </div>
            <a href="profile.html?user=${uid}" class="btn-full-profile">View full profile</a>
        </div>
    `;

    const closeBtn = cardContent.querySelector('.close-mini-card');
    if (closeBtn) closeBtn.focus();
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
