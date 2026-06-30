# ingest — write path (Bun)

> Crawl → transcode (ffmpeg) → upload R2, theo **thứ tự ghi an toàn** trong [`spec/contract.yaml`](../spec/contract.yaml).
> Job **ephemeral**, **stateless** (state sống trong R2 dưới `_state/`) → run sau bù run lỗi.

## Yêu cầu
- [Bun](https://bun.sh) ≥ 1.1
- `ffmpeg` + `ffprobe` trên PATH (transcode + probe + srt→vtt)

## Chạy
```bash
cd ingest
cp .env.example .env        # điền R2_* + R2_PUBLIC_BASE
bun install

bun run ingest:dry          # DRY_RUN=1 — không ghi R2, chỉ log (an toàn để thử)
bun run ingest              # ghi thật lên R2
INGEST_HLS=1 bun run ingest # xuất HLS ABR thay vì MP4
```

## Luồng (`src/index.ts`)
```
loadCatalog(R2)                          # state cũ từ R2 (_state/catalog.json)
for each title in source.list():
  ingestTitle()                          # THỨ TỰ AN TOÀN:
    ├─ transcode + upload blob video     #   1. immutable
    ├─ PUT /v1/part/{partId}.json        #   2. immutable
    ├─ PUT /v1/title/{id}/parts/c0.v{n}  #   3. immutable
    ├─ PUT /v1/title/{id}/meta.v{n}      #      immutable
    └─ PUT /v1/title/{id}/head.json      #   4. POINTER — GHI CUỐI
rebuildFacets()                          # 5-6. feed/genre/status/search từ TOÀN BỘ catalog
saveCatalog + saveMeta                   # _state/ (để run sau rebuild được)
```

## Idempotent
- Part đã tồn tại trên R2 → **skip** (diff theo `partId`).
- Blob đặt tên theo **hash nội dung** → upload lại = no-op/dedupe.
- 1 title lỗi **không** chặn cả run; `process.exitCode=1` để CI báo, dữ liệu vẫn nhất quán ở `rev` cũ.

## Cấu trúc
```
src/
  index.ts              # orchestrator
  config.ts             # env -> Config
  r2.ts                 # Bun S3Client (get/put JSON + blob)
  transcode.ts          # ffmpeg: probe, toMp4(faststart), toHls(ABR ladder)
  subtitles.ts          # srt -> vtt
  hash.ts · log.ts
  sources/
    types.ts            # interface Source (crawler kế thừa cái này)
    fixture.ts          # đọc manifest JSON (test)
    index.ts            # factory chọn source
  pipeline/
    ingestTitle.ts      # xử lý 1 title (thứ tự an toàn)
    facets.ts           # rebuild feed/genre/status/search
    state.ts            # _state/catalog.json + meta.json
fixtures/titles.example.json   # 2 phim public-domain (Blender) để chạy thử
```

## Viết crawler thật
Implement [`Source`](./src/sources/types.ts) và đăng ký trong `src/sources/index.ts`:
```ts
export interface Source {
  name: string;
  list(): AsyncIterable<SourceTitle>;   // yield title + episodes (video URL/local/blob + subs)
}
```
Pipeline lo phần transcode/upload/ghi — crawler chỉ cần **chuẩn hoá nguồn** về `SourceTitle`.

## Blob host
Mặc định transcode → upload **R2** (token `r2:blob/...`, phát thẳng custom domain `R2_PUBLIC_BASE`).
Đã host sẵn nơi khác → `episodes[].video = { type:"blob", token:"gd:..."|"src:..." }` (qua proxy `/p/*` lúc đọc).
