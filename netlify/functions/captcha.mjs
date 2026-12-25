/**
 * フォーム用人機認証
 * GET  : SVG 画像を返し、答えを HMAC 署名した HttpOnly Cookie に保存
 * POST : { answer } を Cookie と照合
 */
const COOKIE = "siadt_captcha";
const TTL_MS = 8 * 60 * 1000;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const enc = new TextEncoder();

function secret() {
  return Netlify.env.get("CAPTCHA_SECRET") || Netlify.env.get("UNSUB_SECRET") || "siadt-captcha-fallback";
}

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromB64url(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function hmac(message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function signPayload(payload) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = b64url(await hmac(body));
  return `${body}.${sig}`;
}

async function readCookie(req) {
  const raw = req.headers.get("cookie") || "";
  const part = raw.split(";").map((s) => s.trim()).find((s) => s.startsWith(`${COOKIE}=`));
  if (!part) return null;
  const token = decodeURIComponent(part.slice(COOKIE.length + 1));
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = b64url(await hmac(body));
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!payload?.a || !payload?.e || Date.now() > payload.e) return null;
    return payload;
  } catch {
    return null;
  }
}

function cookieHeader(value, maxAge) {
  const secure = "Secure; ";
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; ${secure}SameSite=Lax; Max-Age=${maxAge}`;
}

function randomCode(len = 5) {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return Array.from(buf, (n) => ALPHABET[n % ALPHABET.length]).join("");
}

function svgCaptcha(code) {
  const w = 180;
  const h = 56;
  let noise = "";
  for (let i = 0; i < 7; i++) {
    const x1 = Math.random() * w;
    const y1 = Math.random() * h;
    const x2 = Math.random() * w;
    const y2 = Math.random() * h;
    noise += `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="#9aa8bc" stroke-width="1"/>`;
  }
  const chars = [...code]
    .map((ch, i) => {
      const x = 18 + i * 32;
      const y = 36 + ((i % 2) * 4 - 2);
      const rot = (i % 2 ? 8 : -7) + (i % 3);
      return `<text x="${x}" y="${y}" transform="rotate(${rot} ${x} ${y})" font-family="ui-monospace, Menlo, monospace" font-size="26" font-weight="700" fill="#1c2b4a">${ch}</text>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="100%" height="100%" fill="#eef3f8"/>${noise}${chars}</svg>`;
}

export default async (req) => {
  if (req.method === "GET") {
    const code = randomCode();
    const token = await signPayload({ a: code, e: Date.now() + TTL_MS });
    return new Response(svgCaptcha(code), {
      status: 200,
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": "no-store",
        "set-cookie": cookieHeader(token, Math.floor(TTL_MS / 1000)),
      },
    });
  }

  if (req.method === "POST") {
    let answer = "";
    const ctype = req.headers.get("content-type") || "";
    try {
      if (ctype.includes("application/json")) {
        const json = await req.json();
        answer = String(json.answer ?? "");
      } else {
        const text = await req.text();
        answer = new URLSearchParams(text).get("answer") || new URLSearchParams(text).get("captcha") || "";
      }
    } catch {
      answer = "";
    }
    const payload = await readCookie(req);
    const ok = Boolean(payload && answer.trim().toUpperCase() === String(payload.a).toUpperCase());
    return new Response(JSON.stringify({ ok }), {
      status: ok ? 200 : 400,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        ...(ok ? { "set-cookie": cookieHeader("", 0) } : {}),
      },
    });
  }

  return new Response("Method Not Allowed", { status: 405 });
};
