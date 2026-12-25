import { chromium } from "playwright-core";
const EXT = "/workspace/relay/extension";
const ctx = await chromium.launchPersistentContext("/tmp/relay-real2-" + Date.now(), {
  executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false,
  args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, "--no-first-run"], viewport: { width: 1280, height: 900 }
});
for (const url of ["https://chatgpt.com/", "https://gemini.google.com/app", "https://grok.com/"]) {
  const p = await ctx.newPage();
  await p.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await p.waitForTimeout(7000);
  const info = await p.evaluate(() => {
    const els = Array.from(document.querySelectorAll('textarea, [contenteditable="true"], [contenteditable="plaintext-only"]'));
    return els.map((el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { tag: el.tagName, id: el.id, ce: el.getAttribute("contenteditable"), role: el.getAttribute("role"), aria: el.getAttribute("aria-label"), ph: el.getAttribute("placeholder") || el.getAttribute("data-placeholder"), cls: String(el.className).slice(0, 70), w: Math.round(r.width), h: Math.round(r.height), vis: s.visibility, disp: s.display, hidden: el.hidden, parent: el.parentElement && el.parentElement.tagName }; });
  });
  console.log(url, JSON.stringify(info, null, 1));
  await p.close();
}
await ctx.close();
