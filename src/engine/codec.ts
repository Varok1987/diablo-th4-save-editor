/**
 * Diablo 1 / Diablo: The Hell 4 Save Stream Codec.
 *
 * Verified against TH4.exe v0.872:
 *   - `codec_decode`   @ 0x01DB1870
 *   - `codec_encode`   @ 0x01DB199A
 *   - `codec_init_key` @ 0x01DB1B18 (MSVC `srand(0x7058)`, password `"xrgyrkj1"`)
 *   - Broken D1 SHA-0  @ 0x01FE74D5 (LE u32 words, no ROL1 in schedule, signed `sar` in `SHA1CircularShift`)
 *
 * 100% browser-native (Uint8Array / DataView only, zero Node dependencies).
 */

export const TH4_CODEC_PASSWORD = 'xrgyrkj1';

const CODEC_BLOCK_SIZE = 64;
const CODEC_FOOTER_SIZE = 8;
const CODEC_RAND_KEY_SIZE = 0x88; // 136 bytes
const CODEC_SEED_INIT = 0x7058;

/**
 * Exact TH4 / Diablo 1 `SHA1CircularShift` quirk (`0x01FE7574`, `0x01FE759A`):
 * uses signed arithmetic right shift (`>>`, x86 `sar`) instead of unsigned (`>>>`)
 * across all 4 SHA rounds.
 */
function sarRotl32(val: number, bits: number): number {
  return ((val << bits) | (val >> (32 - bits))) >>> 0;
}

/**
 * Broken Diablo 1 / TH4 SHA-0 context (raw LE u32 blocks, no ROL1, signed `sar` shift,
 * raw LE u32 20-byte state readout without SHA padding/finalization).
 */
export class D1Sha0 {
  private readonly state = new Uint32Array([
    0x67452301,
    0xefcdab89,
    0x98badcfe,
    0x10325476,
    0xc3d2e1f0,
  ]);

  private readonly w = new Uint32Array(80);

  updateBlock(block64: Uint8Array, offset = 0): void {
    if (offset < 0 || offset + CODEC_BLOCK_SIZE > block64.length) {
      throw new RangeError('D1Sha0.updateBlock requires 64 bytes from offset');
    }

    const view = new DataView(
      block64.buffer,
      block64.byteOffset + offset,
      CODEC_BLOCK_SIZE,
    );
    const w = this.w;

    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(i * 4, true);
    }
    for (let i = 16; i < 80; i++) {
      w[i] = (w[i - 16] ^ w[i - 14] ^ w[i - 8] ^ w[i - 3]) >>> 0;
    }

    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];
    let e = this.state[4];

    for (let i = 0; i < 80; i++) {
      let f: number;
      let k: number;
      if (i < 20) {
        f = ((b & c) | (~b & d)) >>> 0;
        k = 0x5a827999;
      } else if (i < 40) {
        f = (b ^ c ^ d) >>> 0;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = ((b & c) | (b & d) | (c & d)) >>> 0;
        k = 0x8f1bbcdc;
      } else {
        f = (b ^ c ^ d) >>> 0;
        k = 0xca62c1d6;
      }

      const temp = (sarRotl32(a, 5) + f + e + w[i] + k) >>> 0;
      e = d;
      d = c;
      c = sarRotl32(b, 30);
      b = a;
      a = temp;
    }

    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
    this.state[4] = (this.state[4] + e) >>> 0;
  }

  digest(): Uint8Array {
    const out = new Uint8Array(20);
    const view = new DataView(out.buffer);
    for (let i = 0; i < 5; i++) {
      view.setUint32(i * 4, this.state[i], true);
    }
    return out;
  }

  firstWord(): number {
    return this.state[0];
  }
}

function encodeAscii(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

/**
 * Initialize a TH4 codec D1Sha0 context from MSVC `srand(0x7058)` + password.
 */
export function codecInitKey(password: string | Uint8Array = TH4_CODEC_PASSWORD): D1Sha0 {
  const pwBytes = typeof password === 'string' ? encodeAscii(password) : password;
  if (pwBytes.length === 0) {
    throw new Error('Codec password must not be empty');
  }

  let seed = CODEC_SEED_INIT;
  const randKey = new Uint8Array(CODEC_RAND_KEY_SIZE);
  for (let i = 0; i < CODEC_RAND_KEY_SIZE; i++) {
    seed = (Math.imul(seed, 0x343fd) + 0x269ec3) >>> 0;
    randKey[i] = (seed >>> 16) & 0xff;
  }

  const pwBuf = new Uint8Array(CODEC_BLOCK_SIZE);
  for (let i = 0; i < CODEC_BLOCK_SIZE; i++) {
    pwBuf[i] = pwBytes[i % pwBytes.length];
  }

  const pwSha = new D1Sha0();
  pwSha.updateBlock(pwBuf);
  const dig = pwSha.digest();

  for (let i = 0; i < CODEC_RAND_KEY_SIZE; i++) {
    randKey[i] ^= dig[i % 20];
  }

  const ctx = new D1Sha0();
  ctx.updateBlock(randKey, 72);
  return ctx;
}

/**
 * Compute exact encoded byte length for a plaintext payload of `plainLen` bytes.
 */
export function codecEncodedSize(plainLen: number): number {
  const padded = plainLen === 0 ? CODEC_BLOCK_SIZE : (plainLen + 63) & ~63;
  return padded + CODEC_FOOTER_SIZE;
}

export interface CodecDecodeResult {
  /** Decoded plaintext bytes (trimmed using footer `lastChunkSize`). */
  readonly data: Uint8Array;
  /** True iff footer checksum matches expected D1 SHA-0 state[0], errorByte === 0, and lastChunkSize is valid. */
  readonly valid: boolean;
  /** Checksum read from the 8-byte footer (LE u32). */
  readonly checksum: number;
  /** Expected checksum computed from the decoded plaintext stream (LE u32). */
  readonly expectedChecksum: number;
  /** Footer error flag byte (expected 0). */
  readonly errorByte: number;
  /** Valid byte count in the final 64-byte block (0..64). */
  readonly lastChunkSize: number;
}

/**
 * Decode a TH4 codec-encrypted stream and verify its 8-byte D1 SHA-0 footer.
 */
export function codecDecode(
  bytes: Uint8Array,
  password: string | Uint8Array = TH4_CODEC_PASSWORD,
): CodecDecodeResult {
  if (bytes.length <= CODEC_FOOTER_SIZE || ((bytes.length - CODEC_FOOTER_SIZE) & 0x3f) !== 0) {
    throw new RangeError(`Invalid TH4 codec buffer size: ${bytes.length}`);
  }

  const ctx = codecInitKey(password);
  const bodyLen = bytes.length - CODEC_FOOTER_SIZE;
  const out = new Uint8Array(bodyLen);
  const blk = new Uint8Array(CODEC_BLOCK_SIZE);

  for (let off = 0; off < bodyLen; off += CODEC_BLOCK_SIZE) {
    const dst = ctx.digest();
    for (let j = 0; j < CODEC_BLOCK_SIZE; j++) {
      blk[j] = bytes[off + j] ^ dst[j % 20];
    }
    ctx.updateBlock(blk);
    out.set(blk, off);
  }

  const footer = new DataView(
    bytes.buffer,
    bytes.byteOffset + bodyLen,
    CODEC_FOOTER_SIZE,
  );
  const checksum = footer.getUint32(0, true);
  const errorByte = footer.getUint8(4);
  const lastChunkSize = footer.getUint8(5);
  const expectedChecksum = ctx.firstWord();

  const lastSizeValid =
    bodyLen === CODEC_BLOCK_SIZE
      ? lastChunkSize <= CODEC_BLOCK_SIZE
      : lastChunkSize >= 1 && lastChunkSize <= CODEC_BLOCK_SIZE;

  const valid = errorByte === 0 && lastSizeValid && checksum === expectedChecksum;
  const trimmedLen = Math.max(0, Math.min(bodyLen, bodyLen - CODEC_BLOCK_SIZE + lastChunkSize));

  return {
    data: out.subarray(0, trimmedLen).slice(),
    valid,
    checksum,
    expectedChecksum,
    errorByte,
    lastChunkSize,
  };
}

/**
 * Encode plaintext bytes with the TH4 codec (64-byte plaintext-chained XOR + 8-byte footer).
 */
export function codecEncode(
  plain: Uint8Array,
  password: string | Uint8Array = TH4_CODEC_PASSWORD,
): Uint8Array {
  const ctx = codecInitKey(password);
  const n = plain.length;
  const totalLen = codecEncodedSize(n);
  const out = new Uint8Array(totalLen);
  const chunk = new Uint8Array(CODEC_BLOCK_SIZE);

  let lastChunkSize = 0;
  let off = 0;

  while (off < n || n === 0) {
    const remaining = Math.min(CODEC_BLOCK_SIZE, n - off);
    lastChunkSize = remaining;
    chunk.fill(0);
    if (remaining > 0) {
      chunk.set(plain.subarray(off, off + remaining), 0);
    }

    const dst = ctx.digest();
    ctx.updateBlock(chunk);
    for (let j = 0; j < CODEC_BLOCK_SIZE; j++) {
      out[off + j] = chunk[j] ^ dst[j % 20];
    }

    off += CODEC_BLOCK_SIZE;
    if (n === 0) {
      break;
    }
  }

  const footer = new DataView(
    out.buffer,
    out.byteOffset + totalLen - CODEC_FOOTER_SIZE,
    CODEC_FOOTER_SIZE,
  );
  footer.setUint32(0, ctx.firstWord(), true);
  footer.setUint8(4, 0);
  footer.setUint8(5, lastChunkSize);
  footer.setUint16(6, 0, true);

  return out;
}
