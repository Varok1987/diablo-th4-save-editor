/**
 * Storm MPQ v1 Archive Parser & Builder for Diablo: The Hell 4 (v0.869).
 *
 * Exact TH4 `mpqapi.cpp` (`0x01F94D30..0x01F95880`) layout:
 *   - Header `0x00..0x20` (`MPQ\x1a`, hdr=0x20, fmt_ver=0, blk_shift=3 -> 4096B sectors)
 *   - 72-byte zero pad `0x20..0x68`
 *   - Block table `0x68..0x8068` (2048 x 16B, Storm key `(block table)`)
 *   - Hash table  `0x8068..0x10068` (2048 x 16B, Storm key `(hash table)`)
 *   - Streams use `MPQ_FILE_EXISTS | MPQ_FILE_IMPLODE` (`0x80000100`, no MPQ encryption)
 *   - Sectors use PKWARE DCL binary implode (`lit_mode=0`, `dict_bits=6`), falling back
 *     to raw uncompressed bytes whenever `compressed.length >= raw.length`.
 *
 * Preserves unknown MPQ entries verbatim (hash metadata + raw compressed bytes) across rebuilds.
 * 100% browser-native (Uint8Array / DataView only, zero Node dependencies).
 */

import { pkwareExplode, pkwareImplode } from './pkware.ts';

export const MPQ_MAGIC = 0x1a51504d; // "MPQ\x1a" little-endian
export const MPQ_HEADER_SIZE = 0x20;
export const MPQ_BLOCK_TABLE_OFFSET = 0x68;
export const MPQ_TABLE_ENTRIES = 2048;
export const MPQ_HASH_TABLE_OFFSET = MPQ_BLOCK_TABLE_OFFSET + MPQ_TABLE_ENTRIES * 16; // 0x8068
export const MPQ_DATA_START_OFFSET = MPQ_HASH_TABLE_OFFSET + MPQ_TABLE_ENTRIES * 16; // 0x10068
export const MPQ_DEFAULT_BLOCK_SHIFT = 3; // 512 << 3 = 4096 bytes per sector

export const MPQ_FILE_IMPLODE = 0x00000100;
export const MPQ_FILE_ENCRYPTED = 0x00010000;
export const MPQ_FILE_EXISTS = 0x80000000;

const HASH_SLOT_EMPTY = 0xffffffff;
const HASH_SLOT_DELETED = 0xfffffffe;

export const KNOWN_ARCHIVE_NAMES: readonly string[] = [
  'sphero',
  'mphero',
  'clhero',
  'cphero',
  'obhero',
  'drkhero',
  'ddhero',
  'mchero',
  'fpshero',
  'hero',
  'spstash',
  'mpstash',
  'clstash',
  'cpstash',
  'obstash',
  'drkstash',
  'ddstash',
  'stash',
  'game',
  'wpnswp',
  'trans',
  'spellhotkeys',
  'additionalherodata',
  ...Array.from({ length: 256 }, (_, i) => `perml${String(i).padStart(3, '0')}`),
  ...Array.from({ length: 256 }, (_, i) => `templ${String(i).padStart(3, '0')}`),
];

// ============================================================================
// Storm Crypt & Hash Tables
// ============================================================================

function buildStormTable(): Uint32Array {
  const tbl = new Uint32Array(0x500);
  let seed = 0x00100001;
  for (let i1 = 0; i1 < 0x100; i1++) {
    let idx = i1;
    for (let j = 0; j < 5; j++) {
      seed = (seed * 125 + 3) % 0x2aaaab;
      const t1 = (seed & 0xffff) << 16;
      seed = (seed * 125 + 3) % 0x2aaaab;
      const t2 = seed & 0xffff;
      tbl[idx] = (t1 | t2) >>> 0;
      idx += 0x100;
    }
  }
  return tbl;
}

const STORM_TABLE = buildStormTable();

export function mpqHash(name: string, hashType: 0 | 1 | 2 | 3): number {
  let s1 = 0x7fed7fed;
  let s2 = 0xeeeeeeee;
  const tableBase = hashType << 8;

  for (let i = 0; i < name.length; i++) {
    let ch = name.charCodeAt(i) & 0xff;
    if (ch === 0x2f) {
      // '/' -> '\'
      ch = 0x5c;
    }
    if (ch >= 0x61 && ch <= 0x7a) {
      // 'a'..'z' -> 'A'..'Z'
      ch -= 32;
    }
    s1 = (STORM_TABLE[tableBase + ch] ^ ((s1 + s2) >>> 0)) >>> 0;
    s2 = (ch + s1 + s2 + ((s2 << 5) >>> 0) + 3) >>> 0;
  }

  return s1;
}

export function mpqDecrypt(data: Uint8Array, initialKey: number): Uint8Array {
  const out = new Uint8Array(data.length);
  const n = data.length >>> 2;
  const inView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const outView = new DataView(out.buffer);

  let key = initialKey >>> 0;
  let seed = 0xeeeeeeee;

  for (let i = 0; i < n; i++) {
    seed = (seed + STORM_TABLE[0x400 + (key & 0xff)]) >>> 0;
    const ch = (inView.getUint32(i * 4, true) ^ ((key + seed) >>> 0)) >>> 0;
    key = (((((~key << 0x15) >>> 0) + 0x11111111) >>> 0) | (key >>> 0x0b)) >>> 0;
    seed = (ch + seed + ((seed << 5) >>> 0) + 3) >>> 0;
    outView.setUint32(i * 4, ch, true);
  }

  // Copy any trailing non-aligned bytes verbatim
  for (let i = n * 4; i < data.length; i++) {
    out[i] = data[i];
  }

  return out;
}

export function mpqEncrypt(data: Uint8Array, initialKey: number): Uint8Array {
  const out = new Uint8Array(data.length);
  const n = data.length >>> 2;
  const inView = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const outView = new DataView(out.buffer);

  let key = initialKey >>> 0;
  let seed = 0xeeeeeeee;

  for (let i = 0; i < n; i++) {
    seed = (seed + STORM_TABLE[0x400 + (key & 0xff)]) >>> 0;
    const ch = inView.getUint32(i * 4, true);
    const enc = (ch ^ ((key + seed) >>> 0)) >>> 0;
    key = (((((~key << 0x15) >>> 0) + 0x11111111) >>> 0) | (key >>> 0x0b)) >>> 0;
    seed = (ch + seed + ((seed << 5) >>> 0) + 3) >>> 0;
    outView.setUint32(i * 4, enc, true);
  }

  for (let i = n * 4; i < data.length; i++) {
    out[i] = data[i];
  }

  return out;
}

const KEY_HASH_TABLE = mpqHash('(hash table)', 3);
const KEY_BLOCK_TABLE = mpqHash('(block table)', 3);

// ============================================================================
// Archive Types
// ============================================================================

export interface MpqHeader {
  readonly headerSize: number;
  readonly archiveSize: number;
  readonly formatVersion: number;
  readonly blockShift: number;
  readonly sectorSize: number;
  readonly hashTableOffset: number;
  readonly blockTableOffset: number;
  readonly hashTableEntries: number;
  readonly blockTableEntries: number;
}

export interface MpqFileMeta {
  readonly hashIndex: number;
  readonly blockIndex: number;
  readonly offset: number;
  readonly compressedSize: number;
  readonly fileSize: number;
  readonly flags: number;
}

/**
 * Unrecognized MPQ entry preserved verbatim (hash slot + raw block payload)
 * so unknown/future TH4 streams survive archive rebuilds untouched.
 */
export interface MpqUnknownEntry {
  readonly hashIndex: number;
  readonly hashA: number;
  readonly hashB: number;
  readonly locale: number;
  readonly platform: number;
  readonly fileSize: number;
  readonly flags: number;
  readonly rawCompressedData: Uint8Array;
}

export interface MpqArchive {
  readonly header: MpqHeader;
  readonly files: Map<string, Uint8Array>;
  readonly fileMeta: Map<string, MpqFileMeta>;
  readonly unknownEntries: readonly MpqUnknownEntry[];
}

export interface ParseMpqOptions {
  /** Optional extra filenames to recognize alongside `KNOWN_ARCHIVE_NAMES`. */
  readonly extraKnownNames?: readonly string[];
}

export interface BuildMpqOptions {
  /** Compress sectors with PKWARE DCL binary implode (`dict_bits = 6`). Default: `true`. */
  readonly compress?: boolean;
  /** Optional raw unknown entries to preserve verbatim alongside named files. */
  readonly unknownEntries?: readonly MpqUnknownEntry[];
}

export type BuildMpqInput =
  | MpqArchive
  | ReadonlyMap<string, Uint8Array>
  | Readonly<Record<string, Uint8Array>>;

// ============================================================================
// Parser
// ============================================================================

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  return new Uint8Array(input);
}

const DEFAULT_HASH_LOOKUP = new Map<string, string>();
for (const name of KNOWN_ARCHIVE_NAMES) {
  DEFAULT_HASH_LOOKUP.set(`${mpqHash(name, 1)}:${mpqHash(name, 2)}`, name);
}

/**
 * Parse a Storm MPQ v1 archive from an `ArrayBuffer` or `Uint8Array`.
 */
export function parseMpq(
  buffer: ArrayBuffer | Uint8Array,
  options: ParseMpqOptions = {},
): MpqArchive {
  const raw = toUint8Array(buffer);
  if (raw.length < MPQ_HEADER_SIZE) {
    throw new RangeError(`Buffer too small for MPQ header: ${raw.length} bytes`);
  }

  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== MPQ_MAGIC) {
    throw new Error(`Invalid MPQ magic: 0x${magic.toString(16).padStart(8, '0')}`);
  }

  const headerSize = view.getUint32(4, true);
  const archiveSize = view.getUint32(8, true);
  const formatVersion = view.getUint16(12, true);
  const blockShift = view.getUint16(14, true);
  const hashTableOffset = view.getUint32(16, true);
  const blockTableOffset = view.getUint32(20, true);
  const hashTableEntries = view.getUint32(24, true);
  const blockTableEntries = view.getUint32(28, true);
  const sectorSize = 512 << blockShift;

  const header: MpqHeader = {
    headerSize,
    archiveSize,
    formatVersion,
    blockShift,
    sectorSize,
    hashTableOffset,
    blockTableOffset,
    hashTableEntries,
    blockTableEntries,
  };

  const hashBytesLen = hashTableEntries * 16;
  const blockBytesLen = blockTableEntries * 16;
  if (hashTableOffset + hashBytesLen > raw.length) {
    throw new RangeError('MPQ hash table extends past end of buffer');
  }
  if (blockTableOffset + blockBytesLen > raw.length) {
    throw new RangeError('MPQ block table extends past end of buffer');
  }

  const htPlain = mpqDecrypt(
    raw.subarray(hashTableOffset, hashTableOffset + hashBytesLen),
    KEY_HASH_TABLE,
  );
  const btPlain = mpqDecrypt(
    raw.subarray(blockTableOffset, blockTableOffset + blockBytesLen),
    KEY_BLOCK_TABLE,
  );

  const htView = new DataView(htPlain.buffer);
  const btView = new DataView(btPlain.buffer);

  let lookup = DEFAULT_HASH_LOOKUP;
  if (options.extraKnownNames && options.extraKnownNames.length > 0) {
    lookup = new Map(DEFAULT_HASH_LOOKUP);
    for (const name of options.extraKnownNames) {
      lookup.set(`${mpqHash(name, 1)}:${mpqHash(name, 2)}`, name);
    }
  }

  const files = new Map<string, Uint8Array>();
  const fileMeta = new Map<string, MpqFileMeta>();
  const unknownEntries: MpqUnknownEntry[] = [];

  for (let hIdx = 0; hIdx < hashTableEntries; hIdx++) {
    const hOff = hIdx * 16;
    const hashA = htView.getUint32(hOff, true);
    const hashB = htView.getUint32(hOff + 4, true);
    const locale = htView.getUint16(hOff + 8, true);
    const platform = htView.getUint16(hOff + 10, true);
    const blkIdx = htView.getUint32(hOff + 12, true);

    if (blkIdx >= HASH_SLOT_DELETED) {
      continue;
    }
    if (blkIdx >= blockTableEntries) {
      throw new RangeError(`MPQ hash slot ${hIdx} references out-of-range block ${blkIdx}`);
    }

    const bOff = blkIdx * 16;
    const offset = btView.getUint32(bOff, true);
    const compressedSize = btView.getUint32(bOff + 4, true);
    const fileSize = btView.getUint32(bOff + 8, true);
    const flags = btView.getUint32(bOff + 12, true);

    const knownName = lookup.get(`${hashA}:${hashB}`);
    if (knownName === undefined) {
      if (offset + compressedSize > raw.length) {
        throw new RangeError(
          `Unknown MPQ entry at hash slot ${hIdx} extends past end of buffer`,
        );
      }
      unknownEntries.push({
        hashIndex: hIdx,
        hashA,
        hashB,
        locale,
        platform,
        fileSize,
        flags,
        rawCompressedData: raw.slice(offset, offset + compressedSize),
      });
      continue;
    }

    if ((flags & MPQ_FILE_ENCRYPTED) !== 0) {
      throw new Error(`Unsupported MPQ-level encryption on stream "${knownName}"`);
    }

    let fileBytes: Uint8Array;
    if (fileSize === 0) {
      fileBytes = new Uint8Array(0);
    } else if ((flags & MPQ_FILE_IMPLODE) !== 0) {
      const nSec = Math.ceil(fileSize / sectorSize);
      const secTableBytes = (nSec + 1) * 4;
      if (offset + secTableBytes > raw.length) {
        throw new RangeError(`Sector table for "${knownName}" extends past end of buffer`);
      }

      const secOffs = new Uint32Array(nSec + 1);
      for (let s = 0; s <= nSec; s++) {
        secOffs[s] = view.getUint32(offset + s * 4, true);
      }

      fileBytes = new Uint8Array(fileSize);
      let writePos = 0;
      for (let s = 0; s < nSec; s++) {
        const sStart = offset + secOffs[s];
        const sEnd = offset + secOffs[s + 1];
        if (sEnd < sStart || sEnd > raw.length) {
          throw new RangeError(
            `Sector ${s} of "${knownName}" has invalid range [${sStart}, ${sEnd})`,
          );
        }

        const sData = raw.subarray(sStart, sEnd);
        const expectLen = Math.min(sectorSize, fileSize - s * sectorSize);
        if (sData.length < expectLen) {
          const dec = pkwareExplode(sData, expectLen);
          if (dec.length !== expectLen) {
            throw new Error(
              `"${knownName}" sector ${s}: exploded ${dec.length} bytes, expected ${expectLen}`,
            );
          }
          fileBytes.set(dec, writePos);
        } else {
          fileBytes.set(sData.subarray(0, expectLen), writePos);
        }
        writePos += expectLen;
      }
    } else {
      if (offset + fileSize > raw.length) {
        throw new RangeError(`Uncompressed stream "${knownName}" extends past end of buffer`);
      }
      fileBytes = raw.slice(offset, offset + fileSize);
    }

    files.set(knownName, fileBytes);
    fileMeta.set(knownName, {
      hashIndex: hIdx,
      blockIndex: blkIdx,
      offset,
      compressedSize,
      fileSize,
      flags,
    });
  }

  return {
    header,
    files,
    fileMeta,
    unknownEntries,
  };
}

// ============================================================================
// Builder
// ============================================================================

function isMpqArchive(input: BuildMpqInput): input is MpqArchive {
  return (
    typeof input === 'object' &&
    input !== null &&
    'files' in input &&
    input.files instanceof Map &&
    'unknownEntries' in input &&
    Array.isArray(input.unknownEntries)
  );
}

/**
 * Build a 100% TH4-compatible Storm MPQ v1 archive.
 *
 * Accepts either a parsed `MpqArchive` (preserving its `unknownEntries` untouched),
 * a `Map<string, Uint8Array>`, or a plain `{ [name]: Uint8Array }` object.
 */
export function buildMpq(
  input: BuildMpqInput,
  options: BuildMpqOptions = {},
): Uint8Array {
  const compress = options.compress ?? true;

  let fileEntries: Array<[string, Uint8Array]>;
  let unknownEntries: readonly MpqUnknownEntry[];

  if (isMpqArchive(input)) {
    fileEntries = Array.from(input.files.entries());
    unknownEntries = options.unknownEntries ?? input.unknownEntries;
  } else if (input instanceof Map) {
    fileEntries = Array.from(input.entries());
    unknownEntries = options.unknownEntries ?? [];
  } else {
    fileEntries = Object.entries(input);
    unknownEntries = options.unknownEntries ?? [];
  }

  const hashCnt = MPQ_TABLE_ENTRIES;
  const blkCnt = MPQ_TABLE_ENTRIES;
  const blkShift = MPQ_DEFAULT_BLOCK_SHIFT;
  const secSize = 512 << blkShift; // 4096
  const blkOff = MPQ_BLOCK_TABLE_OFFSET; // 0x68
  const hashOff = MPQ_HASH_TABLE_OFFSET; // 0x8068
  const dataStart = MPQ_DATA_START_OFFSET; // 0x10068

  const totalEntries = unknownEntries.length + fileEntries.length;
  if (totalEntries > blkCnt) {
    throw new RangeError(`Too many MPQ entries (${totalEntries} > ${blkCnt})`);
  }

  // Initialize empty hash table (0xFF filled) and zeroed block table
  const htPlain = new Uint8Array(hashCnt * 16);
  htPlain.fill(0xff);
  const htView = new DataView(htPlain.buffer);

  const btPlain = new Uint8Array(blkCnt * 16);
  const btView = new DataView(btPlain.buffer);

  const payloadChunks: Uint8Array[] = [];
  let payloadLen = 0;
  let nextBlkIdx = 0;

  // 1. Place preserved unknown entries first at their exact original hash slots
  for (const unk of unknownEntries) {
    const blkIdx = nextBlkIdx++;
    const fileOff = dataStart + payloadLen;
    const csz = unk.rawCompressedData.length;

    payloadChunks.push(unk.rawCompressedData);
    payloadLen += csz;

    const bOff = blkIdx * 16;
    btView.setUint32(bOff, fileOff, true);
    btView.setUint32(bOff + 4, csz, true);
    btView.setUint32(bOff + 8, unk.fileSize, true);
    btView.setUint32(bOff + 12, unk.flags, true);

    let slot = unk.hashIndex & (hashCnt - 1);
    while (htView.getUint32(slot * 16 + 12, true) !== HASH_SLOT_EMPTY) {
      slot = (slot + 1) & (hashCnt - 1);
    }
    const hOff = slot * 16;
    htView.setUint32(hOff, unk.hashA, true);
    htView.setUint32(hOff + 4, unk.hashB, true);
    htView.setUint16(hOff + 8, unk.locale, true);
    htView.setUint16(hOff + 10, unk.platform, true);
    htView.setUint32(hOff + 12, blkIdx, true);
  }

  // 2. Encode and insert known named streams
  for (const [name, data] of fileEntries) {
    const blkIdx = nextBlkIdx++;
    const fsz = data.length;
    const fileOff = dataStart + payloadLen;

    let flags: number;
    let fileBlob: Uint8Array;

    if (compress && fsz > 0) {
      flags = (MPQ_FILE_EXISTS | MPQ_FILE_IMPLODE) >>> 0;
      const nSec = Math.ceil(fsz / secSize);
      const secTblSize = (nSec + 1) * 4;
      const secOffs = new Uint32Array(nSec + 1);
      secOffs[0] = secTblSize;

      const sectors: Uint8Array[] = [];
      let secTotalBytes = 0;

      for (let s = 0; s < nSec; s++) {
        const chunk = data.subarray(s * secSize, Math.min(fsz, (s + 1) * secSize));
        const comp = pkwareImplode(chunk, 6);
        // Exact TH4 PkwareCompress rule (0x01E4C01C): store compressed iff strictly smaller
        const stored = comp.length < chunk.length ? comp : chunk;
        sectors.push(stored);
        secTotalBytes += stored.length;
        secOffs[s + 1] = secTblSize + secTotalBytes;
      }

      fileBlob = new Uint8Array(secTblSize + secTotalBytes);
      const secTblView = new DataView(fileBlob.buffer);
      for (let s = 0; s <= nSec; s++) {
        secTblView.setUint32(s * 4, secOffs[s], true);
      }
      let pos = secTblSize;
      for (const sec of sectors) {
        fileBlob.set(sec, pos);
        pos += sec.length;
      }
    } else {
      flags = MPQ_FILE_EXISTS;
      fileBlob = data;
    }

    const csz = fileBlob.length;
    payloadChunks.push(fileBlob);
    payloadLen += csz;

    const bOff = blkIdx * 16;
    btView.setUint32(bOff, fileOff, true);
    btView.setUint32(bOff + 4, csz, true);
    btView.setUint32(bOff + 8, fsz, true);
    btView.setUint32(bOff + 12, flags, true);

    const h0 = mpqHash(name, 0) & (hashCnt - 1);
    const hA = mpqHash(name, 1);
    const hB = mpqHash(name, 2);

    let slot = h0;
    while (htView.getUint32(slot * 16 + 12, true) !== HASH_SLOT_EMPTY) {
      slot = (slot + 1) & (hashCnt - 1);
    }

    const hOff = slot * 16;
    htView.setUint32(hOff, hA, true);
    htView.setUint32(hOff + 4, hB, true);
    htView.setUint16(hOff + 8, 0, true);
    htView.setUint16(hOff + 10, 0, true);
    htView.setUint32(hOff + 12, blkIdx, true);
  }

  const archiveSize = dataStart + payloadLen;
  const out = new Uint8Array(archiveSize);
  const outView = new DataView(out.buffer);

  // Header (0x00..0x20), followed by 72 zero bytes (0x20..0x68)
  outView.setUint32(0, MPQ_MAGIC, true);
  outView.setUint32(4, MPQ_HEADER_SIZE, true);
  outView.setUint32(8, archiveSize, true);
  outView.setUint16(12, 0, true); // fmt_ver = 0 (MPQ v1)
  outView.setUint16(14, blkShift, true);
  outView.setUint32(16, hashOff, true);
  outView.setUint32(20, blkOff, true);
  outView.setUint32(24, hashCnt, true);
  outView.setUint32(28, blkCnt, true);

  // Encrypted block table (0x68..0x8068) & hash table (0x8068..0x10068)
  out.set(mpqEncrypt(btPlain, KEY_BLOCK_TABLE), blkOff);
  out.set(mpqEncrypt(htPlain, KEY_HASH_TABLE), hashOff);

  // File payloads (0x10068+)
  let writePos = dataStart;
  for (const chunk of payloadChunks) {
    out.set(chunk, writePos);
    writePos += chunk.length;
  }

  return out;
}

// ============================================================================
// Single-Player Session Strip Helper
// ============================================================================

/**
 * Returns true if the MPQ stream name is an SP active dungeon session file
 * (`game`, `perml*`, `templ*`) that causes TH4 `LoadGame` to override `sphero`.
 */
export function isSpSessionFile(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === 'game' || lower.startsWith('perml') || lower.startsWith('templ');
}

/**
 * List any active SP session stream names currently present in `archive`.
 */
export function getSpSessionFileNames(archive: MpqArchive): string[] {
  const matched: string[] = [];
  for (const name of archive.files.keys()) {
    if (isSpSessionFile(name)) {
      matched.push(name);
    }
  }
  return matched;
}

/**
 * Return a shallow copy of `archive` with SP session streams (`game`, `perml*`, `templ*`)
 * stripped so edited `sphero` changes take effect immediately in Town on next load.
 * Preserves all hero/auxiliary streams and unknown MPQ entries untouched.
 */
export function stripSpSessionFiles(archive: MpqArchive): MpqArchive {
  const files = new Map<string, Uint8Array>();
  const fileMeta = new Map<string, MpqFileMeta>();

  for (const [name, data] of archive.files.entries()) {
    if (isSpSessionFile(name)) {
      continue;
    }
    files.set(name, data);
    const meta = archive.fileMeta.get(name);
    if (meta !== undefined) {
      fileMeta.set(name, meta);
    }
  }

  return {
    header: archive.header,
    files,
    fileMeta,
    unknownEntries: [...archive.unknownEntries],
  };
}
