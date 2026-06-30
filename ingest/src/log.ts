// Logger nhỏ gọn (không màu mè) cho ingest job.
const t = () => new Date().toISOString().slice(11, 19);
export const log = {
  info: (...a: unknown[]) => console.log(`[${t()}]`, ...a),
  step: (...a: unknown[]) => console.log(`[${t()}]  →`, ...a),
  warn: (...a: unknown[]) => console.warn(`[${t()}] WARN`, ...a),
  err: (...a: unknown[]) => console.error(`[${t()}] ERR `, ...a),
};
