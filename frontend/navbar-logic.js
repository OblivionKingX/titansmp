import './supabase-global.js?v=20261211c';
import './join-modal.js?v=20261211c';
import { showAlert, showPrompt, toast } from './ui-dialogs.js?v=20261211c';
import { getUserMetadata, renderBadges, ADMIN_CONFIG } from './user-metadata-logic.js?v=20261211c';
import { signInWithDiscord, consumeDiscordLoginFlag, readDiscordReturn, clearDiscordParams, syncDiscordRole } from './discord-auth.js?v=20261211c';

// Access globally initialized Firebase services and functions
const {
  auth, db, fs, functions, httpsCallable,
  onAuthStateChanged, getAuth,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile, signOut,
  verifySignupCode, resendSignupCode,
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
  closeUserMenu();
  // Clear old messages first, then show the tab so a pending code step keeps
  // its own message.
  const lm = document.getElementById('login-message');
  const rm = document.getElementById('register-message');
  if (lm) lm.style.display = 'none';
  if (rm) rm.style.display = 'none';
  switchAuthTab(tab);
};

window.closeAuthModal = function () {
  const modal = document.getElementById('auth-modal');
  if (modal) modal.style.display = 'none';
};

let pendingRegistration = null;
let resendTimer = null;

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

  if (tab === 'register' && pendingRegistration) {
    showRegisterCodeStep(pendingRegistration.email, false);
    setRegisterMessage('Enter the code we sent to your email.', 'success');
  } else {
    hideRegisterCodeStep();
  }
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
      case 'auth/email-not-confirmed':
        errorMessage = 'Your email is not verified. <a href="#" onclick="window.openEmailCode(event); return false;" style="color: var(--tb-accent); text-decoration: underline; font-weight: 500;">Enter your code</a>.'; break;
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

function setRegisterMessage(text, type = 'error') {
  const msg = document.getElementById('register-message');
  if (!msg) return;
  msg.textContent = text || '';
  msg.className = `form-message ${type}`;
  msg.style.display = text ? 'block' : 'none';
}

function resetResendButton() {
  clearInterval(resendTimer);
  const btn = document.getElementById('register-resend-btn');
  if (btn) { btn.disabled = false; btn.textContent = 'Send a new code'; }
}

function startResendCooldown(seconds = 60) {
  const btn = document.getElementById('register-resend-btn');
  if (!btn) return;
  let left = seconds;
  btn.disabled = true;
  btn.textContent = `Send a new code (${left}s)`;
  clearInterval(resendTimer);
  resendTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(resendTimer);
      btn.disabled = false;
      btn.textContent = 'Send a new code';
    } else {
      btn.textContent = `Send a new code (${left}s)`;
    }
  }, 1000);
}

function showRegisterCodeStep(email, cooldown = true) {
  const fields = document.getElementById('register-fields');
  const step = document.getElementById('register-code-step');
  const emailEl = document.getElementById('register-code-email');
  const input = document.getElementById('register-code');
  if (fields) fields.style.display = 'none';
  if (step) step.hidden = false;
  if (emailEl) emailEl.textContent = email;
  if (input) {
    input.value = '';
    setTimeout(() => input.focus(), 60);
  }
  if (cooldown) startResendCooldown(60);
  else resetResendButton();
}

function hideRegisterCodeStep() {
  const fields = document.getElementById('register-fields');
  const step = document.getElementById('register-code-step');
  const input = document.getElementById('register-code');
  if (fields) fields.style.display = '';
  if (step) step.hidden = true;
  if (input) input.value = '';
  resetResendButton();
}

async function finishRegistration(user, username, email) {
  if (!user) throw new Error('The account is not ready yet. Try again.');
  const clean = String(username || '').trim();
  if (!clean) return;
  await updateProfile(user, { displayName: clean });
  await set(ref(db, `users/${user.uid}`), {
    username: clean,
    email,
    registeredAt: Date.now(),
    onboarded: true
  });
  await setDoc(doc(fs, 'users', user.uid), {
    username: clean,
    email: email.toLowerCase(),
    ranks: [],
    updatedAt: fsTimestamp()
  }, { merge: true });
}

window.register = async function (event) {
  event.preventDefault();
  const username = document.getElementById('register-username').value.trim();
  const email = document.getElementById('register-email').value.trim();
  const password = document.getElementById('register-password').value;
  const confirm = document.getElementById('register-confirm-password').value;
  const btn = document.getElementById('register-btn');

  setRegisterMessage('');

  if (password !== confirm) {
    setRegisterMessage('Passwords do not match.');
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
      setRegisterMessage('Username is already taken. If someone stole your name, open a ticket on our Discord.');
      return;
    }

    if (btn) { btn.textContent = 'Creating account...'; }
    const cred = await createUserWithEmailAndPassword(auth, email, password, {
      display_name: username,
      username
    });

    // With email confirmation on, Supabase hides a known address by returning a
    // user with no identities and sending no mail. Do not wait for a code.
    if (Array.isArray(cred.user?.raw?.identities) && cred.user.raw.identities.length === 0) {
      setRegisterMessage('This email is already registered. Log in instead.');
      return;
    }

    if (cred.session) {
      await finishRegistration(cred.user, username, email);
      setRegisterMessage('Account created. Welcome to VireonNetwork!', 'success');
      setTimeout(() => { window.closeAuthModal(); }, 1500);
      return;
    }

    // Email confirmation is on. The account cannot log in until the code is right.
    pendingRegistration = { username, email };
    showRegisterCodeStep(email);
    setRegisterMessage('We sent a code to your email. It can take a minute to arrive.', 'success');
  } catch (err) {
    let errorMessage = 'Registration failed. ';
    switch (err.code) {
      case 'auth/email-already-in-use': errorMessage = 'This email is already registered. Log in instead.'; break;
      case 'auth/invalid-email': errorMessage = 'Enter a valid email address.'; break;
      case 'auth/weak-password': errorMessage = 'Use a password with at least 6 characters.'; break;
      case 'auth/too-many-requests': errorMessage = 'Too many tries. Wait a minute and try again.'; break;
      default: errorMessage += err.message;
    }
    setRegisterMessage(errorMessage);
  } finally {
    if (btn) { btn.textContent = 'Create account'; btn.disabled = false; }
  }
};

window.verifyRegisterCode = async function (event) {
  if (event) event.preventDefault();
  const input = document.getElementById('register-code');
  const btn = document.getElementById('register-verify-btn');
  const code = String(input?.value || '').replace(/\D/g, '');

  if (!pendingRegistration?.email) {
    setRegisterMessage('Enter your email and password again.');
    hideRegisterCodeStep();
    return;
  }
  if (code.length < 6) {
    setRegisterMessage('Enter the code from the email.');
    if (input) input.focus();
    return;
  }

  try {
    if (btn) { btn.textContent = 'Checking code...'; btn.disabled = true; }
    const cred = await verifySignupCode(pendingRegistration.email, code);
    if (btn) btn.textContent = 'Finishing...';
    await finishRegistration(cred.user, pendingRegistration.username, pendingRegistration.email);
    pendingRegistration = null;
    setRegisterMessage('Email verified. Welcome to VireonNetwork!', 'success');
    setTimeout(() => { window.closeAuthModal(); }, 1500);
  } catch (err) {
    const messages = {
      'auth/otp-expired': 'This code is wrong or expired. Send a new code.',
      'auth/invalid-otp': 'Wrong code. Check the email and try again.',
      'auth/too-many-requests': 'Too many tries. Wait a minute and try again.'
    };
    setRegisterMessage(messages[err.code] || `Could not verify the code. ${err.message}`);
  } finally {
    if (btn) { btn.textContent = 'Verify email'; btn.disabled = false; }
  }
};

window.resendRegisterCode = async function (event) {
  if (event) event.preventDefault();
  if (!pendingRegistration?.email) return;
  const btn = document.getElementById('register-resend-btn');
  if (btn?.disabled) return;

  try {
    if (btn) { btn.disabled = true; btn.textContent = 'Sending...'; }
    await resendSignupCode(pendingRegistration.email);
    setRegisterMessage('A new code is on its way.', 'success');
    startResendCooldown(60);
  } catch (err) {
    setRegisterMessage(
      err.code === 'auth/too-many-requests'
        ? 'Wait a minute before you ask for another code.'
        : `Could not send a new code. ${err.message}`
    );
    if (btn) { btn.disabled = false; btn.textContent = 'Send a new code'; }
  }
};

window.cancelRegisterCode = function (event) {
  if (event) event.preventDefault();
  pendingRegistration = null;
  hideRegisterCodeStep();
  setRegisterMessage('');
  const emailInput = document.getElementById('register-email');
  if (emailInput) emailInput.focus();
};

window.openEmailCode = function (event) {
  if (event) event.preventDefault();
  const email = document.getElementById('login-email')?.value.trim();
  if (!email) return;
  pendingRegistration = { username: '', email };
  window.switchAuthTab('register');
  setRegisterMessage('Enter the code from your sign-up email. You can ask for a new code below.', 'success');
};

async function isUsernameTaken(name) {
  const wanted = String(name || '').toLowerCase();
  if (!wanted) return false;
  const usersSnap = await getDocs(collection(fs, 'users'));
  let taken = false;
  usersSnap.forEach((docSnap) => {
    const data = docSnap.data();
    if (data.username && data.username.toLowerCase() === wanted) taken = true;
  });
  return taken;
}

async function askForMinecraftUsername() {
  while (true) {
    const name = await showPrompt({
      title: 'Choose your Minecraft username',
      message: 'This name shows on your profile, in the forum and on the server leaderboards.',
      label: 'Minecraft username',
      placeholder: 'Your in-game name',
      confirmText: 'Save username',
      maxLength: 20,
      validate: (value) => {
        if (value.length < 3) return 'Use at least 3 characters.';
        if (!/^[A-Za-z0-9_]+$/.test(value)) return 'Use letters, numbers and _ only.';
        return '';
      }
    });

    if (name === null) return null;

    if (await isUsernameTaken(name)) {
      await showAlert(
        'That username is already taken. If it belongs to you, open a ticket on Discord and we will help.',
        { title: 'Username taken' }
      );
      continue;
    }

    return name;
  }
}

// Put a new account through the same steps for every login method: check the
// profile, ask for the Minecraft name, then save it.
async function completeAccountSetup(user) {
  const userDoc = await get(ref(db, `users/${user.uid}`));
  const existingUser = userDoc.exists() ? userDoc.val() : null;
  if (existingUser && existingUser.onboarded === true) return 'existing';

  const mcUsername = await askForMinecraftUsername();
  if (mcUsername === null) {
    await signOut(auth);
    return 'cancelled';
  }

  await updateProfile(user, { displayName: mcUsername });
  await set(ref(db, `users/${user.uid}`), { username: mcUsername, email: user.email, registeredAt: Date.now(), onboarded: true });
  await setDoc(doc(fs, 'users', user.uid), {
    username: mcUsername,
    email: (user.email || '').toLowerCase(),
    ranks: [],
    updatedAt: fsTimestamp()
  }, { merge: true });
  return 'created';
}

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
    const setup = await completeAccountSetup(result.user);
    if (setup === 'cancelled') return;
    if (setup === 'created') toast('Account ready. Welcome to VireonNetwork!');
    window.closeAuthModal();

  } catch (error) {
    console.error("Google Sign-in Error:", error);
    const code = error?.code;
    const message = code === 'auth/popup-closed-by-user'
      ? 'The Google window closed before you picked an account. Click the Google button again.'
      : code === 'auth/popup-blocked'
        ? 'Your browser blocked the Google window. Allow popups for this site, then try again.'
        : (error?.message || 'The Google sign-in did not finish. Try again.');
    await showAlert(message, { title: 'Google sign-in failed' });
  }
};

window.discordLogin = async function (event) {
  if (event) event.preventDefault();
  try {
    await signInWithDiscord();
  } catch (error) {
    console.error('Discord sign-in error:', error);
    await showAlert(error?.message || 'The Discord window did not open. Try again.', { title: 'Discord sign-in failed' });
  }
};

function whenBodyReady() {
  if (document.body) return Promise.resolve();
  return new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
}

async function finishDiscordLogin(user) {
  await whenBodyReady();
  clearDiscordParams();
  try {
    const setup = await completeAccountSetup(user);
    if (setup === 'cancelled') return;
    window.closeAuthModal();
    toast(setup === 'created' ? 'Account ready. Welcome to VireonNetwork!' : 'Signed in with Discord.');
    // A Discord login always has a linked account, so the chat role can follow.
    syncDiscordRole('grant').catch(() => {});
  } catch (error) {
    console.error('Discord account setup failed:', error);
    await showAlert('You are signed in with Discord, but the account setup did not finish. Reload the page and try again.', { title: 'Account setup' });
  }
}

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
  const moderationLink = document.getElementById('moderation-link');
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
      // A banned player must still reach the page that sends an appeal.
      const path = window.location.pathname;
      if (path.includes('appeal.html') || path.includes('banned.html')) return;
      await signOut(auth);
      window.location.href = 'banned.html';
      return;
    }

    // Determine if owner for admin panel access
    const isOwner = primaryRank === 'owner' || otherRanks.some(r => r.toLowerCase() === 'owner');
    const topRanks = ['owner', 'co-owner', 'admin', 'manager'];
    const modRanks = ['owner', 'co-owner', 'admin', 'manager', 'moderator', 'mod'];
    const isAdmin = topRanks.includes(primaryRank) || otherRanks.some(r => topRanks.includes(r.toLowerCase()));
    const canModerate = modRanks.includes(primaryRank) || otherRanks.some(r => modRanks.includes(r.toLowerCase()));

    // Path role
    await loadUserPathRole(user, meta.ranks || []);
    if (userPathRole) {
      userPathRole.textContent = currentPathRole ? `Path: ${formatPathRank(currentPathRole)}` : `Path: Not selected`;
    }

    // Show/hide links
    if (loginLink) loginLink.style.display = 'none';
    if (logoutLink) logoutLink.style.display = 'block';
    if (adminLink) adminLink.style.display = isAdmin ? 'block' : 'none';
    if (moderationLink) moderationLink.style.display = canModerate ? 'block' : 'none';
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
    if (moderationLink) moderationLink.style.display = 'none';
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
  if (!dropdown) return;
  const open = dropdown.classList.toggle('active');
  // In the mobile panel the dropdown sits below the button. Scroll it into
  // view so the login link is not left under the fold.
  if (open && window.matchMedia('(max-width: 1050px)').matches) {
    dropdown.scrollIntoView({ block: 'nearest' });
  }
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

  // Auth forms and the code input must bind every call for the same reason.
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  if (loginForm) loginForm.onsubmit = window.login;
  if (registerForm) {
    // The same form holds the fields and the code step. The submit button is
    // hidden in code mode, so Enter must check the code, not sign up again.
    registerForm.onsubmit = (event) => {
      const step = document.getElementById('register-code-step');
      if (step && !step.hidden) {
        window.verifyRegisterCode(event);
        return;
      }
      window.register(event);
    };
  }

  const codeInput = document.getElementById('register-code');
  if (codeInput) {
    codeInput.oninput = () => {
      codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 10);
    };
    codeInput.onkeydown = (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        window.verifyRegisterCode();
      }
    };
  }

  const authModal = document.getElementById('auth-modal');
  if (authModal) {
    authModal.onclick = (e) => {
      if (e.target === authModal) window.closeAuthModal();
    };
  }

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
  } else if (path.includes('payouts')) {
    document.querySelector('.nav-links .payouts')?.classList.add('active');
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

  // A Discord login comes back with a session. Finish the account setup then.
  if (user && consumeDiscordLoginFlag()) {
    finishDiscordLogin(user);
  }

  // Optional: Start presence tracking if user is logged in
  if (user) {
    import('./presence-logic.js?v=20261211c').then(({ setupPresenceTracking, startPresenceHeartbeat }) => {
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
        // Some pages ship their own login box. Keep the shared template one so
        // every page has the same form, including the email code step.
        const injectedModal = placeholder.querySelector('#auth-modal');
        if (injectedModal) {
          document.querySelectorAll('#auth-modal').forEach((modal) => {
            if (modal !== injectedModal) modal.remove();
          });
        }
      }
    } catch (err) {
      console.error('Failed to auto-load navbar template:', err);
    }
  }
  
  initNavbar();

  // A cancelled Discord login comes back with an error and keeps the flag,
  // because no session event follows. A clean login is handled above.
  const failed = readDiscordReturn();
  if (failed && consumeDiscordLoginFlag()) {
    showAlert(failed.message, { title: 'Discord sign-in' });
    clearDiscordParams();
  }

  initCookieConsent();

  // Apply the guest state too. The auth event can fire before this template
  // arrives, which would leave every account link visible to a guest.
  updateUIForUser(auth.currentUser || null);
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
      /* Below the open mobile menu, so the menu stays usable on a first visit */
      z-index: 990;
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

