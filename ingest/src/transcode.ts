// ffmpeg wrappers. Yêu cầu ffmpeg/ffprobe có trên PATH (CI cài qua apt).
import { $ } from "bun";
import { log } from "./log.ts";

export interface Probe {
  dur: number; // giây
  w: number;
  h: number;
}

export async function probe(input: string): Promise<Probe> {
  const out = await $`ffprobe -v quiet -print_format json -show_format -show_streams ${input}`.text();
  const j = JSON.parse(out) as {
    format?: { duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number }[];
  };
  const v = (j.streams ?? []).find((s) => s.codec_type === "video");
  return {
    dur: Math.round(Number(j.format?.duration ?? 0)) || 0,
    w: v?.width ?? 0,
    h: v?.height ?? 0,
  };
}

/** MP4 progressive H.264/AAC + faststart (moov ở đầu -> seek Range ngay). */
export async function toMp4(input: string, output: string): Promise<void> {
  log.step(`transcode mp4: ${input} -> ${output}`);
  await $`ffmpeg -y -hide_banner -loglevel error -i ${input} \
    -c:v libx264 -preset veryfast -crf 20 \
    -c:a aac -b:a 128k \
    -movflags +faststart ${output}`;
}

export interface HlsVariant {
  h: number;
  bw: number;
  vbitrate: string; // vd "5000k"
}

export const HLS_LADDER: HlsVariant[] = [
  { h: 1080, bw: 5000000, vbitrate: "5000k" },
  { h: 720, bw: 2800000, vbitrate: "2800k" },
  { h: 480, bw: 1400000, vbitrate: "1400k" },
];

/**
 * HLS ABR: master.m3u8 + biến thể {h}p/ (playlist + segment .ts immutable).
 * Chỉ giữ các rung độ ≤ chiều cao nguồn. Trả danh sách variant đã tạo.
 */
export async function toHls(
  input: string,
  outDir: string,
  srcHeight: number,
): Promise<HlsVariant[]> {
  const use = HLS_LADDER.filter((v) => v.h <= (srcHeight || 1080));
  const ladder = use.length ? use : [HLS_LADDER[HLS_LADDER.length - 1]];
  log.step(`transcode hls: ${input} -> ${outDir} (${ladder.map((v) => v.h + "p").join(",")})`);

  await $`mkdir -p ${outDir}`;
  // 1 lệnh ffmpeg, split video -> N rendition; var_stream_map gom thành master.
  const maps: string[] = [];
  const filters: string[] = [];
  const split = `[0:v]split=${ladder.length}` + ladder.map((_, i) => `[v${i}]`).join("") + ";";
  ladder.forEach((v, i) => {
    filters.push(`[v${i}]scale=-2:${v.h}[vo${i}]`);
  });
  const fc = split + filters.join(";");

  const args: string[] = [
    "-y", "-hide_banner", "-loglevel", "error", "-i", input,
    "-filter_complex", fc,
  ];
  ladder.forEach((v, i) => {
    args.push("-map", `[vo${i}]`, "-map", "0:a:0");
    args.push(`-c:v:${i}`, "libx264", "-preset", "veryfast", `-b:v:${i}`, v.vbitrate);
    args.push(`-c:a:${i}`, "aac", `-b:a:${i}`, "128k");
    maps.push(`v:${i},a:${i}`);
  });
  args.push(
    "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod",
    "-master_pl_name", "master.m3u8",
    "-var_stream_map", maps.join(" "),
    "-hls_segment_filename", `${outDir}/%v/seg_%03d.ts`,
    `${outDir}/%v/index.m3u8`,
  );
  await $`ffmpeg ${args}`;
  return ladder;
}
