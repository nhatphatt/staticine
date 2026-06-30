// staticine — edge video proxy (Cloudflare Worker)
//
// VI: Proxy CHỈ cho byte nặng ở host cần CORS/Range (gd: Google Drive, src: URL ngoài).
//     r2/b2 phát THẲNG qua custom domain — KHÔNG đi qua đây. Data /v1/*.json đọc thẳng R2.
// EN: Proxies ONLY heavy bytes on hosts that need CORS/Range (gd, src).
//     r2/b2 are served directly via custom domain; /v1/*.json is read straight from R2.
//
// Hợp đồng: GET|HEAD|OPTIONS /p/<host>:<ref>
//   /p/gd:1A2b3C...                          -> Google Drive fileId
//   /p/src:https%3A%2F%2Fhost%2Fmovie.mp4    -> URL ngoài (percent-encoded)
//
// Deploy: wrangler deploy  (xem wrangler.toml). Route: px.example/*
// Test:   curl -I -H 'Range: bytes=0-1023' https://px.example/p/gd:FILEID  -> 206

export interface Env {
  GD_API_KEY?: string;     // (tuỳ chọn) Google API key -> resolver googleapis ổn định Range
  SRC_ALLOWLIST?: string;  // (tuỳ chọn) CSV host cho phép với src: (chống open-proxy/SSRF)
  ALLOW_ORIGIN?: string;   // (tuỳ chọn) origin frontend; mặc định "*"
}

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "transfer-encoding", "te", "trailer",
  "proxy-authorization", "proxy-authenticate", "upgrade", "server",
]);

function corsHeaders(env: Env): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range, If-Range, Content-Type",
    "Access-Control-Expose-Headers":
      "Accept-Ranges, Content-Range, Content-Length, Content-Type, ETag",
    "Access-Control-Max-Age": "86400",
  };
}

const bad = (msg: string, env: Env, status = 400) =>
  new Response(msg + "\n", { status, headers: corsHeaders(env) });

// ── SSRF guard: chặn IP nội bộ cho src: ──────────────────────────────────────
function isPrivateHost(host: string): boolean {
  if (host === "localhost" || host.endsWith(".local")) return true;
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return (
    a === 10 || a === 127 || a === 0 ||
    (a === 169 && b === 254) ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31)
  );
}

// ── Resolve token -> upstream Request URL ────────────────────────────────────
function resolveUpstream(host: string, ref: string, env: Env): string {
  if (host === "gd") {
    return env.GD_API_KEY
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ref)}?alt=media&key=${env.GD_API_KEY}`
      : `https://drive.google.com/uc?export=download&id=${encodeURIComponent(ref)}`;
  }
  if (host === "src") {
    const url = decodeURIComponent(ref);
    const u = new URL(url); // ném nếu sai -> caller bắt
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
    if (isPrivateHost(u.hostname)) throw new Error("private");
    const allow = (env.SRC_ALLOWLIST || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (allow.length && !allow.includes(u.hostname)) throw new Error("not-allowed");
    return u.toString();
  }
  throw new Error("unsupported-host");
}

// Google Drive chèn trang "confirm download" cho file lớn -> bóc token & request lại.
async function fetchDriveWithConfirm(url: string, reqHeaders: Headers): Promise<Response> {
  const init: RequestInit = { headers: reqHeaders, redirect: "follow" };
  let res = await fetch(url, withCfCache(init));
  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/html")) return res; // đã là byte phim
  // Là HTML confirm -> tìm token rồi gọi lại
  const html = await res.text();
  const tok = html.match(/confirm=([0-9A-Za-z_-]+)/)?.[1];
  const uuid = html.match(/uuid=([0-9A-Za-z_-]+)/)?.[1];
  if (!tok) return new Response("drive-confirm-failed\n", { status: 502 });
  const u = new URL(url);
  u.searchParams.set("confirm", tok);
  if (uuid) u.searchParams.set("uuid", uuid);
  res = await fetch(u.toString(), withCfCache(init));
  return res;
}

// Bật Cloudflare edge cache cứng cho byte immutable.
function withCfCache(init: RequestInit): RequestInit {
  return {
    ...init,
    cf: { cacheEverything: true, cacheTtl: 31536000 } as RequestInitCfProperties,
  };
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: corsHeaders(env) });
    if (req.method !== "GET" && req.method !== "HEAD")
      return bad("method-not-allowed", env, 405);

    // /p/<host>:<ref>  — ref có thể chứa ':' và '/', nên chỉ tách host ở dấu ':' đầu.
    const m = url.pathname.match(/^\/p\/([^:]+):(.+)$/s);
    if (!m) return bad("bad-path (want /p/<host>:<ref>)", env);
    const host = m[1];
    const ref = m[2];

    if (host === "r2" || host === "b2")
      return bad(`host '${host}' phải phát thẳng custom domain, không qua proxy`, env);
    if (!ref) return bad("empty-ref", env);

    let upstream: string;
    try {
      upstream = resolveUpstream(host, ref, env);
    } catch (e) {
      return bad("reject: " + (e as Error).message, env, 403);
    }

    // Forward các header điều kiện/range tới upstream.
    const fwd = new Headers();
    for (const h of ["range", "if-range", "if-none-match", "if-modified-since"]) {
      const v = req.headers.get(h);
      if (v) fwd.set(h, v);
    }

    let res: Response;
    try {
      res = host === "gd"
        ? await fetchDriveWithConfirm(upstream, fwd)
        : await fetch(upstream, withCfCache({ headers: fwd, redirect: "follow" }));
    } catch {
      return bad("upstream-fetch-failed", env, 502);
    }

    // Dựng response: giữ status (206/200/304), strip hop-by-hop, gắn CORS + cache.
    const out = new Headers();
    res.headers.forEach((v, k) => {
      if (!HOP_BY_HOP.has(k.toLowerCase())) out.set(k, v);
    });
    for (const [k, v] of Object.entries(corsHeaders(env))) out.set(k, v);
    if (!out.has("accept-ranges")) out.set("Accept-Ranges", "bytes");
    out.set("Cache-Control", "public, max-age=31536000, immutable");
    out.delete("set-cookie");

    const body = req.method === "HEAD" ? null : res.body;
    return new Response(body, { status: res.status, statusText: res.statusText, headers: out });
  },
};
