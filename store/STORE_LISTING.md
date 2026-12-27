# Chrome Web Store listing — copy/paste sheet

**Name:** Hero Magic: Gesture Effects for Video Calls
**Category:** Fun (or Productivity → Communication)
**Language:** English

## Summary (max 132 chars)
Hand-gesture superhero effects for your Google Meet camera: vanish in dust, open portals, fire beams. 100% private, runs locally.

## Detailed description
Make every call memorable. Hero Magic adds superhero-style effects to your Google Meet camera, triggered by simple hand gestures. Everything runs on your own computer — your video never leaves your device.

POWERS & GESTURES
• Dust Snap — touch thumb to a finger and flick (acting a snap works) to crumble into dust and vanish; repeat to reappear.
• Spark Portal — peace sign, hold ~1s: a ring of sparks swallows you.
• Repulsor Beam — open palm, hold ~1s: an energy beam fires from your hand.
• Mystic Shield — three fingers up, hold ~1s: a golden rune circle follows your hand.
• Optic Blast — press a finger beside your eye: red beams shoot from your eyes; turn your head to aim.

FEATURES
• Built-in Guide page explaining every gesture
• Practice page with a live gesture meter
• Keyboard shortcuts (Alt+Shift+1…5), floating button on Meet
• Per-effect toggles, effect speed, automatic background learning
• Private by design: AI models are bundled, no uploads, no tracking, no account

HOW TO USE
1. Open Google Meet and allow the camera (reload the tab once after installing).
2. Click the extension icon → Guide to see each gesture.
3. Make a gesture, press a shortcut, or click a power.

Not affiliated with or endorsed by Google. All effect names and visuals are original.

Developer: Shubham Bhati · https://github.com/Shubh2-0/hero-magic-meet

## Single purpose
Apply gesture-triggered visual effects to the user's camera video in Google Meet.

## Permission justifications
- **storage** — saves the user's settings (enabled effects, speed, UI toggle).
- **activeTab** — lets the popup send commands to the Google Meet tab the user is on.
- **Host permission https://meet.google.com/\*** — content scripts wrap the page's camera stream so the processed (effect) video is what Meet sends; also loads the bundled models.
- **Remote code:** None. All code, models and WebAssembly are packaged in the extension. `wasm-unsafe-eval` is required only to run the bundled MediaPipe WebAssembly locally.

## Privacy tab
- Data collected: **none**. Certify: no sale/transfer of user data, not used for unrelated purposes, not used for creditworthiness.
- Privacy policy URL: https://github.com/Shubh2-0/hero-magic-meet/blob/main/PRIVACY.md
- Website: https://github.com/Shubh2-0/hero-magic-meet
- Support: shubhambhati226@gmail.com

## Images to upload
- Icon 128×128: icons/128.png (already in the package)
- Screenshots 1280×800 (at least 1, up to 5): store/screenshot-*.png (+ add 2–3 of YOU using the effects from the Practice page)
- Small promo tile 440×280: store/promo-small.png
