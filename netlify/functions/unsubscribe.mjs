// 営業メールの配信停止（ワンクリック）
//
// メール内リンク: https://siadt.jp/unsubscribe?e=<base64url(email)>&t=<署名>
//   GET  : 確認ページを表示し、JavaScript で自動的に POST（リンクを開くだけで停止完了）
//          ※ 企業のメールセキュリティ製品によるリンク先読み（GET）では停止しない
//   POST : 署名を検証して Netlify Blobs に記録。Gmail 等の RFC 8058 ワンクリック配信停止にも対応
//
// 署名 = HMAC-SHA256(UNSUB_SECRET, 小文字のメールアドレス) の16進先頭32文字
// 送信ツール（sia-Marketing repo: dem/unsub.py）と同じアルゴリズム。
// 必要な環境変数（Netlify → Site configuration → Environment variables）: UNSUB_SECRET
import { getStore } from "@netlify/blobs";

export const config = { path: "/unsubscribe" };

const enc = new TextEncoder();

export async function sign(secret, email) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(email.trim().toLowerCase())));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

function decodeEmail(e) {
  try {
    const b64 = e.replace(/-/g, "+").replace(/_/g, "/");
    return new TextDecoder().decode(Uint8Array.from(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0)))
      .trim().toLowerCase();
  } catch {
    return "";
  }
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function page(title, body, status = 200) {
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>${title}｜SIAデジタルテクノロジー株式会社</title>
<style>body{font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif;background:#f6f7f9;color:#222;margin:0;padding:48px 16px}
main{max-width:520px;margin:0 auto;background:#fff;border-radius:12px;padding:32px 28px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 16px}p{line-height:1.8;margin:0 0 12px}.addr{font-family:monospace;background:#f1f3f5;padding:2px 6px;border-radius:4px}
button{font-size:16px;padding:10px 28px;border-radius:8px;border:1px solid #333;background:#333;color:#fff;cursor:pointer}
footer{max-width:520px;margin:16px auto 0;font-size:12px;color:#777;text-align:center}a{color:#555}</style></head>
<body><main>${body}</main><footer>SIAデジタルテクノロジー株式会社 ｜ <a href="https://siadt.jp/">siadt.jp</a></footer></body></html>`;
  return new Response(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}

const invalid = () =>
  page("リンクが無効です", `<h1>リンクが無効です</h1><p>お手数ですが、受信したメールに「配信停止」とご返信ください。手動で配信を停止いたします。</p>`, 400);

export default async (req) => {
  const secret = Netlify.env.get("UNSUB_SECRET");
  if (!secret) return new Response("UNSUB_SECRET is not configured", { status: 500 });

  const url = new URL(req.url);
  const email = decodeEmail(url.searchParams.get("e") || "");
  const t = url.searchParams.get("t") || "";
  if (!email.includes("@") || !safeEqual(t, await sign(secret, email))) return invalid();

  if (req.method === "POST") {
    const store = getStore("unsubscribes");
    await store.setJSON(email, { email, at: new Date().toISOString() });
    // RFC 8058 のワンクリック（メールソフトからの POST）には本文不要
    if ((req.headers.get("content-type") || "").includes("form") && (await req.clone().text()).includes("List-Unsubscribe=One-Click")) {
      return new Response("unsubscribed", { status: 200 });
    }
    return page(
      "配信を停止しました",
      `<h1>配信停止が完了しました</h1><p><span class="addr">${esc(email)}</span> への今後のご案内メールを停止いたしました。</p><p>これまでお時間をいただき、ありがとうございました。</p>`,
    );
  }

  if (req.method !== "GET") return new Response("Method Not Allowed", { status: 405 });
  const action = esc(url.pathname + url.search);
  return page(
    "配信停止",
    `<h1>配信停止</h1><p><span class="addr">${esc(email)}</span> への今後のご案内メールを停止します。</p>
<form id="f" method="post" action="${action}"><p id="msg">処理中です…</p><noscript><button type="submit">配信を停止する</button></noscript></form>
<script>document.getElementById("f").submit();</script>`,
  );
};
