const JOIN_IP = 'play.titannetwork.eu';
const JOIN_DISCORD = 'https://discord.gg/ExFhgvtFng';

let lastFocusedElement = null;
let closeTimer = null;
let previousBodyOverflow = '';
let inertBackground = [];

function createJoinModal() {
  let modal = document.getElementById('join-modal');
  if (modal) return modal;

  modal = document.createElement('div');
  modal.id = 'join-modal';
  modal.className = 'join-modal';
  modal.hidden = true;
  modal.innerHTML = `
    <div class="join-modal__backdrop" data-join-close></div>
    <div class="join-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="join-modal-title">
      <button type="button" class="join-modal__close" data-join-close aria-label="Close how to join">
        <i class="fas fa-xmark" aria-hidden="true"></i>
      </button>

      <div class="join-modal__body">
      <div class="join-modal__head">
        <img class="join-modal__logo" src="supreme_logo1.webp" alt="" width="52" height="52">
        <div>
          <p class="join-modal__eyebrow">Minecraft: Java Edition</p>
          <h2 class="join-modal__title" id="join-modal-title">Join VireonNetwork</h2>
        </div>
      </div>

      <div class="join-modal__address">
        <div>
          <span class="join-modal__label">Server address</span>
          <code>${JOIN_IP}</code>
        </div>
        <button type="button" class="join-copy-btn" id="join-modal-copy" aria-live="polite">
          <i class="far fa-copy" aria-hidden="true"></i> Copy address
        </button>
      </div>

      <ol class="join-modal__steps">
        <li>
          <span class="join-step-num" aria-hidden="true">1</span>
          <div>
            <h3>Open Minecraft</h3>
            <p>Launch <strong>Minecraft: Java Edition</strong> and click <strong>Multiplayer</strong>.</p>
          </div>
        </li>
        <li>
          <span class="join-step-num" aria-hidden="true">2</span>
          <div>
            <h3>Add the server</h3>
            <p>Click <strong>Add Server</strong> and paste the address.</p>
          </div>
        </li>
        <li>
          <span class="join-step-num" aria-hidden="true">3</span>
          <div>
            <h3>Join the server</h3>
            <p>Click <strong>Join Server</strong>. Read the rules before you play.</p>
          </div>
        </li>
      </ol>

      <div class="join-modal__links">
        <a href="rules.html">Read the server rules <i class="fas fa-arrow-right" aria-hidden="true"></i></a>
        <a href="${JOIN_DISCORD}" target="_blank" rel="noopener"><i class="fab fa-discord" aria-hidden="true"></i> Need help? Join Discord</a>
      </div>
      </div>
    </div>
  `;

  modal.addEventListener('click', (event) => {
    if (event.target.closest('[data-join-close]')) {
      window.closeJoinModal();
    }
  });

  const copyButton = modal.querySelector('#join-modal-copy');
  if (copyButton) {
    copyButton.addEventListener('click', () => window.copyJoinAddress(copyButton));
  }

  document.body.appendChild(modal);
  return modal;
}

function keepFocusInModal(event, modal) {
  const focusable = [...modal.querySelectorAll('button:not([disabled]), a[href]')]
    .filter((element) => element.offsetParent !== null);
  if (!focusable.length) return;

  const first = focusable[0];
  const last = focusable[focusable.length - 1];

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

window.openJoinModal = function () {
  const modal = createJoinModal();
  if (!modal.hidden) {
    clearTimeout(closeTimer);
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    const copyButton = modal.querySelector('#join-modal-copy');
    if (copyButton) copyButton.focus({ preventScroll: true });
    return;
  }

  lastFocusedElement = document.activeElement;
  previousBodyOverflow = document.body.style.overflow;
  clearTimeout(closeTimer);
  inertBackground = [...document.body.children].filter((element) => element !== modal);
  inertBackground.forEach((element) => {
    element.dataset.joinWasInert = element.inert ? '1' : '0';
    element.inert = true;
  });
  modal.hidden = false;
  document.body.style.overflow = 'hidden';

  requestAnimationFrame(() => {
    modal.classList.add('is-open');
    const copyButton = modal.querySelector('#join-modal-copy');
    if (copyButton) copyButton.focus({ preventScroll: true });
  });
};

window.closeJoinModal = function () {
  const modal = document.getElementById('join-modal');
  if (!modal || modal.hidden) return;

  modal.classList.remove('is-open');
  document.body.style.overflow = previousBodyOverflow;

  closeTimer = setTimeout(() => {
    modal.hidden = true;
    inertBackground.forEach((element) => {
      if (element.dataset.joinWasInert !== '1') element.inert = false;
      delete element.dataset.joinWasInert;
    });
    inertBackground = [];

    if (lastFocusedElement && document.contains(lastFocusedElement)) {
      lastFocusedElement.focus({ preventScroll: true });
    }
  }, 180);
};

window.joinServer = function () {
  window.openJoinModal();
};

window.copyJoinAddress = async function (button) {
  let copied = false;

  try {
    await navigator.clipboard.writeText(JOIN_IP);
    copied = true;
  } catch (_) {
    try {
      const area = document.createElement('textarea');
      area.value = JOIN_IP;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, area.value.length);
      copied = document.execCommand('copy');
      area.remove();
    } catch (_) {
      copied = false;
    }
  }

  if (!button) return;

  if (!button.dataset.joinOriginal) {
    button.dataset.joinOriginal = button.innerHTML;
  }

  clearTimeout(button._joinCopyTimer);
  button.classList.toggle('is-copied', copied);
  button.innerHTML = copied
    ? '<i class="fas fa-check" aria-hidden="true"></i> Copied'
    : '<i class="fas fa-xmark" aria-hidden="true"></i> Copy failed';

  button._joinCopyTimer = setTimeout(() => {
    button.innerHTML = button.dataset.joinOriginal;
    button.classList.remove('is-copied');
  }, 1800);
};

document.addEventListener('keydown', (event) => {
  const modal = document.getElementById('join-modal');
  if (!modal || modal.hidden) return;

  if (event.key === 'Escape') {
    event.preventDefault();
    window.closeJoinModal();
    return;
  }

  if (event.key === 'Tab') {
    keepFocusInModal(event, modal);
  }
});
