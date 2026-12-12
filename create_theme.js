const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, 'frontend');
const outDir = path.join(__dirname, 'tebex-theme');

if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir);
}

// 1. Build styles.css
const indexCss = fs.readFileSync(path.join(srcDir, 'index.css'), 'utf-8');
const navbarCss = fs.readFileSync(path.join(srcDir, 'navbar-shared.css'), 'utf-8');

const shopHtml = fs.readFileSync(path.join(srcDir, 'shop.html'), 'utf-8');
const styleMatch = shopHtml.match(/<style>([\s\S]*?)<\/style>/);
const shopSpecificCss = styleMatch ? styleMatch[1] : '';

const tebexOverrides = `
/* ===== TEBEX SPECIFIC OVERRIDES ===== */
body {
    padding-top: 0;
}
.tebex-cart-btn {
    background: var(--accent-color);
    color: #003366;
    border-radius: var(--radius-md);
    padding: var(--space-sm) var(--space-md);
    font-weight: 800;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-left: 10px;
}
.tebex-cart-btn:hover {
    background: var(--accent-hover);
    color: white;
}
`;

fs.writeFileSync(path.join(outDir, 'styles.css'), indexCss + '\n' + navbarCss + '\n' + shopSpecificCss + '\n' + tebexOverrides);

// 2. Build layout.html
const layoutHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{{ store.name }}</title>
  <link rel="icon" href="/assets/img/favicon.png" type="image/x-icon">
  <meta name="theme-color" content="#ff8c00">
  <link href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
  <link rel="stylesheet" href="/assets/css/styles.css">
  {{ head }}
</head>
<body>
  <!-- HEADER -->
  <header id="header-bg">
    <div class="header-content">
      <div class="server-info">
        <div class="jartex-ip-box">
          <div class="server-ip-text">play.titannetwork.eu</div>
        </div>
        <p class="server-motto">Join the ultimate premium experience</p>
      </div>

      <div class="logo-3d-container">
        <div class="logo-3d">
          <h2 class="titan-text">TITAN<span class="network-accent">NETWORK</span></h2>
          <div class="logo-aura"></div>
        </div>
        <div class="logo-subtitle">PREMIUM MINECRAFT EXPERIENCE</div>
      </div>
    </div>
  </header>

  <!-- NAVBAR -->
  <nav class="navbar">
    <div class="nav-container">
      <div class="logo" style="display: flex; align-items: center; gap: 10px;">
        <h1 style="color: #0088cc; text-shadow: 0px 0px 10px blue; margin: 0;">TitanShop</h1>
      </div>
      <button class="mobile-menu-btn" onclick="document.getElementById('nav-links').classList.toggle('active')">
        <i class="fas fa-bars"></i>
      </button>
      <ul class="nav-links" id="nav-links">
        <li><a href="https://titannetwork.eu" class="home">Home</a></li>
        <li><a href="https://titannetwork.eu/forums" class="forum">Forums</a></li>
        <li><a href="/" class="store active">Store</a></li>
        <li class="user-menu">
          <a href="/checkout/basket" class="tebex-cart-btn">
            <i class="fas fa-shopping-cart"></i> Basket ({{ basket.packages|length }})
          </a>
        </li>
      </ul>
    </div>
  </nav>

  <!-- MAIN CONTENT (INJECTED BY TEBEX) -->
  <main class="container">
    {{ content }}
  </main>

  <!-- FOOTER -->
  <footer>
    <div class="container">
      <p>&copy; 2026 VireonNetwork. All rights reserved.</p>
    </div>
  </footer>
</body>
</html>
`;
fs.writeFileSync(path.join(outDir, 'layout.html'), layoutHtml);

// 3. Build index.html
const indexHtml = `
<div class="shop-section-header">
  <h2><i class="fas fa-store" style="color: var(--accent-color); margin-right: 12px;"></i>Titan Store</h2>
  <p>Premium rewards for our dedicated players. Support the server and get amazing perks!</p>
</div>

<div class="shop-tabs">
  {% for category in store.categories %}
    <a href="{{ category.url }}" class="shop-tab">
      {{ category.name }}
    </a>
  {% endfor %}
</div>

<!-- Usually you can display featured packages here on index -->
{% if store.featuredPackages|length > 0 %}
<div class="items-grid">
  {% for package in store.featuredPackages %}
    {% include "package-entry.html" %}
  {% endfor %}
</div>
{% endif %}
`;
fs.writeFileSync(path.join(outDir, 'index.html'), indexHtml);

// 4. Build category.html
const categoryHtml = `
<div class="shop-section-header">
  <h2>{{ category.name }}</h2>
  {% if category.description %}
    <p>{{ category.description|raw }}</p>
  {% endif %}
</div>

<div class="shop-tabs">
  {% for cat in store.categories %}
    <a href="{{ cat.url }}" class="shop-tab {% if cat.id == category.id %}active{% endif %}">
      {{ cat.name }}
    </a>
  {% endfor %}
</div>

{% if category.packages|length > 0 %}
  <div class="items-grid">
    {% for package in category.packages %}
      {% include "package-entry.html" %}
    {% endfor %}
  </div>
{% else %}
  <p style="text-align: center; color: var(--text-secondary);">No packages available in this category.</p>
{% endif %}
`;
fs.writeFileSync(path.join(outDir, 'category.html'), categoryHtml);

// 5. Build package-entry.html (Helper for item card)
const packageEntryHtml = `
<div class="item-card">
  <div class="item-icon">
    {% if package.image %}
      <img src="{{ package.image }}" alt="{{ package.name }}" style="height: 64px; object-fit: contain;">
    {% else %}
      <i class="fas fa-box-open" style="color: var(--accent-color);"></i>
    {% endif %}
  </div>
  <h3 class="item-name">{{ package.name }}</h3>
  
  <div class="item-price gold" style="color: #2ecc71;">
    <i class="fas fa-money-bill-wave"></i> {{ package.price|money }}
  </div>
  <a href="#" class="claim-btn" data-toggle="modal" data-target="#package-{{ package.id }}" style="text-decoration: none; display: inline-block;">
    Purchase
  </a>
</div>

<!-- Package Modal Structure -->
<div class="modal fade" id="package-{{ package.id }}" tabindex="-1" role="dialog" style="display: none;">
  <div class="modal-dialog" role="document">
    <div class="modal-content" style="background: #0d1b2a; border: 2px solid var(--accent-color); border-radius: 16px; text-align: center;">
      <div class="modal-header" style="border: none;">
        <h2 class="modal-title" style="color: white; font-weight: 800;">{{ package.name }}</h2>
        <button type="button" class="close-modal" data-dismiss="modal" style="background: none; border: none; color: white;">&times;</button>
      </div>
      <div class="modal-body" style="color: var(--text-secondary); text-align: left;">
        {{ package.description|raw }}
      </div>
      <div class="modal-footer" style="border: none; justify-content: center;">
        <a href="{{ package.basketLink }}" class="confirm-btn" style="text-decoration: none; display: inline-block; width: 100%;">Add to Cart - {{ package.price|money }}</a>
      </div>
    </div>
  </div>
</div>
`;
fs.writeFileSync(path.join(outDir, 'package-entry.html'), packageEntryHtml);

console.log('Successfully generated Tebex Theme files in tebex-theme/');
