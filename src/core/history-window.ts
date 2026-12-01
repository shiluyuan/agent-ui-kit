export const maxRecent = 256;
export const maxBytes = 256 * 1024;
const encoder = new TextEncoder();
export const digestBytes = (digest: string) =>
  encoder.encode(digest).byteLength;
