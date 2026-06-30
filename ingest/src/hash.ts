// Content-addressed hashing -> blob key dedupe (upload lại = no-op).
export function hashStr(s: string): string {
  const h = new Bun.CryptoHasher("sha256");
  h.update(s);
  return h.digest("hex").slice(0, 16);
}

export async function hashFile(path: string): Promise<string> {
  const h = new Bun.CryptoHasher("sha256");
  h.update(await Bun.file(path).arrayBuffer());
  return h.digest("hex").slice(0, 16);
}
