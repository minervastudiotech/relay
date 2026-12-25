import { chromium } from "playwright-core";
const EV = "/workspace/relay/evidence";
const B = "https://relay-handoff.pages.dev";
const b = await chromium.launch({ executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: true });
const errors = [];
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  const resp = await p.goto(B + "/", { waitUntil: "networkidle" });
  console.log(w, "status", resp.status(), "h1:", await p.locator("h1").innerText());
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  console.log(w, "horizontal overflow:", overflow);
  await p.screenshot({ path: EV + "/landing-" + w + ".png" });
  await p.screenshot({ path: EV + "/landing-" + w + "-full.png", fullPage: true });
  if (w === 1440) {
    const email = "relay-qa-form-" + Date.now() + "@example.com";
    await p.fill("#email", email);
    await p.click("#waitlistForm button");
    await p.waitForTimeout(2500);
    console.log("form message:", await p.locator("#formMsg").innerText(), "| email:", email);
    await p.screenshot({ path: EV + "/landing-1440-form-submitted.png" });
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".hero a[download]")]);
    const path = await dl.path();
    console.log("download:", dl.suggestedFilename(), path);
  }
  await p.close();
}
console.log("errors:", errors.length ? errors.join(" | ") : "none");
await b.close();
