/**
 * PKWARE DCL (Data Compression Library) binary-mode explode & implode.
 *
 * Verified against TH4.exe v0.869 (`PkwareCompress` @ 0x01E4BFA1,
 * `LenBase` @ 0x03F81080, `lit_mode = 0`, `dict_bits = 6` -> 4096-byte window).
 *
 * 100% browser-native (Uint8Array only, zero Node dependencies).
 */

export type PkwareDictBits = 4 | 5 | 6;

const LEN_BASE = new Uint16Array([
  2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264,
]);

const LEN_EXTRA = new Uint8Array([
  0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8,
]);

const LEN_CODE_BITS = new Uint8Array([
  3, 2, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 7, 7,
]);

const LEN_CODE_VALS = new Uint8Array([
  0x05, 0x03, 0x01, 0x06, 0x0a, 0x02, 0x0c, 0x14,
  0x04, 0x18, 0x08, 0x30, 0x10, 0x20, 0x40, 0x00,
]);

const DIST_CODE_BITS = new Uint8Array([
  2, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6,
  6, 6, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7,
  7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7,
  8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
]);

const DIST_CODE_VALS = new Uint8Array([
  0x03, 0x0d, 0x05, 0x19, 0x09, 0x11, 0x01, 0x3e,
  0x1e, 0x2e, 0x0e, 0x36, 0x16, 0x26, 0x06, 0x3a,
  0x1a, 0x2a, 0x0a, 0x32, 0x12, 0x22, 0x42, 0x02,
  0x7c, 0x3c, 0x5c, 0x1c, 0x6c, 0x2c, 0x4c, 0x0c,
  0x74, 0x34, 0x54, 0x14, 0x64, 0x24, 0x44, 0x04,
  0x78, 0x38, 0x58, 0x18, 0x68, 0x28, 0x48, 0x08,
  0xf0, 0x70, 0xb0, 0x30, 0xd0, 0x50, 0x90, 0x10,
  0xe0, 0x60, 0xa0, 0x20, 0xc0, 0x40, 0x80, 0x00,
]);

const LEN_MAX_BITS = 7;
const LEN_MASK = (1 << LEN_MAX_BITS) - 1;
const DIST_MAX_BITS = 8;
const DIST_MASK = (1 << DIST_MAX_BITS) - 1;

const EOS_LENGTH = 519;
const MAX_MATCH_LEN = 518;
const MAX_DIST_LEN2 = 256;

interface DecodeTable {
  readonly sym: Uint8Array;
  readonly bits: Uint8Array;
}

function buildDecodeTable(
  bitsList: Uint8Array,
  valsList: Uint8Array,
  maxBits: number,
): DecodeTable {
  const size = 1 << maxBits;
  const sym = new Uint8Array(size);
  const bits = new Uint8Array(size);
  for (let s = 0; s < bitsList.length; s++) {
    const nb = bitsList[s];
    const val = valsList[s];
    const step = 1 << nb;
    for (let v = val; v < size; v += step) {
      sym[v] = s;
      bits[v] = nb;
    }
  }
  return { sym, bits };
}

const LEN_TABLE = buildDecodeTable(LEN_CODE_BITS, LEN_CODE_VALS, LEN_MAX_BITS);
const DIST_TABLE = buildDecodeTable(DIST_CODE_BITS, DIST_CODE_VALS, DIST_MAX_BITS);

// Precompute length -> (sym, extraVal, extraBits) for lengths 2..519
const LEN_ENC_SYM = new Uint8Array(520);
const LEN_ENC_EXTRA = new Uint16Array(520);
const LEN_ENC_EBITS = new Uint8Array(520);

for (let sym = 0; sym < 16; sym++) {
  const base = LEN_BASE[sym];
  const eb = LEN_EXTRA[sym];
  const count = 1 << eb;
  for (let off = 0; off < count; off++) {
    const len = base + off;
    if (len <= 519) {
      LEN_ENC_SYM[len] = sym;
      LEN_ENC_EXTRA[len] = off;
      LEN_ENC_EBITS[len] = eb;
    }
  }
}

/**
 * Decompress a PKWARE DCL binary-mode (`lit_mode = 0`) compressed stream.
 */
export function pkwareExplode(src: Uint8Array, expectedSize?: number): Uint8Array {
  if (src.length < 2) {
    throw new Error('PKWARE DCL stream too short');
  }

  const litMode = src[0];
  const dictBits = src[1];
  if (litMode !== 0 || (dictBits !== 4 && dictBits !== 5 && dictBits !== 6)) {
    throw new Error(
      `Unsupported PKWARE DCL header: lit_mode=${litMode}, dict_bits=${dictBits}`,
    );
  }

  let pos = 2;
  const srcLen = src.length;
  let bitbuf = 0;
  let bitcnt = 0;
  let eofPadBytes = 0;

  const ensure = (k: number): void => {
    while (bitcnt < k) {
      if (pos < srcLen) {
        bitbuf |= src[pos++] << bitcnt;
      } else {
        eofPadBytes++;
        if (eofPadBytes > 4) {
          throw new Error('Unexpected end of PKWARE DCL stream');
        }
      }
      bitcnt += 8;
    }
  };

  const getBits = (k: number): number => {
    ensure(k);
    const val = bitbuf & ((1 << k) - 1);
    bitbuf >>>= k;
    bitcnt -= k;
    return val;
  };

  let capacity = expectedSize && expectedSize > 0 ? expectedSize : Math.max(256, srcLen * 2);
  let out = new Uint8Array(capacity);
  let outLen = 0;

  const ensureOut = (need: number): void => {
    const required = outLen + need;
    if (required <= capacity) return;
    let nextCap = capacity;
    while (nextCap < required) {
      nextCap *= 2;
    }
    const grown = new Uint8Array(nextCap);
    grown.set(out.subarray(0, outLen));
    out = grown;
    capacity = nextCap;
  };

  while (true) {
    if (getBits(1) === 0) {
      ensureOut(1);
      out[outLen++] = getBits(8);
    } else {
      ensure(LEN_MAX_BITS);
      const lIdx = bitbuf & LEN_MASK;
      const sym = LEN_TABLE.sym[lIdx];
      const nb = LEN_TABLE.bits[lIdx];
      bitbuf >>>= nb;
      bitcnt -= nb;

      let length = LEN_BASE[sym];
      const extra = LEN_EXTRA[sym];
      if (extra !== 0) {
        length += getBits(extra);
      }
      if (length === EOS_LENGTH) {
        break;
      }

      ensure(DIST_MAX_BITS);
      const dIdx = bitbuf & DIST_MASK;
      const dsym = DIST_TABLE.sym[dIdx];
      const dnb = DIST_TABLE.bits[dIdx];
      bitbuf >>>= dnb;
      bitcnt -= dnb;

      const dist =
        length === 2
          ? (dsym << 2) + getBits(2) + 1
          : (dsym << dictBits) + getBits(dictBits) + 1;

      const start = outLen - dist;
      if (start < 0) {
        throw new Error(
          `Invalid PKWARE distance ${dist} at output offset ${outLen}`,
        );
      }

      ensureOut(length);
      for (let i = 0; i < length; i++) {
        out[outLen] = out[start + i];
        outLen++;
      }
    }
  }

  return out.subarray(0, outLen).slice();
}

/**
 * Compress bytes with PKWARE DCL binary-mode implode (`lit_mode = 0`, default `dictBits = 6`).
 */
export function pkwareImplode(
  src: Uint8Array,
  dictBits: PkwareDictBits = 6,
): Uint8Array {
  if (dictBits !== 4 && dictBits !== 5 && dictBits !== 6) {
    throw new RangeError(`Invalid PKWARE dictBits: ${String(dictBits)} (expected 4, 5, or 6)`);
  }

  const n = src.length;
  const maxDist = 1 << (dictBits + 6);
  const dictMask = (1 << dictBits) - 1;

  let capacity = Math.max(64, n + (n >>> 2) + 16);
  let out = new Uint8Array(capacity);
  let outLen = 0;

  const pushByte = (b: number): void => {
    if (outLen >= capacity) {
      capacity *= 2;
      const grown = new Uint8Array(capacity);
      grown.set(out.subarray(0, outLen));
      out = grown;
    }
    out[outLen++] = b & 0xff;
  };

  // PKWARE DCL binary-mode header: lit_mode=0, dict_bits
  pushByte(0);
  pushByte(dictBits);

  let bitbuf = 0;
  let bitcnt = 0;

  const putBits = (val: number, k: number): void => {
    bitbuf |= (val & ((1 << k) - 1)) << bitcnt;
    bitcnt += k;
    while (bitcnt >= 8) {
      pushByte(bitbuf & 0xff);
      bitbuf >>>= 8;
      bitcnt -= 8;
    }
  };

  // Exact 3-byte hash chain keyed by 24-bit integer ((b0 << 16) | (b1 << 8) | b2)
  const head3 = new Map<number, number[]>();

  let i = 0;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;

    if (i + 3 <= n) {
      const key = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
      const chain = head3.get(key);
      if (chain !== undefined) {
        const startIdx = Math.max(0, chain.length - 32);
        const limit = Math.min(MAX_MATCH_LEN, n - i);
        for (let ci = chain.length - 1; ci >= startIdx; ci--) {
          const p = chain[ci];
          const d = i - p;
          if (d > maxDist) {
            break;
          }
          if (bestLen >= 3 && i + bestLen < n && src[p + bestLen] !== src[i + bestLen]) {
            continue;
          }
          let ml = 3;
          while (ml < limit && src[p + ml] === src[i + ml]) {
            ml++;
          }
          if (ml > bestLen) {
            bestLen = ml;
            bestDist = d;
            if (ml === limit) {
              break;
            }
          }
        }
        chain.push(i);
        if (chain.length > 64) {
          chain.splice(0, chain.length - 32);
        }
      } else {
        head3.set(key, [i]);
      }
    }

    // Check length-2 match within 256 bytes if no >=3 match found
    if (bestLen < 3 && i + 2 <= n) {
      const b0 = src[i];
      const b1 = src[i + 1];
      const startSearch = Math.max(0, i - MAX_DIST_LEN2);
      for (let p = i - 1; p >= startSearch; p--) {
        if (src[p] === b0 && src[p + 1] === b1) {
          bestLen = 2;
          bestDist = i - p;
          break;
        }
      }
    }

    if (bestLen >= 2) {
      const sym = LEN_ENC_SYM[bestLen];
      const eVal = LEN_ENC_EXTRA[bestLen];
      const eBits = LEN_ENC_EBITS[bestLen];
      putBits(1, 1);
      putBits(LEN_CODE_VALS[sym], LEN_CODE_BITS[sym]);
      if (eBits !== 0) {
        putBits(eVal, eBits);
      }

      const dMinus1 = bestDist - 1;
      if (bestLen === 2) {
        const dsym = dMinus1 >>> 2;
        putBits(DIST_CODE_VALS[dsym], DIST_CODE_BITS[dsym]);
        putBits(dMinus1 & 0x3, 2);
      } else {
        const dsym = dMinus1 >>> dictBits;
        putBits(DIST_CODE_VALS[dsym], DIST_CODE_BITS[dsym]);
        putBits(dMinus1 & dictMask, dictBits);
      }

      // Index intermediate positions
      const endI = i + bestLen;
      const indexEnd = Math.min(endI, n - 2);
      for (let j = i + 1; j < indexEnd; j++) {
        const k3 = (src[j] << 16) | (src[j + 1] << 8) | src[j + 2];
        const c = head3.get(k3);
        if (c !== undefined) {
          c.push(j);
          if (c.length > 64) {
            c.splice(0, c.length - 32);
          }
        } else {
          head3.set(k3, [j]);
        }
      }
      i = endI;
    } else {
      putBits(0, 1);
      putBits(src[i], 8);
      i++;
    }
  }

  // End-of-stream marker: length 519 (sym = 15, extra = 0xFF)
  putBits(1, 1);
  putBits(LEN_CODE_VALS[15], LEN_CODE_BITS[15]);
  putBits(0xff, 8);
  if (bitcnt > 0) {
    pushByte(bitbuf & 0xff);
  }

  return out.subarray(0, outLen).slice();
}
