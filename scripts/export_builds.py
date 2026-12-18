#!/usr/bin/env python3
"""
Static Builds Catalog Exporter for Diablo: The Hell 4 (v0.869).

Extracts Synergies/Traits, Game Changers, Perks (including Synergies & Black Death Symptoms),
and Spell Bit Mapping directly from E:\\Diablo\\TH4.exe on disk (100% read-only, pure Python
stdlib, zero runtime RAM / Cheat Engine needed) and writes:
  - public/data/builds.json

Verified against TH4.exe v0.869 static disassembly:
  - Spell Bit Mapping: ValidateSpellClassMasks (0x01FC8B9F) & UnPackPlayer_V26 (0x01FE2230)
      spellId 1..61 -> HeroData.spellLevels[spellId], memSpells bit = (1n << BigInt(spellId - 1))
      -> memSpellBitOffset = -1; spelldata[62] is zero sentinel (no spell IDs > 61).
  - Character Traits (HeroData.synergySlots[4] @ +0x2AC5, plr+0x14E0A):
      IDs 1..112 (0x01..0x70), 0 = None.
      GetTraitName (0x0205068A, jt 0x02050AE6),
      GetTraitDesc1 (0x0204F948, jt 0x0204FD9C, positive effect),
      GetTraitDesc2 (0x02050E32, jt 0x02051286, drawback),
      GetTraitSubclassMask (0x0204F4BF, idx 0x0204F7EF, jt 0x0204F6CF).
  - Game Changers (HeroData.gcTraitsMask @ +0x2DFD, plr+0x1654D..0x16554):
      29 flags (gcId 1..29 -> bit = gcId - 1 = 0..28, mask 0x1..0x10000000).
      GC_list_build (0x01D01B99), English names @ 0x031C9458[1..29],
      English descriptions @ 0x031C94D0[1..29].
  - Perks / Synergies / Symptoms (HeroData.perks[800] @ +0x2ADD, plr+0x1622D):
      Array of 762 (0x2FA) entries, stride 0x3639 (13,881 B) at 0x031DC708:
        - Perks (0..205): static .data prefix + C++ ctor 0x01C25995..0x01C82D80
        - Synergies (400..483): copied from 0x03E28648 (84 entries), ctor 0x01C9A2B0..0x01CABB65
        - Symptoms (750..761): copied from 0x03DF7780 (12 entries, fully static in .data)
      InitPerksSystem (0x01FB99BE) computes maxRank = consecutive ranks[0..149] with minLvl != 0.

Usage:
  python scripts/export_builds.py [path/to/TH4.exe]
"""

from __future__ import annotations

import json
import re
import struct
import sys
import time
from pathlib import Path

DEFAULT_EXE = r"E:\Diablo\TH4.exe"
PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUT_FILE = PROJECT_ROOT / "public" / "data" / "builds.json"

# Verified TH4 v0.869 Virtual Addresses
TH4_VERSION = "0.869"
MEM_SPELL_BIT_OFFSET = -1  # ValidateSpellClassMasks 0x01FC8C0C: lea eax, [esi - 1]; bts ecx, eax

# Traits (HeroData.synergySlots[4], IDs 1..112 = 0x01..0x70)
VA_TRAIT_NAME_JT = 0x02050AE6
VA_TRAIT_DESC1_JT = 0x0204FD9C
VA_TRAIT_DESC2_JT = 0x02051286
VA_TRAIT_MASK_IDX = 0x0204F7EF
VA_TRAIT_MASK_JT = 0x0204F6CF
TRAIT_MAX_ID = 0x70  # 112

# Game Changers (HeroData.gcTraitsMask, gcId 1..29 -> bit 0..28)
VA_GC_NAMES = 0x031C9458
VA_GC_DESCS = 0x031C94D0
GC_COUNT = 29

# Perks / Synergies / Symptoms (HeroData.perks[800], stride 0x3639)
PERK_STRIDE = 0x3639
RANK_STRIDE = 0x5C
MAX_RANKS_CAP = 150

VA_PERKS_BASE = 0x031DC708
PERKS_COUNT = 206  # 0..205
VA_PERKS_CTOR_START = 0x01C25995
VA_PERKS_CTOR_END = 0x01C82D80

VA_SYNERGIES_SRC = 0x03E28648
SYNERGIES_COUNT = 84  # mapped to 400..483
SYNERGIES_BASE_ID = 400
VA_SYNERGIES_CTOR_START = 0x01C9A2B0
VA_SYNERGIES_CTOR_END = 0x01CABB65

VA_SYMPTOMS_SRC = 0x03DF7780
SYMPTOMS_COUNT = 12  # mapped to 750..761
SYMPTOMS_BASE_ID = 750

VA_MEMSET_THUNK = 0x018BB7D3
VA_CHKSTK_THUNK = 0x018BE72B

# Subclass bit -> base class (0..5) mapping (31 subclasses from GetSubclassId 0x01E3166F)
SUBCLASS_TO_CLASS: tuple[int, ...] = (
    0, 0, 0, 0,                    # 0..3: Warrior
    1, 1, 1, 1,                    # 4..7: Archer
    2, 2, 2, 2, 2, 2,              # 8..13: Mage
    3, 3, 3, 3,                    # 14..17: Monk
    4, 4, 4, 4, 4,                 # 18..22: Rogue
    5, 5, 5, 5, 5, 5, 5, 5,        # 23..30: Savage
)
CLASS_NAMES: tuple[str, ...] = ("Warrior", "Archer", "Mage", "Monk", "Rogue", "Savage")


class PEImage:
    """Minimal pure-stdlib 32-bit PE reader for static VA inspection."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self.raw = self.path.read_bytes()
        if self.raw[:2] != b"MZ":
            raise ValueError(f"{self.path} is not a valid PE executable")
        pe_off = struct.unpack_from("<I", self.raw, 0x3C)[0]
        if self.raw[pe_off : pe_off + 4] != b"PE\x00\x00":
            raise ValueError(f"{self.path} missing PE signature")
        num_sec = struct.unpack_from("<H", self.raw, pe_off + 6)[0]
        opt_size = struct.unpack_from("<H", self.raw, pe_off + 20)[0]
        opt_off = pe_off + 24
        self.image_base = struct.unpack_from("<I", self.raw, opt_off + 28)[0]
        self.size_of_image = struct.unpack_from("<I", self.raw, opt_off + 56)[0]

        sec_off = opt_off + opt_size
        self.sections: list[tuple[str, int, int, int, int]] = []
        for i in range(num_sec):
            o = sec_off + i * 40
            name = self.raw[o : o + 8].rstrip(b"\x00").decode("ascii", "replace")
            vsize, vaddr, rsize, rptr = struct.unpack_from("<IIII", self.raw, o + 8)
            self.sections.append((name, vaddr, vsize, rptr, rsize))

    def is_valid_va(self, va: int) -> bool:
        return self.image_base <= va < self.image_base + self.size_of_image

    def va_to_off(self, va: int) -> int | None:
        rva = va - self.image_base
        if rva < 0:
            return None
        for _, vaddr, vsize, rptr, rsize in self.sections:
            if vaddr <= rva < vaddr + max(vsize, rsize):
                rel = rva - vaddr
                if rel < rsize:
                    return rptr + rel
                return None
        return None

    def read_va(self, va: int, size: int) -> bytes:
        off = self.va_to_off(va)
        if off is None:
            return b"\x00" * size
        chunk = self.raw[off : off + size]
        if len(chunk) < size:
            chunk += b"\x00" * (size - len(chunk))
        return chunk

    def read_u32(self, va: int) -> int:
        return struct.unpack_from("<I", self.read_va(va, 4), 0)[0]

    def read_u8(self, va: int) -> int:
        return self.read_va(va, 1)[0]

    def read_cstr(self, va: int, max_len: int = 2048) -> str:
        if not self.is_valid_va(va):
            return ""
        off = self.va_to_off(va)
        if off is None:
            return ""
        end = self.raw.find(b"\x00", off, off + max_len)
        if end < 0:
            end = off + max_len
        return self.raw[off:end].decode("cp1252", errors="replace")


def decode_switch_case_str(pe: PEImage, jt_va: int, idx: int) -> str:
    """Decode `mov eax, imm32` (B8 <str_va>) or `xor eax, eax` (33 C0) at a switch target."""
    case_va = pe.read_u32(jt_va + idx * 4)
    code = pe.read_va(case_va, 8)
    if code[0] == 0xB8:
        str_va = struct.unpack_from("<I", code, 1)[0]
        return pe.read_cstr(str_va)
    if code[:2] in (b"\x33\xC0", b"\x31\xC0"):
        return ""
    raise RuntimeError(
        f"Unexpected switch stub at 0x{case_va:08X} for idx {idx}: {code[:6].hex()}"
    )


def decode_trait_subclass_mask(pe: PEImage, trait_id: int) -> int:
    """Decode GetTraitSubclassMask (0x0204F4BF) for trait_id 0..0x70."""
    jt_idx = pe.read_u8(VA_TRAIT_MASK_IDX + trait_id)
    case_va = pe.read_u32(VA_TRAIT_MASK_JT + jt_idx * 4)
    code = pe.read_va(case_va, 8)
    if code[0] == 0xB8:  # mov eax, imm32
        return struct.unpack_from("<I", code, 1)[0]
    if code[0] == 0x6A:  # push imm8; pop eax (or jmp pop_eax)
        return struct.unpack_from("<b", code, 1)[0] & 0xFFFFFFFF
    if code[:3] in (b"\x33\xC0\x40", b"\x31\xC0\x40"):  # xor eax, eax; inc eax
        return 1
    if code[:2] in (b"\x33\xC0", b"\x31\xC0"):  # xor eax, eax
        return 0
    if code[:3] == b"\x83\xC8\xFF":  # or eax, -1
        return 0xFFFFFFFF
    raise RuntimeError(
        f"Unexpected mask stub at 0x{case_va:08X} for trait {trait_id}: {code[:6].hex()}"
    )


def clean_whitespace(text: str) -> str:
    return re.sub(r"[ \t]+", " ", text).strip()


def mask_to_single_class_and_note(mask: int) -> tuple[int | None, str | None]:
    """If a 31-bit subclassMask belongs exclusively to one base class, return (classId, note)."""
    bits = [i for i in range(31) if (mask >> i) & 1]
    if not bits or len(bits) == 31:
        return None, None
    classes = sorted({SUBCLASS_TO_CLASS[b] for b in bits})
    if len(classes) == 1:
        cid = classes[0]
        return cid, f"{CLASS_NAMES[cid]} only"
    if len(classes) <= 3:
        return None, " / ".join(CLASS_NAMES[c] for c in classes)
    return None, None


def extract_traits(pe: PEImage) -> list[dict]:
    """Extract all 112 Character Traits (HeroData.synergySlots[4], IDs 1..112)."""
    out: list[dict] = []
    for tid in range(1, TRAIT_MAX_ID + 1):
        name = clean_whitespace(decode_switch_case_str(pe, VA_TRAIT_NAME_JT, tid))
        pro = clean_whitespace(decode_switch_case_str(pe, VA_TRAIT_DESC1_JT, tid))
        con = clean_whitespace(decode_switch_case_str(pe, VA_TRAIT_DESC2_JT, tid))
        if not name:
            continue

        parts: list[str] = []
        if pro:
            parts.append(f"Pro: {pro}")
        if con:
            parts.append(f"Con: {con}")
        description = " | ".join(parts) if parts else name

        sub_mask = decode_trait_subclass_mask(pe, tid)
        class_id, class_note = mask_to_single_class_and_note(sub_mask)

        entry: dict = {
            "id": tid,
            "name": name,
            "description": description,
        }
        if class_id is not None:
            entry["classId"] = class_id
        if class_note is not None:
            entry["statNote"] = class_note
        out.append(entry)
    return out


def extract_gc_traits(pe: PEImage) -> list[dict]:
    """Extract all 29 Game Changers (HeroData.gcTraitsMask, bits 0..28)."""
    out: list[dict] = []
    for gc_id in range(1, GC_COUNT + 1):
        bit = gc_id - 1
        name_va = pe.read_u32(VA_GC_NAMES + gc_id * 4)
        desc_va = pe.read_u32(VA_GC_DESCS + gc_id * 4)
        raw_name = clean_whitespace(pe.read_cstr(name_va))
        raw_desc = pe.read_cstr(desc_va).replace("\r\n", "\n").strip()

        # English descriptions in 0x031C94D0 have structure:
        #   "<Title>\n\n\n<Subtitle/Category>\n\n<Body...>"
        # Use title from desc if capitalization is cleaner (e.g. "No Regeneration" vs "No regeneration").
        paragraphs = [p.strip() for p in re.split(r"\n{2,}", raw_desc) if p.strip()]
        name = raw_name
        stat_note: str | None = None
        body_parts = paragraphs

        if paragraphs and paragraphs[0].lower() == raw_name.lower():
            name = paragraphs[0]
            body_parts = paragraphs[1:]

        # Short subtitle categories (e.g. "Adds challenge", "Makes game easier", "Alters playstyle",
        # "Cosmetic change", "Makes you a vampire", "You are infected", "Makes game harder")
        if len(body_parts) >= 2 and len(body_parts[0]) <= 36 and "." not in body_parts[0]:
            stat_note = clean_whitespace(body_parts[0])
            body_parts = body_parts[1:]

        # Collapse single newlines inside body into spaces while keeping paragraph breaks readable
        cleaned_paragraphs = [
            clean_whitespace(re.sub(r"\s*\n\s*", " ", p)) for p in body_parts
        ]
        description = " ".join(p for p in cleaned_paragraphs if p)
        if not description:
            description = clean_whitespace(raw_desc)

        entry: dict = {
            "bit": bit,
            "maskHex": f"0x{1 << bit:x}",
            "name": name,
            "description": description,
        }
        if stat_note:
            entry["statNote"] = stat_note
        out.append(entry)
    return out


def emulate_static_ctor(
    pe: PEImage,
    ctor_start: int,
    ctor_end: int,
    buf_base: int,
    buf: bytearray,
) -> None:
    """
    Pure-stdlib linear x86 emulator for MSVC's static Perk/Synergy aggregate initializers:
      - InitPerks     (0x01C25995..0x01C82D80)
      - InitSynergies (0x01C9A2B0..0x01CABB65)

    Handles 100% of the 32 instruction encodings emitted in both constructors (zero branches/loops):
      mov/xor/or/and/not/inc/push/pop/add esp/sub esp/stosd/rep stosd/leave/ret/memset/_chkstk.
    """
    code = pe.read_va(ctor_start, ctor_end - ctor_start)
    buf_end = buf_base + len(buf)
    pc = 0
    end_off = len(code)

    eax = 0
    ecx = 0
    edi = 0
    ebp = 0x100000
    esp = 0x100000
    stack: dict[int, int] = {}

    def write_u32(addr: int, val: int) -> None:
        if buf_base <= addr <= buf_end - 4:
            struct.pack_into("<I", buf, addr - buf_base, val & 0xFFFFFFFF)

    def push_u32(val: int) -> None:
        nonlocal esp
        esp -= 4
        stack[esp] = val & 0xFFFFFFFF

    def pop_u32() -> int:
        nonlocal esp
        val = stack.get(esp, 0)
        esp += 4
        return val

    while pc < end_off:
        op = code[pc]
        va = ctor_start + pc

        # 1-byte opcodes
        if op == 0x55:  # push ebp
            push_u32(ebp)
            pc += 1
        elif op == 0x57:  # push edi
            push_u32(edi)
            pc += 1
        elif op == 0x58:  # pop eax
            eax = pop_u32()
            pc += 1
        elif op == 0x59:  # pop ecx
            ecx = pop_u32()
            pc += 1
        elif op == 0x5F:  # pop edi
            edi = pop_u32()
            pc += 1
        elif op == 0x40:  # inc eax
            eax = (eax + 1) & 0xFFFFFFFF
            pc += 1
        elif op == 0xAB:  # stosd
            write_u32(edi, eax)
            edi = (edi + 4) & 0xFFFFFFFF
            pc += 1
        elif op == 0xC9:  # leave
            esp = ebp
            ebp = pop_u32()
            pc += 1
        elif op == 0xC3:  # ret
            break
        elif op == 0x6A:  # push imm8 (sign-extended)
            imm = struct.unpack_from("<b", code, pc + 1)[0]
            push_u32(imm)
            pc += 2
        elif op == 0x68:  # push imm32
            imm = struct.unpack_from("<I", code, pc + 1)[0]
            push_u32(imm)
            pc += 5
        elif op == 0xB8:  # mov eax, imm32
            eax = struct.unpack_from("<I", code, pc + 1)[0]
            pc += 5
        elif op == 0xBF:  # mov edi, imm32
            edi = struct.unpack_from("<I", code, pc + 1)[0]
            pc += 5
        elif op == 0xA3:  # mov [imm32], eax
            addr = struct.unpack_from("<I", code, pc + 1)[0]
            write_u32(addr, eax)
            pc += 5
        elif op == 0x0D:  # or eax, imm32
            eax = (eax | struct.unpack_from("<I", code, pc + 1)[0]) & 0xFFFFFFFF
            pc += 5
        elif op == 0x25:  # and eax, imm32
            eax = (eax & struct.unpack_from("<I", code, pc + 1)[0]) & 0xFFFFFFFF
            pc += 5
        elif op == 0x0B:  # or eax, [ebp + disp8/disp32]
            modrm = code[pc + 1]
            if modrm == 0x45:
                disp = struct.unpack_from("<b", code, pc + 2)[0]
                eax = (eax | stack.get(ebp + disp, 0)) & 0xFFFFFFFF
                pc += 3
            elif modrm == 0x85:
                disp = struct.unpack_from("<i", code, pc + 2)[0]
                eax = (eax | stack.get(ebp + disp, 0)) & 0xFFFFFFFF
                pc += 6
            else:
                raise RuntimeError(f"Unhandled 0x0B modrm 0x{modrm:02X} at 0x{va:08X}")
        elif op == 0x33 and code[pc + 1] == 0xC0:  # xor eax, eax
            eax = 0
            pc += 2
        elif op == 0xF3 and code[pc + 1] == 0xAB:  # rep stosd
            if ecx > 0:
                if buf_base <= edi and edi + ecx * 4 <= buf_end:
                    chunk = struct.pack("<I", eax & 0xFFFFFFFF) * ecx
                    buf[edi - buf_base : edi - buf_base + ecx * 4] = chunk
                else:
                    for _ in range(ecx):
                        write_u32(edi, eax)
                        edi = (edi + 4) & 0xFFFFFFFF
                    ecx = 0
                    pc += 2
                    continue
                edi = (edi + ecx * 4) & 0xFFFFFFFF
                ecx = 0
            pc += 2
        elif op == 0xF7 and code[pc + 1] == 0xD0:  # not eax
            eax = (~eax) & 0xFFFFFFFF
            pc += 2
        elif op == 0x8B:
            modrm = code[pc + 1]
            if modrm == 0xEC:  # mov ebp, esp
                ebp = esp
                pc += 2
            elif modrm == 0x45:  # mov eax, [ebp + disp8]
                disp = struct.unpack_from("<b", code, pc + 2)[0]
                eax = stack.get(ebp + disp, 0)
                pc += 3
            elif modrm == 0x85:  # mov eax, [ebp + disp32]
                disp = struct.unpack_from("<i", code, pc + 2)[0]
                eax = stack.get(ebp + disp, 0)
                pc += 6
            else:
                raise RuntimeError(f"Unhandled 0x8B modrm 0x{modrm:02X} at 0x{va:08X}")
        elif op == 0x89:
            modrm = code[pc + 1]
            if modrm == 0x45:  # mov [ebp + disp8], eax
                disp = struct.unpack_from("<b", code, pc + 2)[0]
                stack[ebp + disp] = eax & 0xFFFFFFFF
                pc += 3
            elif modrm == 0x85:  # mov [ebp + disp32], eax
                disp = struct.unpack_from("<i", code, pc + 2)[0]
                stack[ebp + disp] = eax & 0xFFFFFFFF
                pc += 6
            else:
                raise RuntimeError(f"Unhandled 0x89 modrm 0x{modrm:02X} at 0x{va:08X}")
        elif op == 0x83:
            modrm = code[pc + 1]
            imm = struct.unpack_from("<b", code, pc + 2)[0]
            if modrm == 0xC4:  # add esp, imm8
                esp += imm
            elif modrm == 0xC8:  # or eax, imm8
                eax = (eax | (imm & 0xFFFFFFFF)) & 0xFFFFFFFF
            elif modrm == 0xE0:  # and eax, imm8
                eax = (eax & (imm & 0xFFFFFFFF)) & 0xFFFFFFFF
            else:
                raise RuntimeError(f"Unhandled 0x83 modrm 0x{modrm:02X} at 0x{va:08X}")
            pc += 3
        elif op == 0x81 and code[pc + 1] == 0xEC:  # sub esp, imm32
            esp -= struct.unpack_from("<I", code, pc + 2)[0]
            pc += 6
        elif op == 0xC7 and code[pc + 1] == 0x05:  # mov dword ptr [imm32], imm32
            addr, val = struct.unpack_from("<II", code, pc + 2)
            write_u32(addr, val)
            pc += 10
        elif op == 0xE8:  # call rel32
            rel = struct.unpack_from("<i", code, pc + 1)[0]
            target = (va + 5 + rel) & 0xFFFFFFFF
            if target == VA_MEMSET_THUNK:
                dst = stack.get(esp, 0)
                fill_val = stack.get(esp + 4, 0) & 0xFF
                length = stack.get(esp + 8, 0)
                if length > 0:
                    start = max(dst, buf_base)
                    stop = min(dst + length, buf_end)
                    if start < stop:
                        buf[start - buf_base : stop - buf_base] = bytes([fill_val]) * (stop - start)
                eax = dst
            elif target == VA_CHKSTK_THUNK:
                esp -= eax
            else:
                raise RuntimeError(f"Unexpected call to 0x{target:08X} at 0x{va:08X}")
            pc += 5
        else:
            raise RuntimeError(
                f"Unhandled opcode 0x{op:02X} ({code[pc:pc+8].hex()}) at 0x{va:08X}"
            )


def format_perk_description(
    desc_templates: list[str],
    rank_values_per_line: list[list[int]],
) -> str:
    """
    Format TH4's `descLines[0..4]` (which use `::` for line breaks and `%i` for per-rank value)
    into a clean, human-readable single description string showing exact value or R1..Rmax range.
    """
    formatted_lines: list[str] = []
    for line_idx, tmpl in enumerate(desc_templates):
        # Clean TH4 `::` newline separator and padding spaces
        line = clean_whitespace(tmpl.replace("::", " "))
        # Unescape printf `%%` -> `%`
        line = line.replace("%%", "%")

        vals = rank_values_per_line[line_idx] if line_idx < len(rank_values_per_line) else []
        if "%i" in line and vals:
            v_first = vals[0]
            v_last = vals[-1]
            if v_first == v_last:
                rep = str(v_first)
            else:
                rep = f"{v_first}..{v_last}"
            line = line.replace("%i", rep)
        elif "%d" in line and vals:
            v_first = vals[0]
            v_last = vals[-1]
            rep = str(v_first) if v_first == v_last else f"{v_first}..{v_last}"
            line = line.replace("%d", rep)

        if line:
            formatted_lines.append(line)
    return "; ".join(formatted_lines)


def parse_perk_block(
    pe: PEImage,
    buf: bytes | bytearray,
    count: int,
    base_id: int,
    category: str,
) -> list[dict]:
    """Parse `count` PerkEntry structs (stride 0x3639) into PerkEntry JSON dicts."""
    entries: list[dict] = []
    for i in range(count):
        off = i * PERK_STRIDE
        raw_id = struct.unpack_from("<i", buf, off + 0x00)[0]
        expected_id = base_id + i
        if raw_id == -1:
            continue

        name_ptr = struct.unpack_from("<I", buf, off + 0x18)[0]
        name = clean_whitespace(pe.read_cstr(name_ptr)) if pe.is_valid_va(name_ptr) else ""
        if not name:
            continue

        # Exact TH4 InitPerksSystem (0x01FB9B2D) maxRank rule: count consecutive ranks with minLvl != 0
        max_rank = 0
        for r in range(MAX_RANKS_CAP):
            min_lvl = struct.unpack_from("<i", buf, off + 0x1C + r * RANK_STRIDE)[0]
            if min_lvl == 0:
                break
            max_rank += 1

        # Read up to 5 description template lines (+0x04..+0x14)
        # Note: DrawPerkDesc (0x01FB8D13) treats ptr == 0, 1, or 2 as empty/sentinel.
        desc_templates: list[str] = []
        rank_values_per_line: list[list[int]] = []
        for li in range(5):
            dptr = struct.unpack_from("<I", buf, off + 0x04 + li * 4)[0]
            if dptr == 0:
                break
            if dptr <= 2 or not pe.is_valid_va(dptr):
                continue
            s = pe.read_cstr(dptr)
            if s:
                desc_templates.append(s)
                vals = [
                    struct.unpack_from("<i", buf, off + 0x1C + r * RANK_STRIDE + 0x48 + li * 4)[0]
                    for r in range(max_rank)
                ]
                rank_values_per_line.append(vals)

        description = format_perk_description(desc_templates, rank_values_per_line)
        if not description:
            description = name

        # Sanity check id matches array slot
        if raw_id != expected_id:
            raise RuntimeError(
                f"{category}[{i}] has id={raw_id}, expected {expected_id} (name={name!r})"
            )

        entries.append(
            {
                "id": expected_id,
                "name": name,
                "description": description,
                "maxRank": max(1, max_rank),
                "category": category,
            }
        )
    return entries


def extract_all_perks(pe: PEImage) -> list[dict]:
    """Emulate InitPerks & InitSynergies + read static Symptoms to extract all 302 entries."""
    # 1. Perks (0..205)
    perks_buf = bytearray(pe.read_va(VA_PERKS_BASE, PERKS_COUNT * PERK_STRIDE))
    emulate_static_ctor(
        pe, VA_PERKS_CTOR_START, VA_PERKS_CTOR_END, VA_PERKS_BASE, perks_buf
    )
    perks = parse_perk_block(pe, perks_buf, PERKS_COUNT, 0, "Perk")

    # 2. Synergies (400..483)
    syn_buf = bytearray(pe.read_va(VA_SYNERGIES_SRC, SYNERGIES_COUNT * PERK_STRIDE))
    emulate_static_ctor(
        pe, VA_SYNERGIES_CTOR_START, VA_SYNERGIES_CTOR_END, VA_SYNERGIES_SRC, syn_buf
    )
    synergies = parse_perk_block(pe, syn_buf, SYNERGIES_COUNT, SYNERGIES_BASE_ID, "Synergy")

    # 3. Black Death Symptoms (750..761 — 100% static in .data)
    sym_buf = pe.read_va(VA_SYMPTOMS_SRC, SYMPTOMS_COUNT * PERK_STRIDE)
    symptoms = parse_perk_block(pe, sym_buf, SYMPTOMS_COUNT, SYMPTOMS_BASE_ID, "Symptom")

    return perks + synergies + symptoms


def export_builds(exe_path: str | Path, out_path: Path = OUT_FILE) -> dict:
    t0 = time.perf_counter()
    pe = PEImage(exe_path)

    synergies = extract_traits(pe)
    gc_traits = extract_gc_traits(pe)
    perks = extract_all_perks(pe)

    payload = {
        "version": TH4_VERSION,
        "memSpellBitOffset": MEM_SPELL_BIT_OFFSET,
        "synergies": synergies,
        "gcTraits": gc_traits,
        "perks": perks,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    elapsed = time.perf_counter() - t0
    print(
        f"Wrote {out_path} ({out_path.stat().st_size:,} B) in {elapsed:.2f}s: "
        f"{len(synergies)} traits/synergies, {len(gc_traits)} GC traits, "
        f"{len(perks)} perks (Perk={sum(p['category']=='Perk' for p in perks)}, "
        f"Synergy={sum(p['category']=='Synergy' for p in perks)}, "
        f"Symptom={sum(p['category']=='Symptom' for p in perks)})"
    )
    return payload


def main() -> int:
    exe_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_EXE
    export_builds(exe_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
