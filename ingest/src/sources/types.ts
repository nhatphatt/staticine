// Source adapter — chuẩn hoá nguồn (crawler / manifest) về dạng ingest hiểu.
// Crawler site-cụ-thể CHỈ cần implement Source.list(); pipeline lo phần còn lại.
import type { TitleKind, Status, BlobToken } from "../../../contract/contract.ts";

/** Đầu vào video của 1 tập: hoặc URL/đường dẫn để transcode, hoặc blob đã host sẵn. */
export type VideoInput =
  | { type: "url"; url: string }          // tải về -> transcode
  | { type: "local"; path: string }       // file local -> transcode
  | { type: "blob"; token: BlobToken; dur?: number; w?: number; h?: number }; // đã host (skip transcode)

export interface SubInput {
  lang: string;
  label: string;
  url: string;                            // .srt/.vtt (url hoặc path local)
  format?: "srt" | "vtt";
  default?: boolean;
}

export interface SourceEpisode {
  no: string;                             // "1", "12", "SP1"
  label?: string | null;
  date?: number;                          // epoch s; mặc định = now lúc ingest
  video: VideoInput;
  subs?: SubInput[];
}

export interface SourceTitleMeta {
  kind: TitleKind;                        // movie | series
  title: string;
  originalTitle?: string | null;
  alt?: string[];
  cover: BlobToken;                       // poster (thường r2:/src:)
  backdrop?: BlobToken | null;
  year?: number | null;
  runtime?: number | null;
  status: Status;
  genres: string[];
  country?: string | null;
  lang: string;
  director?: string | null;
  cast?: string[];
  rating?: { tmdb?: number; imdb?: number } | null;
  trailer?: BlobToken | null;
  desc: string;
}

export interface SourceTitle {
  id: string;                             // slug ổn định (vd "inception")
  meta: SourceTitleMeta;
  episodes: SourceEpisode[];
}

export interface Source {
  name: string;
  list(): AsyncIterable<SourceTitle>;
}
