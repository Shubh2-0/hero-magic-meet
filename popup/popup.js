const DEFAULTS = { enabled: { snap: true, portal: true, beam: true, shield: true, optic: true }, gestures: true, speed: 1, master: true, showButton: true };
const POWERS = [
  { id: 'snap', ico: '🫰', name: 'Dust Snap', hint: 'Snap — or just act it — to turn to dust' },
  { id: 'portal', ico: '🌀', name: 'Spark Portal', hint: 'Peace sign, hold 1s' },
  { id: 'beam', ico: '💥', name: 'Repulsor Beam', hint: 'Open palm, hold 1s' },
  { id: 'optic', ico: '👁️', name: 'Optic Blast', hint: 'Finger beside your eye, hold ½s' },
  { id: 'shield', ico: '🔯', name: 'Mystic Shield', hint: 'Three fingers up, hold 1s' },
];
let settings = JSON.parse(JSON.stringify(DEFAULTS));
const $ = (s) => document.querySelector(s);

function save() { chrome.storage.sync.set({ mm: settings }); }

function activeTab() {
  return new Promise((res) => chrome.tabs.query({ active: true, currentWindow: true }, (t) => res(t[0])));
}
async function send(msg) {
  const tab = await activeTab();
  if (!tab || !/^https:\/\/meet\.google\.com\//.test(tab.url || '')) return null;
  return new Promise((res) => chrome.tabs.sendMessage(tab.id, msg, (r) => { void chrome.runtime.lastError; res(r || null); }));
}

function render() {
  $('#master').checked = settings.master;
  $('#gestures').checked = settings.gestures;
  $('#showButton').checked = settings.showButton;
  $('#speed').value = settings.speed;
  $('#speedVal').textContent = Number(settings.speed).toFixed(1) + '×';
  const box = $('#powers');
  box.innerHTML = '';
  for (const p of POWERS) {
    const d = document.createElement('div');
    d.className = 'card';
    d.innerHTML = `<div class="ico">${p.ico}</div><div class="txt"><b>${p.name}</b><small>${p.hint}</small></div>
      <button class="try">Try</button>
      <label class="switch sm"><input type="checkbox" ${settings.enabled[p.id] ? 'checked' : ''}><span></span></label>`;
    d.querySelector('.try').onclick = () => send({ cmd: 'trigger', power: p.id });
    d.querySelector('input').onchange = (e) => { settings.enabled[p.id] = e.target.checked; save(); };
    box.appendChild(d);
  }
}

async function refreshStatus() {
  const el = $('#status');
  const tab = await activeTab();
  if (!tab || !/^https:\/\/meet\.google\.com\//.test(tab.url || '')) {
    el.className = 'status'; el.textContent = 'Open a Google Meet tab to use powers. Use the practice page to try them.'; return;
  }
  const s = await send({ cmd: 'get-state' });
  if (!s || s.noPage) { el.className = 'status warn'; el.textContent = 'Reload the Meet tab once so Hero Magic can attach.'; return; }
  if (!s.active) { el.className = 'status'; el.textContent = 'Waiting for your camera — join or preview a call.'; return; }
  if (s.loadError) { el.className = 'status warn'; el.textContent = 'AI models failed to load: ' + s.loadError; return; }
  if (!s.ready) { el.className = 'status'; el.textContent = 'Loading AI models…'; return; }
  el.className = 'status ok';
  el.textContent = `Active · ${s.fps} fps · background ${s.bgCoverage}%` + (s.handVisible ? ' · hand ✓' : '');
}

chrome.storage.sync.get('mm', (r) => {
  if (r && r.mm) settings = Object.assign({}, DEFAULTS, r.mm, { enabled: Object.assign({}, DEFAULTS.enabled, r.mm.enabled) });
  render(); refreshStatus(); setInterval(refreshStatus, 1000);
});
$('#master').onchange = (e) => { settings.master = e.target.checked; save(); };
$('#gestures').onchange = (e) => { settings.gestures = e.target.checked; save(); };
$('#showButton').onchange = (e) => { settings.showButton = e.target.checked; save(); };
$('#speed').oninput = (e) => { settings.speed = parseFloat(e.target.value); $('#speedVal').textContent = settings.speed.toFixed(1) + '×'; };
$('#speed').onchange = save;
$('#capture').onclick = async () => { await send({ cmd: 'capture-bg', seconds: 5 }); window.close(); };
$('#practice').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('practice/practice.html') }); };

$('#guide').onclick = (e) => { e.preventDefault(); chrome.tabs.create({ url: chrome.runtime.getURL('guide/guide.html') }); };
$('#guideBtn').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('guide/guide.html') });
