import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MPQ_BLOCK_TABLE_OFFSET,
  MPQ_FILE_EXISTS,
  MPQ_FILE_IMPLODE,
  MPQ_HASH_TABLE_OFFSET,
  MPQ_TABLE_ENTRIES,
  buildMpq,
  codecDecode,
  codecEncode,
  codecEncodedSize,
  getSpSessionFileNames,
  parseMpq,
  pkwareExplode,
  pkwareImplode,
  stripSpSessionFiles,
} from '@/engine';

const FIXTURE_PATH = fileURLToPath(
  new URL('./fixtures/th4sp_0.ssv', import.meta.url),
);

function loadFixtureBytes(): Uint8Array {
  const buf = readFileSync(FIXTURE_PATH);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let end = start + len;
  for (let i = start; i < start + len; i++) {
    if (bytes[i] === 0) {
      end = i;
      break;
    }
  }
  return String.fromCharCode(...bytes.subarray(start, end));
}

describe('PKWARE DCL binary implode/explode', () => {
  it('round-trips empty, single-byte, RLE overlapping, and incompressible buffers across dictBits 4/5/6', () => {
    const empty = new Uint8Array(0);
    const single = new Uint8Array([0x5a]);

    // Highly repetitive buffer exercising overlapping LZ77 back-references (dist < len)
    const rle = new Uint8Array(4096);
    for (let i = 0; i < rle.length; i++) {
      rle[i] = i < 1500 ? 0xaa : i < 3000 ? (i & 3) : ((i * 7) & 0xff);
    }

    // Deterministic high-entropy buffer (incompressible)
    const noisy = new Uint8Array(4096);
    let x = 0x12345678;
    for (let i = 0; i < noisy.length; i++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      noisy[i] = (x >>> 24) & 0xff;
    }

    for (const dictBits of [4, 5, 6] as const) {
      for (const sample of [empty, single, rle, noisy]) {
        const comp = pkwareImplode(sample, dictBits);
        expect(comp[0]).toBe(0);
        expect(comp[1]).toBe(dictBits);
        const decomp = pkwareExplode(comp, sample.length);
        expect(decomp).toEqual(sample);
      }
    }

    // Verify repetitive payload actually compresses well
    expect(pkwareImplode(rle, 6).length).toBeLessThan(rle.length / 4);
  });
});

describe('TH4 Codec (Broken D1 SHA-0 + MSVC srand(0x7058))', () => {
  it('round-trips edge-case payload lengths (0, 1, 63, 64, 65, 1000 bytes)', () => {
    for (const len of [0, 1, 63, 64, 65, 1000]) {
      const plain = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        plain[i] = (i * 37 + 13) & 0xff;
      }

      const encoded = codecEncode(plain);
      expect(encoded.length).toBe(codecEncodedSize(len));

      const decoded = codecDecode(encoded);
      expect(decoded.valid).toBe(true);
      expect(decoded.errorByte).toBe(0);
      expect(decoded.checksum).toBe(decoded.expectedChecksum);
      expect(decoded.data).toEqual(plain);
    }
  });

  it('detects tampered ciphertext via footer checksum mismatch without throwing', () => {
    const plain = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const encoded = codecEncode(plain);
    encoded[3] ^= 0x80;

    const decoded = codecDecode(encoded);
    expect(decoded.valid).toBe(false);
    expect(decoded.checksum).not.toBe(decoded.expectedChecksum);
  });
});

describe('Real TH4 v0.869 save archive (tests/fixtures/th4sp_0.ssv)', () => {
  const fixtureRaw = loadFixtureBytes();

  it('parses MPQ v1 header and decodes all 10/10 internal files with valid SHA-0 checksums', () => {
    expect(fixtureRaw.length).toBe(429_230);

    const archive = parseMpq(fixtureRaw);
    expect(archive.header.formatVersion).toBe(0);
    expect(archive.header.sectorSize).toBe(4096);
    expect(archive.header.blockTableOffset).toBe(MPQ_BLOCK_TABLE_OFFSET);
    expect(archive.header.hashTableOffset).toBe(MPQ_HASH_TABLE_OFFSET);
    expect(archive.header.hashTableEntries).toBe(MPQ_TABLE_ENTRIES);
    expect(archive.header.blockTableEntries).toBe(MPQ_TABLE_ENTRIES);
    expect(archive.unknownEntries).toHaveLength(0);
    expect(archive.files.size).toBe(10);

    const decodedLengths = new Map<string, number>();
    const decodedData = new Map<string, Uint8Array>();

    for (const [name, encBytes] of archive.files.entries()) {
      const result = codecDecode(encBytes);
      expect(result.valid, `Stream "${name}" failed SHA-0 checksum`).toBe(true);
      expect(result.errorByte).toBe(0);
      expect(result.checksum).toBe(result.expectedChecksum);
      decodedLengths.set(name, result.data.length);
      decodedData.set(name, result.data);
    }

    // Verified exact decoded lengths from #168
    expect(decodedLengths.get('sphero')).toBe(11_817);
    expect(decodedLengths.get('spstash')).toBe(26_408);
    expect(decodedLengths.get('additionalherodata')).toBe(512);
    expect(decodedLengths.get('spellhotkeys')).toBe(192);
    expect(decodedLengths.get('wpnswp')).toBe(256);
    expect(decodedLengths.get('trans')).toBe(112);

    // Spot-check verified sphero header & hero values from #168
    const sphero = decodedData.get('sphero')!;
    const spheroView = new DataView(sphero.buffer, sphero.byteOffset, sphero.byteLength);
    expect(readAscii(sphero, 0x00, 4)).toBe('4LEH');
    expect(spheroView.getUint32(0x04, true)).toBe(31);
    expect(readAscii(sphero, 0x18, 32)).toBe('asd');
    expect(spheroView.getInt16(0x43, true)).toBe(1); // Level
    expect(spheroView.getBigUint64(0x47, true)).toBe(1572n); // XP
    expect(spheroView.getUint32(0x4f, true)).toBe(225); // Gold
    expect(sphero[0x2e15]).toBe(4); // Easy mode
    expect(spheroView.getUint32(0x2e25, true)).toBe(17); // Monsters killed

    // Spot-check auxiliary streams
    const ahd = decodedData.get('additionalherodata')!;
    const ahdView = new DataView(ahd.buffer, ahd.byteOffset, ahd.byteLength);
    expect(readAscii(ahd, 0x00, 10)).toBe('v0.861');
    expect(ahdView.getInt32(0x14, true)).toBe(1); // 1 unlocked stash tab
    expect(readAscii(decodedData.get('spstash')!, 0, 4)).toBe('HEL4');
    expect(readAscii(decodedData.get('trans')!, 0, 4)).toBe('HEL4');
  });

  it('round-trips all 10/10 streams through codecEncode -> buildMpq -> parseMpq -> codecDecode 100% bit-exact', () => {
    const origArchive = parseMpq(fixtureRaw);
    const origDecoded = new Map<string, Uint8Array>();
    const reEncodedFiles = new Map<string, Uint8Array>();

    for (const [name, encBytes] of origArchive.files.entries()) {
      const dec = codecDecode(encBytes);
      expect(dec.valid).toBe(true);
      origDecoded.set(name, dec.data);

      const reEnc = codecEncode(dec.data);
      // 64-byte-aligned streams have zero trailing padding differences -> bit-identical ciphertext!
      if (dec.data.length % 64 === 0) {
        expect(reEnc, `Aligned stream "${name}" ciphertext mismatch`).toEqual(encBytes);
      }
      reEncodedFiles.set(name, reEnc);
    }

    const rebuiltBytes = buildMpq(reEncodedFiles, { compress: true });
    // Verify 72-byte zero pad between header (0x20) and block table (0x68)
    for (let i = 0x20; i < MPQ_BLOCK_TABLE_OFFSET; i++) {
      expect(rebuiltBytes[i]).toBe(0);
    }

    const reloaded = parseMpq(rebuiltBytes);
    expect(reloaded.header.formatVersion).toBe(0);
    expect(reloaded.header.sectorSize).toBe(4096);
    expect(reloaded.header.blockTableOffset).toBe(MPQ_BLOCK_TABLE_OFFSET);
    expect(reloaded.header.hashTableOffset).toBe(MPQ_HASH_TABLE_OFFSET);
    expect(reloaded.files.size).toBe(origArchive.files.size);
    expect(reloaded.unknownEntries).toHaveLength(0);

    for (const [name, expectedPlain] of origDecoded.entries()) {
      const reloadedEnc = reloaded.files.get(name);
      expect(reloadedEnc, `Missing stream "${name}" in rebuilt MPQ`).toBeDefined();
      expect(reloadedEnc).toEqual(reEncodedFiles.get(name));

      const meta = reloaded.fileMeta.get(name)!;
      expect(meta.flags).toBe((MPQ_FILE_EXISTS | MPQ_FILE_IMPLODE) >>> 0);

      const reloadedDec = codecDecode(reloadedEnc!);
      expect(reloadedDec.valid).toBe(true);
      expect(reloadedDec.data).toEqual(expectedPlain);
    }
  });

  it('strips game, perml*, templ* via stripSpSessionFiles while keeping all hero/aux streams intact', () => {
    const origArchive = parseMpq(fixtureRaw);
    const sessionFiles = getSpSessionFileNames(origArchive);
    expect(sessionFiles).toContain('game');
    expect(sessionFiles.some((n) => n.startsWith('perml') || n.startsWith('templ'))).toBe(true);

    const stripped = stripSpSessionFiles(origArchive);
    expect(getSpSessionFileNames(stripped)).toHaveLength(0);

    const expectedKept = [
      'additionalherodata',
      'spellhotkeys',
      'sphero',
      'spstash',
      'trans',
      'wpnswp',
    ];
    expect(Array.from(stripped.files.keys()).sort()).toEqual(expectedKept);

    // Original archive must remain unmodified (immutability check)
    expect(origArchive.files.size).toBe(10);

    // Rebuild stripped archive and verify all 6 hero/aux files decode bit-exact
    const rebuiltStripped = buildMpq(stripped);
    const reparsed = parseMpq(rebuiltStripped);
    expect(Array.from(reparsed.files.keys()).sort()).toEqual(expectedKept);

    for (const name of expectedKept) {
      const origPlain = codecDecode(origArchive.files.get(name)!).data;
      const newResult = codecDecode(reparsed.files.get(name)!);
      expect(newResult.valid).toBe(true);
      expect(newResult.data).toEqual(origPlain);
    }
  });

  it('preserves unknown MPQ entries verbatim across rebuild and stripSpSessionFiles', () => {
    const unknownName = 'future_th4_mystery_stream';
    const unknownPayload = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 1, 2, 3, 4, 5, 6, 7, 8]);
    const origArchive = parseMpq(fixtureRaw);

    // Build an archive containing all original files PLUS an unrecognized stream
    const withUnknown = new Map(origArchive.files);
    withUnknown.set(unknownName, unknownPayload);
    const syntheticMpq = buildMpq(withUnknown);

    // Parse WITHOUT telling parseMpq about unknownName -> must land in unknownEntries
    const parsed = parseMpq(syntheticMpq);
    expect(parsed.files.has(unknownName)).toBe(false);
    expect(parsed.unknownEntries).toHaveLength(1);

    // Strip SP session files and rebuild -> unknown entry must survive untouched!
    const stripped = stripSpSessionFiles(parsed);
    expect(stripped.unknownEntries).toHaveLength(1);
    const rebuilt = buildMpq(stripped);

    // Re-parse WITH extraKnownNames to verify the preserved raw block decodes 100% bit-exact
    const verified = parseMpq(rebuilt, { extraKnownNames: [unknownName] });
    expect(verified.unknownEntries).toHaveLength(0);
    expect(verified.files.get(unknownName)).toEqual(unknownPayload);
    expect(verified.files.has('game')).toBe(false);
    expect(verified.files.has('sphero')).toBe(true);
  });

  it('falls back to raw uncompressed sector storage when PKWARE compressed >= raw', () => {
    // High-entropy 4096-byte incompressible payload
    const noisy = new Uint8Array(4096);
    let x = 0x9e3779b9;
    for (let i = 0; i < noisy.length; i++) {
      x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
      noisy[i] = (x >>> 24) & 0xff;
    }

    const mpqBytes = buildMpq({ sphero: noisy }, { compress: true });
    const parsed = parseMpq(mpqBytes);
    const meta = parsed.fileMeta.get('sphero')!;

    // Sector table (2 * 4 = 8 bytes) + raw 4096 bytes = 4104 bytes exact
    expect(meta.compressedSize).toBe(8 + 4096);
    expect(meta.fileSize).toBe(4096);
    expect(parsed.files.get('sphero')).toEqual(noisy);
  });
});
