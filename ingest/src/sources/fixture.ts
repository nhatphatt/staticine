// Fixture source — đọc manifest JSON (local path hoặc URL) -> SourceTitle[].
// Dùng để test pipeline mà không cần crawler thật. Crawler thật = 1 Source khác.
import type { Source, SourceTitle } from "./types.ts";
import { log } from "../log.ts";

export function fixtureSource(manifest: string): Source {
  return {
    name: `fixture(${manifest})`,
    async *list(): AsyncIterable<SourceTitle> {
      const raw = manifest.startsWith("http")
        ? await (await fetch(manifest)).text()
        : await Bun.file(manifest).text();
      const titles = JSON.parse(raw) as SourceTitle[];
      log.info(`fixture: ${titles.length} title từ ${manifest}`);
      for (const t of titles) yield t;
    },
  };
}
