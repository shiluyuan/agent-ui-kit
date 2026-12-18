// Text/cell extraction only. Never activate links, formulas, macros or embeds.
export async function officePreview(
  file: Blob,
  kind: "docx" | "xlsx",
  signal: AbortSignal,
) {
  const limit = 8 * 1024 * 1024;
  if (file.size > 16 * 1024 * 1024) throw RangeError("File too large");
  const buffer = await file.arrayBuffer(),
    view = new DataView(buffer);
  const u16 = (i: number) => view.getUint16(i, true),
    u32 = (i: number) => view.getUint32(i, true);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let end = buffer.byteLength - 22;
  while (
    end >= Math.max(0, buffer.byteLength - 65557) &&
    u32(end) !== 0x06054b50
  )
    end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u16(end + 10) > 4096)
    throw Error("Invalid archive");
  const entries = new Map<string, number>();
  let pos = u32(end + 16);
  for (let i = 0; i < u16(end + 10); i++) {
    if (u32(pos) !== 0x02014b50) throw Error("Invalid directory");
    const name = decoder.decode(
      new Uint8Array(buffer, pos + 46, u16(pos + 28)),
    );
    if (entries.has(name)) throw Error("Duplicate entry");
    entries.set(name, pos);
    pos += 46 + u16(pos + 28) + u16(pos + 30) + u16(pos + 32);
  }
  let remaining = limit;
  async function xml(name: string) {
    signal.throwIfAborted();
    const p = entries.get(name);
    if (p === undefined || u32(p + 24) > remaining || u16(p + 8) & 1)
      throw Error("Unsupported entry");
    const start = u32(p + 42),
      offset = start + 30 + u16(start + 26) + u16(start + 28);
    const method = u16(p + 10),
      size = u32(p + 20);
    if (
      u32(start) !== 0x04034b50 ||
      offset + size > buffer.byteLength ||
      ![0, 8].includes(method)
    )
      throw Error("Invalid entry");
    const input = file.slice(offset, offset + size).stream();
    const reader = (
      method === 8
        ? input.pipeThrough(new DecompressionStream("deflate-raw"))
        : input
    ).getReader();
    const output = new Uint8Array(u32(p + 24));
    let used = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        output.set(value, used);
        used += value.byteLength;
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    remaining -= used;
    const text = decoder.decode(output);
    if (
      used !== output.length ||
      /<!DOCTYPE|<!ENTITY/i.test(text) ||
      text.split("<", 200001).length > 200000
    )
      throw Error("Unsafe XML");
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.getElementsByTagName("parsererror").length)
      throw Error("Invalid XML");
    return doc;
  }
  const nodes = (el: Element | Document, tag: string) =>
    Array.from(el.getElementsByTagNameNS("*", tag));
  const plain = (el: Element) =>
    nodes(el, "t")
      .map((t) => t.textContent)
      .join("");
  if (kind === "docx") {
    const doc = await xml("word/document.xml");
    return { text: nodes(doc, "p").map(plain).join("\n").slice(0, 200000) };
  }
  const shared = "xl/sharedStrings.xml";
  const strings = entries.has(shared)
    ? nodes(await xml(shared), "si").map(plain)
    : [];
  const sheet = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))[0];
  const rows = nodes(await xml(sheet), "row").slice(0, 1000);
  let count = 0;
  const cells = rows.map((row) => {
    const line = Array<string>(64).fill("");
    let next = 0;
    for (const c of nodes(row, "c")) {
      const addr = c.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
      const index = addr
        ? [...addr].reduce((n, s) => 26 * n + s.charCodeAt(0) - 64, 0) - 1
        : next;
      next = index + 1;
      if (index >= 64) continue;
      const value = nodes(c, "v")[0]?.textContent ?? "",
        type = c.getAttribute("t");
      const text =
        type === "s"
          ? (strings[Number(value)] ?? "")
          : type === "inlineStr"
            ? plain(c)
            : value;
      count += text.length;
      if (count > 1000000) throw RangeError("Too much text");
      line[index] = text;
    }
    return line.slice(0, Math.min(next, 64));
  });
  return { cells };
}
