import { ipcRenderer, webFrame } from 'electron';

// Align main-world navigator & window.chrome footprint with standard Google Chrome
// so Google Sign-In (accounts.google.com) and modern web apps recognize the browser cleanly.
try {
  const chromeFull = process.versions.chrome || '134.0.0.0';
  const chromeMajor = chromeFull.split('.')[0] || '134';
  void webFrame.executeJavaScript(
    `(() => {
      try {
        Object.defineProperty(navigator, 'webdriver', { get: () => false, configurable: true });
        const major = ${JSON.stringify(chromeMajor)};
        const full = ${JSON.stringify(chromeFull)};
        const brands = [
          { brand: 'Not A(Brand', version: '99' },
          { brand: 'Google Chrome', version: major },
          { brand: 'Chromium', version: major }
        ];
        const fullVersionList = [
          { brand: 'Not A(Brand', version: '99.0.0.0' },
          { brand: 'Google Chrome', version: full },
          { brand: 'Chromium', version: full }
        ];
        const origUad = navigator.userAgentData;
        const patchedUad = {
          brands,
          mobile: false,
          platform: 'Windows',
          toJSON: () => ({ brands, mobile: false, platform: 'Windows' }),
          getHighEntropyValues: async (hints) => {
            const base = origUad && typeof origUad.getHighEntropyValues === 'function'
              ? await origUad.getHighEntropyValues(hints)
              : {};
            return {
              ...base,
              brands,
              fullVersionList,
              mobile: false,
              platform: 'Windows',
              uaFullVersion: full
            };
          }
        };
        Object.defineProperty(navigator, 'userAgentData', {
          get: () => patchedUad,
          configurable: true
        });
        if (!window.chrome) {
          window.chrome = {};
        }
        if (!window.chrome.app) {
          window.chrome.app = {
            isInstalled: false,
            InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
            RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' }
          };
        }
        if (typeof window.chrome.csi !== 'function') {
          window.chrome.csi = () => ({ startE: Date.now(), onloadT: Date.now(), pageT: performance.now(), tran: 15 });
        }
        if (typeof window.chrome.loadTimes !== 'function') {
          window.chrome.loadTimes = () => ({ commitLoadTime: Date.now() / 1000, finishLoadTime: Date.now() / 1000 });
        }
        if (!window.chrome.runtime) {
          window.chrome.runtime = {};
        }
      } catch {}
    })();`,
    false,
  );
} catch {
  // Ignore on restricted frames
}

interface AutofillSuggestion {
  id: string;
  origin: string;
  title: string;
  username: string;
}

let loginNotified = false;
let lastSentSignature = '';
let lastSentTimestamp = 0;
let lastTypedUsername = '';
let lastTypedOrigin = '';
let activeFocusedInput: HTMLInputElement | null = null;
let autofillHostEl: HTMLElement | null = null;

function isVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (parseFloat(style.opacity || '1') <= 0) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function queryAllInputs(root: Document | ShadowRoot | Element = document): HTMLInputElement[] {
  const results: HTMLInputElement[] = [];
  const walk = (node: Document | ShadowRoot | Element) => {
    const inputs = node.querySelectorAll('input');
    for (const inp of inputs) {
      if (inp instanceof HTMLInputElement) results.push(inp);
    }
    const all = node.querySelectorAll('*');
    for (const el of all) {
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  try {
    walk(root);
  } catch {
    // Ignore closed or detached subtrees
  }
  return results;
}

function isSearchLike(el: HTMLInputElement): boolean {
  const type = (el.type || '').toLowerCase();
  if (type === 'search') return true;
  if ((el.getAttribute('role') || '').toLowerCase() === 'searchbox') return true;
  const meta =
    `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
  return /\b(q|search|query|recherche|rechercher)\b/.test(meta);
}

function isPasswordInput(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly) return false;
  if ((el.type || '').toLowerCase() === 'password') return true;
  const ac = (el.autocomplete || '').toLowerCase();
  return ac === 'current-password' || ac === 'new-password';
}

function isLoginUsernameInput(el: HTMLInputElement): boolean {
  if (el.disabled || el.readOnly || isSearchLike(el)) return false;
  const type = (el.type || 'text').toLowerCase();
  if (!['text', 'email', 'tel', ''].includes(type)) return false;
  const ac = (el.autocomplete || '').toLowerCase();
  if (ac === 'username' || ac === 'email') return true;
  if (type === 'email') return true;
  const meta =
    `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''}`.toLowerCase();
  if (/(user|email|mail|login|identifiant|account|pseudo|signin)/.test(meta)) return true;
  const form = el.closest('form');
  if (form && queryAllInputs(form).some((i) => isPasswordInput(i))) return true;
  return false;
}

function fillInput(input: HTMLInputElement, value: string): void {
  input.focus();
  try {
    input.select();
    document.execCommand('insertText', false, value);
  } catch {
    // Fallback below
  }
  if (input.value !== value) {
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (descriptor && descriptor.set) {
      descriptor.set.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: value,
      }),
    );
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

function findUsernameInput(scope: ParentNode, passwordInput?: HTMLInputElement): HTMLInputElement | null {
  const root: Document | ShadowRoot | Element =
    scope instanceof Document || scope instanceof ShadowRoot || scope instanceof Element
      ? scope
      : document;
  const candidates = queryAllInputs(root).filter(
    (el) => !isPasswordInput(el) && isLoginUsernameInput(el) && isVisible(el),
  );

  if (candidates.length === 0) return null;
  if (!passwordInput) return candidates[0];

  let best: HTMLInputElement | null = null;
  for (const cand of candidates) {
    const pos = cand.compareDocumentPosition(passwordInput);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) {
      best = cand;
    }
  }
  return best || candidates[0];
}

function checkLoginForms(): void {
  if (loginNotified) return;
  const pwd = queryAllInputs(document).find((el) => isPasswordInput(el) && isVisible(el));
  if (pwd) {
    loginNotified = true;
    ipcRenderer.send('web:login-form-detected');
  }
}

function captureCredentials(scope: ParentNode): void {
  const root: Document | ShadowRoot | Element =
    scope instanceof Document || scope instanceof ShadowRoot || scope instanceof Element
      ? scope
      : document;
  const pwdInputs = queryAllInputs(root).filter((el) => isPasswordInput(el) && el.value.length > 0);
  if (pwdInputs.length === 0) return;

  const passwordInput = pwdInputs[0];
  const password = passwordInput.value;
  const userInput = findUsernameInput(root, passwordInput) || findUsernameInput(document, passwordInput);
  const username =
    userInput?.value?.trim() || (lastTypedOrigin === location.origin ? lastTypedUsername : '');

  const sig = `${location.origin}|${username}|${password}`;
  const now = Date.now();
  if (sig === lastSentSignature && now - lastSentTimestamp < 1200) {
    return;
  }
  lastSentSignature = sig;
  lastSentTimestamp = now;

  ipcRenderer.send('web:credentials-submitted', {
    origin: location.origin,
    url: location.href,
    title: document.title || location.hostname,
    username,
    password,
  });
}

function removeAutofillPopup(): void {
  if (autofillHostEl && autofillHostEl.parentNode) {
    autofillHostEl.parentNode.removeChild(autofillHostEl);
  }
  autofillHostEl = null;
}

function showAutofillPopup(target: HTMLInputElement, credentials: AutofillSuggestion[]): void {
  removeAutofillPopup();
  const parent = document.body || document.documentElement;
  if (!parent || credentials.length === 0) return;

  const rect = target.getBoundingClientRect();
  const width = Math.max(240, Math.min(320, Math.round(rect.width)));
  const left = Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - width - 8));
  const estHeight = Math.min(220, 34 + credentials.length * 46);
  const top =
    rect.bottom + 4 + estHeight > window.innerHeight && rect.top > estHeight + 8
      ? Math.round(rect.top - estHeight - 4)
      : Math.round(rect.bottom + 4);

  autofillHostEl = document.createElement('div');
  autofillHostEl.id = 'kanso-autofill-popup';
  const shadow = autofillHostEl.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = `
    :host {
      all: initial;
      position: fixed;
      left: ${left}px;
      top: ${top}px;
      width: ${width}px;
      z-index: 2147483647;
      font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
    }
    .menu {
      background: rgba(24, 24, 27, 0.98);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 10px;
      box-shadow: 0 14px 34px rgba(0, 0, 0, 0.48);
      color: #ececef;
      padding: 5px;
      max-height: 220px;
      overflow-y: auto;
    }
    .hdr {
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #8e8e93;
      padding: 4px 8px 5px;
    }
    .item {
      width: 100%;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      padding: 7px 9px;
      border: none;
      border-radius: 7px;
      background: transparent;
      color: #ececef;
      cursor: pointer;
      text-align: left;
      font-family: inherit;
    }
    .item:hover {
      background: rgba(255, 255, 255, 0.1);
    }
    .user {
      font-size: 12.5px;
      font-weight: 600;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .meta {
      font-size: 11px;
      color: #a1a1aa;
      max-width: 100%;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  `;

  const menu = document.createElement('div');
  menu.className = 'menu';

  const hdr = document.createElement('div');
  hdr.className = 'hdr';
  hdr.textContent = 'Kanso Passwords';
  menu.appendChild(hdr);

  for (const cred of credentials) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'item';

    const user = document.createElement('div');
    user.className = 'user';
    user.textContent = cred.username || '(no username)';

    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = cred.title || cred.origin;

    btn.appendChild(user);
    btn.appendChild(meta);
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      removeAutofillPopup();
      ipcRenderer.send('web:apply-autofill', { entryId: cred.id });
    });
    menu.appendChild(btn);
  }

  shadow.appendChild(style);
  shadow.appendChild(menu);
  parent.appendChild(autofillHostEl);
}

window.addEventListener('DOMContentLoaded', () => {
  checkLoginForms();
  const observer = new MutationObserver(() => checkLoginForms());
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
});

const trackTypedUsername = (event: Event) => {
  const target = event.target;
  if (
    target instanceof HTMLInputElement &&
    !isPasswordInput(target) &&
    isLoginUsernameInput(target)
  ) {
    const val = target.value.trim();
    if (val) {
      lastTypedUsername = val;
      lastTypedOrigin = location.origin;
    }
  }
};

document.addEventListener('input', trackTypedUsername, true);
document.addEventListener('change', trackTypedUsername, true);

const requestSuggestionsIfLoginField = (event: Event) => {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  const target = (path[0] instanceof HTMLElement ? path[0] : event.target) as HTMLElement | null;
  if (!target || target === autofillHostEl) return;
  if (
    target instanceof HTMLInputElement &&
    isVisible(target) &&
    (isPasswordInput(target) || isLoginUsernameInput(target))
  ) {
    activeFocusedInput = target;
    ipcRenderer.send('web:request-autofill-suggestions', location.href);
  }
};

document.addEventListener('focusin', requestSuggestionsIfLoginField, true);
document.addEventListener('click', requestSuggestionsIfLoginField, true);

document.addEventListener(
  'mousedown',
  (event) => {
    if (!autofillHostEl) return;
    if (event.target === autofillHostEl || event.target === activeFocusedInput) return;
    removeAutofillPopup();
  },
  true,
);

document.addEventListener(
  'keydown',
  (event) => {
    if (event.key === 'Escape' && autofillHostEl) {
      removeAutofillPopup();
      return;
    }
    if (event.key !== 'Enter') return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && isPasswordInput(active)) {
      const form = active.closest('form') || document;
      captureCredentials(form);
    }
  },
  true,
);

window.addEventListener('scroll', removeAutofillPopup, true);
window.addEventListener('resize', removeAutofillPopup);

document.addEventListener(
  'submit',
  (event) => {
    const form = event.target instanceof HTMLFormElement ? event.target : document;
    captureCredentials(form);
  },
  true,
);

document.addEventListener(
  'click',
  (event) => {
    const target = event.target as HTMLElement | null;
    if (!target || target === autofillHostEl) return;
    const btn = target.closest('button, input[type="submit"]');
    if (!btn) return;
    const form = btn.closest('form') || document;
    captureCredentials(form);
  },
  true,
);

ipcRenderer.on(
  'web:autofill-suggestions',
  (
    _event,
    payload: { url: string; unlocked: boolean; credentials: AutofillSuggestion[] },
  ) => {
    if (
      !payload.unlocked ||
      !payload.credentials ||
      payload.credentials.length === 0 ||
      !activeFocusedInput ||
      !activeFocusedInput.isConnected ||
      !isVisible(activeFocusedInput)
    ) {
      removeAutofillPopup();
      return;
    }
    showAutofillPopup(activeFocusedInput, payload.credentials);
  },
);

ipcRenderer.on('web:autofill', (_event, payload: { username: string; password: string }) => {
  removeAutofillPopup();

  const allInputs = queryAllInputs(document);
  const focusedPwd =
    activeFocusedInput && activeFocusedInput.isConnected && isPasswordInput(activeFocusedInput)
      ? activeFocusedInput
      : null;
  const focusedUser =
    activeFocusedInput &&
    activeFocusedInput.isConnected &&
    !isPasswordInput(activeFocusedInput) &&
    isLoginUsernameInput(activeFocusedInput)
      ? activeFocusedInput
      : null;

  const pwdInput =
    focusedPwd ||
    allInputs.find((el) => isPasswordInput(el) && isVisible(el)) ||
    allInputs.find((el) => isPasswordInput(el)) ||
    null;

  const scope: ParentNode =
    pwdInput?.closest('form') || focusedUser?.closest('form') || document;
  const userInput =
    focusedUser ||
    findUsernameInput(scope, pwdInput ?? undefined) ||
    findUsernameInput(document, pwdInput ?? undefined);

  if (userInput && payload.username) {
    fillInput(userInput, payload.username);
  }
  if (pwdInput && payload.password) {
    fillInput(pwdInput, payload.password);
  }
});

// --- Multi-Store Direct Extension Installer (Chrome Web Store, Opera Add-ons, Firefox Add-ons) ---
(() => {
  type StoreMatch = { storeKey: string; storeLabel: string; dotColor: string };

  const detectStoreHost = (): 'chrome' | 'opera' | 'firefox' | null => {
    const h = location.hostname.toLowerCase();
    if (h === 'chromewebstore.google.com' || h === 'chrome.google.com') return 'chrome';
    if (h === 'addons.opera.com') return 'opera';
    if (h === 'addons.mozilla.org') return 'firefox';
    return null;
  };

  const storeKind = detectStoreHost();
  if (!storeKind) return;

  let currentExtId: string | null = null;
  let currentStoreLabel = 'Extension Store';
  let lastHref = '';
  let hostEl: HTMLElement | null = null;
  let dotEl: HTMLSpanElement | null = null;
  let btnEl: HTMLButtonElement | null = null;
  let msgEl: HTMLSpanElement | null = null;

  const extractStoreMatch = (): StoreMatch | null => {
    const p = location.pathname;
    if (storeKind === 'chrome') {
      if (!p.includes('/detail/')) return null;
      const m = p.match(/\/([a-p]{32})(?:[/?#]|$)/i);
      return m
        ? {
            storeKey: `chrome:${m[1].toLowerCase()}`,
            storeLabel: 'Chrome Web Store',
            dotColor: '#6366f1',
          }
        : null;
    }
    if (storeKind === 'opera') {
      const m = p.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?extensions\/details\/([^/?#]+)/i);
      return m
        ? {
            storeKey: `opera:${m[1].toLowerCase()}`,
            storeLabel: 'Opera Add-ons',
            dotColor: '#ff1b2d',
          }
        : null;
    }
    if (storeKind === 'firefox') {
      const m = p.match(
        /^\/(?:[a-z]{2,3}(?:-[A-Za-z]{2,4})?\/)?(?:firefox|android)\/addon\/([^/?#]+)/i,
      );
      return m
        ? {
            storeKey: `firefox:${decodeURIComponent(m[1]).toLowerCase()}`,
            storeLabel: 'Firefox Add-ons',
            dotColor: '#ff7139',
          }
        : null;
    }
    return null;
  };

  const removeBar = () => {
    if (hostEl && hostEl.parentNode) {
      hostEl.parentNode.removeChild(hostEl);
    }
    hostEl = null;
    dotEl = null;
    btnEl = null;
    msgEl = null;
  };

  const mountBar = (match: StoreMatch) => {
    const parent = document.body || document.documentElement;
    if (!parent) return;

    currentStoreLabel = match.storeLabel;

    if (!hostEl) {
      hostEl = document.createElement('div');
      hostEl.id = 'kanso-cws-installer';
      const shadow = hostEl.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = `
        :host {
          all: initial;
          position: fixed;
          bottom: 20px;
          right: 20px;
          z-index: 2147483647;
          font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
        }
        .pill {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 9px 12px 9px 14px;
          background: rgba(24, 24, 27, 0.96);
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 12px;
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
          color: #ececef;
          font-size: 13px;
        }
        .dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: #6366f1;
          flex-shrink: 0;
        }
        .status {
          color: #a1a1aa;
          font-size: 12px;
          max-width: 260px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        button {
          border: none;
          border-radius: 8px;
          padding: 7px 13px;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
          background: #ececef;
          color: #111113;
          transition: opacity 0.15s ease;
        }
        button:hover:not(:disabled) {
          opacity: 0.9;
        }
        button:disabled {
          opacity: 0.65;
          cursor: default;
        }
        button.installed {
          background: rgba(16, 185, 129, 0.18);
          color: #34d399;
          border: 1px solid rgba(16, 185, 129, 0.35);
        }
      `;
      const pill = document.createElement('div');
      pill.className = 'pill';

      dotEl = document.createElement('span');
      dotEl.className = 'dot';

      msgEl = document.createElement('span');
      msgEl.className = 'status';
      msgEl.textContent = match.storeLabel;

      btnEl = document.createElement('button');
      btnEl.type = 'button';
      btnEl.textContent = '+ Add to Kanso Browser';
      btnEl.addEventListener('click', () => {
        if (!currentExtId || !btnEl || btnEl.disabled) return;
        btnEl.disabled = true;
        btnEl.textContent = 'Installing...';
        if (msgEl) msgEl.textContent = `Downloading from ${currentStoreLabel}...`;
        ipcRenderer.send('web:install-webstore-extension', currentExtId);
      });

      pill.appendChild(dotEl);
      pill.appendChild(msgEl);
      pill.appendChild(btnEl);
      shadow.appendChild(style);
      shadow.appendChild(pill);
      parent.appendChild(hostEl);
    }

    if (dotEl) {
      dotEl.style.background = match.dotColor;
    }
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.classList.remove('installed');
      btnEl.textContent = '+ Add to Kanso Browser';
    }
    if (msgEl) {
      msgEl.textContent = `${match.storeLabel} • Ready`;
    }
    ipcRenderer.send('web:check-extension-installed', match.storeKey);
  };

  const syncPage = () => {
    const href = location.href;
    const match = extractStoreMatch();
    const extId = match ? match.storeKey : null;
    if (href === lastHref && extId === currentExtId && (!extId || document.getElementById('kanso-cws-installer'))) {
      return;
    }
    lastHref = href;
    currentExtId = extId;
    if (match) {
      mountBar(match);
    } else {
      removeBar();
    }
  };

  ipcRenderer.on(
    'web:extension-installed-status',
    (_event, payload: { extId: string; installed: boolean }) => {
      if (payload.extId !== currentExtId || !btnEl || !msgEl) return;
      if (payload.installed) {
        btnEl.disabled = true;
        btnEl.classList.add('installed');
        btnEl.textContent = 'Installed in Kanso ✓';
        msgEl.textContent = 'Active in toolbar';
      }
    },
  );

  ipcRenderer.on(
    'web:install-webstore-result',
    (_event, payload: { extId: string; ok: boolean; name?: string; error?: string }) => {
      if (payload.extId !== currentExtId || !btnEl || !msgEl) return;
      if (payload.ok) {
        btnEl.disabled = true;
        btnEl.classList.add('installed');
        btnEl.textContent = 'Installed in Kanso ✓';
        msgEl.textContent = payload.name ? `Added "${payload.name}"` : 'Extension installed';
      } else {
        btnEl.disabled = false;
        btnEl.classList.remove('installed');
        btnEl.textContent = 'Retry Install';
        msgEl.textContent = payload.error || 'Could not install extension';
      }
    },
  );

  window.addEventListener('DOMContentLoaded', () => {
    syncPage();
    if (document.body) {
      const obs = new MutationObserver(() => syncPage());
      obs.observe(document.body, { childList: true, subtree: true });
    }
  });
  window.addEventListener('popstate', syncPage);
  window.setInterval(syncPage, 600);
})();
