// State của job sống TRONG R2 dưới prefix _state/ (không thuộc contract công khai).
// Cho phép rebuild facets/search từ TOÀN BỘ catalog mà job vẫn stateless giữa các run.
import type { CatalogEntry } from "../../../contract/contract.ts";
import type { R2 } from "../r2.ts";

const CATALOG_KEY = "_state/catalog.json"; // id -> CatalogEntry
const META_KEY = "_state/meta.json"; // { searchVer }

export type Catalog = Record<string, CatalogEntry>;
export interface IngestMeta {
  searchVer: number;
}

export async function loadCatalog(r2: R2): Promise<Catalog> {
  return (await r2.getJSON<Catalog>(CATALOG_KEY)) ?? {};
}
export async function saveCatalog(r2: R2, c: Catalog): Promise<void> {
  await r2.putJSON(CATALOG_KEY, c);
}

export async function loadMeta(r2: R2): Promise<IngestMeta> {
  return (await r2.getJSON<IngestMeta>(META_KEY)) ?? { searchVer: 0 };
}
export async function saveMeta(r2: R2, m: IngestMeta): Promise<void> {
  await r2.putJSON(META_KEY, m);
}
