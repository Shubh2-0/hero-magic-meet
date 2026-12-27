/*
 * Hero Magic engine — camera processing, gesture detection and effects.
 * Runs inside the Meet page (MAIN world) and on the Practice page.
 * Exposes window.MMEngine = { Engine, Models, POWERS }.
 */
(function (g) {
  'use strict';

  const POWERS = {
    snap:   { id: 'snap',   name: 'Dust Snap',     kind: 'vanish', dur: 2.6, hint: 'Pinch thumb + middle finger, then snap' },
    portal: { id: 'portal', name: 'Spark Portal',  kind: 'vanish', dur: 2.0, hint: 'Peace sign, hold still ~1s' },
    beam:   { id: 'beam',   name: 'Repulsor Beam', kind: 'blast',  dur: 1.9, hint: 'Open palm, hold still ~1s' },
    optic:  { id: 'optic',  name: 'Optic Blast',   kind: 'blast',  dur: 2.4, hint: 'Press a finger to the side of your eye' },
    shield: { id: 'shield', name: 'Mystic Shield', kind: 'blast',  dur: 4.5, hint: 'Three fingers up, hold still ~1s' },
  };

  const DEFAULT_SETTINGS = {
    enabled: { snap: true, portal: true, beam: true, shield: true, optic: true },
    gestures: true,
    speed: 1,
  };

  const SENTINEL = 'https://mm.invalid/vision_wasm_internal.wasm';

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------------------------------------------------------------- Models
  const Models = {
    promise: null,
    hand: null,
    seg: null,
    face: null,
    last: 0,
    ts() {
      let t = performance.now();
      if (t <= this.last) t = this.last + 1;
      this.last = t;
      return t;
    },
    /** assets: { wasm: ArrayBuffer, hand: ArrayBuffer, seg: ArrayBuffer } */
    load(assets) {
      if (this.promise) return this.promise;
      this.promise = (async () => {
        const V = g.Vision;
        const MF = g.ModuleFactory;
        if (!V) throw new Error('MediaPipe bundle missing');
        if (!MF) throw new Error('MediaPipe wasm loader missing');
        const realFetch = g.fetch;
        // Serve the wasm from memory: page CSP can't block what never touches the network.
        g.fetch = function (u) {
          const url = typeof u === 'string' ? u : (u && u.url) || String(u);
          if (url.indexOf('mm.invalid') >= 0) {
            return Promise.resolve(new Response(assets.wasm.slice(0), {
              status: 200, headers: { 'Content-Type': 'application/wasm' },
            }));
          }
          return realFetch.apply(this, arguments);
        };
        try {
          const fileset = { wasmLoaderPath: '', wasmBinaryPath: SENTINEL };
          // MediaPipe clears ModuleFactory after every task creation, so restore it each time.
          const make = async (ctor, extra, buf, delegates) => {
            for (const delegate of delegates) {
              try {
                g.ModuleFactory = MF;
                return await ctor.createFromOptions(fileset, Object.assign({
                  baseOptions: { modelAssetBuffer: new Uint8Array(buf), delegate },
                  runningMode: 'VIDEO',
                }, extra));
              } catch (e) {
                console.warn('[HeroMagic] ' + delegate + ' delegate failed', e);
                if (delegate === delegates[delegates.length - 1]) throw e;
              }
            }
          };
          const probe = document.createElement('canvas'); probe.width = 480; probe.height = 270;
          probe.getContext('2d').fillRect(0, 0, 480, 270);
          const bench = (fn) => {
            const t0 = performance.now();
            for (let i = 0; i < 3; i++) { try { fn(); } catch (e) { return Infinity; } }
            return (performance.now() - t0) / 3;
          };
          // Some systems expose a "GPU" delegate that is really software-emulated and very slow,
          // so for each model benchmark GPU against CPU and keep the faster one.
          const pick = async (name, ctor, extra, buf, run) => {
            if (g.__MM_FORCE_CPU) return make(ctor, extra, buf, ['CPU']);
            const gpu = await make(ctor, extra, buf, ['GPU', 'CPU']);
            const gMs = bench(() => run(gpu));
            if (gMs <= 35) return gpu;
            const cpu = await make(ctor, extra, buf, ['CPU']);
            const cMs = bench(() => run(cpu));
            console.log('[HeroMagic] ' + name + ' GPU ' + gMs.toFixed(0) + 'ms vs CPU ' + cMs.toFixed(0) + 'ms');
            const lose = cMs < gMs ? gpu : cpu;
            try { lose.close(); } catch (e) { /* ignore */ }
            return cMs < gMs ? cpu : gpu;
          };
          this.seg = await pick('segmenter', V.ImageSegmenter, { outputConfidenceMasks: true, outputCategoryMask: false }, assets.seg,
            (m) => m.segmentForVideo(probe, Models.ts(), () => {}));
          this.hand = await pick('hand', V.HandLandmarker, { numHands: 1 }, assets.hand,
            (m) => m.detectForVideo(probe, Models.ts()));
          if (assets.face) {
            try {
              this.face = await pick('face', V.FaceLandmarker, { numFaces: 1 }, assets.face,
                (m) => m.detectForVideo(probe, Models.ts()));
            } catch (e) { console.warn('[HeroMagic] face model unavailable, Optic Blast limited to manual trigger', e); }
          }
        } finally {
          g.fetch = realFetch;
        }
        return true;
      })();
      this.promise.catch(() => { this.promise = null; });
      return this.promise;
    },
    get ready() { return !!(this.hand && this.seg); },
  };

  // ---------------------------------------------------------------- Engine
  class Engine {
    constructor(opts) {
      this.video = opts.video;
      this.onState = opts.onState || (() => {});
      this.onEvent = opts.onEvent || (() => {});
      this.settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      if (opts.settings) this.setSettings(opts.settings);

      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
      this.W = 0; this.H = 0;

      // vanish state
      this.power = 'snap';
      this.p = 0;       // 0 = visible, 1 = vanished
      this.dir = 0;     // +1 vanishing, -1 returning, 0 idle
      this.ringAlpha = 0;
      this.portal = { cx: 0, cy: 0, R: 0 };

      // blast (beam) state
      this.beam = null;

      this.particles = [];
      this.running = false;
      this.frame = 0;
      this.lastTick = 0;
      this.fpsCount = 0; this.fpsT = performance.now(); this.fps = 0;
      this.stateT = 0;

      // hand / gesture
      this.hand = null;       // { lm, palm, dir, hs }
      this.handHist = [];
      this.hold = { name: null, since: 0, fired: false };
      this.pinch = { on: false, since: 0 };
      this.cooldownUntil = 0;
      this.gestureInfo = { name: null, progress: 0 };
      this.handLostAt = 0;

      // segmentation / background
      this.mAlpha = null;
      this.centroid = null;
      this.prevMask = null;
      this.invertScore = null;
      this.bg = null; this.seen = null; this.seenCount = 0;
      this.gain = [1, 1, 1];
      this.capture = null;
      this.lastFrameTime = -1;
    }

    setSettings(s) {
      if (!s) return;
      if (s.enabled) Object.assign(this.settings.enabled, s.enabled);
      if (typeof s.gestures === 'boolean') this.settings.gestures = s.gestures;
      if (typeof s.speed === 'number') this.settings.speed = clamp(s.speed, 0.3, 3);
    }

    get stream() {
      if (!this._stream) this._stream = this.canvas.captureStream(30);
      return this._stream;
    }

    _size() {
      const vw = this.video.videoWidth || 640, vh = this.video.videoHeight || 360;
      const w = Math.min(vw, 800);
      const h = Math.round((w * vh) / vw);
      if (w === this.W && h === this.H) return;
      this.W = w; this.H = h;
      this.canvas.width = w; this.canvas.height = h;
      const n = w * h;
      this.bg = new Uint8ClampedArray(n * 4);
      this.seen = new Uint8Array(n);
      this.seenCount = 0;
      this.mAlpha = new Uint8ClampedArray(n);
      this.noise = new Float32Array(n);
      this.noise2 = new Float32Array(n);
      const cell = 3;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const cx = (x / cell) | 0, cy = (y / cell) | 0;
          let hh = (cx * 374761393 + cy * 668265263) | 0;
          hh = (hh ^ (hh >>> 13)) * 1274126177 | 0;
          this.noise[y * w + x] = ((hh ^ (hh >>> 16)) >>> 0) / 4294967295;
          // smooth large-scale noise (bilinear value noise) so the dust breaks off in organic clumps
          const fx = x / 30, fy = y / 30, ix = Math.floor(fx), iy = Math.floor(fy);
          const ux = fx - ix, uy = fy - iy, sx = ux * ux * (3 - 2 * ux), sy = uy * uy * (3 - 2 * uy);
          const hv = (a, b) => { let q = (a * 668265263 + b * 374761393 + 1013904223) | 0; q = (q ^ (q >>> 13)) * 1274126177 | 0; return ((q ^ (q >>> 16)) >>> 0) / 4294967295; };
          const top = hv(ix, iy) * (1 - sx) + hv(ix + 1, iy) * sx, bot = hv(ix, iy + 1) * (1 - sx) + hv(ix + 1, iy + 1) * sx;
          this.noise2[y * w + x] = top * (1 - sy) + bot * sy;
        }
      }
      this.maskCanvas = document.createElement('canvas');
      this.maskCanvas.width = w; this.maskCanvas.height = h;
      this.maskCtx = this.maskCanvas.getContext('2d', { willReadFrequently: true });
      this.prevMask = null;
      this.particles.length = 0;
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.lastTick = performance.now();
      const loop = () => {
        if (!this.running) return;
        const t0 = performance.now();
        try { this._tick(t0); } catch (e) { if (!this._warned) { this._warned = true; console.warn('[HeroMagic] tick error', e); } }
        const spent = performance.now() - t0;
        this.timer = setTimeout(loop, Math.max(0, 33 - spent));
      };
      loop();
    }

    stop() {
      this.running = false;
      clearTimeout(this.timer);
    }

    // ------------------------------------------------------------ commands
    trigger(id) {
      const pw = POWERS[id];
      if (!pw) return false;
      const now = performance.now();
      if (pw.kind === 'vanish') {
        if (this.dir !== 0) return false;
        this.power = id;
        if (this.p < 0.5) {
          this.dir = 1;
          const c = this.centroid || { x: this.W / 2, y: this.H / 2 };
          this.portal = { cx: c.x, cy: c.y, R: this.H * 0.3 };
        } else {
          this.dir = -1;
          if (id === 'portal') this.portal.R = this.H * 0.3;
        }
        this.onEvent({ type: 'power', id, name: pw.name, reverse: this.dir < 0 });
        this.cooldownUntil = now + 1500;
        return true;
      }
      if (id === 'optic') {
        this.optic = { t0: now, dur: pw.dur * 1000 / this.settings.speed, eyes: null, yaw: 0, D: 0 };
        this.onEvent({ type: 'power', id, name: pw.name });
        this.cooldownUntil = now + 3000;
        return true;
      }
      if (id === 'shield') {
        const hp = this.hand ? this.hand.palm : { x: this.W * 0.5, y: this.H * 0.55 };
        this.shield = { t0: now, dur: pw.dur * 1000 / this.settings.speed, x: hp.x, y: hp.y, seeded: !!this.hand };
        this.onEvent({ type: 'power', id, name: pw.name });
        this.cooldownUntil = now + 2500;
        return true;
      }
      if (id === 'beam') {
        this.beam = { t0: now, dur: pw.dur * 1000 / this.settings.speed, ox: this.W * 0.5, oy: this.H * 0.75, dx: 0, dy: -1, seeded: false };
        this.onEvent({ type: 'power', id, name: pw.name });
        this.cooldownUntil = now + 2500;
        return true;
      }
      return false;
    }

    captureBackground(seconds) {
      this.capture = { until: performance.now() + (seconds || 5) * 1000, total: seconds || 5 };
    }

    // ------------------------------------------------------------ main tick
    _tick(now) {
      const v = this.video;
      if (v.readyState < 2 || !v.videoWidth) return;
      this._size();
      const dt = Math.min(0.1, (now - this.lastTick) / 1000);
      this.lastTick = now;
      this.frame++;

      const ctx = this.ctx, W = this.W, H = this.H;
      ctx.drawImage(v, 0, 0, W, H);

      const fresh = v.currentTime !== this.lastFrameTime;
      this.lastFrameTime = v.currentTime;
      const active = this.dir !== 0 || this.p > 0;

      // --- AI passes
      if (Models.ready && fresh) {
        const handEvery = clamp(Math.round((this.handMs || 0) / 33), this.hand ? 1 : 2, 6);
        if (this.frame % handEvery === 0) this._detectHand(now);
        if (Models.face && this.settings.enabled.optic && (this.hand || this.optic)) {
          const faceEvery = clamp(Math.round((this.faceMs || 0) / 33), 2, 6);
          if (this.frame % faceEvery === 0) this._detectFace(now);
        }
        const segEvery = active ? ((this.segMs || 0) > 30 ? 2 : 1) : 6;
        if (this.frame % segEvery === 0) this._segment();
      }
      if (this.settings.gestures && this.hand) this._gestures(now);
      else if (!this.hand) { this.hold = { name: null, since: 0, fired: false }; this.pinch.on = false; this.gestureInfo = { name: null, progress: 0 }; }

      // --- capture countdown
      let rawData = null;
      if (this.capture && now >= this.capture.until) {
        rawData = ctx.getImageData(0, 0, W, H);
        this.bg.set(rawData.data);
        this.seen.fill(1);
        this.seenCount = W * H;
        this.capture = null;
        this.onEvent({ type: 'bg', msg: 'Background captured' });
      }

      // --- vanish progress
      if (this.dir !== 0) {
        const pw = POWERS[this.power];
        this.p += this.dir * (dt * this.settings.speed) / pw.dur;
        if (this.p >= 1) { this.p = 1; this.dir = 0; }
        else if (this.p <= 0) { this.p = 0; this.dir = 0; }
      }
      const moving = this.dir !== 0;
      this.ringAlpha += ((moving ? 1 : 0) - this.ringAlpha) * Math.min(1, dt * (moving ? 6 : 4));

      // --- compositing
      let frameData = null;
      const needPixels = active && !!this.mAlpha;
      const learnNow = !active && this.frame % 6 === 0 && this.centroidKnown;
      if (needPixels || learnNow) {
        frameData = ctx.getImageData(0, 0, W, H);
        if (this.maskFresh || this.frame % 6 === 0) this._learnBg(frameData.data);
      }
      if (needPixels && frameData) {
        this._composite(frameData, dt);
        ctx.putImageData(frameData, 0, 0);
      }

      this._overlays(dt, now);
      this._emitState(now);
    }

    // ------------------------------------------------------------ hand
    _input(key, w) {
      const h = Math.max(1, Math.round((w * this.H) / this.W));
      let c = this[key];
      if (!c || c.width !== w || c.height !== h) { c = this[key] = document.createElement('canvas'); c.width = w; c.height = h; c._ctx = c.getContext('2d'); }
      c._ctx.drawImage(this.video, 0, 0, w, h);
      return c;
    }

    _detectHand(now) {
      const t0 = performance.now();
      try { this._detectHandInner(now); } finally { this.handMs = (this.handMs || 0) * 0.7 + (performance.now() - t0) * 0.3; }
    }

    _detectHandInner(now) {
      let res;
      try { res = Models.hand.detectForVideo(this._input('_handIn', 480), Models.ts()); } catch (e) { return; }
      const lm = res && res.landmarks && res.landmarks[0];
      if (!lm) {
        if (this.pinch.on && this.settings.gestures && this.settings.enabled.snap) {
          const dur = now - this.pinch.since;
          this.pinch.on = false;
          if (dur > 50 && dur < 1800 && now > this.cooldownUntil) this.trigger('snap');
        }
        if (this.hand && now - this.handLostAt > 250) this.hand = null;
        if (!this.handLostAt) this.handLostAt = now;
        return;
      }
      this.handLostAt = 0;
      const W = this.W, H = this.H;
      const P = lm.map((q) => ({ x: q.x * W, y: q.y * H }));
      const d = (a, b) => Math.hypot(P[a].x - P[b].x, P[a].y - P[b].y);
      const hs = Math.max(8, d(0, 9));
      let px = 0, py = 0;
      for (const i of [0, 5, 9, 13, 17]) { px += P[i].x; py += P[i].y; }
      px /= 5; py /= 5;
      let dx = P[9].x - P[0].x, dy = P[9].y - P[0].y;
      const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
      this.hand = { P, hs, palm: { x: px, y: py }, dir: { x: dx, y: dy }, d };
      this.handHist.push({ t: now, x: P[0].x, y: P[0].y });
      while (this.handHist.length && now - this.handHist[0].t > 400) this.handHist.shift();
    }

    _detectFace(now) {
      const t0 = performance.now();
      try {
        const res = Models.face.detectForVideo(this._input('_faceIn', 480), Models.ts());
        const lm = res && res.faceLandmarks && res.faceLandmarks[0];
        if (!lm) { if (this.face && now - this.face.t > 400) this.face = null; return; }
        const W = this.W, H = this.H;
        const pt = (i) => ({ x: lm[i].x * W, y: lm[i].y * H });
        const outerR = pt(33), outerL = pt(263);
        const iris = lm.length > 473 ? [pt(468), pt(473)] : [pt(159), pt(386)];
        const D = Math.hypot(outerR.x - outerL.x, outerR.y - outerL.y);
        const mid = { x: (iris[0].x + iris[1].x) / 2, y: (iris[0].y + iris[1].y) / 2 };
        const nose = pt(1);
        this.face = { t: now, corners: [outerR, outerL], eyes: iris, D, yaw: (nose.x - mid.x) / Math.max(1, D) };
      } catch (e) { /* ignore */ } finally { this.faceMs = (this.faceMs || 0) * 0.7 + (performance.now() - t0) * 0.3; }
    }

    _fingers() {
      const h = this.hand, d = h.d;
      const ext = (tip, pip) => d(tip, 0) > d(pip, 0) * 1.12;
      return { index: ext(8, 6), middle: ext(12, 10), ring: ext(16, 14), pinky: ext(20, 18) };
    }

    _gestures(now) {
      const h = this.hand;
      if (!h) return;
      const f = this._fingers();
      const en = this.settings.enabled;

      // how much has the wrist moved recently (relative to hand size)?
      let moved = 0;
      if (this.handHist.length > 2) {
        const a = this.handHist[0], b = this.handHist[this.handHist.length - 1];
        moved = Math.hypot(b.x - a.x, b.y - a.y) / h.hs;
      }

      // --- hold gestures
      let cur = null;
      const fc = this.face;
      if (moved < 0.5 && fc && en.optic && now - fc.t < 500) {
        const tip = h.P[8];
        const near = Math.min(Math.hypot(tip.x - fc.corners[0].x, tip.y - fc.corners[0].y), Math.hypot(tip.x - fc.corners[1].x, tip.y - fc.corners[1].y)) / Math.max(1, fc.D);
        if (near < 0.55 && f.index && !(f.middle && f.ring && f.pinky)) cur = 'optic';
      }
      if (cur) { /* eye-side press wins over the other hold gestures */ }
      else if (moved < 0.5) {
        if (f.index && f.middle && f.ring && f.pinky) cur = 'beam';
        else if (f.index && f.middle && f.ring && !f.pinky) cur = 'shield';
        else if (f.index && f.middle && !f.ring && !f.pinky) cur = 'portal';
      }
      if (cur && !en[cur]) cur = null;
      const need = { beam: 900, shield: 900, portal: 1000, optic: 550 };
      if (cur !== this.hold.name) this.hold = { name: cur, since: now, fired: false };
      let progress = 0;
      if (cur) {
        progress = clamp((now - this.hold.since) / need[cur], 0, 1);
        if (progress >= 1 && !this.hold.fired && now > this.cooldownUntil) {
          if (this.trigger(cur)) this.hold.fired = true;
        }
      }
      this.gestureInfo = { name: cur, progress: this.hold.fired ? 1 : progress };

      // --- snap (real or acted): thumb touches any finger, then the fingers flick apart.
      if (en.snap) {
        const ratio = Math.min(h.d(4, 12), h.d(4, 8), h.d(4, 16)) / h.hs;
        const palmOpen = f.index && f.middle && f.ring && f.pinky;
        if (!this.pinch.on && ratio < 0.38 && !palmOpen) {
          this.pinch = { on: true, since: now };
        } else if (this.pinch.on && ratio > 0.6) {
          const dur = now - this.pinch.since;
          this.pinch.on = false;
          if (dur > 40 && dur < 1800 && now > this.cooldownUntil) this.trigger('snap');
        } else if (this.pinch.on && now - this.pinch.since > 2500) {
          this.pinch.on = false;
        }
        if (this.pinch.on && !cur) this.gestureInfo = { name: 'snap', progress: clamp((now - this.pinch.since) / 300, 0, 1) };
      }
    }

    // ------------------------------------------------------------ segmentation
    _segment() {
      const t0 = performance.now();
      let consumed = false;
      let ret = null;
      try {
        ret = Models.seg.segmentForVideo(this._input('_segIn', 256), Models.ts(), (res) => {
          if (res && res.confidenceMasks) { this._consumeMasks(res.confidenceMasks); consumed = true; }
        });
      } catch (e) { return; }
      if (!consumed && ret && ret.confidenceMasks) {
        this._consumeMasks(ret.confidenceMasks);
        if (ret.close) ret.close();
      }
      this.segMs = (this.segMs || 0) * 0.7 + (performance.now() - t0) * 0.3;
    }

    _consumeMasks(masks) {
      if (!masks.length) return;
      const m = masks.length > 1 ? masks[1] : masks[0];
      const arr = m.getAsFloat32Array();
      this._updateMask(arr, m.width, m.height, masks.length === 1);
    }

    _updateMask(arr, mw, mh, single) {
      const n = mw * mh;
      if (!this.prevMask || this.prevMask.length !== n) this.prevMask = new Float32Array(n);

      // Some selfie models return background probability — detect via the frame corners.
      if (single) {
        const cw = Math.max(1, (mw * 0.1) | 0), ch = Math.max(1, (mh * 0.1) | 0);
        let s = 0, c = 0;
        for (const [ox, oy] of [[0, 0], [mw - cw, 0]]) {
          for (let y = oy; y < oy + ch; y++) for (let x = ox; x < ox + cw; x++) { s += arr[y * mw + x]; c++; }
        }
        const vote = s / c > 0.5 ? 1 : 0;
        this.invertScore = this.invertScore === null ? vote : this.invertScore * 0.95 + vote * 0.05;
      }
      const invert = single && this.invertScore > 0.5;

      const small = this._small || (this._small = document.createElement('canvas'));
      if (small.width !== mw || small.height !== mh) { small.width = mw; small.height = mh; this._smallCtx = small.getContext('2d'); this._smallImg = this._smallCtx.createImageData(mw, mh); }
      const img = this._smallImg.data, prev = this.prevMask;
      let sx = 0, sy = 0, sw = 0;
      for (let i = 0; i < n; i++) {
        let v = invert ? 1 - arr[i] : arr[i];
        v = prev[i] * 0.4 + v * 0.6;
        prev[i] = v;
        const a = smooth(0.25, 0.6, v);
        const o = i * 4;
        img[o] = 255; img[o + 1] = 255; img[o + 2] = 255; img[o + 3] = a * 255;
        if (a > 0.5) { sw += 1; sx += i % mw; sy += (i / mw) | 0; }
      }
      this._smallCtx.putImageData(this._smallImg, 0, 0);
      const mc = this.maskCtx;
      mc.clearRect(0, 0, this.W, this.H);
      mc.imageSmoothingEnabled = true;
      mc.imageSmoothingQuality = 'high';
      mc.drawImage(small, 0, 0, this.W, this.H);
      const data = mc.getImageData(0, 0, this.W, this.H).data;
      const A = this.mAlpha;
      for (let i = 0, j = 3; i < A.length; i++, j += 4) A[i] = data[j];
      if (sw > n * 0.01) this.centroid = { x: (sx / sw / mw) * this.W, y: (sy / sw / mh) * this.H };
      else this.centroid = null;
      this.centroidKnown = true;
      this.maskFresh = true;
    }

    _learnBg(d) {
      if (!this.maskFresh) return;
      this.maskFresh = false;
      const A = this.mAlpha, bg = this.bg, seen = this.seen;
      const n = A.length;
      for (let i = 0; i < n; i++) {
        if (A[i] !== 0) continue;
        const o = i * 4;
        if (!seen[i]) {
          bg[o] = d[o]; bg[o + 1] = d[o + 1]; bg[o + 2] = d[o + 2]; bg[o + 3] = 255;
          seen[i] = 1; this.seenCount++;
        } else {
          bg[o] += (d[o] - bg[o]) * 0.08;
          bg[o + 1] += (d[o + 1] - bg[o + 1]) * 0.08;
          bg[o + 2] += (d[o + 2] - bg[o + 2]) * 0.08;
        }
      }
    }

    // ------------------------------------------------------------ compositing
    _composite(img, dt) {
      const W = this.W, H = this.H, d = img.data, A = this.mAlpha, bg = this.bg, seen = this.seen, noise = this.noise;
      const p = this.p;
      const power = this.power;
      const gain = this.gain;

      // fallback colour for never-seen pixels = mean of what we know
      let fr = 60, fg = 60, fb = 60;
      if (this.seenCount > 0 && !this._fb || (this.frame % 30 === 0 && this.seenCount > 0)) {
        let sr = 0, sg = 0, sb = 0, c = 0;
        for (let i = 0; i < seen.length; i += 17) if (seen[i]) { sr += bg[i * 4]; sg += bg[i * 4 + 1]; sb += bg[i * 4 + 2]; c++; }
        if (c) this._fb = [sr / c, sg / c, sb / c];
      }
      if (this._fb) { fr = this._fb[0]; fg = this._fb[1]; fb = this._fb[2]; }

      // exposure match: compare live vs stored background on pixels we're sure are background
      let lr = 0, lg = 0, lb = 0, br = 0, bgg = 0, bb = 0, cnt = 0;

      const cx = this.portal.cx, cy = this.portal.cy;
      const Dmax = Math.hypot(W, H);
      const spawnBand = [];
      const reappear = this.dir < 0;

      for (let y = 0, i = 0; y < H; y++) {
        for (let x = 0; x < W; x++, i++) {
          const m = A[i];
          const o = i * 4;
          if (m === 0) {
            if (seen[i] && (i & 15) === 0) { lr += d[o]; lg += d[o + 1]; lb += d[o + 2]; br += bg[o]; bgg += bg[o + 1]; bb += bg[o + 2]; cnt++; }
            continue;
          }
          let gg;
          if (power === 'portal') {
            const dist = Math.hypot(x - cx, (y - cy) * 1.1) / Dmax;
            gg = clamp((p * 1.7 - dist) / 0.45, 0, 1);
          } else {
            const t = (x / W) * 0.5 + this.noise2[i] * 0.28 + noise[i] * 0.22;
            gg = clamp((p - t * 0.8) / 0.2, 0, 1);
          }
          if (gg <= 0) continue;
          const a = (m / 255) * gg;
          let r, g2, b;
          if (seen[i]) { r = bg[o] * gain[0]; g2 = bg[o + 1] * gain[1]; b = bg[o + 2] * gain[2]; }
          else { r = fr; g2 = fg; b = fb; }
          const band = 4 * gg * (1 - gg) * (m / 255);
          if (band > 0.12 && this.dir !== 0 && (i & 3) === 0 && spawnBand.length < 700) spawnBand.push([x, y, d[o], d[o + 1], d[o + 2]]);
          let or = d[o] * (1 - a) + r * a, og = d[o + 1] * (1 - a) + g2 * a, ob = d[o + 2] * (1 - a) + b * a;
          if (band > 0) {
            if (power === 'portal') { or += band * 120; og += band * 55; ob += band * 6; }
            else { const k = band * 0.35; or = or * (1 - k) + 70 * k; og = og * (1 - k) + 62 * k; ob = ob * (1 - k) + 55 * k; }
          }
          d[o] = or; d[o + 1] = og; d[o + 2] = ob;
        }
      }
      if (cnt > 200) {
        const tr = clamp(lr / Math.max(1, br), 0.7, 1.4), tg = clamp(lg / Math.max(1, bgg), 0.7, 1.4), tb = clamp(lb / Math.max(1, bb), 0.7, 1.4);
        gain[0] += (tr - gain[0]) * 0.1; gain[1] += (tg - gain[1]) * 0.1; gain[2] += (tb - gain[2]) * 0.1;
      }

      // particles from the transition band
      if (this.dir !== 0) {
        for (const s of spawnBand) {
                    if (power === 'portal') {
            const ang = Math.atan2(s[1] - cy, s[0] - cx);
            const sp = rand(40, 160) * (reappear ? 1 : -1);
            this._spawn({ x: s[0], y: s[1], vx: Math.cos(ang) * sp + rand(-20, 20), vy: Math.sin(ang) * sp + rand(-20, 20), life: rand(0.5, 1.0), size: rand(1.2, 2.6), r: 255, g: rand(120, 200), b: 40, add: true });
          } else {
            const sgn = reappear ? -1 : 1;
            this._spawn({ x: s[0], y: s[1], vx: sgn * rand(10, 70), vy: rand(-60, 10), ax: sgn * rand(90, 260), ay: rand(-70, -10), life: rand(1.0, 2.2), size: rand(1.6, 4.2), r: s[2] * 0.8 + 30, g: s[3] * 0.8 + 28, b: s[4] * 0.8 + 26, add: false, wob: rand(0, 6.28) });
          }
        }
      }
    }

    _spawn(p) {
      if (this.particles.length > 3200) return;
      p.max = p.life;
      this.particles.push(p);
    }

    // ------------------------------------------------------------ overlays
    _overlays(dt, now) {
      const ctx = this.ctx, W = this.W, H = this.H;

      // particles
      const ps = this.particles;
      if (ps.length) {
        for (let i = ps.length - 1; i >= 0; i--) {
          const q = ps[i];
          q.life -= dt;
          if (q.life <= 0) { ps[i] = ps[ps.length - 1]; ps.pop(); continue; }
          if (q.drag) { const k = 1 - q.drag * dt; q.vx *= k; q.vy *= k; }
          if (q.ax) { q.vx += q.ax * dt; q.vy += (q.ay || 0) * dt; }
          if (q.wob !== undefined) q.vy += Math.sin(now / 160 + q.wob) * 40 * dt;
          q.x += q.vx * dt; q.y += q.vy * dt;
        }
        ctx.save();
        for (const q of ps) {
          const a = clamp(q.life / q.max, 0, 1);
          ctx.globalCompositeOperation = q.add ? 'lighter' : 'source-over';
          ctx.fillStyle = 'rgba(' + (q.r | 0) + ',' + (q.g | 0) + ',' + (q.b | 0) + ',' + a.toFixed(2) + ')';
          ctx.fillRect(q.x, q.y, q.size, q.size);
        }
        ctx.restore();
      }

      // portal ring
      if (this.power === 'portal' && this.ringAlpha > 0.02) this._drawPortal(now);

      // beam
      if (this.beam) this._drawBeam(dt, now);
      if (this.shield) this._drawShield(dt, now);
      if (this.optic) this._drawOptic(dt, now);

      // capture countdown overlay
      if (this.capture) {
        const left = Math.max(0, (this.capture.until - now) / 1000);
        ctx.save();
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.font = '700 ' + Math.round(H * 0.28) + 'px system-ui, sans-serif';
        ctx.fillText(String(Math.ceil(left)), W / 2, H * 0.55);
        ctx.font = '600 ' + Math.round(H * 0.05) + 'px system-ui, sans-serif';
        ctx.fillText('Step out of frame — capturing empty room', W / 2, H * 0.7);
        ctx.restore();
      }
    }

    _drawPortal(now) {
      const ctx = this.ctx, { cx, cy, R } = this.portal;
      const a = this.ringAlpha;
      const rx = R * 0.72 * a, ry = R * a;
      const t = now / 1000;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // inner glow
      const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, ry);
      gr.addColorStop(0, 'rgba(255,120,20,0)');
      gr.addColorStop(0.75, 'rgba(255,110,20,' + (0.16 * a).toFixed(3) + ')');
      gr.addColorStop(1, 'rgba(255,170,60,' + (0.30 * a).toFixed(3) + ')');
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
      // main ring
      ctx.shadowColor = 'rgba(255,140,30,1)'; ctx.shadowBlur = 26;
      ctx.lineWidth = Math.max(1, R * 0.05 * a);
      ctx.strokeStyle = 'rgba(255,150,40,' + (0.8 * a).toFixed(2) + ')';
      ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
      // inner counter-rotating dashed ring
      ctx.shadowBlur = 12;
      ctx.lineWidth = Math.max(1, R * 0.018 * a);
      ctx.strokeStyle = 'rgba(255,210,120,' + (0.7 * a).toFixed(2) + ')';
      ctx.setLineDash([R * 0.08, R * 0.05]);
      ctx.lineDashOffset = -t * R * 0.5;
      ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.86, ry * 0.86, 0, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
      ctx.shadowBlur = 0;
      // orbiting sparks with comet tails
      const N = 90;
      ctx.lineCap = 'round';
      for (let i = 0; i < N; i++) {
        const sp = 1.8 + (i % 5) * 0.35;
        const ang = (i / N) * Math.PI * 2 + t * sp;
        const jit = 1 + 0.07 * Math.sin(t * 9 + i * 12.9898);
        const x1 = cx + Math.cos(ang) * rx * jit, y1 = cy + Math.sin(ang) * ry * jit;
        const x0 = cx + Math.cos(ang - 0.22) * rx * jit, y0 = cy + Math.sin(ang - 0.22) * ry * jit;
        const col = 'rgba(255,' + (150 + ((i * 13) % 95)) + ',' + (40 + ((i * 7) % 60)) + ',' + (0.95 * a).toFixed(2) + ')';
        ctx.strokeStyle = col;
        ctx.lineWidth = 1 + (i % 4) * 0.7;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        if (i % 2 === 0 && Math.random() < 0.3) {
          // thrown off tangentially, like a spinning sling ring
          this._spawn({ x: x1, y: y1, vx: -Math.sin(ang) * rand(120, 260) + rand(-40, 40), vy: Math.cos(ang) * rand(120, 260) + rand(-40, 40), life: rand(0.35, 0.9), size: rand(1.2, 3), r: 255, g: rand(140, 230), b: 60, add: true });
        }
      }
      ctx.restore();
    }

    _drawOptic(dt, now) {
      const o = this.optic, ctx = this.ctx, W = this.W, H = this.H;
      const el = now - o.t0;
      if (el > o.dur) { this.optic = null; return; }
      if (this.face && now - this.face.t < 500) { o.eyes = this.face.eyes; o.yaw = this.face.yaw; o.D = this.face.D; }
      const eyes = o.eyes || [{ x: W * 0.42, y: H * 0.4 }, { x: W * 0.58, y: H * 0.4 }];
      const unit = H / 360;
      const env = Math.min(clamp(el / 160, 0, 1), clamp((o.dur - el) / 450, 0, 1));
      const a = clamp(o.yaw * 2.6, -1.3, 1.3);           // head turn → beam direction
      const side = Math.abs(Math.sin(a)), front = Math.cos(a);
      const dx = Math.sin(a), dy = 0.1;
      const dl = Math.hypot(dx, dy) || 1;
      const L = Math.hypot(W, H) * 0.95 * smooth(0.05, 0.3, side);
      const flick = 0.88 + Math.random() * 0.24;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (const e of eyes) {
        const ex = e.x + (dx / dl) * L, ey = e.y + (dy / dl) * L;
        for (const [w, c] of [[40, 'rgba(255,20,20,0.16)'], [22, 'rgba(255,60,40,0.34)'], [10, 'rgba(255,170,150,0.8)'], [4, 'rgba(255,255,255,1)']]) {
          ctx.strokeStyle = c; ctx.lineWidth = w * unit * env * flick * (0.45 + 0.55 * Math.max(side, 0.3));
          ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(ex, ey); ctx.stroke();
        }
        // eye glow
        const r = (30 + 36 * front) * unit * env * flick;
        const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, r);
        g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,90,70,0.85)'); g.addColorStop(1, 'rgba(255,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(e.x, e.y, r, 0, Math.PI * 2); ctx.fill();
        // starburst when looking straight at the camera
        if (front > 0.35) {
          ctx.strokeStyle = 'rgba(255,80,60,' + (0.5 * env * front).toFixed(2) + ')';
          ctx.lineWidth = 2 * unit;
          for (let k = 0; k < 14; k++) {
            const ang = (k / 14) * Math.PI * 2 + now / 900;
            const len = (40 + Math.random() * 90) * unit * front * env;
            ctx.beginPath(); ctx.moveTo(e.x + Math.cos(ang) * r * 0.4, e.y + Math.sin(ang) * r * 0.4);
            ctx.lineTo(e.x + Math.cos(ang) * len, e.y + Math.sin(ang) * len); ctx.stroke();
          }
        }
        if (Math.random() < 0.7) this._spawn({ x: e.x + (dx / dl) * Math.random() * L * 0.5, y: e.y + Math.random() * 6, vx: rand(-80, 80), vy: rand(-80, 80), life: rand(0.2, 0.5), size: rand(1.2, 3), r: 255, g: rand(80, 170), b: 70, add: true });
      }
      // red wash
      ctx.fillStyle = 'rgba(255,30,20,' + (0.10 * env).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    _drawShield(dt, now) {
      const sh = this.shield, ctx = this.ctx, W = this.W, H = this.H;
      const el = now - sh.t0;
      if (el > sh.dur) { this.shield = null; return; }
      if (this.hand) {
        const k = sh.seeded ? 0.35 : 1;
        sh.x += (this.hand.palm.x - sh.x) * k; sh.y += (this.hand.palm.y - sh.y) * k; sh.seeded = true;
      }
      const env = Math.min(clamp(el / 350, 0, 1), clamp((sh.dur - el) / 500, 0, 1));
      const ease = 1 - Math.pow(1 - env, 3);
      const R = Math.max(H * 0.2, (this.hand ? this.hand.hs * 2.1 : 0)) * ease;
      const t = now / 1000;
      const { x, y } = sh;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(x, y);
      ctx.lineCap = 'round';
      ctx.shadowColor = 'rgba(255,140,30,1)'; ctx.shadowBlur = 22;
      const gold = (al) => 'rgba(255,' + (165 + ((t * 40) % 40 | 0)) + ',60,' + (al * env).toFixed(2) + ')';
      // soft disc
      const gr = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      gr.addColorStop(0, 'rgba(255,140,30,0)'); gr.addColorStop(0.7, 'rgba(255,120,30,' + (0.10 * env).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(255,170,70,' + (0.22 * env).toFixed(3) + ')');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
      // concentric circles
      for (const [k, w] of [[1, 3], [0.88, 1.6], [0.62, 2.4], [0.3, 1.6]]) {
        ctx.strokeStyle = gold(0.9); ctx.lineWidth = w * (H / 360);
        ctx.beginPath(); ctx.arc(0, 0, R * k, 0, Math.PI * 2); ctx.stroke();
      }
      // rune ticks rotating on the outer band
      ctx.save(); ctx.rotate(t * 0.6);
      ctx.strokeStyle = gold(0.85); ctx.lineWidth = 1.6 * (H / 360);
      for (let i = 0; i < 48; i++) {
        const a = (i / 48) * Math.PI * 2, long = i % 4 === 0;
        const r0 = R * 0.9, r1 = R * (long ? 0.99 : 0.95);
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); ctx.stroke();
      }
      ctx.restore();
      // counter-rotating stars: a hexagram (two triangles) and a pentagram
      for (const [n, k, rr, dir, sp, off] of [[3, 1, 0.62, -1, 0.5, 0], [3, 1, 0.62, -1, 0.5, Math.PI / 3], [5, 2, 0.3, 1, 0.9, 0]]) {
        ctx.save(); ctx.rotate(dir * t * sp + off);
        ctx.strokeStyle = gold(0.8); ctx.lineWidth = 1.8 * (H / 360);
        ctx.beginPath();
        for (let i = 0; i <= n; i++) {
          const a = ((i * k) / n) * Math.PI * 2 - Math.PI / 2;
          const px = Math.cos(a) * R * rr, py = Math.sin(a) * R * rr;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.restore();
      }
      // dashed mid ring
      ctx.save(); ctx.rotate(-t * 0.8);
      ctx.setLineDash([R * 0.12, R * 0.07]); ctx.strokeStyle = gold(0.7); ctx.lineWidth = 2 * (H / 360);
      ctx.beginPath(); ctx.arc(0, 0, R * 0.76, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      ctx.restore();
      // embers
      if (Math.random() < 0.8) {
        const a = Math.random() * Math.PI * 2;
        this._spawn({ x: x + Math.cos(a) * R, y: y + Math.sin(a) * R, vx: Math.cos(a) * 40 + rand(-20, 20), vy: Math.sin(a) * 40 + rand(-20, 20) - 20, life: rand(0.4, 0.9), size: rand(1.2, 2.8), r: 255, g: rand(140, 220), b: 60, add: true });
      }
    }

    _drawBeam(dt, now) {
      const b = this.beam, ctx = this.ctx, W = this.W, H = this.H;
      const el = now - b.t0;
      if (el > b.dur) { this.beam = null; return; }
      // follow the live hand
      if (this.hand) {
        const tx = this.hand.palm.x, ty = this.hand.palm.y;
        const k = b.seeded ? 0.4 : 1;
        b.ox += (tx - b.ox) * k; b.oy += (ty - b.oy) * k;
        b.dx += (this.hand.dir.x - b.dx) * k; b.dy += (this.hand.dir.y - b.dy) * k;
        b.seeded = true;
      }
      const l = Math.hypot(b.dx, b.dy) || 1;
      const dx = b.dx / l, dy = b.dy / l;
      const rise = clamp(el / 250, 0, 1);
      const fall = clamp((b.dur - el) / 450, 0, 1);
      const env = Math.min(rise, fall);
      const L = Math.hypot(W, H) * 1.2;
      const ex = b.ox + dx * L, ey = b.oy + dy * L;
      const unit = H / 360;
      const flick = 0.9 + Math.random() * 0.2;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      const layers = [[34, 'rgba(40,140,255,0.16)'], [20, 'rgba(90,185,255,0.30)'], [9, 'rgba(190,230,255,0.75)'], [3.5, 'rgba(255,255,255,1)']];
      for (const [w, c] of layers) {
        ctx.strokeStyle = c;
        ctx.lineWidth = w * unit * env * flick;
        ctx.beginPath(); ctx.moveTo(b.ox, b.oy); ctx.lineTo(ex, ey); ctx.stroke();
      }
      // palm flare
      const fr = 55 * unit * env * flick;
      const grd = ctx.createRadialGradient(b.ox, b.oy, 0, b.ox, b.oy, fr);
      grd.addColorStop(0, 'rgba(255,255,255,0.95)');
      grd.addColorStop(0.35, 'rgba(120,200,255,0.55)');
      grd.addColorStop(1, 'rgba(40,120,255,0)');
      ctx.fillStyle = grd;
      ctx.beginPath(); ctx.arc(b.ox, b.oy, fr, 0, Math.PI * 2); ctx.fill();
      // screen tint
      ctx.fillStyle = 'rgba(120,190,255,' + (0.07 * env).toFixed(3) + ')';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      // sparks along the beam
      for (let i = 0; i < 4; i++) {
        const tt = Math.random() * 0.6;
        const px = b.ox + dx * L * tt * 0.5, py = b.oy + dy * L * tt * 0.5;
        this._spawn({ x: px, y: py, vx: rand(-90, 90), vy: rand(-90, 90), life: rand(0.2, 0.55), size: rand(1.2, 3), r: 170, g: 220, b: 255, add: true });
      }
    }

    // ------------------------------------------------------------ state
    _emitState(now) {
      this.fpsCount++;
      if (now - this.fpsT >= 1000) { this.fps = this.fpsCount; this.fpsCount = 0; this.fpsT = now; }
      if (now - this.stateT < 250) return;
      this.stateT = now;
      const N = this.W * this.H || 1;
      this.onState({
        ready: Models.ready,
        fps: this.fps,
        handVisible: !!this.hand,
        gesture: this.gestureInfo.name,
        gestureProgress: this.gestureInfo.progress,
        vanished: this.p >= 1,
        busy: this.dir !== 0,
        power: this.power,
        bgCoverage: Math.round((this.seenCount / N) * 100),
        countdown: this.capture ? Math.max(0, Math.ceil((this.capture.until - now) / 1000)) : 0,
      });
    }
  }

  g.MMEngine = { Engine, Models, POWERS, DEFAULT_SETTINGS };
})(typeof window !== 'undefined' ? window : self);
