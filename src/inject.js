/*
 * Runs in the page's MAIN world on Meet. Wraps getUserMedia so Meet receives the
 * processed canvas stream instead of the raw camera. Talks to bridge.js via postMessage.
 */
(function () {
  'use strict';
  if (window.__heroMagicInstalled || !window.MMEngine || !navigator.mediaDevices) return;
  window.__heroMagicInstalled = true;

  const { Engine, Models, DEFAULT_SETTINGS } = window.MMEngine;
  const md = navigator.mediaDevices;
  const origGUM = md.getUserMedia.bind(md);

  let settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  let masterOn = true;
  const engines = new Set();
  let lastState = { ready: false, active: false };
  let assetsPromise = null;
  let loadError = null;

  function post(msg, transfer) { window.postMessage(Object.assign({ __mm: 1, from: 'page' }, msg), '*', transfer || []); }

  function requestAssets() {
    if (assetsPromise) return assetsPromise;
    assetsPromise = new Promise((resolve) => { window.__mmResolveAssets = resolve; post({ type: 'need-assets' }); });
    return assetsPromise;
  }

  async function loadModels() {
    try {
      const assets = await requestAssets();
      await Models.load(assets);
      loadError = null;
    } catch (e) {
      loadError = String(e && e.message || e);
      console.warn('[HeroMagic] model load failed:', e);
    }
  }

  window.addEventListener('message', (ev) => {
    const m = ev.data;
    if (ev.source !== window || !m || !m.__mm || m.from !== 'bridge') return;
    switch (m.type) {
      case 'assets': if (window.__mmResolveAssets) window.__mmResolveAssets(m.assets); break;
      case 'settings':
        settings = m.settings || settings;
        masterOn = m.master !== false;
        engines.forEach((e) => e.setSettings(settings));
        break;
      case 'trigger': engines.forEach((e) => e.trigger(m.power)); break;
      case 'capture-bg': engines.forEach((e) => e.captureBackground(m.seconds || 5)); break;
      case 'get-state':
        post({ type: 'state', id: m.id, state: Object.assign({}, lastState, { engines: engines.size, loadError, masterOn }) });
        break;
    }
  });

  function toast(text) {
    post({ type: 'toast', text });
  }

  async function wrap(stream) {
    const vt = stream.getVideoTracks()[0];
    if (!vt) return stream;

    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = new MediaStream([vt]);
    await video.play().catch(() => {});

    const engine = new Engine({
      video,
      settings,
      onState: (s) => { lastState = Object.assign({}, s, { active: true }); },
      onEvent: (e) => { if (e.type === 'power') toast((e.reverse ? 'Returning — ' : '') + e.name); else if (e.msg) toast(e.msg); },
    });
    engines.add(engine);
    engine.start();
    loadModels();

    const out = engine.stream.getVideoTracks()[0];
    const origStop = out.stop.bind(out);
    let stopped = false;
    const cleanup = () => {
      if (stopped) return; stopped = true;
      engine.stop(); engines.delete(engine);
      vt.stop(); video.srcObject = null;
      if (!engines.size) lastState = { ready: Models.ready, active: false };
    };
    out.stop = () => { origStop(); cleanup(); };
    vt.addEventListener('ended', () => { origStop(); cleanup(); });

    // keep the processed track looking like the camera it replaces
    try { Object.defineProperty(out, 'label', { value: vt.label }); } catch (e) { /* ignore */ }

    const res = new MediaStream([out, ...stream.getAudioTracks()]);
    return res;
  }

  md.getUserMedia = async function (constraints) {
    const stream = await origGUM(constraints);
    if (!masterOn || !constraints || !constraints.video) return stream;
    try { return await wrap(stream); } catch (e) {
      console.warn('[HeroMagic] falling back to raw camera:', e);
      return stream;
    }
  };

  post({ type: 'ready' });
})();
