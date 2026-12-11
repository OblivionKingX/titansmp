import './supabase-global.js?v=20261211c';
import { updateUIForUser, initNavbar } from "./navbar-logic.js?v=20261211c";
import { getUserMetadata, renderBadges, incrementUserMessageCount, escapeHtml } from "./user-metadata-logic.js?v=20261211c";
import { showAlert, errorText } from "./ui-dialogs.js?v=20261211c";
import { canReadStaffForum } from './moderation-client.js?v=20261211c';

// Access globally initialized Firebase services and functions
const { 
    auth, db, onAuthStateChanged, 
    ref, onValue, get, push, query, orderByChild, limitToLast, serverTimestamp, onDisconnect, set 
} = window.supabaseApp;

// DOM Elements
const openForumModalBtn = document.getElementById('open-forum-modal');
const closeForumModalBtn = document.getElementById('close-forum-modal');
const forumModal = document.getElementById('forum-modal');
const newForumThreadForm = document.getElementById('new-forum-thread-form');
const forumCategorySelect = document.getElementById('forum-category-select');

let isAuthResolved = false;

// Forum IDs
const FORUM_IDS = [
  'news',
  'general-chat',
  'off-topic',
  'server-discussion',
  'support',
  'password-reset',
  'suggestions',
  'staff-apps',
  'bug-reports',
  'moderate'
];



// Auth State Management
onAuthStateChanged(auth, async (user) => {
  updateUIForUser(user);
  if (openForumModalBtn) openForumModalBtn.style.display = user ? 'flex' : 'none';
  
  if (user) {
    try {
      const { getUserMetadata } = await import('./user-metadata-logic.js?v=20261211c');
      const meta = await getUserMetadata(user.uid);

      // The staff forum card shows only for moderators and the ranks above them.
      const staffCategory = document.getElementById('staff-forum-category');
      if (staffCategory) {
        const isStaff = canReadStaffForum(meta?.rank, meta?.ranks);
        staffCategory.style.display = isStaff ? '' : 'none';
      }

      const { setupPresenceTracking, startPresenceHeartbeat } = await import('./presence-logic.js?v=20261211c');
      setupPresenceTracking(meta);
      startPresenceHeartbeat();
    } catch (e) {
      console.error("Failed to start presence tracking:", e);
    }
  } else {
    try {
      const { cleanupPresenceOnLogout } = await import('./presence-logic.js?v=20261211c');
      cleanupPresenceOnLogout();
    } catch (e) {
      console.error("Failed to cleanup presence:", e);
    }
  }

  initPage();
});

async function initPage() {
  if (isAuthResolved) return;
  isAuthResolved = true;
  initNavbar();
  loadForumData();
  
  try {
    const { initOnlineUsersWidgets } = await import('./online-users-logic.js?v=20261211c');
    initOnlineUsersWidgets();
  } catch (err) {
    console.error("Failed to init online widgets on forums:", err);
  }
}



/**
 * Forum Statistics & Latest Posts
 */
function loadForumData() {
  FORUM_IDS.forEach(forumId => {
    // 1. Get thread and post counts
    const threadsRef = ref(db, `threads/${forumId}`);
    onValue(threadsRef, (snapshot) => {
      const threads = snapshot.val() || {};
      const threadCount = Object.keys(threads).length;
      let postCount = 0;
      
      // Calculate total posts (threads + replies)
      Object.values(threads).forEach(thread => {
        postCount++; // The thread itself
        if (thread.replies) {
          postCount += Object.keys(thread.replies).length;
        }
      });

      // Update individual forum row UI
      const threadCountEl = document.getElementById(`stats-${forumId}-threads`);
      const postCountEl = document.getElementById(`stats-${forumId}-posts`);
      if (threadCountEl) threadCountEl.textContent = threadCount;
      if (postCountEl) postCountEl.textContent = postCount;
    });

    // 2. Get latest active thread
    const latestQuery = query(ref(db, `threads/${forumId}`), orderByChild('lastActivity'), limitToLast(1));
    onValue(latestQuery, async (snapshot) => {
      const latestEl = document.getElementById(`latest-${forumId}`);
      if (!latestEl) return;

      if (snapshot.exists()) {
        const data = snapshot.val();
        const threadId = Object.keys(data)[0];
        const thread = data[threadId];
        
        const latestTimestamp = thread.lastActivity || thread.timestamp;
        const authorUid = thread.authorUid;
        const authorName = thread.authorName || "User";
        const latestTitle = thread.title;

        // Fetch live metadata for the Thread Creator
        const meta = await getUserMetadata(authorUid);
        const badgesHtml = renderBadges(meta);

        latestEl.innerHTML = `
          <a href="post.html?forum=${encodeURIComponent(forumId)}&thread=${encodeURIComponent(threadId)}" class="latest-title">${escapeHtml(latestTitle)}</a>
          <span class="latest-meta" style="display: flex; align-items: center; gap: 5px; flex-wrap: wrap;">
            Started by <span class="latest-author">${escapeHtml(authorName)}</span> ${badgesHtml}
          </span>
          <span class="latest-meta">Last active: ${getTimeAgo(latestTimestamp)}</span>
        `;
      } else {
        latestEl.innerHTML = `
          <span class="latest-title">No threads yet</span>
          <span class="latest-meta">Be the first to post!</span>
        `;
      }
    });
  });
}

/**
 * Helper: Time Ago
 */
function getTimeAgo(timestamp) {
  if (!timestamp) return 'Unknown';
  const now = Date.now();
  const diff = now - timestamp;
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (minutes > 0) return `${minutes}m ago`;
  return 'Just now';
}

// Initialize
document.addEventListener('DOMContentLoaded', () => {
  initNavbar();
  loadForumData();

  // Modal toggle logic
  if (openForumModalBtn) {
    openForumModalBtn.onclick = () => {
      if (forumModal) {
          forumModal.style.display = 'flex';
          // Reset preview
          const previewArea = document.getElementById('thread-preview-area');
          if (previewArea) {
              previewArea.innerHTML = '<span style="color: var(--text-secondary); font-style: italic;">Preview will appear here as you type...</span>';
          }
      }
    };
  }

  if (closeForumModalBtn) {
    closeForumModalBtn.onclick = () => {
      if (forumModal) forumModal.style.display = 'none';
    };
  }

  // Close modal when clicking outside
  if (forumModal) {
    forumModal.onclick = (e) => {
      if (e.target === forumModal) forumModal.style.display = 'none';
    };
  }

  if (newForumThreadForm) {
    newForumThreadForm.onsubmit = (e) => {
      e.preventDefault();
      publishForumThread();
    };

    // Live Preview listener
    const threadContent = document.getElementById('thread-content');
    const threadPreview = document.getElementById('thread-preview-area');
    if (threadContent && threadPreview) {
        threadContent.addEventListener('input', () => {
            const val = threadContent.value;
            if (val.trim()) {
                threadPreview.innerHTML = window.formatRichText(val);
            } else {
                threadPreview.innerHTML = '<span style="color: var(--text-secondary); font-style: italic;">Preview will appear here as you type...</span>';
            }
        });
    }
  }
});

async function publishForumThread() {
  const selectedForumId = forumCategorySelect.value;
  const title = document.getElementById('thread-title').value.trim();
  const content = document.getElementById('thread-content').value.trim();
  const user = auth.currentUser;

  if (!user || !selectedForumId || !title || !content) {
    await showAlert('Add a title, pick a forum and write the text.', { title: 'Some fields are empty' });
    return;
  }

  const threadData = {
    title: title,
    content: content,
    authorUid: user.uid,
    authorName: user.displayName || user.email.split('@')[0],
    timestamp: serverTimestamp(),
    lastActivity: serverTimestamp(),
    lastAuthorName: user.displayName || user.email.split('@')[0],
    lastAuthorUid: user.uid,
    status: (selectedForumId === 'suggestions' || selectedForumId === 'staff-apps') ? 'pending' : null
  };

  try {
    const threadRef = ref(db, `threads/${selectedForumId}`);
    await push(threadRef, threadData);
    await incrementUserMessageCount(user.uid);
    
    // Success handling
    newForumThreadForm.reset();
    if (forumModal) forumModal.style.display = 'none';
    
    // Redirect to the newly created thread context (optional but good UX)
    window.location.href = `threads.html?forum=${selectedForumId}`;
  } catch (err) {
    console.error("Posting error:", err);
    await showAlert(errorText(err, 'The thread did not send. Try again.'), {
      title: 'Could not post the thread'
    });
  }
}
