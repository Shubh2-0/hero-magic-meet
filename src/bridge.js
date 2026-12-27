/*
 * Isolated-world content script on Meet: owns settings storage, fetches the model
 * files (so the page's CSP can't interfere), shows the floating button + toasts,
 * handles shortcuts, and relays popup commands to the page script.
 */
(function () {
  'use strict';
  const DEFAULTS = { enabled: { snap: true, portal: true, beam: true, shield: true, optic: true }, gestures: true, speed: 1, master: true, showButton: true };
  let settings = JSON.parse(JSON.stringify(DEFAULTS));
  const pending = new Map();
  let nextId = 1;

  const toPage = (msg, transfer) => window.postMessage(Object.assign({ __mm: 1, from: 'bridge' }, msg), '*', transfer || []);
  const pushSettings = () => toPage({ type: 'settings', settings, master: settings.master });

  chrome.storage.sync.get('mm', (r) => {
    if (r && r.mm) settings = Object.assign({}, DEFAULTS, r.mm, { enabled: Object.assign({}, DEFAULTS.enabled, r.mm.enabled) });
    pushSettings();
    applyButtonVisibility();
  });
  chrome.storage.onChanged.addListener((ch) => {
    if (ch.mm) {
      settings = Object.assign({}, DEFAULTS, ch.mm.newValue, { enabled: Object.assign({}, DEFAULTS.enabled, (ch.mm.newValue || {}).enabled) });
      pushSettings();
      applyButtonVisibility();
    }
  });

  async function sendAssets() {
    const get = async (p) => (await fetch(chrome.runtime.getURL(p))).arrayBuffer();
    try {
      const [wasm, hand, seg, face] = await Promise.all([
        get('vendor/mediapipe/wasm/vision_wasm_internal.wasm'),
        get('models/hand_landmarker.task'),
        get('models/selfie_segmenter.tflite'),
        get('models/face_landmarker.task'),
      ]);
      toPage({ type: 'assets', assets: { wasm, hand, seg, face } }, [wasm, hand, seg, face]);
    } catch (e) { console.warn('[HeroMagic] could not read assets', e); }
  }

  function askState() {
    return new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      toPage({ type: 'get-state', id });
      setTimeout(() => { if (pending.delete(id)) resolve({ ready: false, active: false, noPage: true }); }, 800);
    });
  }

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || !m.__mm || m.from !== 'page') return;
    if (m.type === 'need-assets') sendAssets();
    else if (m.type === 'state' && pending.has(m.id)) { pending.get(m.id)(m.state); pending.delete(m.id); }
    else if (m.type === 'toast') showToast(m.text);
    else if (m.type === 'ready') pushSettings();
  });

  chrome.runtime.onMessage.addListener((msg, _s, send) => {
    if (msg.cmd === 'trigger') toPage({ type: 'trigger', power: msg.power });
    else if (msg.cmd === 'capture-bg') toPage({ type: 'capture-bg', seconds: msg.seconds || 5 });
    else if (msg.cmd === 'get-state') { askState().then(send); return true; }
    return false;
  });

  // keyboard shortcuts: Alt+Shift+1-5
  const KEYS = { Digit1: 'snap', Digit2: 'portal', Digit3: 'beam', Digit4: 'shield', Digit5: 'optic' };
  window.addEventListener('keydown', (e) => {
    if (e.altKey && e.shiftKey && KEYS[e.code]) { e.preventDefault(); toPage({ type: 'trigger', power: KEYS[e.code] }); }
    else if (e.altKey && e.shiftKey && e.code === 'KeyB') { e.preventDefault(); toPage({ type: 'capture-bg', seconds: 5 }); }
  }, true);

  // ------------------------------------------------------------ floating UI
  let host, root, panel, toastEl, fab;
  const CSS = `
    :host{all:initial}
    .fab{position:fixed;left:16px;bottom:96px;z-index:2147483647;width:44px;height:44px;border-radius:50%;border:0;cursor:pointer;
      background:linear-gradient(135deg,#ff8a1f,#e23a3a 55%,#6a3cff);color:#fff;font:700 20px system-ui;box-shadow:0 4px 18px rgba(0,0,0,.45)}
    .fab:hover{transform:scale(1.07)}
    .panel{position:fixed;left:16px;bottom:148px;z-index:2147483647;width:230px;padding:12px;border-radius:14px;background:#14141c;color:#eee;
      font:13px system-ui,sans-serif;box-shadow:0 10px 40px rgba(0,0,0,.55);display:none;border:1px solid #2a2a38}
    .panel.open{display:block}
    .panel h4{margin:0 0 8px;font:700 13px system-ui;letter-spacing:.04em;text-transform:uppercase;color:#ff9d4a}
    .panel button{display:block;width:100%;margin:5px 0;padding:8px 10px;border-radius:9px;border:1px solid #33334a;background:#1d1d2a;color:#eee;
      text-align:left;cursor:pointer;font:600 13px system-ui}
    .panel button:hover{background:#2a2a3d}
    .panel small{display:block;color:#8b8ba3;font-weight:400;margin-top:2px}
    .toast{position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:2147483647;padding:8px 16px;border-radius:999px;background:rgba(20,20,28,.92);
      color:#fff;font:600 14px system-ui;box-shadow:0 6px 24px rgba(0,0,0,.5);opacity:0;transition:opacity .25s;pointer-events:none}
    .toast.show{opacity:1}
  `;
  function buildUI() {
    if (host) return;
    host = document.createElement('div');
    root = host.attachShadow({ mode: 'open' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];

    fab = document.createElement('button');
    fab.className = 'fab'; fab.textContent = '✦'; fab.title = 'Hero Magic';
    panel = document.createElement('div');
    panel.className = 'panel';
    const h = document.createElement('h4'); h.textContent = 'Marvel Magic'; panel.appendChild(h);
    const mk = (label, sub, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      const s = document.createElement('small'); s.textContent = sub; b.appendChild(s);
      b.addEventListener('click', fn);
      panel.appendChild(b);
    };
    mk('Dust Snap', 'Alt+Shift+1 · snap (or act it!)', () => toPage({ type: 'trigger', power: 'snap' }));
    mk('Spark Portal', 'Alt+Shift+2 · peace sign', () => toPage({ type: 'trigger', power: 'portal' }));
    mk('Repulsor Beam', 'Alt+Shift+3 · open palm', () => toPage({ type: 'trigger', power: 'beam' }));
    mk('Mystic Shield', 'Alt+Shift+4 · three fingers up', () => toPage({ type: 'trigger', power: 'shield' }));
    mk('Optic Blast', 'Alt+Shift+5 · finger beside your eye', () => toPage({ type: 'trigger', power: 'optic' }));
    mk('Capture background', 'Alt+Shift+B · 5s, step out of frame', () => toPage({ type: 'capture-bg', seconds: 5 }));
    fab.addEventListener('click', () => panel.classList.toggle('open'));
    toastEl = document.createElement('div'); toastEl.className = 'toast';
    root.append(fab, panel, toastEl);
    (document.body || document.documentElement).appendChild(host);
  }
  function applyButtonVisibility() {
    if (!document.body) { document.addEventListener('DOMContentLoaded', applyButtonVisibility, { once: true }); return; }
    if (settings.showButton) { buildUI(); fab.style.display = ''; }
    else if (host) { fab.style.display = 'none'; panel.classList.remove('open'); }
  }
  let toastTimer;
  function showToast(text) {
    buildUI();
    toastEl.textContent = text; toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 1800);
  }
})();
