<div align="center">

<img src="icons/128.png" alt="Hero Magic icon" width="96" height="96">

# Hero Magic for Meet

**Marvel-inspired hand-gesture superpowers for your Google Meet camera.**
Vanish in a cloud of dust, open a spark portal, fire a repulsor beam, raise a mystic shield, blast red beams from your eyes — all in real time, all on your own computer.

![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![MediaPipe](https://img.shields.io/badge/MediaPipe-Tasks%20Vision-0097A7)
![JavaScript](https://img.shields.io/badge/JavaScript-ES2020-F7DF1E?logo=javascript&logoColor=black)
![Privacy](https://img.shields.io/badge/Privacy-100%25%20local-2ea44f)
![License](https://img.shields.io/badge/License-MIT-blue)

<a href="https://chromewebstore.google.com/detail/aipdmgeliadjjcegabgeidilmlkngejd"><img src="https://img.shields.io/badge/Add%20to%20Chrome-Install%20from%20Chrome%20Web%20Store-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Install from the Chrome Web Store"></a>

</div>

---

## 🖼️ Preview

<p align="center">
  <img src="store/promo-small.png" alt="Hero Magic promo tile" width="440">
</p>

<p align="center">
  <img src="store/screenshot-1-guide.png" alt="Built-in guide: every gesture and what it does" width="48%">
  <img src="store/screenshot-2-gestures.png" alt="Gesture cards: Dust Snap, Spark Portal, Repulsor Beam, Mystic Shield, Optic Blast" width="48%">
</p>

<sub>Screens above show the extension's built-in Guide page. Effects themselves play live on your camera.</sub>

## ✨ Features

| | Power | Hand gesture | What happens | Shortcut |
|---|---|---|---|---|
| 🫰 | **Dust Snap** | Touch thumb to a finger, then flick open — a real snap isn't needed, acting it works | You break into drifting dust and vanish. Repeat to reassemble | `Alt+Shift+1` |
| 🌀 | **Spark Portal** | Peace sign ✌, hold still ≈ 1 s | A spinning ring of orange sparks swallows you. Repeat to return | `Alt+Shift+2` |
| 💥 | **Repulsor Beam** | Open palm facing the camera, hold still ≈ 1 s | A glowing energy beam fires from your palm | `Alt+Shift+3` |
| 🔯 | **Mystic Shield** | Three fingers up (index, middle, ring), hold still ≈ 1 s | A golden rune circle with rotating rings follows your hand | `Alt+Shift+4` |
| 👁️ | **Optic Blast** | Press index finger beside your eye (visor-button style), hold ≈ ½ s | Red beams shoot from both eyes; turn your head to aim | `Alt+Shift+5` |
| 🖼️ | **Capture background** | Popup button or shortcut | Saves the empty room (5 s, step out of frame) | `Alt+Shift+B` |

Also included:
- 📖 **Built-in Guide page** (button in the popup) explaining every gesture and effect.
- 🎯 **Practice page** with a live gesture meter — test gestures without joining a call.
- ⚙️ **Popup controls**: master switch, per-power toggles, "Try" buttons, gesture on/off, effect speed, floating-button toggle.
- ✦ **Floating button** on the Meet screen with all powers one click away.
- 🔒 **Private by design**: AI models are bundled inside the extension; no video ever leaves your computer.

## 🧩 Icon

The extension icon is a white four-point star on an orange → violet gradient disc, available in `icons/16.png`, `48.png` and `128.png`.

<p align="center"><img src="icons/48.png" alt="48px icon"> &nbsp; <img src="icons/128.png" alt="128px icon" width="96"></p>

## 🚀 Install

**Easiest:** [Install Hero Magic from the Chrome Web Store](https://chromewebstore.google.com/detail/aipdmgeliadjjcegabgeidilmlkngejd) — one click, then open Google Meet.

**From source (Load unpacked):**

1. Download or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Open [Google Meet](https://meet.google.com), allow the camera, and **reload the tab once**.
5. Click the extension icon (or the ✦ button on Meet) and pick **📖 Guide** to see every gesture.

```bash
git clone https://github.com/Shubh2-0/hero-magic-meet.git
```

## 🎮 How to use

1. Join or preview a Meet call with your camera on.
2. Make a gesture (see the table above) or click a power in the ✦ panel / popup.
3. For vanish powers, optionally press **Capture background** and step out of frame for 5 seconds. The extension also learns the room automatically from every part you don't cover.
4. Not sure a gesture is being picked up? Open the **Practice** page from the popup — the meter shows how close you are to triggering it.

**Tips:** good even lighting, steady camera, hand about an arm's length away, palm clearly visible. Hold gestures need the hand fairly still for the time shown.

## 🛠️ Tech stack

| Area | Technology |
|---|---|
| Platform | Chrome Extension, **Manifest V3** (content scripts in `MAIN` + isolated worlds) |
| Language | Vanilla **JavaScript (ES2020)**, HTML5, CSS3 — no build step |
| Camera pipeline | `getUserMedia` interception → `<canvas>` 2D → `canvas.captureStream()` |
| Computer vision | **MediaPipe Tasks Vision** (WebAssembly): Hand Landmarker, Face Landmarker, Selfie Segmenter |
| Acceleration | Auto-benchmarked **WebGL GPU** vs **XNNPACK CPU** delegate per model |
| Effects | Canvas 2D compositing, per-pixel dissolve, particle system, additive blending, radial gradients |
| Gestures | Rule-based finger-state & landmark geometry with hold timers, cooldowns and a motion gate |
| Storage / UI | `chrome.storage.sync`, Shadow-DOM floating panel, popup, practice & guide pages |
| Tooling | Puppeteer (headless Chrome) for smoke tests |

## 🧠 How it works

```
Meet ──getUserMedia──▶ inject.js (MAIN world) ──▶ real camera track
                                  │
                                  ▼
            engine.js  ┌─ Hand Landmarker  → gesture rules ─┐
            (per frame)├─ Face Landmarker  → eye positions  ├─▶ triggers
                       └─ Selfie Segmenter → person mask ───┘
                                  │
                      composite: live frame + learned background + effects
                                  │
                      canvas.captureStream() ──▶ processed track ──▶ Meet
```

- `src/inject.js` replaces the camera stream Meet receives with the processed canvas stream.
- `src/engine.js` runs detection, gestures and all effects.
- `src/bridge.js` loads the model files (so Meet's page policy can't block them), stores settings, shows the ✦ button and toasts.

## 📁 Project structure

```
├── manifest.json
├── icons/                 16 / 48 / 128 px icons
├── src/                   engine.js · inject.js · bridge.js
├── popup/                 toolbar popup (controls, Guide button)
├── guide/                 built-in guide page (gestures → effects, contact)
├── practice/              practice page with live gesture meter
├── models/                hand_landmarker.task · face_landmarker.task · selfie_segmenter.tflite
└── vendor/mediapipe/      MediaPipe Tasks Vision bundle + wasm
```

## 🔐 Privacy

Everything runs locally. The models and WebAssembly runtime ship inside the extension; no frames, images or analytics are sent anywhere. Permissions: `storage` (your settings), `activeTab` (popup ↔ Meet tab), and access to `meet.google.com` only.

## 🩺 Troubleshooting

- **Nothing happens** — reload the Meet tab after installing/updating, then toggle your camera.
- **"Loading AI models…"** — the ~12 MB models load once when the camera starts.
- **Choppy video** — close heavy tabs; GPU/CPU is chosen automatically.
- **Gesture misfires** — check the Practice meter, hold steadier, or turn that power off in the popup (e.g. Optic Blast if you wear glasses).

## 🗺️ Roadmap

Storm Strike (lightning), Web Shot, Red Hex, teleport-back-in entrances, synthesized sound effects, fake "BRB" loop, gesture reactions, record-your-exit clip, Zoom / Teams / Discord web support, gesture remapping.

## 📬 Contact

Built by **Shubham Bhati** — feedback, bug reports and collaboration are welcome.

| | |
|---|---|
| 🌐 Portfolio | [shubhambhati.is-a.dev](https://shubhambhati.is-a.dev) |
| 💼 LinkedIn | [linkedin.com/in/bhatishubham](https://www.linkedin.com/in/bhatishubham) |
| 🐙 GitHub | [github.com/Shubh2-0](https://github.com/Shubh2-0) |
| ✉️ Email | [shubhambhati226@gmail.com](mailto:shubhambhati226@gmail.com) |
| 💬 WhatsApp | [+91 62321 33187](https://wa.me/916232133187) |

## ⚖️ Disclaimer & license

Hero Magic is an independent, Marvel-**inspired** project. It is not affiliated with or endorsed by Marvel, Disney or Google. Effect names and visuals are original; no logos, costumes or film audio are used.

Released under the [MIT License](LICENSE). MediaPipe and its models are © Google, Apache-2.0.
