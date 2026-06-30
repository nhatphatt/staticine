// staticine ingest — entry point. bun run src/index.ts
//
// Flow: đọc state từ R2 -> với mỗi title: ingest theo thứ tự an toàn (immutable trước,
// pointer sau) -> sau cùng rebuild feed/genre/status/search từ TOÀN BỘ catalog.
// Job stateless: state sống trong R2 (_state/) -> run sau bù run lỗi.
import { loadConfig } from "./config.ts";
import { R2 } from "./r2.ts";
import { makeSource } from "./sources/index.ts";
import { ingestTitle } from "./pipeline/ingestTitle.ts";
import { rebuildFacets } from "./pipeline/facets.ts";
import { loadCatalog, saveCatalog, loadMeta, saveMeta } from "./pipeline/state.ts";
import { log } from "./log.ts";

async function main() {
  const cfg = loadConfig();
  log.info(`staticine ingest · source=${cfg.source.kind} · hls=${cfg.hls} · dry=${cfg.dryRun}`);

  const r2 = new R2(cfg);
  const source = makeSource(cfg);
  const catalog = await loadCatalog(r2);
  let meta = await loadMeta(r2);

  let changed = 0;
  let failed = 0;
  for await (const title of source.list()) {
    try {
      const res = await ingestTitle(title, r2, cfg);
      catalog[title.id] = res.entry; // luôn cập nhật entry (kể cả meta-only)
      if (res.changed) changed++;
    } catch (e) {
      failed++;
      log.err(`title ${title.id}:`, (e as Error).message);
      // không throw -> 1 title lỗi không chặn cả run (run sau bù)
    }
  }

  if (changed > 0) {
    meta = await rebuildFacets(r2, catalog, meta, cfg);
    await saveCatalog(r2, catalog);
    await saveMeta(r2, meta);
  } else {
    log.info("không có thay đổi -> bỏ qua rebuild facets");
  }

  log.info(`xong: ${changed} title đổi, ${failed} lỗi, ${Object.keys(catalog).length} tổng`);
  if (failed > 0) process.exitCode = 1; // CI báo vàng nhưng không mất dữ liệu
}

main().catch((e) => {
  log.err("FATAL:", e);
  process.exit(1);
});
