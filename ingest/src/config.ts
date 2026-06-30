// Nạp & validate env -> Config bất biến cho toàn job.
export interface Config {
  r2: {
    accountId: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucket: string;
    endpoint: string;
    publicBase: string; // custom domain phục vụ blob r2: (token r2:key -> publicBase/key)
  };
  source: { kind: string; manifest: string };
  hls: boolean;
  pageSize: number;
  workDir: string;
  dryRun: boolean;
}

const req = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`Thiếu env ${k} (xem ingest/.env.example)`);
  return v;
};

export function loadConfig(): Config {
  const dryRun = process.env.DRY_RUN === "1";
  // Khi dry-run, R2 creds không bắt buộc (không ghi gì).
  const r2Req = dryRun ? (k: string) => process.env[k] ?? "" : req;
  const accountId = r2Req("R2_ACCOUNT_ID");
  return {
    r2: {
      accountId,
      accessKeyId: r2Req("R2_KEY"),
      secretAccessKey: r2Req("R2_SECRET"),
      bucket: r2Req("R2_BUCKET"),
      endpoint: accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "",
      publicBase: (process.env.R2_PUBLIC_BASE ?? "").replace(/\/$/, ""),
    },
    source: {
      kind: process.env.SOURCE ?? "fixture",
      manifest: process.env.SOURCE_MANIFEST ?? "./fixtures/titles.example.json",
    },
    hls: process.env.INGEST_HLS === "1",
    pageSize: Number(process.env.PAGE_SIZE ?? 30),
    workDir: process.env.WORK_DIR ?? "./.work",
    dryRun,
  };
}
