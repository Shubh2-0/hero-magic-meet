(async function () {
  const { Engine, Models } = window.MMEngine;
  const $ = (s) => document.querySelector(s);
  const log = (m) => { $('#log').textContent = m; };
  const out = $('#out');
  const GEST = { snap: 'Snap pinch', portal: 'Portal ✌', beam: 'Beam ✋', shield: 'Shield 🖖', optic: 'Optic 👁️' };

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 }, audio: false });
  } catch (e) { $('#loading').textContent = 'Camera blocked: ' + e.message; return; }

  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.srcObject = stream;
  await video.play();

  const engine = new Engine({
    video,
    onState: (s) => {
      $('#status').textContent = s.ready
        ? `Ready · ${s.fps} fps · background ${s.bgCoverage}% learned` + (s.vanished ? ' · vanished' : '')
        : 'Loading AI models…';
      $('#meterFill').style.width = (s.gestureProgress * 100).toFixed(0) + '%';
      $('#meterLabel').textContent = s.gesture ? GEST[s.gesture] || s.gesture : (s.handVisible ? 'Hand seen' : 'No hand');
    },
    onEvent: (e) => {
      const t = $('#toast');
      t.textContent = (e.reverse ? 'Returning — ' : '') + (e.name || e.msg);
      t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 1600);
    },
  });
  engine.start();
  // show the engine's own canvas in the stage
  out.replaceWith(engine.canvas);
  engine.canvas.id = 'out';
  $('#loading').remove();
  window.__engine = engine;

  document.querySelectorAll('[data-p]').forEach((b) => (b.onclick = () => engine.trigger(b.dataset.p)));
  $('#cap').onclick = () => engine.captureBackground(5);
  $('#gest').onchange = (e) => engine.setSettings({ gestures: e.target.checked });
  $('#speed').oninput = (e) => engine.setSettings({ speed: parseFloat(e.target.value) });

  try {
    const get = async (p) => (await fetch(p)).arrayBuffer();
    const [wasm, hand, seg, face] = await Promise.all([
      get('../vendor/mediapipe/wasm/vision_wasm_internal.wasm'),
      get('../models/hand_landmarker.task'),
      get('../models/selfie_segmenter.tflite'),
      get('../models/face_landmarker.task'),
    ]);
    await Models.load({ wasm, hand, seg, face });
    log('');
  } catch (e) { log('Model load failed: ' + (e && e.message || e)); console.error(e); }
})();
