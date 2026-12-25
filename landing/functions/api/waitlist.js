// POST /api/waitlist — stores early-access emails in D1.
// Basic validation, honeypot, per-IP rate limit (5 per hour). No secrets used.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LIMIT = 5;
const WINDOW_MS = 60 * 60 * 1000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

async function sha256(s) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

async function ensureSchema(db) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS waitlist (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL DEFAULT (datetime('now')))"),
    db.prepare("CREATE TABLE IF NOT EXISTS rate_limits (ip_hash TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL)")
  ]);
}

export async function onRequestPost({ request, env }) {
  if (!env.DB) return json({ ok: false, error: "Waitlist is not configured." }, 503);

  let body;
  try {
    const ct = request.headers.get("content-type") || "";
    if (ct.includes("application/json")) body = await request.json();
    else {
      const fd = await request.formData();
      body = { email: fd.get("email"), website: fd.get("website") };
    }
  } catch (_) {
    return json({ ok: false, error: "Invalid request." }, 400);
  }

  // Honeypot: bots fill the hidden field. Pretend success, store nothing.
  if (body && typeof body.website === "string" && body.website.trim() !== "") return json({ ok: true });

  const email = String((body && body.email) || "").trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return json({ ok: false, error: "Please enter a valid email." }, 400);

  await ensureSchema(env.DB);

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const ipHash = await sha256("relay-waitlist:" + ip);
  const now = Date.now();
  const row = await env.DB.prepare("SELECT window_start, count FROM rate_limits WHERE ip_hash = ?").bind(ipHash).first();
  if (row && now - row.window_start < WINDOW_MS) {
    if (row.count >= LIMIT) return json({ ok: false, error: "Too many attempts. Please try again later." }, 429);
    await env.DB.prepare("UPDATE rate_limits SET count = count + 1 WHERE ip_hash = ?").bind(ipHash).run();
  } else {
    await env.DB.prepare("INSERT INTO rate_limits (ip_hash, window_start, count) VALUES (?, ?, 1) ON CONFLICT(ip_hash) DO UPDATE SET window_start = excluded.window_start, count = 1").bind(ipHash, now).run();
  }

  // Duplicate sign-ups are treated as success without revealing anything.
  await env.DB.prepare("INSERT OR IGNORE INTO waitlist (email) VALUES (?)").bind(email).run();
  return json({ ok: true });
}

export async function onRequest({ request }) {
  if (request.method === "POST") return; // handled above
  return json({ ok: false, error: "Method not allowed." }, 405);
}
