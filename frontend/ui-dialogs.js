/**
 * VireonNetwork site dialogs.
 * Site styled panels for messages, questions and text input.
 * They replace the browser alert, confirm and prompt boxes on every page.
 */

const STYLE_ID = 'tn-dialog-styles';

const CSS = `
.tn-dialog-overlay {
  position: fixed;
  inset: 0;
  z-index: 10050;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(10, 10, 9, 0.82);
  backdrop-filter: blur(6px);
  opacity: 0;
  visibility: hidden;
  transition: opacity 160ms ease, visibility 160ms ease;
}
.tn-dialog-overlay.is-open {
  opacity: 1;
  visibility: visible;
}
.tn-dialog {
  width: 100%;
  max-width: 420px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  padding: 24px;
  background: var(--tb-card, #1b1b1e);
  border: 1px solid var(--tb-line, rgba(236, 233, 226, 0.1));
  border-radius: 12px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
  color: var(--tb-text, #ece9e2);
  transform: translateY(8px);
  transition: transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
.tn-dialog-overlay.is-open .tn-dialog {
  transform: none;
}
.tn-dialog-title {
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--tb-text, #ece9e2);
}
.tn-dialog-message {
  margin: 0;
  font-size: 14px;
  line-height: 1.55;
  color: var(--tb-text-2, #a8a5a0);
  white-space: pre-line;
}
.tn-dialog-field {
  margin-top: 16px;
}
.tn-dialog-label {
  display: block;
  margin-bottom: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--tb-text-2, #a8a5a0);
}
.tn-dialog-input {
  width: 100%;
  padding: 10px 12px;
  background: var(--tb-deep, #0e0e10);
  border: 1px solid var(--tb-line, rgba(236, 233, 226, 0.1));
  border-radius: 8px;
  color: var(--tb-text, #ece9e2);
  font: inherit;
  font-size: 15px;
}
.tn-dialog-input::placeholder {
  color: var(--tb-text-3, #85827d);
}
.tn-dialog-input:focus {
  outline: none;
  border-color: var(--tb-accent, #e9b949);
  box-shadow: 0 0 0 3px rgba(233, 185, 73, 0.15);
}
.tn-dialog-error {
  margin: 10px 0 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--tb-bad, #cf5a52);
}
.tn-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 22px;
}
.tn-dialog-btn {
  appearance: none;
  padding: 9px 16px;
  border: 1px solid var(--tb-line-strong, rgba(236, 233, 226, 0.22));
  border-radius: 8px;
  background: transparent;
  color: var(--tb-text, #ece9e2);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: border-color 120ms ease, background-color 120ms ease;
}
.tn-dialog-btn:hover {
  border-color: var(--tb-text-3, #85827d);
  background: rgba(236, 233, 226, 0.06);
}
.tn-dialog-btn-primary {
  border-color: var(--tb-accent, #e9b949);
  background: var(--tb-accent, #e9b949);
  color: #141416;
}
.tn-dialog-btn-primary:hover {
  border-color: #f2c65a;
  background: #f2c65a;
}
.tn-dialog-btn-danger {
  border-color: var(--tb-bad, #cf5a52);
  background: var(--tb-bad, #cf5a52);
  color: #ffffff;
}
.tn-dialog-btn-danger:hover {
  border-color: #dc6a62;
  background: #dc6a62;
}
.tn-toast-host {
  position: fixed;
  right: 16px;
  bottom: 16px;
  z-index: 10060;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}
.tn-toast {
  pointer-events: auto;
  max-width: 360px;
  padding: 11px 14px;
  background: var(--tb-card, #1b1b1e);
  border: 1px solid var(--tb-line, rgba(236, 233, 226, 0.1));
  border-left: 3px solid var(--tb-accent, #e9b949);
  border-radius: 8px;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
  color: var(--tb-text, #ece9e2);
  font-size: 14px;
  line-height: 1.45;
  opacity: 0;
  transform: translateY(6px);
  transition: opacity 160ms ease, transform 160ms ease;
  cursor: pointer;
}
.tn-toast.is-open {
  opacity: 1;
  transform: none;
}
.tn-toast--ok {
  border-left-color: var(--tb-ok, #7cc25e);
}
.tn-toast--error {
  border-left-color: var(--tb-bad, #cf5a52);
}
@media (max-width: 480px) {
  .tn-dialog {
    padding: 20px;
  }
  .tn-dialog-actions {
    flex-direction: column-reverse;
  }
  .tn-dialog-btn {
    width: 100%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .tn-dialog-overlay,
  .tn-dialog,
  .tn-toast {
    transition: none;
  }
}
`;

function ensureStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.appendChild(style);
}

const reduceMotion = () =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let activeDialog = null;
let dialogCount = 0;

function closeActive(result) {
  if (!activeDialog) return;
  const current = activeDialog;
  activeDialog = null;

  document.removeEventListener('keydown', current.onKeyDown, true);
  current.overlay.classList.remove('is-open');
  document.body.style.overflow = current.overflow;

  const remove = () => {
    current.overlay.remove();
    if (current.previousFocus && document.contains(current.previousFocus)) {
      try {
        current.previousFocus.focus({ preventScroll: true });
      } catch (_) {
        /* the element may no longer accept focus */
      }
    }
  };

  if (reduceMotion()) remove();
  else setTimeout(remove, 160);

  current.resolve(result);
}

function normalize(input) {
  if (typeof input === 'string') return { message: input };
  return input || {};
}

function openDialog(options) {
  ensureStyles();

  const mode = options.mode || 'alert';
  const title = options.title || (mode === 'alert' ? 'Notice' : mode === 'confirm' ? 'Please confirm' : '');
  const message = options.message || '';
  const confirmText = options.confirmText || (mode === 'alert' ? 'OK' : mode === 'confirm' ? 'Confirm' : 'Save');
  const cancelText = mode === 'alert' ? '' : options.cancelText || 'Cancel';
  const cancelValue = mode === 'prompt' ? null : mode === 'confirm' ? false : undefined;

  // One panel at a time. A newer panel replaces the open one.
  if (activeDialog) closeActive(cancelValue);

  const overlay = document.createElement('div');
  overlay.className = 'tn-dialog-overlay';

  const panel = document.createElement('div');
  panel.className = 'tn-dialog';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');

  const id = `tn-dialog-${++dialogCount}`;
  if (title) {
    const heading = document.createElement('h2');
    heading.className = 'tn-dialog-title';
    heading.id = id;
    heading.textContent = title;
    panel.appendChild(heading);
    panel.setAttribute('aria-labelledby', id);
  } else {
    panel.setAttribute('aria-label', 'Message');
  }

  if (message) {
    const text = document.createElement('p');
    text.className = 'tn-dialog-message';
    text.textContent = message;
    panel.appendChild(text);
  }

  const form = document.createElement('form');
  form.className = 'tn-dialog-form';
  form.noValidate = true;

  let input = null;
  if (mode === 'prompt') {
    const field = document.createElement('div');
    field.className = 'tn-dialog-field';

    if (options.label !== '') {
      const label = document.createElement('label');
      label.className = 'tn-dialog-label';
      label.htmlFor = `${id}-input`;
      label.textContent = options.label || 'Value';
      field.appendChild(label);
    }

    input = document.createElement('input');
    input.className = 'tn-dialog-input';
    input.id = `${id}-input`;
    input.type = 'text';
    input.autocomplete = 'off';
    input.value = options.value || '';
    input.placeholder = options.placeholder || '';
    input.inputMode = options.inputMode || 'text';
    if (options.maxLength) input.maxLength = options.maxLength;
    field.appendChild(input);
    form.appendChild(field);
  }

  const error = document.createElement('p');
  error.className = 'tn-dialog-error';
  error.setAttribute('role', 'alert');
  error.hidden = true;
  form.appendChild(error);

  const actions = document.createElement('div');
  actions.className = 'tn-dialog-actions';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'tn-dialog-btn';
  cancelBtn.textContent = cancelText || 'Cancel';
  cancelBtn.addEventListener('click', () => closeActive(cancelValue));
  if (cancelText) actions.appendChild(cancelBtn);

  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'submit';
  confirmBtn.className = `tn-dialog-btn tn-dialog-btn-${options.danger ? 'danger' : 'primary'}`;
  confirmBtn.textContent = confirmText;
  actions.appendChild(confirmBtn);

  form.appendChild(actions);
  panel.appendChild(form);
  overlay.appendChild(panel);

  const showError = (text) => {
    error.textContent = text;
    error.hidden = false;
    if (input) input.focus();
  };

  if (input) {
    input.addEventListener('input', () => { error.hidden = true; });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    error.hidden = true;

    if (!input) {
      closeActive(mode === 'confirm' ? true : undefined);
      return;
    }

    const raw = input.value;
    const value = options.trim === false ? raw : raw.trim();
    if (!value) {
      showError(options.emptyMessage || 'Enter a value to continue.');
      return;
    }
    if (options.maxLength && value.length > options.maxLength) {
      showError(`Use ${options.maxLength} characters or fewer.`);
      return;
    }
    if (typeof options.validate === 'function') {
      const problem = options.validate(value);
      if (problem) {
        showError(problem);
        return;
      }
    }
    closeActive(value);
  });

  overlay.appendChild(panel);

  overlay.addEventListener('mousedown', (event) => {
    // Only a plain message closes on a click outside. A question or a text
    // entry needs the Cancel button or Escape, so a slip does not lose work.
    if (event.target === overlay && mode === 'alert') closeActive(undefined);
  });

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      // The navbar listens for Escape too and closes the auth modal. Keep the
      // key inside the panel.
      event.stopPropagation();
      closeActive(cancelValue);
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = Array.from(
      panel.querySelectorAll('button, input, textarea, select, a[href]')
    ).filter((element) => !element.disabled && element.offsetParent !== null);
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
  };
  document.addEventListener('keydown', onKeyDown, true);

  document.body.appendChild(overlay);

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const overflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';

  activeDialog = {
    overlay,
    onKeyDown,
    resolve: options.resolve,
    previousFocus,
    overflow
  };

  requestAnimationFrame(() => overlay.classList.add('is-open'));
  setTimeout(() => (input || confirmBtn).focus({ preventScroll: true }), 30);
}

function run(options) {
  return new Promise((resolve) => {
    openDialog({ ...options, resolve });
  });
}

/** Show a message with one OK button. Resolves when the user closes it. */
export function showAlert(input, options = {}) {
  const settings = { ...normalize(input), ...options };
  return run({
    mode: 'alert',
    title: 'Notice',
    confirmText: 'OK',
    ...settings
  });
}

/** Ask a question. Resolves true for the confirm button, false for cancel. */
export function showConfirm(input, options = {}) {
  const settings = { ...normalize(input), ...options };
  return run({
    mode: 'confirm',
    title: 'Please confirm',
    confirmText: 'Confirm',
    cancelText: 'Cancel',
    ...settings
  });
}

/** Ask for text. Resolves the trimmed value, or null when cancelled. */
export function showPrompt(input, options = {}) {
  const settings = { ...normalize(input), ...options };
  return run({
    mode: 'prompt',
    title: '',
    label: '',
    confirmText: 'Save',
    cancelText: 'Cancel',
    ...settings
  });
}

/** Turn a database or network error into a short sentence for the user. */
export function errorText(error, fallback = 'Something went wrong. Try again.') {
  const raw = String((error && error.message) || error || '').trim();
  if (!raw) return fallback;
  if (/row-level security|permission denied|not authorized/i.test(raw)) {
    return 'Your account does not have permission to do that. Sign in again and try once more.';
  }
  if (/failed to fetch|networkerror|network request failed/i.test(raw)) {
    return 'The site could not reach the server. Check your connection and try again.';
  }
  return raw;
}

/** Show a short message in the corner of the page. */
export function toast(message, tone = 'ok') {
  if (!message) return;
  ensureStyles();

  let host = document.getElementById('tn-toast-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'tn-toast-host';
    host.className = 'tn-toast-host';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }

  const item = document.createElement('div');
  item.className = `tn-toast tn-toast--${tone === 'error' ? 'error' : tone === 'info' ? 'info' : 'ok'}`;
  item.setAttribute('role', 'status');
  item.textContent = message;
  host.appendChild(item);

  requestAnimationFrame(() => item.classList.add('is-open'));

  const remove = () => {
    item.classList.remove('is-open');
    setTimeout(() => item.remove(), reduceMotion() ? 0 : 180);
  };

  const timer = setTimeout(remove, 4200);
  item.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
}

// The pages run inline scripts too. These globals let them use the same panels.
window.tnAlert = showAlert;
window.tnConfirm = showConfirm;
window.tnPrompt = showPrompt;
window.tnToast = toast;
window.tnErrorText = errorText;
