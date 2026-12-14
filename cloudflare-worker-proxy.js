// Cloudflare Worker：跨域代理（貼到 Workers 的 Edit code，取代原本內容後 Deploy）
const ALLOWED_HOSTS = ["cg.originmood.com", "cg-originmood-dc.github.io"];
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
};
export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const target = new URL(request.url).searchParams.get("url");
    if (!target) return new Response("missing ?url=", { status: 400, headers: CORS });
    let u;
    try { u = new URL(target); } catch { return new Response("bad url", { status: 400, headers: CORS }); }
    if (!ALLOWED_HOSTS.includes(u.hostname))
      return new Response("host not allowed: " + u.hostname, { status: 403, headers: CORS });
    const resp = await fetch(u.href, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9",
      },
      redirect: "follow",
    });
    const h = new Headers(CORS);
    h.set("Content-Type", resp.headers.get("Content-Type") || "text/html; charset=utf-8");
    return new Response(resp.body, { status: resp.status, headers: h });
  },
};
