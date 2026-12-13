// Account settings: shows account details. Profile edits live on the profile page.
import './supabase-global.js?v=20261211c';
import { onAuthStateChanged, signOut } from './supabase-global.js?v=20261211c';
import { initNavbar, updateUIForUser } from './navbar-logic.js?v=20261211c';
import { getUserMetadata } from './user-metadata-logic.js?v=20261211c';
import { showConfirm } from './ui-dialogs.js?v=20261211c';
import { readDiscord, linkDiscord, unlinkDiscord, syncDiscordRole, clearDiscordParams, readDiscordReturn } from './discord-auth.js?v=20261211c';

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

    await renderDiscord();
}

function discordEls() {
    return {
        val: document.getElementById('discord-val'),
        tag: document.getElementById('discord-tag'),
        msg: document.getElementById('discord-msg'),
        link: document.getElementById('discord-link'),
        verify: document.getElementById('discord-verify'),
        unlink: document.getElementById('discord-unlink')
    };
}

// Words for the chat role answer.
function roleMessage(result) {
    if (result && result.ok) return 'Chat access is on. You can write in the Discord server now.';
    const texts = {
        not_in_server: 'Join the Discord server first. Then press the button again.',
        not_linked: 'Link Discord first.',
        not_configured: 'The server is not set up for chat access yet.',
        role_missing: 'The server is not set up for chat access yet. Tell an admin.',
        offline: 'Could not reach Discord. Try again in a moment.',
        failed: 'Discord did not answer. Try again in a moment.'
    };
    return texts[result?.reason] || texts.failed;
}

function setDiscordMessage(text, isError = false) {
    const { msg } = discordEls();
    if (!msg) return;
    msg.textContent = text || '';
    msg.hidden = !text;
    msg.style.color = isError ? '#e08a8a' : '';
}

async function renderDiscord() {
    const { val, tag, link, verify, unlink } = discordEls();
    if (!val || !link || !unlink) return;

    val.textContent = 'Checking…';
    let state;
    try {
        state = await readDiscord();
    } catch (err) {
        console.error('Discord link check failed:', err);
        val.textContent = 'Could not check';
        link.hidden = false;
        return;
    }

    if (state.linked) {
        const handle = state.username ? `@${state.username}` : '';
        const display = state.name || state.username || 'Linked';
        val.textContent = handle && display !== state.username ? `${display} (${handle})` : display;
        if (tag) tag.hidden = false;
        link.hidden = true;
        if (verify) verify.hidden = false;
        // Keep one other way to log in, or the player loses the account.
        unlink.hidden = !(Number(state.methods) > 1);
        // A member who left and came back lost the role. Put it back quietly.
        syncDiscordRole('grant').catch(() => {});
    } else {
        val.textContent = 'Not linked';
        if (tag) tag.hidden = true;
        link.hidden = false;
        if (verify) verify.hidden = true;
        unlink.hidden = true;
    }

    // The session is ready here, so the one-time OAuth values can go.
    clearDiscordParams();
}

function setupDiscord() {
    const { link, verify, unlink } = discordEls();

    const returned = readDiscordReturn();
    if (returned) {
        setDiscordMessage(returned.message, true);
    } else if (new URLSearchParams(window.location.search).get('discord') === 'linked') {
        setDiscordMessage('Discord is linked.');
    }

    if (link) {
        link.onclick = async () => {
            link.disabled = true;
            setDiscordMessage('Opening Discord…');
            try {
                await linkDiscord();
            } catch (err) {
                setDiscordMessage(err?.message || 'Could not open Discord. Try again.', true);
                link.disabled = false;
            }
        };
    }

    if (verify) {
        verify.onclick = async () => {
            verify.disabled = true;
            setDiscordMessage('Checking your Discord role…');
            const result = await syncDiscordRole('grant');
            setDiscordMessage(roleMessage(result), !result.ok);
            verify.disabled = false;
        };
    }

    if (unlink) {
        unlink.onclick = async () => {
            const yes = await showConfirm({
                title: 'Unlink Discord?',
                message: 'Your Discord name will no longer show on your forms. You can link it again at any time.',
                confirmText: 'Unlink',
                danger: true
            });
            if (!yes) return;

            unlink.disabled = true;
            try {
                // Take the chat role away before the account loses the link.
                // A failed revoke must not trap the player in the link: warn
                // after the unlink, and staff can take the role by hand.
                const revoked = await syncDiscordRole('revoke');
                const roleStuck = !revoked.ok
                    && revoked.reason !== 'not_in_server'
                    && revoked.reason !== 'role_missing';

                const removed = await unlinkDiscord();
                if (!removed) {
                    setDiscordMessage('Discord is not linked to this account.', true);
                } else if (roleStuck) {
                    toast('Discord unlinked');
                    setDiscordMessage('Discord is no longer linked. Discord did not remove your chat access; ask staff to take the Verified role.', true);
                } else {
                    toast('Discord unlinked');
                    setDiscordMessage('Discord is no longer linked.');
                }
                await renderDiscord();
            } catch (err) {
                const raw = `${err?.code || ''} ${err?.message || ''}`;
                const text = /single_identity|last identity/i.test(raw)
                    ? 'Keep one other way to log in before you unlink Discord. Add a password or Google first.'
                    : (err?.message || 'Could not unlink Discord. Try again.');
                setDiscordMessage(text, true);
            } finally {
                unlink.disabled = false;
            }
        };
    }
}

document.addEventListener('DOMContentLoaded', () => {
    setupDiscord();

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
