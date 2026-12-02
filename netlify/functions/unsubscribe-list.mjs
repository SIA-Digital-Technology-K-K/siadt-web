// 配信停止リストの取得（送信ツール専用）
// GET https://siadt.jp/api/unsubscribe-list  ヘッダー Authorization: Bearer <UNSUB_SECRET>
import { getStore } from "@netlify/blobs";

export const config = { path: "/api/unsubscribe-list" };

export default async (req) => {
  const secret = Netlify.env.get("UNSUB_SECRET");
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const store = getStore("unsubscribes");
  const { blobs } = await store.list();
  const items = await Promise.all(blobs.map(async ({ key }) => (await store.get(key, { type: "json" })) || { email: key }));
  return Response.json({ count: items.length, items }, { headers: { "cache-control": "no-store" } });
};
