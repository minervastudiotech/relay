import { chromium } from "playwright-core";
import fs from "node:fs";
const EV = "/workspace/relay/evidence/neutral";
const B = "https://relay-handoff.pages.dev";
const b = await chromium.launch({ executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: true });
const out = {};
function lum([r, g, b]) { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); }
function parse(s) { const m = s.match(/rgba?\(([^)]+)\)/); return m ? m[1].split(",").map(Number) : null; }
function ratio(a, b) { const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x); return (l1 + 0.05) / (l2 + 0.05); }

for (const [w, h] of [[1440, 900], [390, 844]]) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const resp = await p.goto(B + "/", { waitUntil: "networkidle" });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: EV + "/landing-" + w + ".png" });
  await p.screenshot({ path: EV + "/landing-" + w + "-full.png", fullPage: true });
  const overlap = await p.evaluate(() => {
    const a = document.querySelector(".shot-popup").getBoundingClientRect();
    const b = document.querySelector(".shot-target").getBoundingClientRect();
    const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return { intersects: ix > 0 && iy > 0, popup: [a.left, a.top, a.right, a.bottom].map(Math.round), brief: [b.left, b.top, b.right, b.bottom].map(Math.round) };
  });
  const overflow = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  const fonts = await p.evaluate(() => ({ h1: getComputedStyle(document.querySelector("h1")).fontFamily, body: getComputedStyle(document.body).fontFamily, newsreader: document.fonts.check('40px "Newsreader"'), franklin: document.fonts.check('16px "Libre Franklin"') }));

  // contrast of visible text elements
  const contrast = await p.evaluate(() => {
    const res = [];
    const bgOf = (el) => { let e = el; while (e) { const c = getComputedStyle(e).backgroundColor; if (c && !/rgba\(0, 0, 0, 0\)|transparent/.test(c)) return c; e = e.parentElement; } return "rgb(255,255,255)"; };
    for (const el of document.querySelectorAll("h1,h2,h3,p,a,button,label,li,figcaption,span,input")) {
      if (!el.innerText?.trim() && el.tagName !== "INPUT") continue;
      const r = el.getBoundingClientRect(); if (r.width === 0 || r.height === 0) continue;
      if (el.closest(".hp")) continue;
      const cs = getComputedStyle(el);
      res.push({ tag: el.tagName, cls: el.className, text: (el.innerText || "").trim().slice(0, 30), color: cs.color, bg: bgOf(el), size: parseFloat(cs.fontSize), weight: cs.fontWeight });
    }
    return res;
  });
  const checked = contrast.map((c) => { const fg = parse(c.color), bg = parse(c.bg); const cr = ratio(fg, bg); const large = c.size >= 24 || (c.size >= 18.66 && Number(c.weight) >= 700); return { ...c, ratio: Math.round(cr * 100) / 100, need: large ? 3 : 4.5, pass: cr >= (large ? 3 : 4.5) }; });

  // keyboard focus visibility
  const focus = [];
  await p.keyboard.press("Tab");
  for (let i = 0; i < 12; i++) {
    const f = await p.evaluate(() => { const el = document.activeElement; if (!el || el === document.body) return null; const cs = getComputedStyle(el); return { el: el.tagName + (el.id ? "#" + el.id : "") + (el.className ? "." + String(el.className).split(" ")[0] : ""), text: (el.innerText || el.value || "").trim().slice(0, 24), outline: cs.outlineStyle + " " + cs.outlineWidth + " " + cs.outlineColor, visible: el.matches(":focus-visible") }; });
    if (!f) break;
    if (focus.length && focus[focus.length - 1].el === f.el && focus[focus.length - 1].text === f.text) break;
    focus.push(f);
    await p.keyboard.press("Tab");
  }
  if (w === 1440) await p.screenshot({ path: EV + "/focus-1440.png" }).catch(() => {});
  out[w] = { overlap, status: resp.status(), overflow: overflow.sw > overflow.iw, scrollWidth: overflow.sw, fonts, contrastFails: checked.filter((c) => !c.pass), contrastMin: Math.min(...checked.map((c) => c.ratio)), contrastSamples: checked.length, focus, errors };

  if (w === 1440) {
    const email = "relay-neutral-form-" + Date.now() + "@example.com";
    await p.fill("#email", email);
    await p.click("#waitlistForm button");
    await p.waitForTimeout(2500);
    out.form = { email, message: await p.locator("#formMsg").innerText() };
    await p.screenshot({ path: EV + "/landing-1440-form-submitted.png" });
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".hero .btn")]);
    out.download = { name: dl.suggestedFilename(), failure: await dl.failure() };
  }
  // install page
  const ip = await ctx.newPage();
  const ir = await ip.goto(B + "/install", { waitUntil: "networkidle" });
  out["install" + w] = { status: ir.status(), h1: await ip.locator("h1").innerText(), overflow: await ip.evaluate(() => document.documentElement.scrollWidth > window.innerWidth) };
  await ip.screenshot({ path: EV + "/install-" + w + ".png", fullPage: true });
  await ctx.close();
}
// reduced motion
const rc = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
const rp = await rc.newPage();
await rp.goto(B + "/", { waitUntil: "networkidle" });
out.reducedMotion = await rp.evaluate(() => ({ matches: matchMedia("(prefers-reduced-motion: reduce)").matches, scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior, animations: document.getAnimations().length }));
await rc.close();
const nc = await b.newContext({ viewport: { width: 1440, height: 900 } });
const np = await nc.newPage();
await np.goto(B + "/", { waitUntil: "networkidle" });
out.normalMotion = await np.evaluate(() => ({ scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior, animations: document.getAnimations().length }));
await nc.close();
await b.close();
fs.writeFileSync(EV + "/checks.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
