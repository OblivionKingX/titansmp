// Account settings: shows account details. Profile edits live on the profile page.
import './supabase-global.js?v=20261210b';
import { onAuthStateChanged, signOut } from './supabase-global.js?v=20261210b';
import { initNavbar, updateUIForUser } from './navbar-logic.js?v=20261210b';
import { getUserMetadata } from './user-metadata-logic.js?v=20261210b';

const { auth } = window.supabaseApp;

function fmtDate(value) {
    if (!value) return '---';
    const d = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(d.getTime())) return typeof value === 'string' ? value : '---';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function toast(text) {
    const box = document.getElementById('notification');
    if (!box) return;
    box.textContent = text;
    box.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => box.classList.remove('show'), 2200);
}

async function fillPage(user) {
    const meta = (await getUserMetadata(user.uid)) || {};

    document.getElementById('email-val').textContent = user.email || '---';
    document.getElementById('email-tag').hidden = !(user.emailVerified || user.email_confirmed_at || user.confirmed_at);

    const uid = user.uid;
    document.getElementById('uid-val').textContent = uid;
    document.getElementById('copy-uid').onclick = async () => {
        try {
            await navigator.clipboard.writeText(uid);
            toast('Member ID copied');
        } catch {
            toast('Could not copy. Select the ID by hand.');
        }
    };

    document.getElementById('joined-val').textContent = meta.joined && meta.joined !== 'Unknown'
        ? meta.joined
        : fmtDate(user.createdAt || user.created_at || meta.registeredAt);
    const last = fmtDate(user.lastSignInAt || user.last_sign_in_at);
    document.getElementById('last-val').textContent = last === '---' ? 'This session' : last;

    document.getElementById('mc-val').textContent = meta.username || 'Not set';
    const rank = meta.rank || (Array.isArray(meta.ranks) && meta.ranks[0]) || 'Member';
    document.getElementById('rank-val').textContent = rank;
    document.getElementById('posts-val').textContent = meta.messageCount ?? '0';

    document.getElementById('edit-profile-link').href = `profile.html?user=${uid}&edit=1`;

    document.getElementById('settings-loading').style.display = 'none';
    document.getElementById('settings-content').style.display = 'block';
}

document.addEventListener('DOMContentLoaded', () => {
    fetch('navbar-template.html', { cache: 'no-store' })
        .then(res => res.text())
        .then(html => {
            const placeholder = document.getElementById('navbar-placeholder');
            if (placeholder) {
                placeholder.innerHTML = html;
                initNavbar();
                if (auth.currentUser) updateUIForUser(auth.currentUser);
            }
        });

    document.getElementById('sign-out').onclick = () => {
        signOut(auth).then(() => window.location.href = 'index.html');
    };
});

onAuthStateChanged(auth, (user) => {
    if (!user) {
        window.location.href = 'index.html';
        return;
    }
    updateUIForUser(user);
    fillPage(user);
});
