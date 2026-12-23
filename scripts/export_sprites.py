#!/usr/bin/env python3
"""
Static Sprite Atlas Exporter for Diablo: The Hell 4 (v0.872).

Extracts all authentic Diablo / TH4 inventory item sprites referenced by
public/data/items.json and public/data/uniques.json directly from E:\\Diablo\\TH4data.mor
and E:\\Diablo\\TH4.exe (100% read-only on the game directory), decodes Diablo .CEL RLE
frames bottom-up with levels\\towndata\\town.pal, packs them shelf-by-shelf into lossless
WebP sprite atlases (public/sprites/atlas_*.webp), and writes public/sprites/manifest.json.

Verified against TH4.exe v0.872 disassembly:
  - GetObjCursCel (0x01E30F64) & InitCursor (0x01E5AFEE):
      idx = iCurs + 12 (1-based CEL frame index)
        1..179   -> Data\\Inv\\invobj1.CEL     (frame_0based = idx - 1,   180 frames)
        180..3896-> data\\inv\\TH2objcurs.cel  (frame_0based = idx - 180, 3717 frames)
        3897..5643-> data\\inv\\TH3objcurs.cel (frame_0based = idx - 3897, 1747 frames)
  - CelDraw Core (0x01E4B638): reads uint16 header skip at frame_start (10 or 14 bytes),
    decodes RLE scanlines bottom-up (byte >= 0x80: 256-b transparent; byte < 0x80: b palette indices).
  - SetGoldCurs (0x01E3E8BA): Gold piles use iCurs 4 (<=1000), 5 (1001..2499), 6 (>=2500).
  - Palette: levels\\towndata\\town.pal (768 B, 256 RGB888 entries).

Usage:
  python scripts/export_sprites.py [path/to/DiabloDir_or_TH4.exe]
  python scripts/export_sprites.py "E:\\Diablo" --contact-sheet "path/to/contact_sheet.png"
"""

from __future__ import annotations

import argparse
import json
import struct
import sys
import time
import zlib
from pathlib import Path
from typing import Iterable

from PIL import Image, ImageDraw, ImageFont

DEFAULT_DIABLO_DIR = r"E:\Diablo"
PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "public" / "data"
SPRITES_DIR = PROJECT_ROOT / "public" / "sprites"

TH4_VERSION = "0.872"

# Verified TH4.exe v0.872 VAs for static vanilla InvItemWidth / InvItemHeight tables (idx 0..179)
VA_INV_ITEM_WIDTH = 0x0321FDC8
VA_INV_ITEM_HEIGHT = 0x032220F0
STATIC_INV_DIM_COUNT = 180

# Exact TH4data.mor archive entries verified at 0x01E5AFEE..0x01E5B076
CEL_INVOBJ1_PATH = r"Data\Inv\invobj1.CEL"
CEL_TH2_PATH = r"data\inv\TH2objcurs.cel"
CEL_TH3_PATH = r"data\inv\TH3objcurs.cel"
PAL_TOWN_PATH = r"levels\towndata\town.pal"

# Spell icon CEL & color translation tables (verified in DrawSpellCel 0x01FFB775, #256)
CEL_SPELICON_PATH = r"Data\SpelIcon.CEL"
TRN_ACT_BLUE_PATH = r"X\other\ActBlue.trn"
TRN_ORANGE_PATH = r"X\other\Orange.trn"
SPELL_ICON_W = 56
SPELL_ICON_H = 56
# Dynamic subclass/context icon overrides from GetSpellIcon (0x020088C9)
SPELL_OVERRIDE_ICONS: tuple[int, ...] = (16, 31, 65, 67, 79, 100, 158, 164, 174, 177, 211, 239)

CEL_TH2_START_IDX = 180   # 0x00B4
CEL_TH3_START_IDX = 3897  # 0x0F39

ATLAS_MAX_W = 2048
ATLAS_MAX_H = 2048
SPRITE_PAD = 1

# Extra cursors always exported alongside catalog-referenced ones:
# Gold pile variants from SetGoldCurs (0x01E3E8BA): 4 (small), 5 (medium), 6 (large)
# Plus 15 & 16 for backward compatibility.
EXTRA_CURSORS: tuple[int, ...] = (4, 5, 6, 15, 16)


# ============================================================================
# Minimal Pure-Stdlib PE32 & Storm MPQ v1 Readers (with zlib + PKWARE DCL)
# ============================================================================

def _make_storm_crypt_table() -> list[int]:
    tbl = [0] * 0x500
    seed = 0x00100001
    for i in range(0x100):
        idx = i
        for _ in range(5):
            seed = (seed * 125 + 3) % 0x2AAAAB
            t1 = (seed & 0xFFFF) << 16
            seed = (seed * 125 + 3) % 0x2AAAAB
            t2 = seed & 0xFFFF
            tbl[idx] = (t1 | t2) & 0xFFFFFFFF
            idx += 0x100
    return tbl


_STORM_CRYPT = _make_storm_crypt_table()


def _storm_hash(name: str, htype: int) -> int:
    s1 = 0x7FED7FED
    s2 = 0xEEEEEEEE
    for ch in name.replace("/", "\\").upper().encode("ascii"):
        s1 = (_STORM_CRYPT[(htype << 8) + ch] ^ ((s1 + s2) & 0xFFFFFFFF)) & 0xFFFFFFFF
        s2 = (ch + s1 + s2 + ((s2 << 5) & 0xFFFFFFFF) + 3) & 0xFFFFFFFF
    return s1


def _storm_decrypt(buf: bytearray, key: int) -> None:
    s2 = 0xEEEEEEEE
    for i in range(len(buf) // 4):
        s2 = (s2 + _STORM_CRYPT[0x400 + (key & 0xFF)]) & 0xFFFFFFFF
        v = struct.unpack_from("<I", buf, i * 4)[0]
        ch = (v ^ ((key + s2) & 0xFFFFFFFF)) & 0xFFFFFFFF
        key = ((((~key) << 21) + 0x11111111) | (key >> 11)) & 0xFFFFFFFF
        s2 = (ch + s2 + ((s2 << 5) & 0xFFFFFFFF) + 3) & 0xFFFFFFFF
        struct.pack_into("<I", buf, i * 4, ch)


# PKWARE DCL binary-mode explode (for DIABDAT.MPQ compatibility if ever needed)
_LEN_BASE = (2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16, 24, 40, 72, 136, 264)
_LEN_EXTRA = (0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8)
_LEN_BITS = (3, 2, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 7, 7)
_LEN_VALS = (0x05, 0x03, 0x01, 0x06, 0x0A, 0x02, 0x0C, 0x14, 0x04, 0x18, 0x08, 0x30, 0x10, 0x20, 0x40, 0x00)
_DIST_BITS = (
    2, 4, 4, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6,
    6, 6, 6, 6, 6, 6, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7,
    7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 7,
    8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8,
)
_DIST_VALS = (
    0x03, 0x0D, 0x05, 0x19, 0x09, 0x11, 0x01, 0x3E,
    0x1E, 0x2E, 0x0E, 0x36, 0x16, 0x26, 0x06, 0x3A,
    0x1A, 0x2A, 0x0A, 0x32, 0x12, 0x22, 0x42, 0x02,
    0x7C, 0x3C, 0x5C, 0x1C, 0x6C, 0x2C, 0x4C, 0x0C,
    0x74, 0x34, 0x54, 0x14, 0x64, 0x24, 0x44, 0x04,
    0x78, 0x38, 0x58, 0x18, 0x68, 0x28, 0x48, 0x08,
    0xF0, 0x70, 0xB0, 0x30, 0xD0, 0x50, 0x90, 0x10,
    0xE0, 0x60, 0xA0, 0x20, 0xC0, 0x40, 0x80, 0x00,
)


def _build_decode_table(bits_list: tuple[int, ...], vals_list: tuple[int, ...], max_bits: int) -> tuple[list[int], list[int]]:
    sz = 1 << max_bits
    sym = [0] * sz
    nb = [0] * sz
    for s, (b, v) in enumerate(zip(bits_list, vals_list)):
        step = 1 << b
        for idx in range(v, sz, step):
            sym[idx] = s
            nb[idx] = b
    return sym, nb


_LEN_SYM, _LEN_NB = _build_decode_table(_LEN_BITS, _LEN_VALS, 7)
_DIST_SYM, _DIST_NB = _build_decode_table(_DIST_BITS, _DIST_VALS, 8)


def pkware_explode(src: bytes | bytearray) -> bytes:
    if len(src) < 2:
        raise ValueError("PKWARE stream too short")
    lit_mode, dict_bits = src[0], src[1]
    if lit_mode != 0 or dict_bits not in (4, 5, 6):
        raise ValueError(f"Unsupported PKWARE DCL header: lit_mode={lit_mode}, dict_bits={dict_bits}")
    pos = 2
    n = len(src)
    bitbuf = 0
    bitcnt = 0
    out = bytearray()

    def ensure(k: int) -> None:
        nonlocal pos, bitbuf, bitcnt
        while bitcnt < k:
            if pos < n:
                bitbuf |= src[pos] << bitcnt
                pos += 1
            bitcnt += 8

    def get_bits(k: int) -> int:
        nonlocal bitbuf, bitcnt
        ensure(k)
        val = bitbuf & ((1 << k) - 1)
        bitbuf >>= k
        bitcnt -= k
        return val

    while True:
        if get_bits(1) == 0:
            out.append(get_bits(8))
        else:
            ensure(7)
            li = bitbuf & 0x7F
            sym = _LEN_SYM[li]
            nb = _LEN_NB[li]
            bitbuf >>= nb
            bitcnt -= nb
            length = _LEN_BASE[sym]
            ex = _LEN_EXTRA[sym]
            if ex:
                length += get_bits(ex)
            if length == 519:
                break
            ensure(8)
            di = bitbuf & 0xFF
            dsym = _DIST_SYM[di]
            dnb = _DIST_NB[di]
            bitbuf >>= dnb
            bitcnt -= dnb
            if length == 2:
                dist = (dsym << 2) + get_bits(2) + 1
            else:
                dist = (dsym << dict_bits) + get_bits(dict_bits) + 1
            start = len(out) - dist
            for j in range(length):
                out.append(out[start + j])
    return bytes(out)


def read_mpq_entry(mpq_path: Path, entry_name: str) -> bytes:
    """Read-only Storm MPQ v1 extractor supporting uncompressed, zlib, and PKWARE DCL sectors."""
    with open(mpq_path, "rb") as f:
        hdr = f.read(32)
        magic, _hsz, _asz, _fver, bsh, hto, bto, hts, bts = struct.unpack("<4sIIHHIIII", hdr)
        if magic != b"MPQ\x1a":
            raise ValueError(f"Invalid MPQ header in {mpq_path}")
        sector_size = 512 << bsh

        f.seek(hto)
        ht_raw = bytearray(f.read(hts * 16))
        _storm_decrypt(ht_raw, _storm_hash("(hash table)", 3))

        f.seek(bto)
        bt_raw = bytearray(f.read(bts * 16))
        _storm_decrypt(bt_raw, _storm_hash("(block table)", 3))

        idx_start = _storm_hash(entry_name, 0) & (hts - 1)
        ha = _storm_hash(entry_name, 1)
        hb = _storm_hash(entry_name, 2)
        bidx = None
        for step in range(hts):
            i = (idx_start + step) & (hts - 1)
            e_ha, e_hb, _e_loc, e_bi = struct.unpack_from("<IIII", ht_raw, i * 16)
            if e_bi == 0xFFFFFFFF:
                break
            if e_ha == ha and e_hb == hb and e_bi != 0xFFFFFFFE:
                bidx = e_bi
                break
        if bidx is None:
            raise FileNotFoundError(f"Entry {entry_name!r} not found in {mpq_path}")

        fpos, csize, fsize, flags = struct.unpack_from("<IIII", bt_raw, bidx * 16)
        f.seek(fpos)
        base_name = entry_name.replace("/", "\\").split("\\")[-1]
        fkey = _storm_hash(base_name, 3)
        if flags & 0x00020000:
            fkey = ((fkey + fpos) ^ fsize) & 0xFFFFFFFF
        encrypted = bool(flags & 0x00010000)
        compressed = bool(flags & 0x00000200)
        imploded = bool(flags & 0x00000100)
        single_unit = bool(flags & 0x01000000)

        if not compressed and not imploded:
            data = bytearray(f.read(fsize))
            if encrypted:
                _storm_decrypt(data, fkey)
            return bytes(data)

        def decompress_chunk(sec: bytearray, exp_len: int) -> bytes:
            if len(sec) == exp_len:
                return bytes(sec)
            if imploded:
                return pkware_explode(sec)
            if compressed:
                comp_mask = sec[0]
                payload = bytes(sec[1:])
                if comp_mask == 0x02:
                    return zlib.decompress(payload)
                if comp_mask == 0x08:
                    return pkware_explode(payload)
            raise NotImplementedError(
                f"Unsupported compression in {entry_name!r} (flags=0x{flags:08X}, head=0x{sec[0]:02X})"
            )

        if single_unit:
            raw = bytearray(f.read(csize))
            if encrypted:
                _storm_decrypt(raw, fkey)
            return decompress_chunk(raw, fsize)

        n_sectors = (fsize + sector_size - 1) // sector_size
        n_offs = n_sectors + 1 + (1 if (flags & 0x04000000) else 0)
        offs_raw = bytearray(f.read(n_offs * 4))
        if encrypted:
            _storm_decrypt(offs_raw, (fkey - 1) & 0xFFFFFFFF)
        offs = struct.unpack(f"<{n_offs}I", offs_raw)
        out = bytearray()
        for s in range(n_sectors):
            s_len = offs[s + 1] - offs[s]
            exp_len = min(sector_size, fsize - len(out))
            f.seek(fpos + offs[s])
            sec = bytearray(f.read(s_len))
            if encrypted:
                _storm_decrypt(sec, (fkey + s) & 0xFFFFFFFF)
            out.extend(decompress_chunk(sec, exp_len))
        return bytes(out)


def read_pe_va(exe_path: Path, va: int, size: int) -> bytes:
    """Read raw mapped bytes at a virtual address from a PE32 executable."""
    with open(exe_path, "rb") as f:
        dos = f.read(0x40)
        if dos[:2] != b"MZ":
            raise ValueError(f"Not a PE file: {exe_path}")
        pe_off = struct.unpack_from("<I", dos, 0x3C)[0]
        f.seek(pe_off)
        pe_hdr = f.read(24)
        if pe_hdr[:4] != b"PE\x00\x00":
            raise ValueError(f"Invalid PE signature in {exe_path}")
        num_sec = struct.unpack_from("<H", pe_hdr, 6)[0]
        opt_sz = struct.unpack_from("<H", pe_hdr, 20)[0]
        opt_hdr = f.read(opt_sz)
        img_base = struct.unpack_from("<I", opt_hdr, 28)[0]
        rva = va - img_base
        sec_tbl = f.read(num_sec * 40)
        for k in range(num_sec):
            o = k * 40
            _vsize, s_rva, s_rsize, s_raw = struct.unpack_from("<IIII", sec_tbl, o + 8)
            if s_rva <= rva < s_rva + s_rsize:
                f.seek(s_raw + (rva - s_rva))
                return f.read(size)
    raise ValueError(f"VA 0x{va:08X} not mapped in {exe_path}")


# ============================================================================
# Diablo / TH4 .CEL Frame Decoder (Bottom-Up RLE + RGB888 Palette)
# ============================================================================

class CelArchive:
    """Indexed Diablo/TH4 .CEL sprite archive."""

    def __init__(self, data: bytes, name: str) -> None:
        self.data = data
        self.name = name
        self.n_frames = struct.unpack_from("<I", data, 0)[0]
        self.offs = struct.unpack_from(f"<{self.n_frames + 1}I", data, 4)

    def _infer_dims(self, data_start: int, f_end: int, fixed_w: int | None = None) -> tuple[int, int]:
        """Exact TH4 CalcCelFrameDims (0x01E5B0A8): finds width (28..112 step 28) & decoded row count."""
        cel = self.data
        if fixed_w is not None and fixed_w > 0:
            p = data_start
            rows = 0
            while p < f_end:
                rem = fixed_w
                while rem > 0 and p < f_end:
                    b = cel[p]
                    p += 1
                    if b < 128:
                        rem -= b
                        p += b
                    else:
                        rem -= 256 - b
                if rem != 0:
                    raise ValueError(
                        f"{self.name}: fixed width {fixed_w} misaligned (rem={rem}) at byte {p}/{f_end}"
                    )
                rows += 1
            return fixed_w, rows

        width = 28
        while True:
            p = data_start
            rows = 0
            retry = False
            while p < f_end:
                rem = width
                while rem > 0 and p < f_end:
                    b = cel[p]
                    p += 1
                    if b < 128:
                        rem -= b
                        p += b
                    else:
                        rem -= 256 - b
                if rem != 0:
                    if p >= f_end:
                        break
                    if width < 224:
                        width += 28
                        retry = True
                        break
                    raise ValueError(f"{self.name}: failed to determine CEL frame width up to {width}px")
                rows += 1
            if not retry:
                return width, rows

    def decode_frame(
        self,
        frame_0based: int,
        palette_rgba: list[bytes],
        fixed_w: int | None = None,
        min_h: int = 0,
        has_header: bool = True,
    ) -> Image.Image:
        """Decode a single 0-based CEL frame into an upright RGBA PIL Image."""
        if not (0 <= frame_0based < self.n_frames):
            raise IndexError(f"{self.name}: frame {frame_0based} out of range (0..{self.n_frames - 1})")
        f_start = self.offs[frame_0based]
        f_end = self.offs[frame_0based + 1]
        if f_end <= f_start:
            raise ValueError(f"{self.name}: empty frame {frame_0based}")

        cel = self.data
        if has_header:
            hdr_skip = struct.unpack_from("<H", cel, f_start)[0]
            data_start = f_start + hdr_skip
        else:
            data_start = f_start

        w, decoded_rows = self._infer_dims(data_start, f_end, fixed_w=fixed_w)
        h = max(decoded_rows, min_h)
        if w <= 0 or h <= 0:
            raise ValueError(f"{self.name}: degenerate dimensions {w}x{h} on frame {frame_0based}")

        rgba = bytearray(w * h * 4)  # initialized to fully transparent (0, 0, 0, 0)
        p = data_start
        row = 0
        while p < f_end and row < decoded_rows:
            # CEL scanlines are stored BOTTOM-UP: row 0 -> y = h - 1
            y = h - 1 - row
            row_base = y * w * 4
            x = 0
            while x < w and p < f_end:
                b = cel[p]
                p += 1
                if b < 128:
                    end_p = p + b
                    off = row_base + x * 4
                    for idx_p in range(p, end_p):
                        rgba[off : off + 4] = palette_rgba[cel[idx_p]]
                        off += 4
                    p = end_p
                    x += b
                else:
                    x += 256 - b
            row += 1

        return Image.frombytes("RGBA", (w, h), bytes(rgba))


def load_palette_rgba(pal_bytes: bytes) -> list[bytes]:
    if len(pal_bytes) != 768:
        raise ValueError(f"Expected 768-byte RGB888 palette, got {len(pal_bytes)} bytes")
    return [
        bytes((pal_bytes[i * 3], pal_bytes[i * 3 + 1], pal_bytes[i * 3 + 2], 255))
        for i in range(256)
    ]


def apply_trn_palette(base_palette_rgba: list[bytes], trn_bytes: bytes) -> list[bytes]:
    """Translate a 256-entry RGBA palette through a Diablo/TH4 256-byte `.TRN` color table."""
    if len(trn_bytes) != 256:
        raise ValueError(f"Expected 256-byte TRN table, got {len(trn_bytes)} bytes")
    return [base_palette_rgba[trn_bytes[i]] for i in range(256)]


# ============================================================================
# Shelf-Packing into Lossless WebP Atlases
# ============================================================================

def pack_sprites_to_atlases(
    sprites: dict[int, Image.Image],
    out_dir: Path,
    max_w: int = ATLAS_MAX_W,
    max_h: int = ATLAS_MAX_H,
    pad: int = SPRITE_PAD,
) -> tuple[list[dict[str, object]], dict[str, list[int]]]:
    """
    Pack sprites shelf-by-shelf (sorted height desc, width desc, iCurs asc) with
    `pad` px transparent gaps into lossless WebP sheets and return (atlases, frames).
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    # Remove any old atlas_*.webp files so re-runs stay completely clean
    for old in out_dir.glob("atlas_*.webp"):
        old.unlink()

    # Sort tallest first for optimal shelf density, tie-breaking deterministically by width then iCurs
    ordered = sorted(sprites.items(), key=lambda kv: (-kv[1].height, -kv[1].width, kv[0]))

    sheets: list[tuple[int, list[tuple[int, int, int, Image.Image]]]] = []
    cur_items: list[tuple[int, int, int, Image.Image]] = []
    cur_x = pad
    cur_y = pad
    shelf_h = 0

    for curs, img in ordered:
        w, h = img.width, img.height
        if w + pad * 2 > max_w or h + pad * 2 > max_h:
            raise ValueError(f"Sprite iCurs={curs} ({w}x{h}) exceeds atlas limit {max_w}x{max_h}")

        if cur_x + w + pad > max_w:
            cur_y += shelf_h + pad
            cur_x = pad
            shelf_h = 0

        if cur_y + h + pad > max_h:
            used_h = cur_y + shelf_h + pad
            sheets.append((min(max_h, used_h), cur_items))
            cur_items = []
            cur_x = pad
            cur_y = pad
            shelf_h = 0

        cur_items.append((curs, cur_x, cur_y, img))
        cur_x += w + pad
        if h > shelf_h:
            shelf_h = h

    if cur_items:
        used_h = min(max_h, cur_y + shelf_h + pad)
        sheets.append((used_h, cur_items))

    atlases_meta: list[dict[str, object]] = []
    frames_meta: dict[str, list[int]] = {}

    for sheet_idx, (used_h, placements) in enumerate(sheets):
        # Keep full sheets at max_h and tightly trim the final sheet to its exact used height
        sheet_w = max_w
        sheet_h = used_h if sheet_idx == len(sheets) - 1 else max_h
        canvas = Image.new("RGBA", (sheet_w, sheet_h), (0, 0, 0, 0))
        for curs, x, y, img in placements:
            canvas.paste(img, (x, y))
            frames_meta[str(curs)] = [sheet_idx, x, y, img.width, img.height]

        fname = f"atlas_{sheet_idx}.webp"
        out_path = out_dir / fname
        canvas.save(out_path, "WEBP", lossless=True, quality=80, method=6)
        atlases_meta.append({"file": fname, "w": sheet_w, "h": sheet_h})

    # Sort manifest frames numerically by cursor for readable/deterministic diffs
    sorted_frames = {k: frames_meta[k] for k in sorted(frames_meta.keys(), key=int)}
    return atlases_meta, sorted_frames


# ============================================================================
# Visual Verification Contact Sheet Generator
# ============================================================================

def build_contact_sheet(
    sprites: dict[int, Image.Image],
    items: list[dict[str, object]],
    uniques: list[dict[str, object]],
    out_path: Path,
) -> None:
    """Render the 16 landmark items + Gold pile comparison strip on #121016 dark stone."""
    u_by_idx = {int(u["uIdx"]): u for u in uniques}

    landmark_specs: list[tuple[str, str, int]] = [
        ("Gold (id=0)", "iCurs=4", int(items[0]["iCurs"])),
        ("Healing Potion (id=397)", f"iCurs={items[397]['iCurs']}", int(items[397]["iCurs"])),
        ("Ruby X (id=1247)", f"iCurs={items[1247]['iCurs']}", int(items[1247]["iCurs"])),
        ("Diamond X (id=1297)", f"iCurs={items[1297]['iCurs']}", int(items[1297]["iCurs"])),
        ("Sapphire X (id=1267)", f"iCurs={items[1267]['iCurs']}", int(items[1267]["iCurs"])),
        ("Light Dagger (id=394)", f"iCurs={items[394]['iCurs']}", int(items[394]["iCurs"])),
        ("Wooden Shield (id=395)", f"iCurs={items[395]['iCurs']}", int(items[395]["iCurs"])),
        ("Cloth Tunic (id=110)", f"iCurs={items[110]['iCurs']}", int(items[110]["iCurs"])),
        ("Reinforced Club (id=36)", f"iCurs={items[36]['iCurs']}", int(items[36]["iCurs"])),
        ("Sash (id=436)", f"iCurs={items[436]['iCurs']}", int(items[436]["iCurs"])),
        ("Amulet (id=159)", f"iCurs={items[159]['iCurs']}", int(items[159]["iCurs"])),
        ("Sigil (id=2504)", f"iCurs={items[2504]['iCurs']}", int(items[2504]["iCurs"])),
    ]
    for uid in (974, 42, 197, 453):
        u = u_by_idx[uid]
        b = items[int(u["baseIdx"])]
        co = int(u["cursOverride"])
        ec = co if co >= 0 else int(b["iCurs"])
        landmark_specs.append((f"{u['name']} (u={uid})", f"iCurs={ec}", ec))

    # Bonus row: verify Gold Small (4), Med (5), Large (6) vs iCurs=15 (Netherworld Bow)
    bonus_specs: list[tuple[str, str, int]] = [
        ("Gold Small (<=1000)", "iCurs=4", 4),
        ("Gold Medium (1001..2499)", "iCurs=5", 5),
        ("Gold Large (>=2500)", "iCurs=6", 6),
        ("Netherworld Bow (id=1965)", "iCurs=15", 15),
    ]

    all_specs = landmark_specs + bonus_specs
    cols = 4
    rows = (len(all_specs) + cols - 1) // cols
    cell_w = 220
    cell_h = 190
    pad_x = 16
    pad_y = 16
    header_h = 44

    sheet_w = cols * cell_w + (cols + 1) * pad_x
    sheet_h = header_h + rows * cell_h + (rows + 1) * pad_y

    bg = (0x12, 0x10, 0x16, 255)
    card_bg = (0x1B, 0x18, 0x22, 255)
    border_gold = (0x8A, 0x6F, 0x3D, 255)
    well_bg = (0x0C, 0x0A, 0x0F, 255)
    text_gold = (0xE0, 0xBD, 0x6F, 255)
    text_sub = (0xA8, 0xA0, 0xB4, 255)

    sheet = Image.new("RGBA", (sheet_w, sheet_h), bg)
    draw = ImageDraw.Draw(sheet)
    try:
        font_title = ImageFont.truetype("arial.ttf", 18)
        font_lbl = ImageFont.truetype("arial.ttf", 12)
        font_sub = ImageFont.truetype("arial.ttf", 11)
    except Exception:
        font_title = ImageFont.load_default()
        font_lbl = font_title
        font_sub = font_title

    draw.text(
        (pad_x, 12),
        f"Diablo: The Hell 4 (v{TH4_VERSION}) — Authentic Sprite Contact Sheet (16 Landmarks + Gold Tiers)",
        fill=text_gold,
        font=font_title,
    )

    for idx_cell, (title, sub, curs) in enumerate(all_specs):
        r = idx_cell // cols
        c = idx_cell % cols
        x0 = pad_x + c * (cell_w + pad_x)
        y0 = header_h + pad_y + r * (cell_h + pad_y)
        x1 = x0 + cell_w
        y1 = y0 + cell_h

        draw.rectangle([x0, y0, x1, y1], fill=card_bg, outline=border_gold, width=1)
        well_top = y0 + 8
        well_bot = y0 + 136
        draw.rectangle([x0 + 8, well_top, x1 - 8, well_bot], fill=well_bg, outline=(0x3A, 0x32, 0x45, 255))

        sp = sprites.get(curs)
        if sp is not None:
            # Render crisp 2x if small (<= 56px), else 1x centered in well
            scale = 2 if (sp.width <= 56 and sp.height <= 56) else 1
            disp = sp.resize((sp.width * scale, sp.height * scale), Image.Resampling.NEAREST) if scale > 1 else sp
            sx = x0 + 8 + ((cell_w - 16) - disp.width) // 2
            sy = well_top + ((well_bot - well_top) - disp.height) // 2
            sheet.alpha_composite(disp, (sx, sy))
            dim_txt = f"{sub} · {sp.width}x{sp.height}px" + (f" ({scale}x)" if scale > 1 else "")
        else:
            dim_txt = f"{sub} · MISSING!"

        draw.text((x0 + 10, well_bot + 8), title, fill=text_gold, font=font_lbl)
        draw.text((x0 + 10, well_bot + 26), dim_txt, fill=text_sub, font=font_sub)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, "PNG")


# ============================================================================
# Main Export Pipeline
# ============================================================================

def collect_referenced_cursors(
    items: Iterable[dict[str, object]],
    uniques: Iterable[dict[str, object]],
) -> list[int]:
    curs_set: set[int] = set(EXTRA_CURSORS)
    for it in items:
        curs_set.add(int(it["iCurs"]))
    for u in uniques:
        co = int(u["cursOverride"])
        if co >= 0:
            curs_set.add(co)
    return sorted(curs_set)


def export_sprites(
    game_path: str | Path,
    contact_sheet_path: str | Path | None = None,
) -> dict[str, object]:
    t0 = time.time()
    p = Path(game_path)
    game_dir = p.parent if p.is_file() else p
    exe_file = game_dir / "TH4.exe"
    mor_file = game_dir / "TH4data.mor"

    if not exe_file.is_file():
        raise FileNotFoundError(f"TH4.exe not found at {exe_file}")
    if not mor_file.is_file():
        raise FileNotFoundError(f"TH4data.mor not found at {mor_file}")

    items_path = DATA_DIR / "items.json"
    uniques_path = DATA_DIR / "uniques.json"
    items = json.loads(items_path.read_text(encoding="utf-8"))
    uniques_doc = json.loads(uniques_path.read_text(encoding="utf-8"))
    uniques = uniques_doc["uniques"]

    cursors = collect_referenced_cursors(items, uniques)

    # Read static InvItemWidth / InvItemHeight for idx 0..179 from TH4.exe
    static_w = read_pe_va(exe_file, VA_INV_ITEM_WIDTH, STATIC_INV_DIM_COUNT)
    static_h = read_pe_va(exe_file, VA_INV_ITEM_HEIGHT, STATIC_INV_DIM_COUNT)

    # Extract all 3 CEL archives + town.pal from TH4data.mor (strictly read-only!)
    pal_rgba = load_palette_rgba(read_mpq_entry(mor_file, PAL_TOWN_PATH))
    cel_inv1 = CelArchive(read_mpq_entry(mor_file, CEL_INVOBJ1_PATH), CEL_INVOBJ1_PATH)
    cel_th2 = CelArchive(read_mpq_entry(mor_file, CEL_TH2_PATH), CEL_TH2_PATH)
    cel_th3 = CelArchive(read_mpq_entry(mor_file, CEL_TH3_PATH), CEL_TH3_PATH)

    decoded_sprites: dict[int, Image.Image] = {}
    missing: list[int] = []

    for curs in cursors:
        idx = curs + 12
        try:
            if 1 <= idx < CEL_TH2_START_IDX:
                fi = idx - 1
                ew = static_w[idx]
                eh = static_h[idx]
                img = cel_inv1.decode_frame(fi, pal_rgba, fixed_w=ew if ew > 0 else None, min_h=eh)
            elif CEL_TH2_START_IDX <= idx < CEL_TH3_START_IDX:
                fi = idx - CEL_TH2_START_IDX
                img = cel_th2.decode_frame(fi, pal_rgba)
            elif CEL_TH3_START_IDX <= idx < CEL_TH3_START_IDX + cel_th3.n_frames:
                fi = idx - CEL_TH3_START_IDX
                img = cel_th3.decode_frame(fi, pal_rgba)
            else:
                missing.append(curs)
                continue
            decoded_sprites[curs] = img
        except Exception as exc:
            print(f"[WARN] Failed decoding iCurs={curs} (idx={idx}): {exc}", file=sys.stderr)
            missing.append(curs)

    atlases_meta, frames_meta = pack_sprites_to_atlases(decoded_sprites, SPRITES_DIR)

    manifest = {
        "version": TH4_VERSION,
        "atlases": atlases_meta,
        "frames": frames_meta,
    }
    manifest_path = SPRITES_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")

    total_webp_bytes = sum((SPRITES_DIR / str(a["file"])).stat().st_size for a in atlases_meta)
    manifest_bytes = manifest_path.stat().st_size

    if contact_sheet_path:
        build_contact_sheet(decoded_sprites, items, uniques, Path(contact_sheet_path))

    elapsed = time.time() - t0
    summary = {
        "referenced": len(cursors),
        "exported": len(decoded_sprites),
        "missing": len(missing),
        "missingCursors": missing,
        "atlases": len(atlases_meta),
        "atlasDetails": [
            {
                "file": a["file"],
                "w": a["w"],
                "h": a["h"],
                "bytes": (SPRITES_DIR / str(a["file"])).stat().st_size,
            }
            for a in atlases_meta
        ],
        "totalWebpBytes": total_webp_bytes,
        "totalWebpMB": round(total_webp_bytes / (1024 * 1024), 3),
        "manifestBytes": manifest_bytes,
        "elapsedSec": round(elapsed, 2),
    }

    print(
        f"Exported {summary['exported']}/{summary['referenced']} TH4 v{TH4_VERSION} sprites "
        f"(missing={summary['missing']}) into {summary['atlases']} lossless WebP atlases "
        f"({summary['totalWebpMB']:.3f} MB total, manifest={manifest_bytes:,} B) in {elapsed:.2f}s:"
    )
    for d in summary["atlasDetails"]:
        print(f"  - {d['file']}: {d['w']}x{d['h']} ({d['bytes']:,} B)")
    if contact_sheet_path:
        print(f"Contact sheet written to: {contact_sheet_path}")

    return summary


def collect_referenced_spell_icons(spells: Iterable[dict[str, object]]) -> list[int]:
    icon_set: set[int] = set(SPELL_OVERRIDE_ICONS)
    for sp in spells:
        icon = sp.get("icon")
        if isinstance(icon, int) and icon > 0:
            icon_set.add(icon)
    return sorted(icon_set)


def export_spell_sprites(game_path: str | Path) -> dict[str, object]:
    """
    Export all TH4 spell icons from `Data\\SpelIcon.CEL` (56x56, headerless bottom-up RLE)
    in both `ActBlue.trn` (key `<icon>`) and `Orange.trn` (key `o:<icon>`) variants into a
    single lossless WebP atlas (`public/sprites/spells.webp`) + `public/sprites/spells_manifest.json`.
    """
    t0 = time.time()
    p = Path(game_path)
    game_dir = p.parent if p.is_file() else p
    mor_file = game_dir / "TH4data.mor"
    if not mor_file.is_file():
        raise FileNotFoundError(f"TH4data.mor not found at {mor_file}")

    classes_doc = json.loads((DATA_DIR / "classes.json").read_text(encoding="utf-8"))
    spells = classes_doc.get("spells", [])
    icon_ids = collect_referenced_spell_icons(spells)

    base_pal = load_palette_rgba(read_mpq_entry(mor_file, PAL_TOWN_PATH))
    pal_blue = apply_trn_palette(base_pal, read_mpq_entry(mor_file, TRN_ACT_BLUE_PATH))
    pal_orange = apply_trn_palette(base_pal, read_mpq_entry(mor_file, TRN_ORANGE_PATH))

    cel_spells = CelArchive(read_mpq_entry(mor_file, CEL_SPELICON_PATH), CEL_SPELICON_PATH)

    decoded: list[tuple[str, Image.Image]] = []
    missing: list[int] = []

    for icon_id in icon_ids:
        frame_0based = icon_id - 1
        if not (0 <= frame_0based < cel_spells.n_frames):
            missing.append(icon_id)
            continue
        img_blue = cel_spells.decode_frame(
            frame_0based,
            pal_blue,
            fixed_w=SPELL_ICON_W,
            min_h=SPELL_ICON_H,
            has_header=False,
        )
        img_orange = cel_spells.decode_frame(
            frame_0based,
            pal_orange,
            fixed_w=SPELL_ICON_W,
            min_h=SPELL_ICON_H,
            has_header=False,
        )
        decoded.append((str(icon_id), img_blue))
        decoded.append((f"o:{icon_id}", img_orange))

    # Pack all 56x56 frames into a single crisp grid WebP atlas
    cols = 12
    total_frames = len(decoded)
    rows = (total_frames + cols - 1) // cols if total_frames > 0 else 1
    cell_w = SPELL_ICON_W + SPRITE_PAD
    cell_h = SPELL_ICON_H + SPRITE_PAD
    atlas_w = cols * cell_w + SPRITE_PAD
    atlas_h = rows * cell_h + SPRITE_PAD

    sheet = Image.new("RGBA", (atlas_w, atlas_h), (0, 0, 0, 0))
    frames_meta: dict[str, list[int]] = {}
    for idx, (key, img) in enumerate(decoded):
        r = idx // cols
        c = idx % cols
        x = SPRITE_PAD + c * cell_w
        y = SPRITE_PAD + r * cell_h
        sheet.paste(img, (x, y))
        frames_meta[key] = [0, x, y, img.width, img.height]

    SPRITES_DIR.mkdir(parents=True, exist_ok=True)
    webp_path = SPRITES_DIR / "spells.webp"
    sheet.save(webp_path, "WEBP", lossless=True, quality=100, method=6)

    manifest = {
        "version": TH4_VERSION,
        "atlases": [{"file": "spells.webp", "w": atlas_w, "h": atlas_h}],
        "frames": frames_meta,
    }
    manifest_path = SPRITES_DIR / "spells_manifest.json"
    manifest_path.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")

    webp_bytes = webp_path.stat().st_size
    manifest_bytes = manifest_path.stat().st_size
    elapsed = time.time() - t0

    print(
        f"Exported {len(icon_ids) - len(missing)}/{len(icon_ids)} TH4 v{TH4_VERSION} spell icons "
        f"({total_frames} frames: blue+orange, missing={len(missing)}) -> spells.webp "
        f"({atlas_w}x{atlas_h}, {webp_bytes:,} B, manifest={manifest_bytes:,} B) in {elapsed:.2f}s"
    )
    return {
        "icons": len(icon_ids),
        "frames": total_frames,
        "missing": len(missing),
        "missingIcons": missing,
        "atlasW": atlas_w,
        "atlasH": atlas_h,
        "webpBytes": webp_bytes,
        "manifestBytes": manifest_bytes,
        "elapsedSec": round(elapsed, 2),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Export TH4 v0.872 item and spell sprites to lossless WebP atlases.")
    parser.add_argument(
        "game_path",
        nargs="?",
        default=DEFAULT_DIABLO_DIR,
        help="Path to Diablo TH4 directory (or TH4.exe). Defaults to E:\\Diablo.",
    )
    parser.add_argument(
        "--contact-sheet",
        default=None,
        help="Optional output PNG path for the 16-item visual verification contact sheet.",
    )
    parser.add_argument(
        "--spells-only",
        action="store_true",
        help="Export only spell icons (public/sprites/spells.webp + spells_manifest.json).",
    )
    args = parser.parse_args()
    if args.spells_only:
        s_res = export_spell_sprites(args.game_path)
        return 0 if s_res["missing"] == 0 else 1

    res = export_sprites(args.game_path, contact_sheet_path=args.contact_sheet)
    s_res = export_spell_sprites(args.game_path)
    return 0 if (res["missing"] == 0 and s_res["missing"] == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
