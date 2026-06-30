// Phụ đề: convert .srt -> .vtt (chuẩn <track>). .vtt giữ nguyên.
import { $ } from "bun";

export async function toVtt(input: string, output: string): Promise<void> {
  if (input.toLowerCase().endsWith(".vtt")) {
    await Bun.write(output, Bun.file(input));
    return;
  }
  await $`ffmpeg -y -hide_banner -loglevel error -i ${input} ${output}`;
}
