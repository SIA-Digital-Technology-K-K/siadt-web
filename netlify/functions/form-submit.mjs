/**
 * 公開フォームの受け口。人機認証を通してから Netlify Forms へ転送する。
 * 直接 /__forms.html へ POST されても captcha 未検証なら拒否する。
 */
import captchaHandler from "./captcha.mjs";

const ALLOWED = new Set(["contact", "contact-zh", "enterprise-order", "choba-guide"]);

export default async (req) => {
  if (req.method !== "POST") return new Response("Method Not Allowed", { status: 405 });

  const raw = await req.text();
  const params = new URLSearchParams(raw);
  const formName = params.get("form-name") || "";
  if (!ALLOWED.has(formName)) {
    return new Response(JSON.stringify({ ok: false, error: "unknown_form" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }
  if (String(params.get("bot-field") || "").trim()) {
    return new Response(JSON.stringify({ ok: false, error: "spam" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  }

  const verifyReq = new Request(new URL("/captcha", req.url), {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      cookie: req.headers.get("cookie") || "",
    },
    body: new URLSearchParams({ answer: params.get("captcha") || "" }).toString(),
  });
  const verified = await captchaHandler(verifyReq);
  if (!verified.ok) {
    return new Response(JSON.stringify({ ok: false, error: "captcha" }), {
      status: 400,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }

  params.delete("captcha");
  const origin = new URL(req.url).origin;
  const forward = await fetch(`${origin}/__forms.html`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  const headers = {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  };
  const setCookie = verified.headers.get("set-cookie");
  if (setCookie) headers["set-cookie"] = setCookie;

  if (!forward.ok) {
    return new Response(JSON.stringify({ ok: false, error: "forward" }), { status: 502, headers });
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
};
