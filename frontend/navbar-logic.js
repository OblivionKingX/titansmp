import './supabase-global.js?v=20261210b';
import { getUserMetadata, renderBadges, ADMIN_CONFIG } from './user-metadata-logic.js?v=20261210b';

// Access globally initialized Firebase services and functions
const {
  auth, db, fs, functions, httpsCallable,
  onAuthStateChanged, getAuth,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut,
  GoogleAuthProvider, signInWithPopup,
  getDatabase, ref, onValue, get, set,
  doc, setDoc, serverTimestamp, fsTimestamp, collection, getDocs, where, fQuery
} = window.supabaseApp;

let navbarInitialized = false;

// ===== AUTH MODAL FUNCTIONS =====

window.showAuthModal = function (tab = 'login') {
  const modal = document.getElementById('auth-modal');
  if (!modal) return;
  modal.style.display = 'flex';
  switchAuthTab(tab);
  closeUserMenu();
  // clear messages
  const lm = document.getElementById('login-message');
  const rm = document.getElementById('register-message');
  if (lm) lm.style.display = 'none';
  if (rm) rm.style.display = 'none';
};

window.closeAuthModal = function () {
  const modal = document.getElementById('auth-modal');
  if (modal) modal.style.display = 'none';
};

window.switchAuthTab = function (tab) {
  document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
  const tabs = document.querySelectorAll('.auth-tab');
  if (tab === 'login') {
    if (tabs[0]) tabs[0].classList.add('active');
  } else {
    if (tabs[1]) tabs[1].classList.add('active');
  }
  const form = document.getElementById(`${tab}-form`);
  if (form) form.classList.add('active');
};

// Expose switchAuthTab outside of window too (needed for onclick in template)
function switchAuthTab(tab) { window.switchAuthTab(tab); }

window.login = async function (event) {
  event.preventDefault();
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  const btn = document.getElementById('login-btn');
  const msg = document.getElementById('login-message');

  if (msg) { msg.style.display = 'none'; msg.className = 'form-message'; }

  try {
    if (btn) { btn.textContent = 'Logging in...'; btn.disabled = true; }
    await signInWithEmailAndPassword(auth, email, password);
    if (msg) { msg.textContent = 'Success! Welcome back.'; msg.className = 'form-message success'; msg.style.display = 'block'; }
    setTimeout(() => { window.closeAuthModal(); }, 1200);
  } catch (err) {
    let errorMessage = 'Login failed. ';
    switch (err.code) {
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        errorMessage += 'Invalid email or password. If you signed up with Google, please use the <a href="#" onclick="window.googleLogin(event); return false;" style="color: #00eaff; text-decoration: underline; font-weight: bold;">"Sign in with Google"</a> button below instead.'; break;
      case 'auth/too-many-requests':
        errorMessage += 'Too many attempts. Try again later.'; break;
      case 'auth/invalid-email':
        errorMessage += 'Please enter a valid email address.'; break;
      default: errorMessage += err.message;
    }
    if (msg) { msg.innerHTML = errorMessage; msg.className = 'form-message error'; msg.style.display = 'block'; }
  } finally {
    if (btn) { btn.textContent = 'Login'; btn.disabled = false; }
  }
};

window.register = async function (event) {
  event.preventDefault();
  const username = document.getElementById('register-username').value.trim();
  const email = document.getElementById('register-email').value.trim();
  const password = document.getElementById('register-password').value;
  const confirm = document.getElementById('register-confirm-password').value;
  const btn = document.getElementById('register-btn');
  const msg = document.getElementById('register-message');

  if (msg) { msg.style.display = 'none'; msg.className = 'form-message'; }

  if (password !== confirm) {
    if (msg) { msg.textContent = 'Passwords do not match.'; msg.className = 'form-message error'; msg.style.display = 'block'; }
    return;
  }

  try {
    if (btn) { btn.textContent = 'Checking username...'; btn.disabled = true; }

    // Check if username is already taken (case-insensitive)
    const { collection, getDocs } = window.supabaseApp;
    const usersSnap = await getDocs(collection(window.supabaseApp.fs, "users"));
    let usernameTaken = false;
    usersSnap.forEach(docSnap => {
      const data = docSnap.data();
      if (data.username && data.username.toLowerCase() === username.toLowerCase()) {
        usernameTaken = true;
      }
    });

    if (usernameTaken) {
      if (msg) { 
        msg.innerHTML = 'Username is already taken.<br><span style="font-size: 0.85rem; margin-top: 5px; display: block; color: #dffaff;">If someone stole your account name, please open a ticket on our <a href="https://discord.gg/ExFhgvtFng" style="color: #00eaff; text-decoration: underline;" target="_blank">Discord</a>.</span>'; 
        msg.className = 'form-message error'; 
        msg.style.display = 'block'; 
      }
      if (btn) { btn.textContent = 'Create Account'; btn.disabled = false; }
      return;
    }

    if (btn) { btn.textContent = 'Creating account...'; }
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: username });
    const emailKey = email.replace(/\./g, '_');
    await set(ref(db, `users/${cred.user.uid}`), { username, email, registeredAt: Date.now(), onboarded: true });

    // Sync to Firestore for Admin search and Rank Unification
    await setDoc(doc(fs, "users", cred.user.uid), {
      username,
      email: email.toLowerCase(),
      ranks: [], // Initial empty additional ranks
      updatedAt: fsTimestamp()
    }, { merge: true });
    if (msg) { msg.textContent = 'Account created! Welcome!'; msg.className = 'form-message success'; msg.style.display = 'block'; }
    setTimeout(() => { window.closeAuthModal(); }, 1500);
  } catch (err) {
    let errorMessage = 'Registration failed. ';
    switch (err.code) {
      case 'auth/email-already-in-use': errorMessage += 'Email already registered.'; break;
      case 'auth/invalid-email': errorMessage += 'Invalid email address.'; break;
      case 'auth/weak-password': errorMessage += 'Password is too weak.'; break;
      default: errorMessage += err.message;
    }
    if (msg) { msg.textContent = errorMessage; msg.className = 'form-message error'; msg.style.display = 'block'; }
  } finally {
    if (btn) { btn.textContent = 'Create Account'; btn.disabled = false; }
  }
};

window.googleLogin = async function (event) {
  if (event) event.preventDefault();
  const provider = new GoogleAuthProvider();
  
  // Prefill email if entered in the login or register inputs
  const loginEmail = document.getElementById('login-email')?.value.trim();
  const registerEmail = document.getElementById('register-email')?.value.trim();
  const emailHint = loginEmail || registerEmail;
  if (emailHint) {
    provider.setCustomParameters({ login_hint: emailHint });
  }

  try {
    const result = await signInWithPopup(auth, provider);
    const user = result.user;
    
    // Check if user already exists in DB
    const userDoc = await get(ref(db, `users/${user.uid}`));
    const existingUser = userDoc.exists() ? userDoc.val() : null;
    if (existingUser && existingUser.onboarded === true) {
      // Finished account, login success
      window.closeAuthModal();
      return;
    }
    
    // New User: Prompt for Minecraft Username
    let mcUsername = prompt("Welcome! Since this is your first time, please enter your Minecraft Username:");
    while (!mcUsername || mcUsername.trim().length < 3) {
      if (mcUsername === null) {
        // User cancelled, sign out and abort
        await signOut(auth);
        return;
      }
      mcUsername = prompt("A valid Minecraft Username is required (min 3 characters). Please enter your Minecraft Username:");
    }
    
    mcUsername = mcUsername.trim();
    
    // Check uniqueness
    const usersSnap = await getDocs(collection(fs, "users"));
    let usernameTaken = false;
    usersSnap.forEach(docSnap => {
      const data = docSnap.data();
      if (data.username && data.username.toLowerCase() === mcUsername.toLowerCase()) {
        usernameTaken = true;
      }
    });

    if (usernameTaken) {
      alert("That username is already taken. If it belongs to you, open a ticket on Discord. Your account creation was aborted.");
      await signOut(auth);
      return;
    }

    // Save new user profile
    await updateProfile(user, { displayName: mcUsername });
    await set(ref(db, `users/${user.uid}`), { username: mcUsername, email: user.email, registeredAt: Date.now(), onboarded: true });
    
    await setDoc(doc(fs, "users", user.uid), {
      username: mcUsername,
      email: user.email.toLowerCase(),
      ranks: [],
      updatedAt: fsTimestamp()
    }, { merge: true });

    alert("Account created successfully!");
    window.closeAuthModal();

  } catch (error) {
    console.error("Google Sign-in Error:", error);
    alert("Google Sign-In failed: " + error.message);
  }
};

window.logout = async function () {
  try {
    await signOut(auth);
    closeUserMenu();
  } catch (err) {
    console.error('Logout error:', err);
  }
};

window.showOwnerPanel = function () {
  window.location.href = 'admin.html';
};

let currentPathRole = null;
const PATH_RANKS = ['builder', 'pvper', 'grinder'];


/**
 * Updates the UI based on the user's authentication state
 */
export async function updateUIForUser(user) {
  const userBtnText = document.getElementById('user-btn-text');
  const userName = document.getElementById('user-name');
  const userRole = document.getElementById('user-role');
  const userPathRole = document.getElementById('user-path-role');
  const navbarPfp = document.getElementById('navbar-pfp');
  const navbarUserIcon = document.getElementById('navbar-user-icon');
  const loginLink = document.getElementById('login-link');
  const logoutLink = document.getElementById('logout-link');
  const profileLink = document.getElementById('profile-link');
  const ownerLink = document.getElementById('owner-link');
  const adminLink = document.getElementById('admin-link');
  const settingsLink = document.getElementById('settings-link');

  if (user) {
    // The account button shows the in-game name and the profile picture.
    const meta = await getUserMetadata(user.uid);
    const nick = (meta && meta.username) || user.displayName || (user.email || '').split('@')[0] || 'Account';
    const shortNick = nick.length > 16 ? nick.slice(0, 16).trim() + '…' : nick;
    if (userBtnText) {
      userBtnText.textContent = shortNick;
      userBtnText.title = nick;
    }
    if (userName) userName.textContent = nick;

    const btn = document.querySelector('.user-btn');
    // If the player has no uploaded picture, show the Minecraft head of the nick.
    const defaultHead = nick ? `https://minotar.net/avatar/${encodeURIComponent(nick)}/48` : null;
    const showPfp = (url) => {
      const src = url || defaultHead;
      const hide = () => {
        if (navbarPfp) navbarPfp.style.display = 'none';
        if (navbarUserIcon) navbarUserIcon.style.display = 'inline-block';
        if (btn) btn.style.padding = '';
      };
      if (!navbarPfp || !src) {
        hide();
        return;
      }
      navbarPfp.onerror = () => {
        navbarPfp.onerror = null;
        hide();
      };
      navbarPfp.src = src;
      navbarPfp.alt = nick + ' profile picture';
      navbarPfp.style.display = 'block';
      if (navbarUserIcon) navbarUserIcon.style.display = 'none';
      if (btn) btn.style.padding = '4px 12px';
    };

    if (meta && meta.pfpUrl) {
      showPfp(meta.pfpUrl);
    } else {
      // Fall back to the picture node.
      get(ref(db, `pfp/${user.uid}`)).then(snapshot => {
        showPfp(snapshot.exists() ? snapshot.val() : null);
      }).catch(err => {
        console.error('Error fetching PFP:', err);
        showPfp(null);
      });
    }

    // Rank badges
    const badgesHtml = renderBadges(meta);

    if (userRole) {
      userRole.innerHTML = badgesHtml;
      userRole.className = 'user-role-container'; // Changed to a container for multiple badges
    }

    const primaryRank = meta.rank?.toLowerCase() || 'user';
    const otherRanks = meta.ranks || [];

    // BAN CHECK
    if (primaryRank === 'banned') {
      await signOut(auth);
      if (!window.location.pathname.includes('banned.html')) {
        window.location.href = 'banned.html';
      }
      return;
    }

    // Determine if owner for admin panel access
    const isOwner = primaryRank === 'owner' || otherRanks.some(r => r.toLowerCase() === 'owner');
    const isAdmin = primaryRank === 'admin' || otherRanks.some(r => r.toLowerCase() === 'admin');

    // Path role
    await loadUserPathRole(user, meta.ranks || []);
    if (userPathRole) {
      userPathRole.textContent = currentPathRole ? `Path: ${formatPathRank(currentPathRole)}` : `Path: Not selected`;
    }

    // Show/hide links
    if (loginLink) loginLink.style.display = 'none';
    if (logoutLink) logoutLink.style.display = 'block';
    if (adminLink) adminLink.style.display = isAdmin ? 'block' : 'none';
    if (ownerLink) ownerLink.style.display = isOwner ? 'block' : 'none';

    if (profileLink) {
      profileLink.style.display = 'block';
      profileLink.href = `profile.html?user=${user.uid}`;
    }
    if (settingsLink) settingsLink.style.display = 'block';

    // Update Gold & Points Displays dynamically
    const userInfo = document.querySelector('.user-info');
    if (userInfo && meta && meta.username) {
      // Inject gold element if missing
      let goldDisplay = document.getElementById('user-gold');
      let goldVal = document.getElementById('user-gold-val');
      if (!goldDisplay) {
        goldDisplay = document.createElement('div');
        goldDisplay.id = 'user-gold';
        goldDisplay.className = 'user-gold';
        goldDisplay.style.cssText = 'color: #ffd700; font-weight: 800; font-size: 0.85rem; margin-top: 5px; display: none;';
        goldDisplay.innerHTML = '<i class="fas fa-coins"></i> <span id="user-gold-val">0</span> Gold';
        
        const pathRole = document.getElementById('user-path-role');
        if (pathRole) userInfo.insertBefore(goldDisplay, pathRole);
        else userInfo.appendChild(goldDisplay);
        
        goldVal = document.getElementById('user-gold-val');
      }

      // Inject points element if missing
      let pointsDisplay = document.getElementById('user-points');
      let pointsVal = document.getElementById('user-points-val');
      if (!pointsDisplay) {
        pointsDisplay = document.createElement('div');
        pointsDisplay.id = 'user-points';
        pointsDisplay.className = 'user-points';
        pointsDisplay.style.cssText = 'color: #00ccff; font-weight: 800; font-size: 0.85rem; margin-top: 5px; display: none;';
        pointsDisplay.innerHTML = '<i class="fas fa-star"></i> <span id="user-points-val">0</span> Points';
        
        const pathRole = document.getElementById('user-path-role');
        if (pathRole) userInfo.insertBefore(pointsDisplay, pathRole);
        else userInfo.appendChild(pointsDisplay);
        
        pointsVal = document.getElementById('user-points-val');
      }

      // Sync Gold from playerData
      const goldRef = ref(db, `playerData/${meta.username}/gold`);
      onValue(goldRef, (snap) => {
        const gold = snap.val() || 0;
        if (goldVal) goldVal.innerText = gold.toLocaleString();
        if (goldDisplay) goldDisplay.style.display = 'block';
      });

      // Sync Points from playerData
      const pointsRef = ref(db, `playerData/${meta.username}/points`);
      onValue(pointsRef, (snap) => {
        const points = snap.val() || 0;
        if (pointsVal) pointsVal.innerText = points.toLocaleString();
        if (pointsDisplay) pointsDisplay.style.display = 'block';
      });
    } else {
      const goldDisplay = document.getElementById('user-gold');
      const pointsDisplay = document.getElementById('user-points');
      if (goldDisplay) goldDisplay.style.display = 'none';
      if (pointsDisplay) pointsDisplay.style.display = 'none';
    }

  } else {
    // Guest user
    if (userBtnText) {
      userBtnText.textContent = 'Account';
      userBtnText.removeAttribute('title');
    }
    if (userName) userName.textContent = 'Guest';
    if (userRole) {
      userRole.textContent = 'Guest';
      userRole.className = 'user-role role-member';
    }
    if (userPathRole) userPathRole.textContent = 'Path: Not selected';

    if (loginLink) loginLink.style.display = 'block';
    if (logoutLink) logoutLink.style.display = 'none';
    if (adminLink) adminLink.style.display = 'none';
    if (ownerLink) ownerLink.style.display = 'none';
    if (profileLink) profileLink.style.display = 'none';
    if (settingsLink) settingsLink.style.display = 'none';

    if (navbarPfp) {
      navbarPfp.style.display = 'none';
      navbarPfp.removeAttribute('src');
    }
    if (navbarUserIcon) navbarUserIcon.style.display = 'inline-block';
    const btn = document.querySelector('.user-btn');
    if (btn) btn.style.padding = '';
  }
}

async function loadUserPathRole(user, ranks) {
  if (!user) {
    currentPathRole = null;
    return;
  }
  try {
    const pathSnapshot = await get(ref(db, `users/${user.uid}/pathRole`));
    if (pathSnapshot.exists()) {
      currentPathRole = pathSnapshot.val();
    } else {
      currentPathRole = PATH_RANKS.find(r => ranks.includes(r)) || null;
    }
  } catch (err) {
    currentPathRole = PATH_RANKS.find(r => ranks.includes(r)) || null;
  }
}

function formatPathRank(rank) {
  if (!rank) return 'Not selected';
  if (rank === 'pvper') return 'PvPer';
  return rank.charAt(0).toUpperCase() + rank.slice(1);
}

/**
 * Toggles the user dropdown menu
 */
export function toggleUserMenu() {
  const dropdown = document.getElementById('user-dropdown');
  if (dropdown) dropdown.classList.toggle('active');
}

/**
 * Closes the user dropdown menu
 */
export function closeUserMenu() {
  const dropdown = document.getElementById('user-dropdown');
  if (dropdown) dropdown.classList.remove('active');
}

/**
 * Toggles the mobile navigation menu
 */
export function toggleMobileMenu() {
  const navLinks = document.getElementById('nav-links');
  if (navLinks) navLinks.classList.toggle('active');
}

// Some pages call this from an inline onclick, so it must be global.
window.toggleMobileMenu = toggleMobileMenu;

/**
 * Initializes navbar event listeners
 */
export function initNavbar() {
  // Bind the buttons on every call: the navbar can be injected after the first one.
  const userBtns = document.querySelectorAll('.user-btn');
  userBtns.forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      toggleUserMenu();
    };
  });

  const mobileBtns = document.querySelectorAll('.mobile-menu-btn');
  mobileBtns.forEach(btn => {
    btn.onclick = (e) => {
      e.stopPropagation();
      toggleMobileMenu();
    };
  });

  // The More menu and the active link must bind on every call: the header can
  // arrive after the first initNavbar().
  const moreBtn = document.getElementById('moreBtn');
  const moreMenu = document.getElementById('moreMenu');
  if (moreBtn && moreMenu) {
    moreBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const open = moreMenu.classList.toggle('active');
      moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      closeUserMenu();
    };
  }
  highlightActiveLink();

  if (navbarInitialized) return;
  navbarInitialized = true;

  // Global click handler to close menus
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.user-menu')) closeUserMenu();
    if (moreMenu && !e.target.closest('.more-btn')) moreMenu.classList.remove('active');

    const navLinks = document.getElementById('nav-links');
    if (navLinks && !e.target.closest('.nav-container')) {
      navLinks.classList.remove('active');
    }
  });

  // Escape key handler
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeUserMenu();
      window.closeAuthModal();
      if (moreMenu) moreMenu.classList.remove('active');
      const navLinks = document.getElementById('nav-links');
      if (navLinks) navLinks.classList.remove('active');
    }
  });

  // Auth modal form submissions
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  if (loginForm) loginForm.onsubmit = window.login;
  if (registerForm) registerForm.onsubmit = window.register;

  // Close auth modal on backdrop click
  const authModal = document.getElementById('auth-modal');
  if (authModal) {
    authModal.addEventListener('click', (e) => {
      if (e.target === authModal) window.closeAuthModal();
    });
  }

}

/**
 * Dynamically highlights the active navbar link based on the current page path
 */
export function highlightActiveLink() {
  const path = window.location.pathname.toLowerCase();
  
  // Remove all active classes first
  document.querySelectorAll('.nav-links a').forEach(a => a.classList.remove('active'));
  
  if (path.includes('index.html') || path === '/' || path.endsWith('/')) {
    document.querySelector('.nav-links .home')?.classList.add('active');
  } else if (path.includes('forum') || path.includes('post') || path.includes('thread')) {
    document.querySelector('.nav-links .forum')?.classList.add('active');
  } else if (path.includes('leaderboard')) {
    document.querySelector('.nav-links .leaderboard')?.classList.add('active');
  } else if (path.includes('vote')) {
    document.querySelector('.nav-links .vote')?.classList.add('active');
  } else if (path.includes('shop')) {
    document.querySelector('.nav-links .store')?.classList.add('active');
  } else if (path.includes('team')) {
    document.querySelector('.nav-links .staff')?.classList.add('active');
  } else if (path.includes('rules') || path.includes('apply') || path.includes('appeal') || path.includes('wiki')) {
    // Highlight "More" parent button
    document.getElementById('moreBtn')?.classList.add('active');
  }
}

// Global Auth Listener to keep UI in sync
onAuthStateChanged(auth, (user) => {
  updateUIForUser(user);

  // Optional: Start presence tracking if user is logged in
  if (user) {
    import('./presence-logic.js?v=20261210b').then(({ setupPresenceTracking, startPresenceHeartbeat }) => {
      setupPresenceTracking();
      startPresenceHeartbeat();
    }).catch(err => console.error("Presence sync failed:", err));
  }
});

// Auto-load template and initialize navbar on DOMContentLoaded
document.addEventListener('DOMContentLoaded', async () => {
  const placeholder = document.getElementById('navbar-placeholder');
  if (placeholder && !placeholder.innerHTML.trim()) {
    try {
      const response = await fetch('navbar-template.html', { cache: 'no-store' });
      if (response.ok) {
        placeholder.innerHTML = await response.text();
        // Some pages ship their own login box. Keep one, not two.
        const injectedModal = placeholder.querySelector('#auth-modal');
        if (injectedModal && document.querySelectorAll('#auth-modal').length > 1) {
          injectedModal.remove();
        }
      }
    } catch (err) {
      console.error('Failed to auto-load navbar template:', err);
    }
  }
  
  initNavbar();
  initCookieConsent();

  // Re-sync UI state if auth is already resolved
  if (auth.currentUser) {
    updateUIForUser(auth.currentUser);
  }
});

function initCookieConsent() {
  if (localStorage.getItem('cookieConsentAccepted')) return;

  const banner = document.createElement('div');
  banner.id = 'cookie-consent-banner';
  banner.innerHTML = `
    <div class="cookie-consent-content">
      <div class="cookie-text">
        <i class="fas fa-cookie-bite"></i>
        <p>This site uses cookies to keep you signed in. <a href="privacy.html">Read the privacy policy</a></p>
      </div>
      <button id="accept-cookies-btn" class="cookie-accept-btn">Accept</button>
    </div>
  `;

  const style = document.createElement('style');
  style.innerHTML = `
    #cookie-consent-banner {
      position: fixed;
      bottom: 0;
      left: 0;
      width: 100%;
      background: rgba(17, 17, 16, 0.96);
      backdrop-filter: blur(8px);
      border-top: 1px solid rgba(239, 233, 222, 0.09);
      color: #efe9de;
      z-index: 10000;
      padding: 14px 20px;
      font-family: 'Space Grotesk', system-ui, sans-serif;
      font-size: 14px;
      transition: opacity 120ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .cookie-consent-content {
      max-width: 1200px;
      margin: 0 auto;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 20px;
      flex-wrap: wrap;
    }
    .cookie-text {
      display: flex;
      align-items: center;
      gap: 15px;
      flex: 1;
    }
    .cookie-text i { color: #8a847a; font-size: 15px; }
    .cookie-text p {
      margin: 0;
      font-size: 14px;
      line-height: 1.5;
      color: #aaa398;
    }
    .cookie-text a {
      color: #efe9de;
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .cookie-accept-btn {
      background: #efe9de;
      color: #161513;
      border: none;
      padding: 8px 16px;
      border-radius: 8px;
      font-family: inherit;
      font-size: 13.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 120ms ease;
    }
    .cookie-accept-btn:hover {
      background: #ffffff;
      transform: none;
    }
    @media (max-width: 600px) {
      .cookie-consent-content {
        flex-direction: column;
        text-align: center;
      }
      .cookie-text {
        flex-direction: column;
        text-align: center;
        gap: 10px;
      }
    }
  `;

  document.head.appendChild(style);
  document.body.appendChild(banner);

  document.getElementById('accept-cookies-btn').addEventListener('click', () => {
    localStorage.setItem('cookieConsentAccepted', 'true');
    banner.style.transform = 'translateY(100%)';
    setTimeout(() => banner.remove(), 300);
  });
}

