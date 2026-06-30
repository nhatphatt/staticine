# Ingestion (write path)

> Crawl → transcode/remux + trích phụ đề → ghi R2 + upload blob video. Chạy bằng **job ephemeral** (GitHub Actions cron) — **không server**.

## State sống TRONG R2 → job stateless
Mỗi run: **đọc state hiện tại từ R2 → diff vs nguồn → ghi delta.** Không DB, không process giữ state. File đã publish CHÍNH LÀ state.

## Thứ tự ghi an toàn (BẮT BUỘC đúng)
```
1. transcode/remux video (+ convert sub -> .vtt) → upload host blob          (immutable)
2. ghi /v1/part/{partId}.json  (kèm subs[], audios[])                        (immutable)
3. ghi /v1/title/{id}/parts/{chunk}.v{n+1}.json                             (immutable)
4. bump /v1/title/{id}/head.json  (rev++, latestAt)                          (POINTER — GHI CUỐI)
5. prepend /v1/feed/latest/0.json  (entry denormalized)
6. mark facets dirty → rebuild /v1/genre|status|search.v{N+1} + bump search/head
```
**Vì sao thứ tự này:** ghi immutable trước → URL mới có sẵn ngay khi pointer trỏ tới. Bump pointer trước sẽ có khoảng `head` trỏ `rev` mà file chưa tồn tại. Chết giữa chừng chỉ để lại file immutable mồ côi (vô hại), site nhất quán ở `rev` cũ.

## Idempotent
- Blob content-addressed (hash) → upload lại = no-op/dedup.
- Diff theo nguồn → run sau **bù** run lỗi/miss; không cần recovery thủ công.
- `concurrency group` (GitHub Actions) → 1 run/lúc, chống race pointer.

## Transcode & đóng gói video
- **video-mp4**: remux/transcode về MP4 H.264/AAC **faststart** (`moov` ở đầu → seek Range ngay). 1 file/tập.
- **video-hls**: transcode đa bitrate → master `.m3u8` + segment `.ts/.m4s` (immutable). Đặt trên **R2/B2 custom domain** để phát thẳng.
- **subtitles**: convert `.srt → .vtt` (chuẩn `<track>`); lưu rời, gắn `lang/label/default` vào `part.subs[]`.
- **token & proxy**: video trên `r2`/`b2` → client phát thẳng; trên `gd`/`src` → client gọi `/p/<token>`. Với HLS qua `gd`, ghi **URI tuyệt đối** `/p/gd:<seg>` vào playlist NGAY LÚC INGEST (không rewrite lúc đọc).

## Workflow (GitHub Actions)
```yaml
# .github/workflows/ingest.yml
on:
  schedule: [{ cron: '*/15 * * * *' }]
  workflow_dispatch:
concurrency: { group: ingest, cancel-in-progress: false }
jobs:
  crawl:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: sudo apt-get update && sudo apt-get install -y ffmpeg   # transcode/sub
      - run: bun install && bun run ingest
        env:
          R2_KEY:    ${{ secrets.R2_KEY }}     # write-only 1 bucket
          R2_SECRET: ${{ secrets.R2_SECRET }}
          R2_BUCKET: ${{ secrets.R2_BUCKET }}
          BLOB_CRED: ${{ secrets.BLOB_CRED }}  # Drive SA / B2 key tuỳ host
```

## Lưu ý
- Transcode nặng → GH Actions free 6h/job; phim dài/HLS đa bitrate nên **chia nhỏ** (N tập/run, xoay vòng), tiến độ lưu trong R2.
- Cron GH Actions trễ 5–15' → ổn với phim. Cần đúng giờ → Cloudflare Cron Trigger làm dispatcher.
- Alternatives: Railway **Cron**, Cloud Run Jobs, Lambda — đều "no server".
- Secret R2 scope **write 1 bucket**; tách khỏi repo frontend & repo proxy.
- Drive = MVP (quota/ban). Nghiêm túc → đẩy video lên R2/B2 (egress $0 với Cloudflare).
