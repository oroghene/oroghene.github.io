// Export each post's inline SVG diagram to posts/img/hld-<slug>.png (2x, light
// theme, white background) for the RSS feed and for pasting into Substack.
//
// Usage: node tools/export-diagrams.mjs   (from the repo root; needs Google Chrome)
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const slugs = readdirSync(join(root, "posts"))
  .filter((f) => f.endsWith(".html") && readFileSync(join(root, "posts", f), "utf8").includes('<figure class="hld">'))
  .map((f) => f.replace(/\.html$/, ""));

const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "hld-"))}`, "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.result.value;

await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 2, mobile: false });
for (const slug of slugs) {
  await send("Page.navigate", { url: "file://" + join(root, "posts", slug + ".html") });
  await sleep(1500);
  const box = await ev(`(async () => {
    const r = document.documentElement;
    r.setAttribute("data-theme", "light");
    r.style.setProperty("--bg", "#ffffff");
    document.body.style.background = "#ffffff";
    await document.fonts.ready;
    const svg = document.querySelector("figure.hld svg");
    svg.scrollIntoView({ block: "start" });
    const b = svg.getBoundingClientRect();
    return { x: b.left + scrollX - 12, y: b.top + scrollY - 12, w: b.width + 24, h: b.height + 24 };
  })()`);
  const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
    clip: { x: box.x, y: box.y, width: box.w, height: box.h, scale: 1 } });
  const out = join(root, "posts", "img", `hld-${slug}.png`);
  writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  console.log(`posts/img/hld-${slug}.png  ${Math.round(box.w * 2)}×${Math.round(box.h * 2)}`);
}
ws.close(); chrome.kill();
