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

// Contained Fullscreen: keeps HTML5 video/element fullscreen inside the current tab or Split View pane
// instead of forcing the entire Windows OS window into fullscreen.
try {
  void webFrame.executeJavaScript(
    `(() => {
      try {
        if (window.__kansoContainedFsInstalled) return;
        window.__kansoContainedFsInstalled = true;

        let fsElement = null;
        const FS_CLASS = 'kanso-contained-fullscreen';
        const ANCESTOR_CLASS = 'kanso-contained-fs-ancestor';

        const ensureStyle = () => {
          if (document.getElementById('kanso-contained-fs-style')) return;
          const style = document.createElement('style');
          style.id = 'kanso-contained-fs-style';
          style.textContent = \`
            .\${FS_CLASS} {
              position: fixed !important;
              inset: 0 !important;
              top: 0 !important;
              left: 0 !important;
              right: 0 !important;
              bottom: 0 !important;
              width: 100vw !important;
              height: 100vh !important;
              max-width: none !important;
              max-height: none !important;
              min-width: 0 !important;
              min-height: 0 !important;
              margin: 0 !important;
              transform: none !important;
              z-index: 2147483647 !important;
              background: #000 !important;
              object-fit: contain !important;
            }
            .\${ANCESTOR_CLASS} {
              transform: none !important;
              filter: none !important;
              perspective: none !important;
              contain: none !important;
              overflow: visible !important;
              z-index: auto !important;
            }
          \`;
          (document.head || document.documentElement).appendChild(style);
        };

        const clearClasses = () => {
          document.querySelectorAll('.' + FS_CLASS).forEach((el) => el.classList.remove(FS_CLASS));
          document.querySelectorAll('.' + ANCESTOR_CLASS).forEach((el) => el.classList.remove(ANCESTOR_CLASS));
        };

        const dispatchFsChange = (target) => {
          try {
            document.dispatchEvent(new Event('fullscreenchange', { bubbles: true }));
            document.dispatchEvent(new Event('webkitfullscreenchange', { bubbles: true }));
            if (target) {
              target.dispatchEvent(new Event('fullscreenchange', { bubbles: true }));
              target.dispatchEvent(new Event('webkitfullscreenchange', { bubbles: true }));
            }
          } catch {}
        };

        const exitContained = async () => {
          const prev = fsElement;
          fsElement = null;
          clearClasses();
          if (prev) dispatchFsChange(prev);
        };

        const enterContained = async function () {
          const el = this;
          if (!el || el.nodeType !== 1) return;
          if (fsElement && fsElement !== el) {
            await exitContained();
          }
          ensureStyle();
          fsElement = el;
          el.classList.add(FS_CLASS);
          let p = el.parentElement;
          while (p && p !== document.documentElement) {
            p.classList.add(ANCESTOR_CLASS);
            p = p.parentElement;
          }
          dispatchFsChange(el);
        };

        Object.defineProperty(Document.prototype, 'fullscreenElement', {
          get: () => fsElement,
          configurable: true,
        });
        Object.defineProperty(Document.prototype, 'webkitFullscreenElement', {
          get: () => fsElement,
          configurable: true,
        });
        Object.defineProperty(Document.prototype, 'webkitIsFullScreen', {
          get: () => Boolean(fsElement),
          configurable: true,
        });
        Object.defineProperty(Document.prototype, 'fullscreenEnabled', {
          get: () => true,
          configurable: true,
        });
        Object.defineProperty(Document.prototype, 'webkitFullscreenEnabled', {
          get: () => true,
          configurable: true,
        });

        Element.prototype.requestFullscreen = enterContained;
        Element.prototype.webkitRequestFullscreen = enterContained;
        Element.prototype.webkitRequestFullScreen = enterContained;
        Document.prototype.exitFullscreen = exitContained;
        Document.prototype.webkitExitFullscreen = exitContained;
        Document.prototype.webkitCancelFullScreen = exitContained;

        window.addEventListener(
          'keydown',
          (e) => {
            if (e.key === 'Escape' && fsElement) {
              e.stopPropagation();
              void exitContained();
            }
          },
          true,
        );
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
      const m = p.match(/\/extensions\/details\/([^/?#]+)/i);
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

  if (document.readyState !== 'loading') {
    syncPage();
  }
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

// --- Rule34 Quick Viewer & 1-Key Favorite Mode ---
(() => {
  if (!/(^|\.)rule34\.xxx$/i.test(location.hostname)) return;

  interface R34PostItem {
    id: string;
    postUrl: string;
    thumbUrl: string;
    mediaUrl?: string;
    isVideo?: boolean;
  }

  let posts: R34PostItem[] = [];
  let currentIndex = -1;
  let overlayHost: HTMLElement | null = null;
  let mediaContainer: HTMLElement | null = null;
  let counterEl: HTMLElement | null = null;
  let favBtn: HTMLButtonElement | null = null;
  let statusBadge: HTMLElement | null = null;
  const mediaCache = new Map<string, { url: string; isVideo: boolean }>();
  const likedIds = new Set<string>();

  const extractPostId = (href: string): string | null => {
    const m = href.match(/[?&]id=(\d+)/i);
    return m ? m[1] : null;
  };

  const addFavorite = async (id: string): Promise<boolean> => {
    const endpoints = [
      `${location.origin}/public/addfav.php?id=${encodeURIComponent(id)}`,
      `${location.origin}/index.php?page=favorites&s=add&id=${encodeURIComponent(id)}`,
    ];
    for (const url of endpoints) {
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (res.ok) {
          const txt = (await res.text()).trim();
          // Rule34 addfav.php returns "1", "2", "3" (or empty/HTML) on success, "0" or login prompt if not logged in
          if (!/not logged in|login/i.test(txt) && txt !== '0') {
            likedIds.add(id);
            return true;
          }
        }
      } catch {
        // Try next endpoint
      }
    }
    return false;
  };

  const resolvePostMedia = async (item: R34PostItem): Promise<{ url: string; isVideo: boolean }> => {
    const cached = mediaCache.get(item.id);
    if (cached) return cached;

    const res = await fetch(item.postUrl, { credentials: 'include' });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');

    const videoSrc =
      doc.querySelector<HTMLSourceElement>('#gelcomVideoPlayer source[src]')?.src ||
      doc.querySelector<HTMLVideoElement>('video#gelcomVideoPlayer[src]')?.src ||
      doc.querySelector<HTMLSourceElement>('video source[src]')?.src;

    if (videoSrc) {
      const resolved = { url: videoSrc, isVideo: true };
      mediaCache.set(item.id, resolved);
      return resolved;
    }

    const originalLink = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]')).find(
      (a) =>
        /original image/i.test(a.textContent || '') ||
        (/\/images\/\d+\//i.test(a.href) && /\.(png|jpe?g|gif|webp)$/i.test(a.href)),
    )?.href;

    const sampleSrc =
      doc.querySelector<HTMLImageElement>('#image')?.getAttribute('src') ||
      doc.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.getAttribute('content') ||
      '';

    const imgSrc = originalLink || sampleSrc;
    if (!imgSrc) {
      throw new Error('Media URL not found');
    }

    const resolved = { url: imgSrc, isVideo: false };
    mediaCache.set(item.id, resolved);
    return resolved;
  };

  const updateFavButton = (id: string) => {
    if (!favBtn) return;
    const isLiked = likedIds.has(id);
    favBtn.textContent = isLiked ? '♥ Liké' : '♡ Liker (L)';
    favBtn.style.background = isLiked ? 'rgba(244, 63, 94, 0.25)' : 'rgba(255, 255, 255, 0.12)';
    favBtn.style.borderColor = isLiked ? 'rgba(244, 63, 94, 0.6)' : 'rgba(255, 255, 255, 0.2)';
    favBtn.style.color = isLiked ? '#fda4af' : '#f4f4f5';
  };

  const renderCurrentPost = async () => {
    if (currentIndex < 0 || currentIndex >= posts.length || !mediaContainer) return;
    const item = posts[currentIndex];
    if (counterEl) counterEl.textContent = `${currentIndex + 1} / ${posts.length}  (#${item.id})`;
    updateFavButton(item.id);
    mediaContainer.innerHTML = '<div style="color:#a1a1aa;font-size:14px;">Chargement...</div>';

    try {
      const media = await resolvePostMedia(item);
      if (posts[currentIndex]?.id !== item.id || !mediaContainer) return;
      mediaContainer.innerHTML = '';

      if (media.isVideo) {
        const video = document.createElement('video');
        video.src = media.url;
        video.controls = true;
        video.autoplay = true;
        video.loop = true;
        video.playsInline = true;
        video.style.cssText =
          'max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;border-radius:8px;outline:none;';
        video.addEventListener('loadedmetadata', () => {
          if (counterEl && posts[currentIndex]?.id === item.id) {
            counterEl.textContent = `${currentIndex + 1} / ${posts.length}  (#${item.id} • ${video.videoWidth}×${video.videoHeight})`;
          }
        });
        mediaContainer.appendChild(video);
      } else {
        const img = document.createElement('img');
        img.src = media.url;
        img.alt = `#${item.id}`;
        let zoomed = false;
        img.style.cssText =
          'max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;border-radius:8px;cursor:zoom-in;image-rendering:high-quality;';
        img.addEventListener('load', () => {
          if (counterEl && posts[currentIndex]?.id === item.id) {
            counterEl.textContent = `${currentIndex + 1} / ${posts.length}  (#${item.id} • ${img.naturalWidth}×${img.naturalHeight})`;
          }
        });
        img.addEventListener('dblclick', () => {
          zoomed = !zoomed;
          if (zoomed) {
            img.style.maxWidth = 'none';
            img.style.maxHeight = 'none';
            img.style.cursor = 'zoom-out';
            if (mediaContainer) mediaContainer.style.overflow = 'auto';
          } else {
            img.style.maxWidth = '100%';
            img.style.maxHeight = '100%';
            img.style.cursor = 'zoom-in';
            if (mediaContainer) mediaContainer.style.overflow = 'hidden';
          }
        });
        mediaContainer.appendChild(img);
      }

      // Preload next post
      const next = posts[currentIndex + 1];
      if (next && !mediaCache.has(next.id)) {
        void resolvePostMedia(next).catch(() => {});
      }
    } catch {
      if (mediaContainer) {
        mediaContainer.innerHTML = '<div style="color:#f87171;font-size:14px;">Impossible de charger ce post.</div>';
      }
    }
  };

  const closeViewer = () => {
    if (overlayHost && overlayHost.parentNode) {
      overlayHost.parentNode.removeChild(overlayHost);
    }
    overlayHost = null;
    mediaContainer = null;
    counterEl = null;
    favBtn = null;
    statusBadge = null;
    currentIndex = -1;
  };

  const openViewerAt = (index: number) => {
    if (posts.length === 0) return;
    currentIndex = Math.max(0, Math.min(index, posts.length - 1));

    if (!overlayHost) {
      overlayHost = document.createElement('div');
      overlayHost.id = 'kanso-r34-viewer';
      const shadow = overlayHost.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = `
        :host {
          all: initial;
          position: fixed;
          inset: 0;
          z-index: 2147483647;
          background: rgba(10, 10, 12, 0.94);
          backdrop-filter: blur(8px);
          display: flex;
          flex-direction: column;
          font-family: 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif;
          color: #f4f4f5;
        }
        .bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 10px 16px;
          background: rgba(24, 24, 27, 0.85);
          border-bottom: 1px solid rgba(255,255,255,0.08);
          gap: 12px;
        }
        .actions { display: flex; align-items: center; gap: 8px; }
        button {
          border: 1px solid rgba(255,255,255,0.2);
          background: rgba(255,255,255,0.12);
          color: #f4f4f5;
          border-radius: 8px;
          padding: 6px 12px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
        }
        button:hover { opacity: 0.9; }
        .stage {
          flex: 1;
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
          overflow: hidden;
          padding: 12px;
        }
        .nav-btn {
          position: absolute;
          top: 50%;
          transform: translateY(-50%);
          width: 44px;
          height: 64px;
          font-size: 22px;
          background: rgba(24,24,27,0.72);
        }
        .prev { left: 14px; }
        .next { right: 14px; }
        .hint { font-size: 12px; color: #a1a1aa; }
      `;

      const bar = document.createElement('div');
      bar.className = 'bar';

      counterEl = document.createElement('span');
      counterEl.style.fontWeight = '600';

      statusBadge = document.createElement('span');
      statusBadge.className = 'hint';
      statusBadge.textContent = '←/→ Naviguer • L Liker • M Mute • Échap Fermer';

      const actions = document.createElement('div');
      actions.className = 'actions';

      favBtn = document.createElement('button');
      favBtn.type = 'button';
      favBtn.addEventListener('click', async () => {
        const item = posts[currentIndex];
        if (!item) return;
        const ok = await addFavorite(item.id);
        updateFavButton(item.id);
        if (statusBadge) {
          statusBadge.textContent = ok
            ? `Post #${item.id} ajouté aux favoris ♥`
            : `Impossible d'ajouter #${item.id} (connecte-toi si besoin)`;
        }
      });

      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.textContent = '⬇ Télécharger';
      dlBtn.addEventListener('click', () => {
        const item = posts[currentIndex];
        const cached = item ? mediaCache.get(item.id) : undefined;
        if (!cached) return;
        const a = document.createElement('a');
        a.href = cached.url;
        a.download = `rule34-${item.id}`;
        a.click();
      });

      const openTabBtn = document.createElement('button');
      openTabBtn.type = 'button';
      openTabBtn.textContent = 'Ouvrir la page';
      openTabBtn.addEventListener('click', () => {
        const item = posts[currentIndex];
        if (item) window.open(item.postUrl, '_blank');
      });

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.textContent = '✕ Fermer';
      closeBtn.addEventListener('click', closeViewer);

      actions.append(favBtn, dlBtn, openTabBtn, closeBtn);
      bar.append(counterEl, statusBadge, actions);

      const stage = document.createElement('div');
      stage.className = 'stage';

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'nav-btn prev';
      prevBtn.textContent = '‹';
      prevBtn.addEventListener('click', () => {
        if (currentIndex > 0) {
          currentIndex--;
          void renderCurrentPost();
        }
      });

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.className = 'nav-btn next';
      nextBtn.textContent = '›';
      nextBtn.addEventListener('click', () => {
        if (currentIndex < posts.length - 1) {
          currentIndex++;
          void renderCurrentPost();
        }
      });

      mediaContainer = document.createElement('div');
      mediaContainer.style.cssText =
        'width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;';
      stage.addEventListener('click', (e) => {
        if (e.target === stage) closeViewer();
      });

      stage.append(prevBtn, mediaContainer, nextBtn);
      shadow.append(style, bar, stage);
      (document.body || document.documentElement).appendChild(overlayHost);
    }

    void renderCurrentPost();
  };

  const scanThumbs = () => {
    const anchors = Array.from(
      document.querySelectorAll<HTMLAnchorElement>('span.thumb a[href*="page=post"][href*="s=view"]'),
    );
    posts = [];
    anchors.forEach((a, idx) => {
      const id = extractPostId(a.href);
      if (!id) return;
      const img = a.querySelector('img');
      const thumbUrl = img?.src || '';
      posts.push({ id, postUrl: a.href, thumbUrl });

      const thumbSpan = a.closest('span.thumb') as HTMLElement | null;
      if (thumbSpan && !thumbSpan.dataset.kansoR34Bound) {
        thumbSpan.dataset.kansoR34Bound = '1';
        thumbSpan.style.position = 'relative';

        const quickBar = document.createElement('div');
        quickBar.style.cssText =
          'position:absolute;top:6px;right:6px;display:flex;gap:4px;z-index:10;opacity:0;transition:opacity 0.15s ease;';
        thumbSpan.addEventListener('mouseenter', () => {
          quickBar.style.opacity = '1';
        });
        thumbSpan.addEventListener('mouseleave', () => {
          quickBar.style.opacity = '0';
        });

        const viewBtn = document.createElement('button');
        viewBtn.type = 'button';
        viewBtn.textContent = '⤢';
        viewBtn.title = 'Ouvrir en mode rapide';
        viewBtn.style.cssText =
          'border:none;border-radius:6px;padding:3px 7px;background:rgba(17,17,19,0.85);color:#fff;cursor:pointer;font-size:12px;';
        viewBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openViewerAt(idx);
        });

        const likeBtn = document.createElement('button');
        likeBtn.type = 'button';
        likeBtn.textContent = '♥';
        likeBtn.title = 'Liker (Ajouter aux favoris)';
        likeBtn.style.cssText =
          'border:none;border-radius:6px;padding:3px 7px;background:rgba(17,17,19,0.85);color:#fda4af;cursor:pointer;font-size:12px;';
        likeBtn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const ok = await addFavorite(id);
          if (ok) {
            likeBtn.style.background = 'rgba(244, 63, 94, 0.85)';
            likeBtn.style.color = '#fff';
          }
        });

        quickBar.append(viewBtn, likeBtn);
        thumbSpan.appendChild(quickBar);
      }
    });
  };

  window.addEventListener(
    'keydown',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const k = e.key.toLowerCase();

      if (overlayHost) {
        if (e.key === 'Escape') {
          e.preventDefault();
          closeViewer();
        } else if (e.key === 'ArrowRight' || k === 'd') {
          e.preventDefault();
          if (currentIndex < posts.length - 1) {
            currentIndex++;
            void renderCurrentPost();
          }
        } else if (e.key === 'ArrowLeft' || k === 'a') {
          e.preventDefault();
          if (currentIndex > 0) {
            currentIndex--;
            void renderCurrentPost();
          }
        } else if (k === 'l' || k === 'f') {
          e.preventDefault();
          const item = posts[currentIndex];
          if (item) {
            void addFavorite(item.id).then((ok) => {
              updateFavButton(item.id);
              if (statusBadge && ok) statusBadge.textContent = `Post #${item.id} ajouté aux favoris ♥`;
            });
          }
        } else if (k === 'm') {
          const vid = overlayHost.shadowRoot?.querySelector('video');
          if (vid) vid.muted = !vid.muted;
        }
        return;
      }

      // Single post page: L or F to like
      if ((k === 'l' || k === 'f') && location.search.includes('page=post')) {
        const id = extractPostId(location.href);
        if (id) {
          e.preventDefault();
          void addFavorite(id);
        }
      }
    },
    true,
  );

  window.addEventListener('DOMContentLoaded', () => {
    scanThumbs();
    if (posts.length > 0 && !document.getElementById('kanso-r34-fab')) {
      const fab = document.createElement('button');
      fab.id = 'kanso-r34-fab';
      fab.type = 'button';
      fab.textContent = '⤢ Mode Rapide';
      fab.style.cssText =
        'position:fixed;bottom:18px;right:18px;z-index:2147483646;border:1px solid rgba(255,255,255,0.18);border-radius:10px;padding:8px 14px;background:rgba(24,24,27,0.94);color:#f4f4f5;font-size:13px;font-weight:600;cursor:pointer;box-shadow:0 10px 28px rgba(0,0,0,0.4);';
      fab.addEventListener('click', () => {
        scanThumbs();
        openViewerAt(0);
      });
      (document.body || document.documentElement).appendChild(fab);
    }
  });
})();

// TikTok Kanso Mode: continuous unmuted audio (especially when scrolling reposts) + clean Zen display
(() => {
  try {
    if (!/(^|\.)tiktok\.com$/i.test(window.location.hostname)) return;
  } catch {
    return;
  }

  try {
    void webFrame.executeJavaScript(
      `(() => {
        try {
          if (window.__kansoTikTokInstalled) return;
          window.__kansoTikTokInstalled = true;

          const SOUND_KEY = 'kanso_tiktok_keep_sound';
          const ZEN_KEY = 'kanso_tiktok_zen_ui';

          let keepSound = localStorage.getItem(SOUND_KEY) !== 'false';
          let zenUi = localStorage.getItem(ZEN_KEY) === 'true';

          const mutedDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'muted');
          if (mutedDesc && mutedDesc.set && mutedDesc.get) {
            Object.defineProperty(HTMLMediaElement.prototype, 'muted', {
              configurable: true,
              get() {
                return mutedDesc.get.call(this);
              },
              set(val) {
                if (keepSound && val === true && !window.__kansoAllowMute) {
                  mutedDesc.set.call(this, false);
                  if (this.volume === 0) this.volume = 0.85;
                  return;
                }
                mutedDesc.set.call(this, val);
              }
            });
          }

          const enforceAudioOnVideo = (video) => {
            if (!keepSound || !video) return;
            try {
              if (video.muted) {
                mutedDesc?.set?.call(video, false);
              }
              if (video.volume === 0) {
                video.volume = 0.85;
              }
            } catch {}
          };

          const scanVideos = () => {
            if (!keepSound) return;
            document.querySelectorAll('video').forEach(enforceAudioOnVideo);
          };

          document.addEventListener('play', (e) => {
            if (e.target instanceof HTMLVideoElement) enforceAudioOnVideo(e.target);
          }, true);

          document.addEventListener('loadeddata', (e) => {
            if (e.target instanceof HTMLVideoElement) enforceAudioOnVideo(e.target);
          }, true);

          document.addEventListener('volumechange', (e) => {
            if (e.target instanceof HTMLVideoElement && keepSound && e.target.muted && !window.__kansoAllowMute) {
              enforceAudioOnVideo(e.target);
            }
          }, true);

          const applyZenStyle = () => {
            const existing = document.getElementById('kanso-tiktok-zen-style');
            if (!zenUi) {
              if (existing) existing.remove();
              document.documentElement.classList.remove('kanso-tiktok-zen');
              return;
            }
            document.documentElement.classList.add('kanso-tiktok-zen');
            if (existing) return;

            const style = document.createElement('style');
            style.id = 'kanso-tiktok-zen-style';
            style.textContent = \`
              html.kanso-tiktok-zen,
              html.kanso-tiktok-zen body {
                background: #08080a !important;
              }
              /* Hide cluttered left sidebar, promo banners, and login/app nags */
              html.kanso-tiktok-zen [data-e2e="nav-side"],
              html.kanso-tiktok-zen [class*="DivLeftSidebarContainer"],
              html.kanso-tiktok-zen [class*="SideNav"],
              html.kanso-tiktok-zen [class*="DivBottomStickyBanner"],
              html.kanso-tiktok-zen [class*="DivPromotionBanner"],
              html.kanso-tiktok-zen [data-e2e="top-dm-icon"] {
                display: none !important;
              }
              /* Center main feed & reposts cleanly */
              html.kanso-tiktok-zen [id="main-content-homepage_hot"],
              html.kanso-tiktok-zen [id="main-content-others_homepage"],
              html.kanso-tiktok-zen [class*="DivMainContainer"] {
                margin-left: auto !important;
                margin-right: auto !important;
                max-width: 1100px !important;
                width: 100% !important;
                padding-left: 16px !important;
                padding-right: 16px !important;
              }
              /* Cleaner video container */
              html.kanso-tiktok-zen video {
                border-radius: 12px !important;
              }
            \`;
            (document.head || document.documentElement).appendChild(style);
          };

          const createControls = () => {
            if (document.getElementById('kanso-tiktok-controls')) return;
            const host = document.createElement('div');
            host.id = 'kanso-tiktok-controls';
            host.style.cssText = [
              'position:fixed',
              'bottom:16px',
              'right:16px',
              'z-index:2147483647',
              'display:flex',
              'align-items:center',
              'gap:6px',
              'padding:6px 8px',
              'border-radius:999px',
              'background:rgba(16,16,20,0.88)',
              'backdrop-filter:blur(12px)',
              'border:1px solid rgba(255,255,255,0.14)',
              'box-shadow:0 8px 24px rgba(0,0,0,0.45)',
              'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
              'font-size:12px'
            ].join(';');

            const makeBtn = (label, active, onClick) => {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.textContent = label;
              const styleBtn = (isOn) => {
                btn.style.cssText = [
                  'border:none',
                  'border-radius:999px',
                  'padding:5px 10px',
                  'cursor:pointer',
                  'font-size:11.5px',
                  'font-weight:600',
                  'transition:all 0.15s ease',
                  isOn
                    ? 'background:#fe2c55;color:#ffffff;'
                    : 'background:rgba(255,255,255,0.08);color:#d4d4d8;'
                ].join(';');
              };
              styleBtn(active);
              btn.addEventListener('click', () => {
                const next = onClick();
                styleBtn(next);
              });
              return btn;
            };

            const soundBtn = makeBtn(
              keepSound ? '🔊 Son continu' : '🔇 Son auto',
              keepSound,
              () => {
                keepSound = !keepSound;
                localStorage.setItem(SOUND_KEY, String(keepSound));
                soundBtn.textContent = keepSound ? '🔊 Son continu' : '🔇 Son auto';
                if (keepSound) {
                  scanVideos();
                } else {
                  window.__kansoAllowMute = true;
                  setTimeout(() => { window.__kansoAllowMute = false; }, 150);
                }
                return keepSound;
              }
            );

            const zenBtn = makeBtn(
              zenUi ? '✦ Affichage Zen' : '✧ Affichage Normal',
              zenUi,
              () => {
                zenUi = !zenUi;
                localStorage.setItem(ZEN_KEY, String(zenUi));
                zenBtn.textContent = zenUi ? '✦ Affichage Zen' : '✧ Affichage Normal';
                applyZenStyle();
                return zenUi;
              }
            );

            host.appendChild(soundBtn);
            host.appendChild(zenBtn);
            (document.body || document.documentElement).appendChild(host);
          };

          const observer = new MutationObserver(() => {
            if (keepSound) scanVideos();
            if (!document.getElementById('kanso-tiktok-controls') && document.body) {
              createControls();
            }
          });
          observer.observe(document.documentElement, { childList: true, subtree: true });

          applyZenStyle();
          if (document.body) createControls();
          else window.addEventListener('DOMContentLoaded', () => {
            applyZenStyle();
            createControls();
            scanVideos();
          });
        } catch {}
      })();`,
      false,
    );
  } catch {
    // Ignore on restricted frames
  }
})();
