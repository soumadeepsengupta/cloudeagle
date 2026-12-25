/**
 * A stored (uncompressed) ZIP, written byte by byte.
 *
 * The deployed app has to hand the customer their integration as a download,
 * and the ZIP layout is small and well defined -- about sixty lines against a
 * dependency in the bundle that would need watching for advisories. Stored
 * entries mean no deflate implementation at all.
 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** Today, as ZIP stores it. Left at zero, some unzip tools report a broken date. */
const DOS_DATE = (() => {
  const d = new Date();
  return ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** files: { "path/name": "text contents" }. Names are UTF-8 and flagged as such. */
export function makeZip(files) {
  const encoder = new TextEncoder();
  const entries = Object.entries(files).map(([name, text]) => {
    const data = encoder.encode(text ?? "");
    return { name: encoder.encode(name), data, crc: crc32(data) };
  });

  const locals = [];
  const central = [];
  let offset = 0;

  for (const e of entries) {
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);   // local file header
    local.setUint16(4, 20, true);           // version needed
    local.setUint16(6, 0x0800, true);       // names are UTF-8
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, e.crc, true);
    local.setUint32(18, e.data.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, e.name.length, true);
    locals.push(new Uint8Array(local.buffer), e.name, e.data);

    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);     // central directory header
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint16(14, DOS_DATE, true);
    dir.setUint32(16, e.crc, true);
    dir.setUint32(20, e.data.length, true);
    dir.setUint32(24, e.data.length, true);
    dir.setUint16(28, e.name.length, true);
    dir.setUint32(42, offset, true);        // where its local header sits
    central.push(new Uint8Array(dir.buffer), e.name);

    offset += 30 + e.name.length + e.data.length;
  }

  const centralSize = central.reduce((n, a) => n + a.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);       // end of central directory
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);

  return new Blob([...locals, ...central, new Uint8Array(end.buffer)],
                  { type: "application/zip" });
}

export const downloadZip = (filename, files) => download(filename, makeZip(files));
export const downloadText = (filename, text) => download(filename, new Blob([text], { type: "text/plain" }));

function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  // In the page while clicked, and kept a minute: Safari and older Firefox
  // ignore a detached link, and Safari can still be reading after two seconds.
  a.style.display = "none";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
