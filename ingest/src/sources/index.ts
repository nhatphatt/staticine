// Chọn source theo Config.source.kind. Thêm crawler mới = thêm case ở đây.
import type { Config } from "../config.ts";
import type { Source } from "./types.ts";
import { fixtureSource } from "./fixture.ts";

export function makeSource(cfg: Config): Source {
  switch (cfg.source.kind) {
    case "fixture":
      return fixtureSource(cfg.source.manifest);
    // case "mysite": return mySiteCrawler(cfg);   // <- crawler thật kế thừa Source
    default:
      throw new Error(`SOURCE không hỗ trợ: ${cfg.source.kind}`);
  }
}
