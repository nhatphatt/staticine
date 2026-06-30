// Rebuild listing tĩnh từ TOÀN BỘ catalog: feed/latest, popular, genre, status, search.
// Mỗi facet = file precompute -> client refine tại chỗ (không server).
import {
  paths,
  type CatalogEntry,
  type Status,
} from "../../../contract/contract.ts";
import type { Config } from "../config.ts";
import type { R2 } from "../r2.ts";
import type { Catalog, IngestMeta } from "./state.ts";
import { log } from "../log.ts";

const STATUSES: Status[] = ["upcoming", "ongoing", "completed", "canceled"];

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

const paginate = <T>(arr: T[], size: number): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out.length ? out : [[]];
};

const byLatest = (a: CatalogEntry, b: CatalogEntry) => b.latest.at - a.latest.at;
const byRating = (a: CatalogEntry, b: CatalogEntry) =>
  (b.rating?.tmdb ?? b.rating?.imdb ?? 0) - (a.rating?.tmdb ?? a.rating?.imdb ?? 0);

async function writePages(r2: R2, keyOf: (p: number) => string, pages: CatalogEntry[][]) {
  for (let i = 0; i < pages.length; i++) await r2.putJSON(keyOf(i), pages[i]);
}

export async function rebuildFacets(r2: R2, catalog: Catalog, meta: IngestMeta, cfg: Config): Promise<IngestMeta> {
  const all = Object.values(catalog);
  log.info(`rebuild facets cho ${all.length} title`);

  // ── feed/latest ──
  const latest = [...all].sort(byLatest);
  await writePages(r2, (p) => paths.feedLatest(p), paginate(latest, cfg.pageSize));

  // ── feed/popular (MVP: theo rating; thiếu view count -> day/week/all giống nhau) ──
  const popular = [...all].sort(byRating).slice(0, cfg.pageSize);
  for (const period of ["day", "week", "all"] as const) {
    await r2.putJSON(paths.feedPopular(period), popular);
  }

  // ── genre ──
  const genreMap = new Map<string, CatalogEntry[]>();
  for (const e of all) for (const g of e.genres) {
    const slug = slugify(g);
    (genreMap.get(slug) ?? genreMap.set(slug, []).get(slug)!).push(e);
  }
  for (const [slug, list] of genreMap) {
    await writePages(r2, (p) => paths.genre(slug, p), paginate(list.sort(byLatest), cfg.pageSize));
  }

  // ── status ──
  for (const st of STATUSES) {
    const list = all.filter((e) => e.status === st).sort(byLatest);
    if (list.length) await writePages(r2, (p) => paths.status(st, p), paginate(list, cfg.pageSize));
  }

  // ── search (index versioned + bump head) ──
  const searchVer = meta.searchVer + 1;
  await r2.putJSON(paths.searchIndex(searchVer), latest); // CatalogEntry[] (có .alt)
  await r2.putJSON(paths.searchHead(), { ver: searchVer });
  log.info(`search index v${searchVer} (${all.length} entry)`);

  return { ...meta, searchVer };
}
