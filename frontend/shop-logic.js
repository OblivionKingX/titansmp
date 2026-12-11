import './supabase-global.js?v=20261211b';
import { initNavbar, updateUIForUser } from './navbar-logic.js?v=20261211b';
import { showAlert, toast } from './ui-dialogs.js?v=20261211b';
const { auth, onAuthStateChanged, db, ref, get, onValue } = window.supabaseApp;


// Shop Items Configuration (loaded dynamically from Firebase)
let SHOP_ITEMS = [];

let currentFilter = 'all';
let currentItem = null;
let userGold = 0;
let userPoints = 0;

document.addEventListener('DOMContentLoaded', () => {
  initNavbar();
  
  // Fetch shop items from Tebex API via Netlify Function
  fetch('/.netlify/functions/tebex-packages')
    .then(res => {
      if (!res.ok) throw new Error(`Store feed returned ${res.status}`);
      return res.json();
    })
    .then(data => {
      if (data.error) {
        console.error("Error fetching packages:", data.error);
        SHOP_ITEMS = [];
        renderItems();
        return;
      }
      SHOP_ITEMS = Array.isArray(data) ? data : [];
      renderItems();
    })
    .catch(err => {
      console.error("Failed to load Tebex packages:", err);
      SHOP_ITEMS = [];
      renderItems();
    });

  updateServerStatus();
  setInterval(updateServerStatus, 30000);


  window.toggleMobileMenu = function () {
    const navLinks = document.getElementById('nav-links');
    if (navLinks) navLinks.classList.toggle('active');
  };


  document.addEventListener('click', (e) => {
    const dropdown = document.getElementById('user-dropdown');
    const userMenu = document.querySelector('.user-menu');
    if (dropdown && userMenu && !userMenu.contains(e.target)) {
      dropdown.classList.remove('active');
    }
    const moreMenu = document.getElementById('moreMenu');
    const moreBtn = document.querySelector('.more-btn');
    if (moreMenu && moreBtn && !moreBtn.contains(e.target)) {
      moreMenu.style.display = '';
    }
  });

  onAuthStateChanged(auth, async (user) => {
    if (user) {
      try {
        const userSnap = await get(ref(db, `users/${user.uid}`));
        if (userSnap.exists()) {
          const data = userSnap.val();
          const ign = data.username || data.displayName;
          if (ign) {
            document.getElementById('mc-username').value = ign;
            syncGoldBalance(ign);
          }
        }
      } catch (err) {
        console.warn("Could not fetch user IGN for shop:", err);
      }
    }
  });
});

function syncGoldBalance(ign) {
  const goldRef = ref(db, `playerData/${ign}/gold`);
  onValue(goldRef, (snapshot) => {
    userGold = snapshot.val() || 0;
    const el = document.getElementById('user-gold-balance');
    const container = document.getElementById('gold-balance-container');
    if (el) el.innerText = userGold.toLocaleString();
    if (container) container.style.display = 'flex';
  });


  const pointsRef = ref(db, `playerData/${ign}/points`);
  onValue(pointsRef, (snapshot) => {
    userPoints = snapshot.val() || 0;
    const el = document.getElementById('user-points-balance');
    const wrapper = document.getElementById('points-balance-wrapper');
    if (el) el.innerText = userPoints.toLocaleString();
    if (wrapper) wrapper.style.display = 'block';
  });
}

window.filterItems = (category) => {
  currentFilter = category;
  document.querySelectorAll('.shop-tab').forEach(tab => {
    const text = tab.innerText.toLowerCase();
    if (category === 'all' ? text.includes('all') : text.includes(category)) {
      tab.classList.add('active');
    } else {
      tab.classList.remove('active');
    }
  });
  renderItems();
};

function priceInfo(item) {
  const currencyType = item.currencyType || 'gold';
  const isFree = ((currencyType === 'points' && item.pricePoints === 0) || (currencyType !== 'points' && item.priceGold === 0)) && currencyType !== 'both' && currencyType !== 'either';

  if (isFree) return { html: 'Free', isFree };
  if (currencyType === 'both') return { html: `<i class="fas fa-coins"></i> ${item.priceGold.toLocaleString()} &amp; <i class="fas fa-star"></i> ${item.pricePoints.toLocaleString()}`, isFree };
  if (currencyType === 'either') return { html: `<i class="fas fa-coins"></i> ${item.priceGold.toLocaleString()} / <i class="fas fa-star"></i> ${item.pricePoints.toLocaleString()}`, isFree };
  if (currencyType === 'points') return { html: `<i class="fas fa-star"></i> ${item.pricePoints.toLocaleString()} Points`, isFree };
  if (currencyType === 'real_money') return { html: `<i class="fas fa-money-bill-wave"></i> $${item.priceGold.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, isFree };
  return { html: `<i class="fas fa-coins"></i> ${item.priceGold.toLocaleString()} Coins`, isFree };
}

function stripTags(html) {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function renderItems() {
  const grid = document.getElementById('items-grid');
  if (!grid) return;
  grid.innerHTML = '';
  grid.classList.remove('is-empty');

  const filtered = SHOP_ITEMS.filter(item => currentFilter === 'all' || item.category === currentFilter);

  if (!filtered.length) {
    grid.classList.add('is-empty');
    const note = document.createElement('p');
    note.className = 'inv-empty';
    note.textContent = 'No items in this category yet.';
    grid.appendChild(note);
    return;
  }

  filtered.forEach(item => {
    const price = priceInfo(item);
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.className = 'inv-slot';
    if (item.badge) slot.classList.add('has-badge');
    slot.dataset.itemId = item.id;
    slot.setAttribute('aria-label', `${item.name}, ${price.isFree ? 'free' : stripTags(price.html)}`);
    slot.innerHTML = item.image
      ? `<img class="inv-img" src="${item.image}" alt="" loading="lazy">`
      : `<i class="fas ${item.icon || 'fa-cube'}" aria-hidden="true"></i>`;

    const show = () => showInvTip(slot, item);
    slot.addEventListener('mouseenter', show);
    slot.addEventListener('focus', show);
    slot.addEventListener('mouseleave', hideInvTip);
    slot.addEventListener('blur', hideInvTip);
    slot.addEventListener('click', () => openClaimModal(item.id));
    grid.appendChild(slot);
  });
}

let invTip = null;
let tipShownAt = 0;

function ensureInvTip() {
  if (!invTip) {
    invTip = document.createElement('div');
    invTip.className = 'inv-tip';
    invTip.setAttribute('role', 'tooltip');
    document.body.appendChild(invTip);
  }
  return invTip;
}

function showInvTip(slot, item) {
  const tip = ensureInvTip();
  const price = priceInfo(item);
  const badge = item.badge ? `<span class="inv-tip-tag">${item.badge}</span>` : '';
  const desc = item.description ? `<div class="inv-tip-desc">${item.description}</div>` : '';

  tip.innerHTML = `
    <div class="inv-tip-name"><span>${item.name}</span>${badge}</div>
    ${desc}
    <div class="inv-tip-price${price.isFree ? ' is-free' : ''}">${price.html}</div>
    <div class="inv-tip-hint">${price.isFree ? 'Click to claim' : 'Click to buy'}</div>
  `;
  tipShownAt = Date.now();
  tip.classList.add('is-open');
  positionInvTip(slot, tip);
  // Place it again after the layout settles (image load or a scroll).
  requestAnimationFrame(() => positionInvTip(slot, tip));
}

function positionInvTip(slot, tip) {
  if (!tip.classList.contains('is-open')) return;
  const rect = slot.getBoundingClientRect();
  const width = tip.offsetWidth;
  const height = tip.offsetHeight;
  const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, window.innerWidth - width - 8));
  let top = rect.top - height - 10;
  if (top < 8) top = rect.bottom + 10;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function hideInvTip() {
  if (invTip) invTip.classList.remove('is-open');
}

// A scroll that brings a slot into view must not close the tooltip at once.
window.addEventListener('scroll', () => {
  if (Date.now() - tipShownAt > 200) hideInvTip();
}, { passive: true });

window.openClaimModal = (itemId) => {
  if (!auth.currentUser) {
    toast('Log in first to buy a reward.', 'info');
    if (window.showAuthModal) window.showAuthModal();
    return;
  }

  currentItem = SHOP_ITEMS.find(i => i.id === itemId);
  document.getElementById('modal-item-name').innerHTML = currentItem.name;
  document.getElementById('modal-item-desc').innerHTML = currentItem.description;

  const priceDisplay = document.getElementById('modal-price-display');
  const currencySelector = document.getElementById('currency-selector');
  const currencyType = currentItem.currencyType || 'gold';

  currencySelector.style.display = 'none';

  if (currencyType === 'both') {
    priceDisplay.innerHTML = `Price: <i class="fas fa-coins"></i> ${currentItem.priceGold.toLocaleString()} Coins & <i class="fas fa-star" style="color: #00ccff;"></i> ${currentItem.pricePoints.toLocaleString()} Points`;
    priceDisplay.style.color = "var(--gold-color)";
  } else if (currencyType === 'either') {
    priceDisplay.innerHTML = `Price: <i class="fas fa-coins"></i> ${currentItem.priceGold.toLocaleString()} Coins OR <i class="fas fa-star" style="color: #00ccff;"></i> ${currentItem.pricePoints.toLocaleString()} Points`;
    priceDisplay.style.color = "var(--gold-color)";
    currencySelector.style.display = 'block';
  } else if ((currencyType === 'points' && currentItem.pricePoints === 0) || (currencyType !== 'points' && currentItem.priceGold === 0)) {
    priceDisplay.innerText = "Price: FREE";
    priceDisplay.style.color = "var(--success-color)";
  } else if (currencyType === 'points') {
    priceDisplay.innerHTML = `Price: <i class="fas fa-star"></i> ${currentItem.pricePoints.toLocaleString()} Points`;
    priceDisplay.style.color = '#00ccff';
  } else if (currencyType === 'real_money') {
    priceDisplay.innerHTML = `Price: <i class="fas fa-money-bill-wave"></i> $${currentItem.priceGold.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
    priceDisplay.style.color = '#2ecc71';
  } else {
    priceDisplay.innerHTML = `Price: <i class="fas fa-coins"></i> ${currentItem.priceGold.toLocaleString()} Coins`;
    priceDisplay.style.color = 'var(--gold-color)';
  }

  document.getElementById('claim-modal').style.display = 'flex';
  document.getElementById('claim-status').innerText = '';

  if (currencyType === 'either') {
    document.querySelector('input[name="payment_method"][value="gold"]').checked = true;
  }

  updateModalBalance();
};

window.updateModalBalance = () => {
  if (!currentItem) return;
  const btn = document.getElementById('confirm-claim-btn');
  const status = document.getElementById('claim-status');
  const currencyType = currentItem.currencyType || 'gold';
  status.innerText = '';

  if (currencyType === 'both') {
    if (userGold < currentItem.priceGold || userPoints < currentItem.pricePoints) {
      btn.disabled = true;
      btn.innerText = `Insufficient Funds`;
      status.innerText = `❌ You need ${currentItem.priceGold} Coins AND ${currentItem.pricePoints} Points.`;
      status.style.color = "var(--error-color)";
    } else {
      btn.disabled = false;
      btn.innerText = "Confirm Purchase";
    }
  } else if (currencyType === 'either') {
    const selectedMethod = document.querySelector('input[name="payment_method"]:checked').value;
    const requiredAmount = selectedMethod === 'gold' ? currentItem.priceGold : currentItem.pricePoints;
    const balance = selectedMethod === 'gold' ? userGold : userPoints;
    const currencyName = selectedMethod === 'gold' ? 'Coins' : 'Points';

    if (balance < requiredAmount) {
      btn.disabled = true;
      btn.innerText = `Insufficient ${currencyName}`;
      status.innerText = `❌ You don't have enough ${currencyName} for this item.`;
      status.style.color = "var(--error-color)";
    } else {
      btn.disabled = false;
      btn.innerText = `Pay with ${currencyName}`;
    }
  } else if (currencyType === 'real_money') {
    btn.disabled = false;
    btn.innerText = "Checkout via Tebex";
    status.innerText = "You will be redirected to the secure Tebex gateway.";
    status.style.color = "var(--text-secondary)";
  } else {
    const isPoints = currencyType === 'points';
    const userBalance = isPoints ? userPoints : userGold;
    const currencyName = isPoints ? 'Points' : 'Coins';
    const requiredAmount = isPoints ? currentItem.pricePoints : currentItem.priceGold;
    if (userBalance < requiredAmount) {
      btn.disabled = true;
      btn.innerText = `Insufficient ${currencyName}`;
      status.innerText = `❌ You don't have enough ${currencyName} for this item.`;
      status.style.color = "var(--error-color)";
    } else {
      btn.disabled = false;
      btn.innerText = "Confirm Purchase";
    }
  }
};

window.closeClaimModal = () => {
  document.getElementById('claim-modal').style.display = 'none';
};

window.executeClaim = async () => {
  const ignInput = document.getElementById('mc-username');
  const ign = ignInput.value.trim();
  const status = document.getElementById('claim-status');
  const btn = document.getElementById('confirm-claim-btn');

  if (!ign) {
    status.innerText = "❌ Please enter your Minecraft IGN!";
    status.style.color = "var(--error-color)";
    return;
  }

  const currencyType = currentItem.currencyType || 'gold';
  let paymentMethod = currencyType;
  if (currencyType === 'either') {
    paymentMethod = document.querySelector('input[name="payment_method"]:checked').value;
  }

  if (currencyType === 'real_money') {
    btn.disabled = true;
    btn.innerText = "Redirecting...";
    status.innerText = "⏳ Connecting to Tebex...";
    status.style.color = "var(--text-secondary)";

    try {
      const res = await fetch('/.netlify/functions/tebex-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ign: ign,
          packageId: currentItem.id
        })
      });
      const data = await res.json();
      if (res.ok && data.checkoutUrl) {
        status.innerText = "Redirecting to checkout...";
        window.location.href = data.checkoutUrl;
      } else {
        throw new Error(data.error || "Failed to create checkout session");
      }
    } catch (err) {
      status.innerText = `❌ Error: ${err.message}`;
      status.style.color = "var(--error-color)";
      btn.disabled = false;
      btn.innerText = "Try Again";
    }
    return;
  }

  btn.disabled = true;
  btn.innerText = "Processing...";
  status.innerText = "⏳ Connecting to server...";
  status.style.color = "var(--text-secondary)";

  try {
    const idToken = await auth.currentUser.getIdToken();
    const res = await fetch('/.netlify/functions/shop-claim', {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`
      },
      body: JSON.stringify({
        uid: auth.currentUser.uid,
        ign: ign,
        itemId: currentItem.id,
        paymentMethod: paymentMethod
      })
    });

    // Check if response is valid JSON
    const contentType = res.headers.get("content-type");
    let data;
    if (contentType && contentType.indexOf("application/json") !== -1) {
      data = await res.json();
    } else {
      const text = await res.text();
      console.error("Server returned non-JSON response:", text);
      throw new Error(`Server returned status ${res.status}. Check Netlify logs.`);
    }

    if (res.ok) {
      status.innerText = `✅ Success! Your item has been delivered.`;
      status.style.color = "var(--success-color)";
      btn.innerText = "Purchased!";

      if (window.showNotification) {
        window.showNotification(`Successfully purchased ${currentItem.name}!`, "success");
      }

      setTimeout(() => {
        closeClaimModal();
        btn.disabled = false;
        btn.innerText = "Confirm Purchase";
      }, 3000);
    } else {
      status.innerText = `❌ ${data.error || 'Failed to claim item.'}`;
      status.style.color = "var(--error-color)";
      btn.disabled = false;
      btn.innerText = "Try Again";
    }
  } catch (err) {
    status.innerText = `❌ Error: ${err.message}`;
    status.style.color = "var(--error-color)";
    btn.disabled = false;
    btn.innerText = "Try Again";
  }
};

// ====================================
// UTILITY & SERVER STATUS FUNCTIONS
// ====================================

window.showNotification = function (message, type = "success") {
  const container = document.getElementById('notification-container');
  if (!container) return;
  container.innerHTML = '';

  const notification = document.createElement('div');
  notification.textContent = message;
  notification.className = `notification ${type}`;
  notification.style.cssText = `
        position: fixed; top: 20px; right: 20px;
        background: ${type === 'error' ? 'var(--error-color)' : type === 'warning' ? 'var(--warning-color)' : 'var(--success-color)'};
        color: white; padding: 15px 25px; border-radius: 8px; z-index: 9999;
        animation: slideIn 0.3s ease; box-shadow: 0 5px 15px rgba(0,0,0,0.3);
        max-width: 400px; word-wrap: break-word; font-family: 'Barlow', sans-serif;
    `;
  container.appendChild(notification);

  setTimeout(() => {
    notification.style.animation = 'slideOut 0.3s ease';
    setTimeout(() => notification.remove(), 300);
  }, 3000);
};

window.copyToClipboard = function (text) {
  navigator.clipboard.writeText(text).then(() => {
    window.showNotification('Copied to clipboard!');
  }).catch(err => {
    console.error('Copy failed:', err);
    const textArea = document.createElement('textarea');
    textArea.value = text;
    document.body.appendChild(textArea);
    textArea.select();
    document.execCommand('copy');
    document.body.removeChild(textArea);
    window.showNotification('Copied to clipboard!');
  });
};

window.copyIP = function () { window.copyToClipboard('play.titannetwork.eu'); };

window.joinServer = async function () {
  try {
    await navigator.clipboard.writeText('play.titannetwork.eu');
  } catch (_) {
    /* the dialog still shows the address */
  }
  await showAlert('1. Open Minecraft\n2. Click Multiplayer\n3. Click Add Server\n4. Enter: play.titannetwork.eu\n5. Click Done and join!', {
    title: 'Join TitanNetwork'
  });
};

window.joinDiscord = function () {
  window.open('https://discord.gg/ExFhgvtFng', '_blank');
};

async function updateServerStatus() {
  const playerCount = document.getElementById('player-count');
  if (!playerCount) return;

  try {
    const response = await fetch('https://api.mcsrvstat.us/2/play.titannetwork.eu');
    if (!response.ok) throw new Error('Network response fallback');
    const data = await response.json();

    if (data.online) {
      const count = data.players?.online || 0;
      playerCount.textContent = `${count} Player${count !== 1 ? 's' : ''} Online`;
      playerCount.dataset.online = 'true';
    } else {
      playerCount.textContent = 'Server Offline';
      playerCount.dataset.online = 'false';
    }
  } catch (error) {
    console.error('Error fetching server status:', error);
    playerCount.textContent = 'Status Unavailable';
  }
}
