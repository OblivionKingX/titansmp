import { initNavbar } from './navbar-logic.js?v=20261211c';
import { db, ref, onValue, get } from './supabase-global.js?v=20261211c';

let payoutConfig = null;
let topIslands = [];

document.addEventListener('DOMContentLoaded', () => {
    initNavbar();

    // Listen for config changes (timer and rewards)
    const configRef = ref(db, 'config/payouts');
    onValue(configRef, (snapshot) => {
        if (snapshot.exists()) {
            payoutConfig = snapshot.val();
            updateTimer();
            renderPodium();
        }
    });

    // Listen for leaderboard changes
    const leaderboardRef = ref(db, 'leaderboard/islands');
    onValue(leaderboardRef, (snapshot) => {
        if (snapshot.exists()) {
            const data = snapshot.val();
            // Sort by worth
            topIslands = Object.values(data)
                .sort((a, b) => b.worth - a.worth)
                .slice(0, 3); // Get top 3
            renderPodium();
        }
    });

    window.toggleMobileMenu = function () {
        const navLinks = document.getElementById('nav-links');
        if (navLinks) navLinks.classList.toggle('active');
    };
});

// Timer Logic
function updateTimer() {
    if (!payoutConfig || !payoutConfig.targetDate) return;
    
    const timerEl = document.getElementById('payout-timer');
    const containerEl = document.getElementById('payout-timer-container');
    if (!timerEl || !containerEl) return;
    
    containerEl.style.display = 'block';

    const target = new Date(payoutConfig.targetDate).getTime();
    
    // Clear any existing interval
    if (window.payoutTimerInterval) clearInterval(window.payoutTimerInterval);
    
    window.payoutTimerInterval = setInterval(() => {
        const now = new Date().getTime();
        const distance = target - now;
        
        if (distance < 0) {
            timerEl.innerHTML = "Payouts have arrived!";
            clearInterval(window.payoutTimerInterval);
            return;
        }
        
        const days = Math.floor(distance / (1000 * 60 * 60 * 24));
        const hours = Math.floor((distance % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((distance % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((distance % (1000 * 60)) / 1000);
        
        let timeStr = "";
        if (days > 0) timeStr += `${days}d `;
        timeStr += `${hours}h ${minutes}m ${seconds}s`;
        
        timerEl.innerHTML = timeStr;
    }, 1000);
}

// Podium Logic
function renderPodium() {
    const podium = document.getElementById('podium-display');
    if (!podium) return;
    
    if (topIslands.length === 0 || !payoutConfig) return; // Wait for both data sources

    podium.innerHTML = '';

    // topIslands[0] is rank 1, [1] is rank 2, [2] is rank 3
    const rank1Island = topIslands[0];
    const rank2Island = topIslands[1];
    const rank3Island = topIslands[2];

    const rewards = payoutConfig.rewards || {};

    const formattedData = [];
    if (rank2Island) formattedData.push({ rank: 2, data: rank2Island, prize: rewards['2'] || 'TBA' });
    if (rank1Island) formattedData.push({ rank: 1, data: rank1Island, prize: rewards['1'] || 'TBA' });
    if (rank3Island) formattedData.push({ rank: 3, data: rank3Island, prize: rewards['3'] || 'TBA' });

    formattedData.forEach(item => {
        const step = document.createElement('div');
        step.className = `podium-step rank-${item.rank}`;

        const islandName = item.data.islandName || 'Unknown Island';
        const leaderName = item.data.leaderName || 'MHF_Question';
        const worthStr = `$${(item.data.worth || 0).toLocaleString()}`;
        
        const avatarUrl = `https://mc-heads.net/avatar/${leaderName}/120`;

        step.innerHTML = `
            <img src="${avatarUrl}" class="podium-avatar" alt="${leaderName}">
            <div class="podium-name">${leaderName}</div>
            <div class="podium-details">${islandName}<br><span style="color:var(--accent-color); font-weight:800;">${worthStr}</span></div>
            <div class="podium-prize"><i class="fas fa-gift"></i> ${item.prize}</div>
            <div class="podium-rank-badge">#${item.rank}</div>
        `;
        podium.appendChild(step);
    });
}
