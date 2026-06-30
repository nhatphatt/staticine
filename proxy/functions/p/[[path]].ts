// staticine — edge video proxy (Cloudflare Pages Function)
//
// VI: Bản Pages Functions của proxy/worker.ts — deploy KÈM site Astro trên Cloudflare Pages.
//     Route /p/* tự nhận file này ([[path]] = catch-all). Logic giống worker.ts.
// EN: Pages Functions variant of proxy/worker.ts — ships alongside the Astro site on Pages.
//     /p/* routes here automatically ([[path]] catch-all).
//
// Test: curl -I -H 'Range: bytes=0-1023' https://yoursite.pages.dev/p/gd:FILEID  -> 206

interface Env {
  GD_API_KEY?: string;
  SRC_ALLOWLIST?: string;
  ALLOW_ORIGIN?: string;
}

const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "transfer-encoding", "te", "trailer",
  "proxy-authorization", "proxy-authenticate", "upgrade", "server",
]);

const cors = (env: Env): Record<string, string> => ({
  "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Range, If-Range, Content-Type",
  "Access-Control-Expose-Headers":
    "Accept-Ranges, Content-Range, Content-Length, Content-Type, ETag",
  "Access-Control-Max-Age": "86400",
});

const bad = (msg: string, env: Env, status = 400) =>
  new Response(msg + "\n", { status, headers: cors(env) });

function isPrivateHost(host: string): boolean {
  if (host === "localhost" || host.endsWith(".local")) return true;
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
    (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function resolveUpstream(host: string, ref: string, env: Env): string {
  if (host === "gd") {
    return env.GD_API_KEY
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(ref)}?alt=media&key=${env.GD_API_KEY}`
      : `https://drive.google.com/uc?export=download&id=${encodeURIComponent(ref)}`;
  }
  if (host === "src") {
    const u = new URL(decodeURIComponent(ref));
    if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
    if (isPrivateHost(u.hostname)) throw new Error("private");
    const allow = (env.SRC_ALLOWLIST || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (allow.length && !allow.includes(u.hostname)) throw new Error("not-allowed");
    return u.toString();
  }
  throw new Error("unsupported-host");
}

const cfCache = (init: RequestInit): RequestInit =>
  ({ ...init, cf: { cacheEverything: true, cacheTtl: 31536000 } as RequestInitCfProperties });

async function fetchDriveWithConfirm(urlStr: string, headers: Headers): Promise<Response> {
  let res = await fetch(urlStr, cfCache({ headers, redirect: "follow" }));
  if (!(res.headers.get("content-type") || "").includes("text/html")) return res;
  const html = await res.text();
  const tok = html.match(/confirm=([0-9A-Za-z_-]+)/)?.[1];
  const uuid = html.match(/uuid=([0-9A-Za-z_-]+)/)?.[1];
  if (!tok) return new Response("drive-confirm-failed\n", { status: 502 });
  const u = new URL(urlStr);
  u.searchParams.set("confirm", tok);
  if (uuid) u.searchParams.set("uuid", uuid);
  return fetch(u.toString(), cfCache({ headers, redirect: "follow" }));
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);

  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors(env) });
  if (request.method !== "GET" && request.method !== "HEAD")
    return bad("method-not-allowed", env, 405);

  const m = url.pathname.match(/^\/p\/([^:]+):(.+)$/s);
  if (!m) return bad("bad-path (want /p/<host>:<ref>)", env);
  const [, host, ref] = m;

  if (host === "r2" || host === "b2")
    return bad(`host '${host}' phải phát thẳng custom domain, không qua proxy`, env);
  if (!ref) return bad("empty-ref", env);

  let upstream: string;
  try { upstream = resolveUpstream(host, ref, env); }
  catch (e) { return bad("reject: " + (e as Error).message, env, 403); }

  const fwd = new Headers();
  for (const h of ["range", "if-range", "if-none-match", "if-modified-since"]) {
    const v = request.headers.get(h);
    if (v) fwd.set(h, v);
  }

  let res: Response;
  try {
    res = host === "gd"
      ? await fetchDriveWithConfirm(upstream, fwd)
      : await fetch(upstream, cfCache({ headers: fwd, redirect: "follow" }));
  } catch { return bad("upstream-fetch-failed", env, 502); }

  const out = new Headers();
  res.headers.forEach((v, k) => { if (!HOP_BY_HOP.has(k.toLowerCase())) out.set(k, v); });
  for (const [k, v] of Object.entries(cors(env))) out.set(k, v);
  if (!out.has("accept-ranges")) out.set("Accept-Ranges", "bytes");
  out.set("Cache-Control", "public, max-age=31536000, immutable");
  out.delete("set-cookie");

  return new Response(request.method === "HEAD" ? null : res.body,
    { status: res.status, statusText: res.statusText, headers: out });
};
