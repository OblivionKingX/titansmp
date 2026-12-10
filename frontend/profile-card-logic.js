import { getUserMetadata, renderBadges } from './user-metadata-logic.js';

let isOverlayCreated = false;

/**
 * Initializes listeners for profile card triggers.
 */
export function initProfileCardTriggers() {
    document.addEventListener('click', async (e) => {
        // A player picture, a name or any element with a user id opens the card.
        const trigger = e.target.closest('.post-author-pfp, .post-author-name, [data-user-uid], .thread-avatar');
        if (!trigger) return;

        const holder = trigger.closest('[data-user-uid]') || trigger.closest('.post-sidebar[data-author-uid]');
        const uid = trigger.dataset.userUid || (holder && (holder.dataset.userUid || holder.dataset.authorUid));
        if (!uid) return;

        e.preventDefault();
        e.stopPropagation();
        showProfileCard(uid);
    });
}

async function showProfileCard(uid) {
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
        <span class="close-mini-card" onclick="window.closeProfileCard()" aria-label="Close">&times;</span>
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
    if (overlay) {
        overlay.classList.remove('active');
    }
}
