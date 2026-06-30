# Contributing

Cảm ơn bạn quan tâm staticine! / Thanks for your interest!

## Cách đóng góp
- **Issue**: báo lỗi / đề xuất tính năng (kèm bước tái hiện, môi trường).
- **PR**: fork → branch → commit nhỏ, rõ ý → mở PR mô tả thay đổi & lý do.
- **Crawler mới**: implement [`Source`](./ingest/src/sources/types.ts), đăng ký trong `ingest/src/sources/index.ts`.

## Nguyên tắc thiết kế (đừng phá)
Đọc [AGENTS.md](./AGENTS.md) trước. Giữ các bất biến:
- Write ⟂ Read · Data ⟂ Blob · Mutable ⟂ Immutable · **Direct ⟂ Proxied**.
- Đổi schema phá vỡ → ra `/v2` + bump `CONTRACT_VERSION`; client cũ không vỡ.
- `spec/contract.yaml` là nguồn chân lý; `contract/contract.ts` là mirror.

## Kiểm tra trước khi PR
```bash
cd ingest && bunx tsc --noEmit && bun build src/index.ts --target=bun --outfile=/dev/null
cd ../proxy && bunx tsc --noEmit
```

## Quy ước commit
`area: tóm tắt ngắn` (vd `proxy: forward If-Range`, `ingest: dedupe blob theo hash`).
