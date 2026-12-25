import { chromium } from "playwright-core";
import https from "node:https";
import fs from "node:fs";
const srv = https.createServer({ key: fs.readFileSync("tests/tls/key.pem"), cert: fs.readFileSync("tests/tls/cert.pem") }, (req, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end("<html><body>MOCK TLS " + req.headers.host + "</body></html>"); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const port = srv.address().port;
const ctx = await chromium.launchPersistentContext("/tmp/relay-tls-" + Date.now(), { executablePath: "/workspace/relay/.cft/chrome-linux64/chrome", headless: false, args: [`--host-resolver-rules=MAP claude.ai 127.0.0.1:${port}, MAP chatgpt.com 127.0.0.1:${port}`, "--ignore-certificate-errors-spki-list=oWAY8IVwbBtLZJH70BHxSGaNIO8iFD1w1ioacBGs8ic="] });
const p = await ctx.newPage();
try { await p.goto("https://claude.ai/new"); console.log(await p.evaluate(() => document.body.innerText)); } catch (e) { console.log("err", e.message.split("\n")[0]); }
await ctx.close(); srv.close();
