// Screenshot helper: navigates headed Chrome (under Xvfb, CDP on 127.0.0.1:9222) to a URL and
// captures it. Usage: node tools/shoot.mjs <url> <out.png|out.jpg> [width] [height] [quality]
import { writeFileSync } from 'node:fs';

const [url, out, wArg, hArg, qArg] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node tools/shoot.mjs <url> <out> [width] [height] [quality]');
  process.exit(2);
}
const width = Number(wArg ?? 1440);
const height = Number(hArg ?? 900);
const quality = Number(qArg ?? 90);
const isJpeg = out.toLowerCase().endsWith('.jpg') || out.toLowerCase().endsWith('.jpeg');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// New tab via the HTTP endpoint (PUT on modern Chrome).
const res = await fetch('http://127.0.0.1:9222/json/new?about:blank', { method: 'PUT' });
if (!res.ok) throw new Error(`CDP /json/new failed: ${res.status}`);
const target = await res.json();

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
let id = 0;
const pending = new Map();
const events = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method) {
    events.push(msg);
  }
};
function send(method, params = {}) {
  const mid = ++id;
  return new Promise((resolve, reject) => {
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
}

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
await sleep(2500);
const shot = await send('Page.captureScreenshot', {
  format: isJpeg ? 'jpeg' : 'png',
  ...(isJpeg ? { quality } : {}),
  captureBeyondViewport: false,
});
writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log(`wrote ${out} (${width}x${height}${isJpeg ? `, jpeg q${quality}` : ', png'})`);
ws.close();
process.exit(0);
