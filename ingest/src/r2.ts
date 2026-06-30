// R2 wrapper (Bun S3Client). State của job sống TRONG R2 -> job stateless.
// Producer set contentType; Cache-Control do Cloudflare Cache Rules quản (xem spec/cache-rules.yaml).
import { S3Client } from "bun";
import type { Config } from "./config.ts";
import { log } from "./log.ts";

export class R2 {
  private c: S3Client;
  private dry: boolean;
  constructor(cfg: Config) {
    this.dry = cfg.dryRun;
    this.c = new S3Client({
      accessKeyId: cfg.r2.accessKeyId,
      secretAccessKey: cfg.r2.secretAccessKey,
      bucket: cfg.r2.bucket,
      endpoint: cfg.r2.endpoint,
    });
  }

  async exists(key: string): Promise<boolean> {
    try {
      return await this.c.file(key).exists();
    } catch {
      return false;
    }
  }

  async getJSON<T>(key: string): Promise<T | null> {
    const f = this.c.file(key);
    if (!(await f.exists())) return null;
    return JSON.parse(await f.text()) as T;
  }

  async putJSON(key: string, data: unknown): Promise<void> {
    if (this.dry) return log.step(`(dry) PUT json ${key}`);
    await this.c.write(key, JSON.stringify(data), { type: "application/json" });
  }

  /** Upload blob (đã transcode). Content-addressed key -> ghi lại = no-op an toàn. */
  async putBlobFromFile(key: string, path: string, type: string): Promise<void> {
    if (this.dry) return log.step(`(dry) PUT blob ${key}  (<- ${path})`);
    if (await this.exists(key)) return log.step(`dedupe (đã có) ${key}`);
    await this.c.write(key, Bun.file(path), { type });
  }
}
