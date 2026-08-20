/* ============================================================
   unzip.js — a minimal, dependency-free ZIP reader for the
   browser, used by the /admin upload page to open a .dtable
   (which is just a ZIP) without any library.

   It reads the archive with ranged File.slice() calls, so a
   500 MB export never has to sit in memory as one buffer — only
   the central directory plus whichever single file you ask for.

   Decompression uses the built-in DecompressionStream, available
   in Chrome 103+, Firefox 113+ and Safari 16.4+.

   Usage:
     const zip = await FTZip.open(file);
     zip.entries                       // [{ name, size, dir }, …]
     await zip.bytes(entry)            // Uint8Array
     await zip.text(entry)             // string
     await zip.blob(entry, "image/jpeg")
   ============================================================ */
const FTZip = (function () {
  const EOCD_SIG   = 0x06054b50;
  const EOCD64_SIG = 0x06064b50;
  const LOC64_SIG  = 0x07064b50;
  const CEN_SIG    = 0x02014b50;

  const utf8 = new TextDecoder("utf-8");

  async function slice(file, start, end) {
    const buf = await file.slice(start, Math.min(end, file.size)).arrayBuffer();
    return new DataView(buf);
  }

  /* scan backwards for the End Of Central Directory record */
  async function findEOCD(file) {
    const maxComment = 0xffff;
    const want = Math.min(file.size, maxComment + 22);
    const dv = await slice(file, file.size - want, file.size);
    for (let i = dv.byteLength - 22; i >= 0; i--) {
      if (dv.getUint32(i, true) === EOCD_SIG) {
        return { dv, at: i, base: file.size - want };
      }
    }
    throw new Error("Not a ZIP file (no end-of-archive record found). Is this really a .dtable export?");
  }

  /* returns { entries, cdOffset, cdSize } handling both ZIP and ZIP64 */
  async function readDirectory(file) {
    const { dv, at, base } = await findEOCD(file);

    let count    = dv.getUint16(at + 10, true);
    let cdSize   = dv.getUint32(at + 12, true);
    let cdOffset = dv.getUint32(at + 16, true);

    // ZIP64: the 32-bit fields are saturated, the real ones live elsewhere
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locAt = at - 20;
      if (locAt < 0 || dv.getUint32(locAt, true) !== LOC64_SIG) {
        throw new Error("ZIP64 archive with no locator record — cannot read this file.");
      }
      const eocd64Off = Number(dv.getBigUint64(locAt + 8, true));
      const z = await slice(file, eocd64Off, eocd64Off + 56);
      if (z.getUint32(0, true) !== EOCD64_SIG) {
        throw new Error("ZIP64 end-of-archive record is corrupt.");
      }
      count    = Number(z.getBigUint64(32, true));
      cdSize   = Number(z.getBigUint64(40, true));
      cdOffset = Number(z.getBigUint64(48, true));
    }

    const cd = await slice(file, cdOffset, cdOffset + cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.byteLength; i++) {
      if (cd.getUint32(p, true) !== CEN_SIG) break;

      const method  = cd.getUint16(p + 10, true);
      let   cSize   = cd.getUint32(p + 20, true);
      let   uSize   = cd.getUint32(p + 24, true);
      const nameLen = cd.getUint16(p + 28, true);
      const extLen  = cd.getUint16(p + 30, true);
      const cmtLen  = cd.getUint16(p + 32, true);
      let   locOff  = cd.getUint32(p + 42, true);

      const nameBytes = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen);
      const name = utf8.decode(nameBytes);

      // ZIP64 extended information extra field (0x0001) fills in saturated values
      if (uSize === 0xffffffff || cSize === 0xffffffff || locOff === 0xffffffff) {
        let e = p + 46 + nameLen;
        const extEnd = e + extLen;
        while (e + 4 <= extEnd) {
          const tag = cd.getUint16(e, true);
          const len = cd.getUint16(e + 2, true);
          if (tag === 0x0001) {
            let q = e + 4;
            if (uSize  === 0xffffffff) { uSize  = Number(cd.getBigUint64(q, true)); q += 8; }
            if (cSize  === 0xffffffff) { cSize  = Number(cd.getBigUint64(q, true)); q += 8; }
            if (locOff === 0xffffffff) { locOff = Number(cd.getBigUint64(q, true)); q += 8; }
            break;
          }
          e += 4 + len;
        }
      }

      entries.push({
        name,
        base: name.split("/").pop(),
        dir: name.endsWith("/"),
        size: uSize,
        _cSize: cSize,
        _method: method,
        _locOff: locOff,
      });

      p += 46 + nameLen + extLen + cmtLen;
    }
    return entries;
  }

  async function bytes(file, entry) {
    if (entry.dir) return new Uint8Array(0);

    // the local header repeats the name/extra lengths — the only reliable
    // way to find where this entry's data actually begins
    const lh = await slice(file, entry._locOff, entry._locOff + 30);
    if (lh.getUint32(0, true) !== 0x04034b50) {
      throw new Error(`Corrupt entry in the archive: ${entry.name}`);
    }
    const dataStart = entry._locOff + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    const raw = await file.slice(dataStart, dataStart + entry._cSize).arrayBuffer();

    if (entry._method === 0) return new Uint8Array(raw);          // stored
    if (entry._method !== 8) {
      throw new Error(`Unsupported compression (method ${entry._method}) for ${entry.name}.`);
    }
    if (typeof DecompressionStream === "undefined") {
      throw new Error("This browser cannot decompress ZIP files. Try a recent Chrome, Firefox or Safari.");
    }
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    const out = await new Response(stream).arrayBuffer();
    return new Uint8Array(out);
  }

  async function open(file) {
    const entries = await readDirectory(file);
    return {
      file,
      entries,
      find: (name) => entries.find(e => e.name === name) || null,
      findBase: (base) => entries.find(e => !e.dir && e.base === base) || null,
      bytes: (e) => bytes(file, e),
      text: async (e) => utf8.decode(await bytes(file, e)),
      blob: async (e, type) => new Blob([await bytes(file, e)], { type: type || "application/octet-stream" }),
    };
  }

  return { open };
})();
