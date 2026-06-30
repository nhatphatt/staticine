// Xử lý 1 title theo THỨ TỰ GHI AN TOÀN (immutable TRƯỚC, pointer SAU).
// Idempotent: part đã có -> skip; blob content-addressed -> upload lại = no-op.
import { join } from "node:path";
import { $ } from "bun";
import {
  paths,
  blobToken,
  type TitleMeta,
  type TitleHead,
  type EpisodeRef,
  type PartIndex,
  type CatalogEntry,
  type SubtitleTrack,
  type BlobToken,
} from "../../../contract/contract.ts";
import type { Config } from "../config.ts";
import type { R2 } from "../r2.ts";
import type { SourceTitle, SourceEpisode } from "../sources/types.ts";
import { hashFile } from "../hash.ts";
import { probe, toMp4, toHls } from "../transcode.ts";
import { toVtt } from "../subtitles.ts";
import { log } from "../log.ts";

export interface TitleResult {
  changed: boolean;
  entry: CatalogEntry;
}

const nowS = () => Math.floor(Date.now() / 1000);

/** Tải URL về file local (nếu cần transcode). */
async function fetchTo(url: string, dest: string): Promise<string> {
  if (!url.startsWith("http")) return url; // đã là path local
  log.step(`download ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${res.status}: ${url}`);
  await Bun.write(dest, res);
  return dest;
}

/** Đọc các EpisodeRef đã publish (từ head.chunks) -> để diff & merge. */
async function readExisting(r2: R2, id: string): Promise<{ head: TitleHead | null; refs: EpisodeRef[] }> {
  const head = await r2.getJSON<TitleHead>(paths.titleHead(id));
  if (!head) return { head: null, refs: [] };
  const refs: EpisodeRef[] = [];
  for (const chunk of head.chunks) {
    const part = await r2.getJSON<EpisodeRef[]>(paths.partsChunk(id, chunk));
    if (part) refs.push(...part);
  }
  return { head, refs };
}

/** Upload phụ đề -> SubtitleTrack[]. */
async function processSubs(
  ep: SourceEpisode,
  r2: R2,
  cfg: Config,
  workDir: string,
  blobPrefix: string,
): Promise<SubtitleTrack[]> {
  const subs: SubtitleTrack[] = [];
  for (const s of ep.subs ?? []) {
    const inPath = await fetchTo(s.url, join(workDir, `sub-${s.lang}${s.format === "srt" ? ".srt" : ".vtt"}`));
    const vtt = join(workDir, `${s.lang}.vtt`);
    await toVtt(inPath, vtt);
    const key = `${blobPrefix}/${s.lang}.vtt`;
    await r2.putBlobFromFile(key, vtt, "text/vtt");
    subs.push({ lang: s.lang, label: s.label, blob: blobToken("r2", key), format: "vtt", default: s.default });
  }
  return subs;
}

/** Transcode + upload video -> PartIndex (chưa ghi). */
async function buildPartIndex(
  ep: SourceEpisode,
  partId: string,
  titleId: string,
  r2: R2,
  cfg: Config,
  workDir: string,
): Promise<PartIndex> {
  const blobPrefix = `blob/${titleId}/${partId.replace(/[^\w.-]/g, "_")}`;
  const subs = await processSubs(ep, r2, cfg, workDir, blobPrefix);

  // Đã host sẵn -> skip transcode.
  if (ep.video.type === "blob") {
    return {
      partId, titleId, kind: "video-mp4",
      blob: ep.video.token, dur: ep.video.dur ?? 0, w: ep.video.w ?? 0, h: ep.video.h ?? 0,
      subs: subs.length ? subs : undefined,
    };
  }

  const src = ep.video.type === "url" ? ep.video.url : ep.video.path;
  const input = await fetchTo(src, join(workDir, "in.src"));
  const info = await probe(input);

  if (cfg.hls) {
    const outDir = join(workDir, "hls");
    const ladder = await toHls(input, outDir, info.h);
    // Upload toàn bộ file HLS (master + index/segment mỗi rendition).
    const files = (await $`find ${outDir} -type f`.text()).trim().split("\n").filter(Boolean);
    for (const f of files) {
      const rel = f.slice(outDir.length + 1).replace(/\\/g, "/");
      const type = f.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t";
      await r2.putBlobFromFile(`${blobPrefix}/${rel}`, f, type);
    }
    return {
      partId, titleId, kind: "video-hls",
      playlist: blobToken("r2", `${blobPrefix}/master.m3u8`),
      dur: info.dur,
      variants: ladder.map((v) => ({ h: v.h, bw: v.bw })),
      subs: subs.length ? subs : undefined,
    };
  }

  // MP4 progressive
  const out = join(workDir, "out.mp4");
  await toMp4(input, out);
  const h = await hashFile(out);
  const key = `${blobPrefix}-${h}.mp4`;
  await r2.putBlobFromFile(key, out, "video/mp4");
  return {
    partId, titleId, kind: "video-mp4",
    blob: blobToken("r2", key), dur: info.dur, w: info.w, h: info.h,
    subs: subs.length ? subs : undefined,
  };
}

/** Sắp tập newest-first (date desc, fallback số tập desc). */
function sortRefs(refs: EpisodeRef[]): EpisodeRef[] {
  return [...refs].sort((a, b) => b.date - a.date || (parseFloat(b.no) || 0) - (parseFloat(a.no) || 0));
}

export async function ingestTitle(title: SourceTitle, r2: R2, cfg: Config): Promise<TitleResult> {
  const id = title.id;
  const { head, refs: existingRefs } = await readExisting(r2, id);
  const existing = new Set(existingRefs.map((r) => r.partId));
  const workRoot = join(cfg.workDir, id);

  const newRefs: EpisodeRef[] = [];
  for (const ep of title.episodes) {
    const partId = `${id}:${ep.no}`;
    if (existing.has(partId) || (await r2.exists(paths.part(partId)))) continue; // idempotent
    log.step(`title ${id} · tập ${ep.no} (${partId})`);
    const workDir = join(workRoot, ep.no.replace(/[^\w.-]/g, "_"));
    await $`mkdir -p ${workDir}`;

    const part = await buildPartIndex(ep, partId, id, r2, cfg, workDir);
    await r2.putJSON(paths.part(partId), part); // (immutable) — step 2

    newRefs.push({
      partId, no: ep.no, label: ep.label ?? null, date: ep.date ?? nowS(),
      runtime: title.meta.runtime ?? null,
    });
    await $`rm -rf ${workDir}`.nothrow();
  }

  const allRefs = sortRefs([...existingRefs, ...newRefs]);
  const latest = allRefs[0];
  const entry = toCatalogEntry(id, title.meta, latest);

  // Không có tập mới & đã có head -> coi như không đổi (meta-only update có thể mở rộng sau).
  if (newRefs.length === 0 && head) return { changed: false, entry };

  const rev = (head?.rev ?? 0) + 1;
  const chunk = `c0.v${rev}`;

  await r2.putJSON(paths.titleMeta(id, rev), metaWithId(id, title.meta)); // (immutable) — meta
  await r2.putJSON(paths.partsChunk(id, chunk), allRefs); // (immutable) — step 3
  const newHead: TitleHead = { id, rev, latestAt: latest?.date ?? nowS(), chunks: [chunk] };
  await r2.putJSON(paths.titleHead(id), newHead); // POINTER — GHI CUỐI — step 4

  log.info(`✓ ${id} rev=${rev} (+${newRefs.length} tập, tổng ${allRefs.length})`);
  return { changed: true, entry };
}

function metaWithId(id: string, m: SourceTitle["meta"]): TitleMeta {
  return {
    id, kind: m.kind, title: m.title, originalTitle: m.originalTitle ?? null,
    alt: m.alt ?? [], cover: m.cover, backdrop: m.backdrop ?? null,
    year: m.year ?? null, runtime: m.runtime ?? null, status: m.status,
    genres: m.genres, country: m.country ?? null, lang: m.lang,
    director: m.director ?? null, cast: m.cast ?? [], rating: m.rating ?? null,
    trailer: m.trailer ?? null, desc: m.desc,
  };
}

function toCatalogEntry(id: string, m: SourceTitle["meta"], latest?: EpisodeRef): CatalogEntry {
  return {
    id, kind: m.kind, title: m.title, cover: m.cover, year: m.year ?? null,
    status: m.status, genres: m.genres, rating: m.rating ?? null, alt: m.alt ?? [],
    latest: latest
      ? { partId: latest.partId, no: latest.no, at: latest.date }
      : { partId: `${id}:1`, no: "1", at: nowS() },
  };
}
