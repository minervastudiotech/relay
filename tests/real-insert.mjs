import { chromium } from "playwright-core";
import fs from "node:fs";
const EXT = "/workspace/relay/extension";
const ctx = await chromium.launchPersistentContext("/tmp/relay-real3-" + Date.now(), {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"], viewport: { width: 1280, height: 900 }
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent("serviceworker");
const out = {};
for (const [id, url] of [["chatgpt", "https://chatgpt.com/"], ["gemini", "https://gemini.google.com/app"], ["grok", "https://grok.com/"]]) {
  const p = await ctx.newPage();
  await p.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await p.waitForTimeout(7000);
  const res = await sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((t) => (t.url || t.pendingUrl || "").startsWith(u));
    if (!t) return { error: "tab not found", tabs: tabs.map((t) => t.url) };
    const ping = await chrome.tabs.sendMessage(t.id, { type: "RELAY_PING" }).catch((e) => ({ error: String(e) }));
    const ins = await chrome.tabs.sendMessage(t.id, { type: "RELAY_INSERT", text: "Relay insert test line 1\nline 2 (not sent)" }).catch((e) => ({ error: String(e) }));
    return { ping, ins };
  }, url);
  await p.waitForTimeout(800);
  res.after = await p.evaluate(() => Array.from(document.querySelectorAll('textarea, [contenteditable="true"]')).map((el) => ({ tag: el.tagName, id: el.id, text: (el.value ?? el.innerText).slice(0, 80) })));
  out[id] = res;
  await p.screenshot({ path: "/workspace/relay/evidence/real-logged-out-" + id + "-insert.png" });
  await p.close();
}
fs.writeFileSync("/workspace/relay/evidence/real-sites-logged-out-insert.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
await ctx.close();
