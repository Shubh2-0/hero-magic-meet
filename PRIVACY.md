# Privacy Policy — Hero Magic: Gesture Effects for Video Calls

_Last updated: 28 December 2026_

Hero Magic processes your camera video **entirely on your own device**.

**What the extension does with your data**
- Video frames from your camera are analysed locally (hand, face and body-outline detection) to apply visual effects. Frames are never uploaded, stored, recorded or shared with the developer or any third party.
- The AI models and the WebAssembly runtime are bundled inside the extension. It makes **no network requests** of its own and loads **no remote code**.
- No analytics, advertising, tracking or accounts of any kind.

**What is stored**
- Only your preferences (which effects are enabled, effect speed, whether the floating button is shown) using `chrome.storage.sync`, which Chrome may sync across your signed-in browsers. Nothing else is saved.

**Permissions**
- `storage` — remember your settings.
- `activeTab` — let the toolbar popup talk to the current Google Meet tab.
- Host access to `https://meet.google.com/*` — to apply effects to the camera stream used by Meet.

The extension is not affiliated with or endorsed by Google.

**Contact:** Shubham Bhati — shubhambhati226@gmail.com · https://github.com/Shubh2-0/hero-magic-meet
