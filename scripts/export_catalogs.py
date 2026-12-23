#!/usr/bin/env python3
"""
Static Catalog Exporter for Diablo: The Hell 4 (v0.872).

Extracts all 4 game data catalogs directly from E:\\Diablo\\TH4.exe on disk
(zero runtime RAM / Cheat Engine needed, 100% Python stdlib) and writes them to
public/data/:
  - public/data/items.json    (2895 ItemData entries, emulated from static C++ ctor 0x01A20606..0x01B8CB0E)
  - public/data/uniques.json  (4926 UniqueList entries @ 0x04027078 + 26 SetList entries @ 0x04219F98)
  - public/data/gems.json     (120 GemTable entries @ 0x0321B188 with exact weapon/armor tooltip strings)
  - public/data/classes.json  (6 classes, 31 subclasses, Normal/Classic XP tables, 16 game modes)

Usage:
  python scripts/export_catalogs.py [path/to/TH4.exe]
"""

from __future__ import annotations

import json
import os
import struct
import sys
import time
import zlib
from pathlib import Path

DEFAULT_EXE = r"E:\Diablo\TH4.exe"
PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = PROJECT_ROOT / "public" / "data"

# Verified TH4 v0.872 Virtual Addresses
VA_ITEM_DATA_PTR = 0x0313C790
VA_ITEM_DATA_COUNT = 0x0313C794
VA_ITEM_DATA_RAW = 0x0313C7A0
ITEM_STRIDE = 0xDE
VA_ITEM_CTOR_START = 0x01A20606
VA_ITEM_CTOR_END = 0x01B8CB0F
VA_MEMSET_THUNK_TARGET = 0x02199F50

VA_INV_ITEM_WIDTH = 0x0321FDC8
VA_INV_ITEM_HEIGHT = 0x032220F0
INV_DIM_COUNT = 9000
CEL_TH2_PATH = r"data\inv\TH2objcurs.cel"
CEL_TH2_START_IDX = 0x00B4  # 180
CEL_TH3_PATH = r"data\inv\TH3objcurs.cel"
CEL_TH3_START_IDX = 0x0F39  # 3897

VA_UNIQUE_LIST_PTR = 0x04027070
VA_UNIQUE_LIST_COUNT = 0x04027074
UNIQUE_STRIDE = 0x14E

VA_SET_LIST = 0x04219F98
VA_SET_COUNT = 0x02EC9A84
SET_STRIDE = 0x30E

VA_GEM_TABLE = 0x0321B188
GEM_COUNT = 120
GEM_STRIDE = 0x15
VA_ELEMENT_NAMES = 0x03227D7C
VA_MONSTER_CLASS_NAMES = 0x03227D98
VA_WEAPON_TYPE_NAMES = 0x03227DA8
VA_ATTR_NAMES = 0x03227DC4

UNIQUE_AFFIX_OFFSET = 0x22
UNIQUE_MAX_AFFIXES = 20
AFFIX_SPEC_STRIDE = 15  # 0x0F: <BHhhhhhh (pid, param, mn1, mx1, mn2, mx2, mn3, mx3)

SET_BONUS_COUNT_OFFSET = 0x4C
SET_BONUSES_OFFSET = 0x50
SET_BONUS_STRIDE = 19  # 0x13: <i req_pieces + 15-byte AffixSpec
SET_MAX_BONUSES = 10

# All 38 TH4 BaseActions (0..37), verified from static ctor 0x0195D53B -> 0x041C78F8 (stride 0x0D)
BASE_ACTION_NAMES: tuple[str, ...] = (
    "Do nothing",
    "Fire melee",
    "Lightning melee",
    "Magic melee",
    "Acid melee",
    "Holy melee",
    "Cold melee",
    "Fire ranged",
    "Lightning ranged",
    "Magic ranged",
    "Acid ranged",
    "Holy ranged",
    "Cold ranged",
    "Life leech on melee hit:",
    "Mana leech on melee hit:",
    "Damage taken to mana",
    "Thorns damage",
    "Wine heal",
    "Damage",
    "Armor",
    "Spell damage",
    "Summon damage",
    "Knocks target back",
    "Multishot",
    "Infravision",
    "Lose all regeneration",
    "Lose all resistances",
    "+(10 + CLVL/6) seconds to Fury / Concentration duration",
    "fast blocking speed",
    "fires random speed arrows",
    "doubles basic life regeneration",
    "doubles basic mana regeneration",
    "+20 armor against demons",
    "+15 armor against undead",
    "-25% mana cost",
    "30% chance of dealing +50% damage",
    "Randomized damage: 80-150%",
    "Randomly increased life stealing",
)

VA_CLASS_TABLE = 0x04024298
CLASS_COUNT = 6
CLASS_STRIDE = 0x5A

VA_SUBCLASS_TABLE = 0x040244B8
SUBCLASS_COUNT = 31
SUBCLASS_STRIDE = 0x38

VA_EXP_NORMAL = 0x04023730
EXP_NORMAL_COUNT = 152
VA_EXP_CLASSIC = 0x04023BE8
EXP_CLASSIC_COUNT = 52

VA_GAME_MODE_TABLE = 0x0322C5F1
GAME_MODE_COUNT = 16
GAME_MODE_STRIDE = 9

VA_SPELL_DATA = 0x03FE2D30
SPELL_COUNT = 62  # 0 = sentinel, 1..61 = active spells
SPELL_STRIDE = 0x42

GAME_MODE_STREAMS: dict[int, tuple[str, str, str, str]] = {
    # id: (folder, extension, heroStream, stashStream)
    0: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    1: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    2: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    3: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    4: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    5: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    6: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    7: ("th4_save_sp", ".ssv", "sphero", "spstash"),
    8: ("th4_save_col", ".csv", "clhero", "clstash"),
    9: ("th4_save_cls", ".ksv", "cphero", "cpstash"),
    10: ("th4_save_ob", ".osv", "obhero", "obstash"),
    11: ("th4_save_drk", ".dsv", "drkhero", "drkstash"),
    12: ("th4_save_frh", ".fsv", "sphero", "spstash"),
    13: ("th4_save_dd", ".ddsv", "ddhero", "ddstash"),
    14: ("th4_save_mc", ".mcsv", "mchero", "spstash"),
    15: ("th4_save_fps", ".fpsv", "fpshero", "spstash"),
}

# Exact (classId, sub1, sub2) -> subclassId mapping verified from GetSubclassId (0x01E3166F)
SUBCLASS_TRIPLETS: dict[int, tuple[int, int, int]] = {
    # Class 0: Warrior
    0: (0, 0, 0), 1: (0, 1, 0), 2: (0, 2, 0), 3: (0, 3, 0),
    # Class 1: Archer
    4: (1, 0, 0), 5: (1, 1, 0), 6: (1, 2, 0), 7: (1, 3, 0),
    # Class 2: Mage
    8: (2, 0, 0), 9: (2, 1, 0), 10: (2, 2, 0), 11: (2, 2, 1), 12: (2, 2, 2), 13: (2, 3, 0),
    # Class 3: Monk
    14: (3, 0, 0), 15: (3, 1, 0), 16: (3, 2, 0), 17: (3, 3, 0),
    # Class 4: Rogue
    18: (4, 0, 0), 19: (4, 1, 0), 20: (4, 2, 0), 21: (4, 3, 0), 22: (4, 4, 0),
    # Class 5: Savage
    23: (5, 0, 0), 24: (5, 1, 0), 25: (5, 2, 0),
    26: (5, 3, 0), 27: (5, 3, 1), 28: (5, 3, 2), 29: (5, 3, 3),
    30: (5, 4, 0),
}


class PEImage:
    """Minimal pure-stdlib PE32 reader."""

    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self.data = self.path.read_bytes()
        if self.data[:2] != b"MZ":
            raise ValueError(f"Not a valid PE file: {self.path}")
        pe_off = struct.unpack_from("<I", self.data, 0x3C)[0]
        if self.data[pe_off : pe_off + 4] != b"PE\x00\x00":
            raise ValueError(f"Invalid PE header in {self.path}")
        num_sections = struct.unpack_from("<H", self.data, pe_off + 6)[0]
        opt_size = struct.unpack_from("<H", self.data, pe_off + 20)[0]
        opt_off = pe_off + 24
        self.image_base = struct.unpack_from("<I", self.data, opt_off + 28)[0]
        self.sections: list[dict[str, int | str]] = []
        sec_off = opt_off + opt_size
        for k in range(num_sections):
            o = sec_off + k * 40
            name = self.data[o : o + 8].rstrip(b"\x00").decode("ascii", errors="replace")
            vsize, rva, rsize, raw = struct.unpack_from("<IIII", self.data, o + 8)
            self.sections.append(
                {"name": name, "vsize": vsize, "rva": rva, "va": self.image_base + rva, "rsize": rsize, "raw": raw}
            )

    def va_to_raw(self, va: int) -> int | None:
        rva = va - self.image_base
        for s in self.sections:
            s_rva = int(s["rva"])
            s_rsize = int(s["rsize"])
            if s_rva <= rva < s_rva + s_rsize:
                return int(s["raw"]) + (rva - s_rva)
        return None

    def read_va(self, va: int, size: int) -> bytes:
        raw = self.va_to_raw(va)
        if raw is None or raw + size > len(self.data):
            raise ValueError(f"VA 0x{va:08X} (+{size}) out of mapped raw range")
        return self.data[raw : raw + size]

    def read_u32(self, va: int) -> int:
        return struct.unpack("<I", self.read_va(va, 4))[0]

    def read_i32(self, va: int) -> int:
        return struct.unpack("<i", self.read_va(va, 4))[0]

    def read_cstr(self, va: int, max_len: int = 256) -> str:
        if va == 0:
            return ""
        raw = self.va_to_raw(va)
        if raw is None:
            return ""
        chunk = self.data[raw : raw + max_len]
        nul = chunk.find(b"\x00")
        if nul >= 0:
            chunk = chunk[:nul]
        return chunk.decode("cp1252", errors="replace")

    def resolve_thunk(self, va: int) -> int:
        raw = self.va_to_raw(va)
        if raw is not None and self.data[raw] == 0xE9:
            rel = struct.unpack_from("<i", self.data, raw + 1)[0]
            return (va + 5 + rel) & 0xFFFFFFFF
        return va


def emulate_item_data(pe: PEImage) -> list[bytes]:
    """
    Emulates the static C++ initializer (0x01A06C56..0x01B7315E) that populates
    ItemData_Raw[0..2894] into 0x030D97A0..0x03176622, then applies
    ReorderItemDataById (0x01FF27C2) so returned list[id] == ItemData[id].
    """
    item_count = pe.read_u32(VA_ITEM_DATA_COUNT)
    if item_count != 2895:
        raise RuntimeError(f"Unexpected ItemDataCount={item_count} (expected 2895 for TH4 v0.872)")

    item_end = VA_ITEM_DATA_RAW + item_count * ITEM_STRIDE
    buf = bytearray(pe.read_va(VA_ITEM_DATA_RAW, item_count * ITEM_STRIDE))
    stack_mem = bytearray(0x2000)
    regs = [0] * 8  # eax, ecx, edx, ebx, esp, ebp, esi, edi
    push_stack: list[int] = []

    code = pe.read_va(VA_ITEM_CTOR_START, VA_ITEM_CTOR_END - VA_ITEM_CTOR_START)
    n = len(code)
    i = 0

    def write_mem(addr: int, val: int, sz: int) -> None:
        if VA_ITEM_DATA_RAW <= addr and addr + sz <= item_end:
            off = addr - VA_ITEM_DATA_RAW
            if sz == 1:
                buf[off] = val & 0xFF
            elif sz == 2:
                struct.pack_into("<H", buf, off, val & 0xFFFF)
            elif sz == 4:
                struct.pack_into("<I", buf, off, val & 0xFFFFFFFF)

    reached_ret = False
    while i < n:
        op = code[i]
        if op == 0xC7 and code[i + 1] == 0x05:  # mov dword [addr], imm32
            addr, val = struct.unpack_from("<II", code, i + 2)
            write_mem(addr, val, 4)
            i += 10
        elif op == 0xC6 and code[i + 1] == 0x05:  # mov byte [addr], imm8
            addr, val = struct.unpack_from("<IB", code, i + 2)
            write_mem(addr, val, 1)
            i += 7
        elif op == 0x66:
            op2 = code[i + 1]
            if op2 == 0xA3:  # mov word [addr], ax
                addr = struct.unpack_from("<I", code, i + 2)[0]
                write_mem(addr, regs[0], 2)
                i += 6
            elif op2 == 0xC7 and code[i + 2] == 0x05:  # mov word [addr], imm16
                addr, val = struct.unpack_from("<IH", code, i + 3)
                write_mem(addr, val, 2)
                i += 9
            elif op2 == 0x89 and (code[i + 2] & 0xC7) == 0x45:
                reg = (code[i + 2] >> 3) & 7
                disp = struct.unpack_from("<b", code, i + 3)[0]
                struct.pack_into("<H", stack_mem, 0x1000 + disp, regs[reg] & 0xFFFF)
                i += 4
            elif op2 == 0x89 and (code[i + 2] & 0xC7) == 0x85:
                reg = (code[i + 2] >> 3) & 7
                disp = struct.unpack_from("<i", code, i + 3)[0]
                struct.pack_into("<H", stack_mem, 0x1000 + disp, regs[reg] & 0xFFFF)
                i += 7
            elif op2 == 0x8B and (code[i + 2] & 0xC7) == 0x45:
                reg = (code[i + 2] >> 3) & 7
                disp = struct.unpack_from("<b", code, i + 3)[0]
                val = struct.unpack_from("<H", stack_mem, 0x1000 + disp)[0]
                regs[reg] = (regs[reg] & 0xFFFF0000) | val
                i += 4
            elif op2 == 0x8B and (code[i + 2] & 0xC7) == 0x85:
                reg = (code[i + 2] >> 3) & 7
                disp = struct.unpack_from("<i", code, i + 3)[0]
                val = struct.unpack_from("<H", stack_mem, 0x1000 + disp)[0]
                regs[reg] = (regs[reg] & 0xFFFF0000) | val
                i += 7
            elif op2 == 0x89 and (code[i + 2] & 0xC7) == 0x05:
                reg = (code[i + 2] >> 3) & 7
                addr = struct.unpack_from("<I", code, i + 3)[0]
                write_mem(addr, regs[reg], 2)
                i += 7
            elif op2 == 0xAB:  # stosw
                write_mem(regs[7], regs[0], 2)
                regs[7] = (regs[7] + 2) & 0xFFFFFFFF
                i += 2
            else:
                raise RuntimeError(f"Unhandled 0x66 opcode at 0x{VA_ITEM_CTOR_START + i:08X}: {code[i:i+8].hex()}")
        elif op == 0xF3:
            op2 = code[i + 1]
            if op2 == 0xAB:  # rep stosd
                cnt = regs[1]
                dst = regs[7]
                val = regs[0]
                for _ in range(cnt):
                    write_mem(dst, val, 4)
                    dst = (dst + 4) & 0xFFFFFFFF
                regs[7] = dst
                regs[1] = 0
                i += 2
            elif op2 == 0xAA:  # rep stosb
                cnt = regs[1]
                dst = regs[7]
                val = regs[0] & 0xFF
                if VA_ITEM_DATA_RAW <= dst and dst + cnt <= item_end:
                    buf[dst - VA_ITEM_DATA_RAW : dst - VA_ITEM_DATA_RAW + cnt] = bytes([val]) * cnt
                regs[7] = (dst + cnt) & 0xFFFFFFFF
                regs[1] = 0
                i += 2
            else:
                raise RuntimeError(f"Unhandled 0xF3 opcode at 0x{VA_ITEM_CTOR_START + i:08X}: {code[i:i+8].hex()}")
        elif op == 0xAB:  # stosd
            write_mem(regs[7], regs[0], 4)
            regs[7] = (regs[7] + 4) & 0xFFFFFFFF
            i += 1
        elif op == 0xAA:  # stosb
            write_mem(regs[7], regs[0], 1)
            regs[7] = (regs[7] + 1) & 0xFFFFFFFF
            i += 1
        elif op == 0x33 and code[i + 1] in (0xC0, 0xC9, 0xD2, 0xDB, 0xF6, 0xFF):
            r = {0xC0: 0, 0xC9: 1, 0xD2: 2, 0xDB: 3, 0xF6: 6, 0xFF: 7}[code[i + 1]]
            regs[r] = 0
            i += 2
        elif op == 0x6A:  # push imm8 (sign-extended)
            push_stack.append(struct.unpack_from("<b", code, i + 1)[0] & 0xFFFFFFFF)
            i += 2
        elif op == 0x68:  # push imm32
            push_stack.append(struct.unpack_from("<I", code, i + 1)[0])
            i += 5
        elif 0x58 <= op <= 0x5F:  # pop r32
            regs[op - 0x58] = push_stack.pop() if push_stack else 0
            i += 1
        elif 0x50 <= op <= 0x57:  # push r32
            push_stack.append(regs[op - 0x50])
            i += 1
        elif 0xB8 <= op <= 0xBF:  # mov r32, imm32
            regs[op - 0xB8] = struct.unpack_from("<I", code, i + 1)[0]
            i += 5
        elif 0x40 <= op <= 0x47:  # inc r32
            regs[op - 0x40] = (regs[op - 0x40] + 1) & 0xFFFFFFFF
            i += 1
        elif 0x48 <= op <= 0x4F:  # dec r32
            regs[op - 0x48] = (regs[op - 0x48] - 1) & 0xFFFFFFFF
            i += 1
        elif op == 0xA2:  # mov byte [addr], al
            write_mem(struct.unpack_from("<I", code, i + 1)[0], regs[0], 1)
            i += 5
        elif op == 0xA3:  # mov dword [addr], eax
            write_mem(struct.unpack_from("<I", code, i + 1)[0], regs[0], 4)
            i += 5
        elif op == 0x83 and (code[i + 1] & 0xF8) == 0xC8:  # or r32, imm8
            regs[code[i + 1] & 7] |= struct.unpack_from("<b", code, i + 2)[0] & 0xFFFFFFFF
            i += 3
        elif op == 0x83 and code[i + 1] in (0xC4, 0xEC):  # add/sub esp, imm8
            i += 3
        elif op == 0x81 and code[i + 1] == 0xEC:  # sub esp, imm32
            i += 6
        elif op == 0x81 and (code[i + 1] & 0xF8) == 0xC8:  # or r32, imm32
            regs[code[i + 1] & 7] |= struct.unpack_from("<I", code, i + 2)[0]
            i += 6
        elif op == 0x0B and code[i + 1] >= 0xC0:
            rm = code[i + 1]
            regs[(rm >> 3) & 7] |= regs[rm & 7]
            i += 2
        elif op == 0x09 and code[i + 1] >= 0xC0:
            rm = code[i + 1]
            regs[rm & 7] |= regs[(rm >> 3) & 7]
            i += 2
        elif op == 0x0D:
            regs[0] |= struct.unpack_from("<I", code, i + 1)[0]
            i += 5
        elif op == 0x0C:
            regs[0] = (regs[0] & 0xFFFFFF00) | ((regs[0] | code[i + 1]) & 0xFF)
            i += 2
        elif op == 0x88 and (code[i + 1] & 0xC7) in (0x45, 0x85):
            reg = (code[i + 1] >> 3) & 7
            is32 = (code[i + 1] & 0xC7) == 0x85
            disp = struct.unpack_from("<i" if is32 else "<b", code, i + 2)[0]
            v = (regs[reg & 3] >> 8) if reg >= 4 else regs[reg]
            stack_mem[0x1000 + disp] = v & 0xFF
            i += 6 if is32 else 3
        elif op == 0x8A and (code[i + 1] & 0xC7) in (0x45, 0x85):
            reg = (code[i + 1] >> 3) & 7
            is32 = (code[i + 1] & 0xC7) == 0x85
            disp = struct.unpack_from("<i" if is32 else "<b", code, i + 2)[0]
            v = stack_mem[0x1000 + disp]
            if reg < 4:
                regs[reg] = (regs[reg] & 0xFFFFFF00) | v
            else:
                regs[reg & 3] = (regs[reg & 3] & 0xFFFF00FF) | (v << 8)
            i += 6 if is32 else 3
        elif op == 0x89 and (code[i + 1] & 0xC7) in (0x45, 0x85):
            reg = (code[i + 1] >> 3) & 7
            is32 = (code[i + 1] & 0xC7) == 0x85
            disp = struct.unpack_from("<i" if is32 else "<b", code, i + 2)[0]
            struct.pack_into("<I", stack_mem, 0x1000 + disp, regs[reg])
            i += 6 if is32 else 3
        elif op == 0x8B and (code[i + 1] & 0xC7) in (0x45, 0x85):
            reg = (code[i + 1] >> 3) & 7
            is32 = (code[i + 1] & 0xC7) == 0x85
            disp = struct.unpack_from("<i" if is32 else "<b", code, i + 2)[0]
            regs[reg] = struct.unpack_from("<I", stack_mem, 0x1000 + disp)[0]
            i += 6 if is32 else 3
        elif op == 0x8B and code[i + 1] >= 0xC0:
            rm = code[i + 1]
            regs[(rm >> 3) & 7] = regs[rm & 7]
            i += 2
        elif op == 0x89 and code[i + 1] >= 0xC0:
            rm = code[i + 1]
            regs[rm & 7] = regs[(rm >> 3) & 7]
            i += 2
        elif op == 0x89 and (code[i + 1] & 0xC7) == 0x05:
            write_mem(struct.unpack_from("<I", code, i + 2)[0], regs[(code[i + 1] >> 3) & 7], 4)
            i += 6
        elif op == 0x88 and (code[i + 1] & 0xC7) == 0x05:
            reg = (code[i + 1] >> 3) & 7
            v = (regs[reg & 3] >> 8) if reg >= 4 else regs[reg]
            write_mem(struct.unpack_from("<I", code, i + 2)[0], v, 1)
            i += 6
        elif op == 0x0F and code[i + 1] == 0xB6 and code[i + 2] >= 0xC0:
            rm = code[i + 2]
            r_src = rm & 7
            v = ((regs[r_src & 3] >> 8) if r_src >= 4 else regs[r_src]) & 0xFF
            regs[(rm >> 3) & 7] = v
            i += 3
        elif op == 0x0F and code[i + 1] == 0xB7 and code[i + 2] >= 0xC0:
            rm = code[i + 2]
            regs[(rm >> 3) & 7] = regs[rm & 7] & 0xFFFF
            i += 3
        elif op == 0xE8:
            rel = struct.unpack_from("<i", code, i + 1)[0]
            tgt = pe.resolve_thunk((VA_ITEM_CTOR_START + i + 5 + rel) & 0xFFFFFFFF)
            if tgt != VA_MEMSET_THUNK_TARGET:
                raise RuntimeError(f"Unexpected call 0x{tgt:08X} at 0x{VA_ITEM_CTOR_START + i:08X}")
            dst = push_stack.pop()
            val = push_stack.pop() & 0xFF
            cnt = push_stack.pop()
            if VA_ITEM_DATA_RAW <= dst and dst + cnt <= item_end:
                buf[dst - VA_ITEM_DATA_RAW : dst - VA_ITEM_DATA_RAW + cnt] = bytes([val]) * cnt
            i += 5
        elif op == 0xC9:  # leave
            i += 1
        elif op == 0xC3:  # ret
            reached_ret = True
            break
        else:
            raise RuntimeError(f"Unhandled opcode 0x{op:02X} at 0x{VA_ITEM_CTOR_START + i:08X}: {code[i:i+10].hex()}")

    if not reached_ret:
        raise RuntimeError("ItemData static ctor did not reach RET")

    # Apply ReorderItemDataById (0x01FF27C2): index directly by entry.id
    ordered: list[bytes | None] = [None] * item_count
    for k in range(item_count):
        raw_entry = bytes(buf[k * ITEM_STRIDE : (k + 1) * ITEM_STRIDE])
        item_id = struct.unpack_from("<i", raw_entry, 0)[0]
        if not (0 <= item_id < item_count):
            raise RuntimeError(f"Out-of-range item id {item_id} at raw index {k}")
        if ordered[item_id] is not None:
            raise RuntimeError(f"Duplicate item id {item_id}")
        ordered[item_id] = raw_entry

    return [e for e in ordered if e is not None]


def clamp_dim(px: int) -> int:
    return max(1, min(4, px // 28))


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
    for ch in name.upper().encode("ascii"):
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


def read_mpq_entry(mpq_path: Path, entry_name: str) -> bytes:
    """Minimal read-only Storm MPQ v1 reader for extracting CEL sprite archives from TH4data.mor."""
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
        base_name = entry_name.split("\\")[-1]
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

        if single_unit:
            raw = bytearray(f.read(csize))
            if encrypted:
                _storm_decrypt(raw, fkey)
            if csize == fsize:
                return bytes(raw)
            if compressed and raw[0] == 0x02:
                return zlib.decompress(bytes(raw[1:]))
            raise NotImplementedError(f"Unsupported single-unit compression in {entry_name!r} (flags=0x{flags:08X})")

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
            if s_len == exp_len:
                out.extend(sec)
            elif compressed and sec[0] == 0x02:
                out.extend(zlib.decompress(bytes(sec[1:])))
            else:
                raise NotImplementedError(f"Unsupported sector compression in {entry_name!r} (flags=0x{flags:08X})")
        return bytes(out)


def calc_cel_frame_dims(cel: bytes, start_idx: int, w_tbl: bytearray, h_tbl: bytearray) -> int:
    """
    Exact reproduction of TH4's CalcCelFrameDims (0x01E5B0A8..0x01E5B15A).
    Parses each CEL frame's RLE rows starting at width=28px (growing by +28px up to 112px
    whenever a row doesn't land cleanly on rem==0) and populates InvItemWidth/InvItemHeight.
    """
    n_frames = struct.unpack_from("<I", cel, 0)[0]
    offs = struct.unpack_from(f"<{n_frames + 1}I", cel, 4)
    written = 0
    for fi in range(n_frames):
        dst_idx = start_idx + fi
        if dst_idx >= INV_DIM_COUNT:
            break
        f_start = offs[fi]
        f_end = offs[fi + 1]
        hdr_skip = struct.unpack_from("<h", cel, f_start)[0]
        data_start = f_start + hdr_skip
        width = 0x1C  # 28px
        while True:
            p = data_start
            height = 0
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
                        rem += b - 256
                if rem != 0:
                    if p >= f_end:
                        break
                    if width < 0x70:
                        width += 0x1C
                        retry = True
                        break
                height += 1
            if not retry:
                break
        w_tbl[dst_idx] = width & 0xFF
        h_tbl[dst_idx] = height & 0xFF
        written += 1
    return written


def format_gem_bonus(bonus_type: int, val: int, elem_names: list[str]) -> str:
    """Formats a GemTable bonus using TH4's exact Power Formatter strings (0x01DB30E1 + 0x02FD2048)."""
    sign = f"+{val}" if val >= 0 else str(val)
    elem_map = {0: 1, 1: 2, 2: 4, 3: 5, 4: 6, 5: 3}
    if bonus_type in elem_map:
        ename = elem_names[elem_map[bonus_type]]
        return f"{ename} element: {sign}% damage"
    templates = {
        6: f"{sign}% to all resistance",
        7: f"{sign} to hit points",
        8: f"Hit points: {sign}%",
        9: f"{sign}% to life regeneration",
        10: f"{sign} to mana",
        11: f"{sign}% to mana regeneration",
        12: f"Adds {val} to weapon damage (x2 on 2H)",
        13: f"{sign}% weapon damage",
        14: f"{sign}% crit damage",
        15: f"Accuracy: {sign}",
        16: f"{sign} to armor",
        17: f"{sign} damage from enemies",
        18: f"{sign} to melee damage resistance",
        19: f"{sign} to arrow damage resistance",
        20: f"{sign}% chance of finding magic items",
        21: f"{sign}% to Gold Found",
        22: f"{sign}% to damage of summoned minions",
        23: f"{sign} to health of summoned minions",
    }
    return templates.get(bonus_type, f"Bonus #{bonus_type}: {sign}")


def _cap_first(text: str) -> str:
    if text and text[0].islower():
        return text[0].upper() + text[1:]
    return text


def _trunc_div(a: int, b: int) -> int:
    """C-style signed integer division truncating toward zero."""
    return int(a / b)


def _fmt_signed(mn: int, mx: int) -> str:
    lo, hi = (mn, mx) if mn <= mx else (mx, mn)
    if lo == hi:
        return f"{lo:+d}"
    if lo >= 0 and hi >= 0:
        return f"+{lo}–{hi}"
    if lo < 0 and hi < 0:
        return f"-({abs(hi)}–{abs(lo)})"
    return f"{lo:+d} to {hi:+d}"


def _fmt_unsigned(mn: int, mx: int) -> str:
    lo, hi = (mn, mx) if mn <= mx else (mx, mn)
    if lo == hi:
        return str(lo)
    if lo >= 0 and hi >= 0:
        return f"{lo}–{hi}"
    if lo < 0 and hi < 0:
        return f"-({abs(hi)}–{abs(lo)})"
    return f"{lo} to {hi}"


def _fmt_pair(mn1: int, mx1: int, mn2: int, mx2: int) -> str:
    """Replicates TH4's range-pair formatter (0x01D06D97) for unrolled (v1_range, v2_range) specs."""
    lo1, hi1 = (mn1, mx1) if mn1 <= mx1 else (mx1, mn1)
    lo2, hi2 = (mn2, mx2) if mn2 <= mx2 else (mx2, mn2)
    if (lo2 == 0 and hi2 == 0) or (lo1 == hi1 == lo2 == hi2):
        return _fmt_signed(lo1, hi1)
    if lo1 == hi1 and lo2 == hi2:
        sign = "-" if lo1 < 0 else "+"
        return f"{sign}({abs(lo1)}–{abs(lo2)})"
    neg = lo1 < 0 and hi1 <= 0
    sign = "-" if neg else "+"
    if neg:
        a_lo, a_hi = abs(hi1), abs(lo1)
        b_lo, b_hi = abs(hi2), abs(lo2)
    else:
        a_lo, a_hi = lo1, hi1
        b_lo, b_hi = lo2, hi2
    p1 = str(a_lo) if a_lo == a_hi else f"{a_lo}–{a_hi}"
    p2 = str(b_lo) if b_lo == b_hi else f"{b_lo}–{b_hi}"
    return f"{sign}({p1} to {p2})"


def _fmt_clvl(label: str, is_pct: bool, mn1: int, mx1: int, mn2: int, mx2: int) -> str:
    """Formats TH4 CLVL-scaling AffixEffect entries (PIDs 85..112, coeff = v2 * 0.01)."""
    lo1, hi1 = (mn1, mx1) if mn1 <= mx1 else (mx1, mn1)
    lo2, hi2 = (mn2, mx2) if mn2 <= mx2 else (mx2, mn2)
    pct = "%" if is_pct else ""
    has_base = lo1 != 0 or hi1 != 0
    c_lo = lo2 * 0.01
    c_hi = hi2 * 0.01
    if lo2 == hi2:
        if not has_base:
            if lo2 < 0:
                return f"{label}-(CLVL x {abs(c_lo):g}){pct}"
            return f"{label}+(CLVL x {c_lo:g}){pct}"
        base_s = _fmt_unsigned(lo1, hi1)
        if lo2 < 0:
            return f"{label}+({base_s} - CLVL x {abs(c_lo):g}){pct}"
        return f"{label}+({base_s} + CLVL x {c_lo:g}){pct}"
    base_prefix = f"{_fmt_unsigned(lo1, hi1)} + " if has_base else ""
    if lo2 < 0 and hi2 < 0:
        return f"{label}-({base_prefix}CLVL x {abs(c_hi):g}–{abs(c_lo):g}){pct}"
    return f"{label}+({base_prefix}CLVL x {c_lo:g}–{c_hi:g}){pct}"


def format_affix_spec(
    pid: int,
    param: int,
    mn1: int,
    mx1: int,
    mn2: int,
    mx2: int,
    mn3: int,
    mx3: int,
    *,
    elem_names: list[str],
    mclass_names: list[str],
    wtype_names: list[str],
    attr_names: list[str],
    spell_names: dict[int, str],
) -> tuple[str | None, bool]:
    """
    Formats a 15-byte TH4 AffixSpec using all 113 AffixEffect formatters verified from
    static ctor 0x0195CAA7 -> 0x02FD2048 and 38 BaseActions from 0x0195D53B -> 0x041C78F8.

    Returns (formatted_line_or_None_if_silent, is_known).
    """

    def elem(idx: int) -> str:
        return elem_names[idx] if 0 <= idx < len(elem_names) else f"Element #{idx}"

    def mclass(idx: int) -> str:
        return mclass_names[idx] if 0 <= idx < len(mclass_names) else f"Monsters #{idx}"

    def wtype(idx: int) -> str:
        return wtype_names[idx] if 0 <= idx < len(wtype_names) else f"Weapon #{idx}"

    def attr(idx: int) -> str:
        return attr_names[idx] if 0 <= idx < len(attr_names) else f"Attribute #{idx}"

    def spell(idx: int) -> str:
        return spell_names.get(idx, f"Spell #{idx}")

    def action(idx: int) -> str:
        return BASE_ACTION_NAMES[idx] if 0 <= idx < len(BASE_ACTION_NAMES) else f"Effect #{idx}"

    if (
        pid == 0
        and param == 0
        and mn1 == 0
        and mx1 == 0
        and mn2 == 0
        and mx2 == 0
        and mn3 == 0
        and mx3 == 0
    ):
        # Empty/unused zeroed affix slot inside numAffixes
        return None, True
    if pid == 0:
        return f"Accuracy: {_fmt_signed(mn3, mx3)}", True
    if pid == 1:
        return f"{_fmt_signed(mn1, mx1)}% weapon damage", True
    if pid == 2:
        return f"{_fmt_signed(mn3, mx3)} accuracy, {_fmt_signed(mn1, mx1)}% weapon damage", True
    if pid == 3:
        return f"{_fmt_signed(mn1, mx1)}% to armor", True
    if pid == 4:
        return f"Armor class: {_fmt_unsigned(mn1, mx1)}", True
    if pid == 5:
        return f"{_fmt_signed(mn1, mx1)} to armor", True
    if pid == 6:
        return f"{_fmt_signed(mn1, mx1)} to all resistance", True
    if pid == 7:
        lo, hi = (mn1, mx1) if mn1 <= mx1 else (mx1, mn1)
        if lo < 0 and hi < 0:
            a_lo, a_hi = abs(hi), abs(lo)
            unit = "level" if a_lo == a_hi == 1 else "levels"
            return f"Spells are decreased {_fmt_unsigned(a_lo, a_hi)} {unit}", True
        unit = "level" if lo == hi == 1 else "levels"
        return f"Spells are increased {_fmt_unsigned(lo, hi)} {unit}", True
    if pid == 8:
        return "Extra charges", True
    if pid == 9:
        v = _fmt_unsigned(mn1, mx1)
        return f"{v} / {v} {spell(param)} charges", True
    if pid == 10:
        return f"{_fmt_pair(mn1, mx1, mn2, mx2)} {action(param)} damage", True
    if pid == 11:
        return f"{_fmt_signed(mn1, mx1)} to {attr(param)}", True
    if pid == 12:
        return f"{_fmt_signed(mn1, mx1)} to all attributes", True
    if pid == 13:
        return f"{_fmt_signed(mn1, mx1)} damage from enemies", True
    if pid == 14:
        return f"{_fmt_signed(mn1, mx1)} to hit points", True
    if pid == 15:
        return f"{_fmt_signed(mn1, mx1)} to mana", True
    if pid == 16:
        return "High durability", True
    if pid == 17:
        return "Decreased durability", True
    if pid == 18:
        return "Indestructible", True
    if pid == 19:
        return f"+{_fmt_unsigned(mn1 * 10, mx1 * 10)}% light radius", True
    if pid == 20:
        return f"-{_fmt_unsigned(mn1 * 10, mx1 * 10)}% light radius", True
    if pid == 21:
        return _cap_first(action(param)), True
    if pid == 22:
        return f"{_fmt_signed(mn1, mx1)}% total melee damage to {mclass(param)}", True
    if pid == 23:
        return f"Melee hits leech {_fmt_unsigned(mn1, mn1)}% mana", True
    if pid == 24:
        return f"Melee hits leech {_fmt_unsigned(mn1, mn1)}% life", True
    if pid == 25:
        p1 = _trunc_div(mn1 * 100, 16)
        p2 = _trunc_div(mx1 * 100, 16)
        return f"Armor piercing: {_fmt_signed(p1, p2)}%", True
    if pid == 26:
        tiers = ("Quick", "Fast", "Faster", "Fastest")
        idx = max(0, min(3, mn1 - 1))
        return f"{tiers[idx]} attack", True
    if pid == 27:
        tiers = ("Fast", "Faster", "Fastest")
        idx = max(0, min(2, mn1 - 1))
        return f"{tiers[idx]} hit recovery", True
    if pid == 28:
        return f"Adds {_fmt_unsigned(mn1, mx1)} physical damage", True
    if pid == 29:
        # ApplyItemPower (0x01E3A474) writes minDmg=mn1, maxDmg=mx1; 0x01D0367B calls format_pair(minDmg, maxDmg)
        return f"Unusual item damage: {_fmt_pair(mn1, mn1, mx1, mx1)}", True
    if pid == 30:
        return "Unusual durability", True
    if pid == 31:
        return "One handed item", True
    if pid == 32:
        return "No strength requirement", True
    if pid == 33:
        # Internal ItemStruct._iCurs sprite override (AffixEffect[33].fn == NULL)
        return None, True
    if pid == 34:
        return f"Low dur, {_fmt_signed(mn1 * 2 + 140, mx1 * 2 + 140)}% damage", True
    if pid == 35:
        return "50% Mana moved to Health", True
    if pid == 36:
        return "40% Health moved to Mana", True
    if pid == 37:
        return f"{_fmt_signed(mn1, mx1)}% to Gold Found", True
    if pid == 38:
        return f"{_fmt_pair(mn1, mx1, mn2, mx2)} to Gold Found", True
    if pid == 39:
        return f"{_fmt_signed(mn1, mx1)}% chance of finding magic items", True
    if pid == 40:
        return f"{spell(param)}: {_fmt_signed(mn1, mx1)} spell levels", True
    if pid == 41:
        return f"{spell(param)} spell damage: {_fmt_signed(mn1, mx1)}%", True
    if pid == 42:
        if (mn1 == 0 and mx1 == 0) or (mn2 == 0 and mx2 == 0):
            return f"{spell(param)} spell: {_fmt_signed(mn3, mx3)} accuracy", True
        dmg = _fmt_pair(mn1, mx1, mn2, mx2)
        if mn3 == 0 and mx3 == 0:
            return f"{dmg} to {spell(param)} spell damage", True
        return f"{dmg} to {spell(param)} spell damage, {_fmt_signed(mn3, mx3)} accuracy", True
    if pid == 43:
        return f"{elem(param)} element: {_fmt_signed(mn1, mx1)}% damage", True
    if pid == 44:
        if (mn1 == 0 and mx1 == 0) or (mn2 == 0 and mx2 == 0):
            return f"{elem(param)} element: {_fmt_signed(mn3, mx3)} accuracy", True
        dmg = _fmt_pair(mn1, mx1, mn2, mx2)
        if mn3 == 0 and mx3 == 0:
            return f"{dmg} to damage of {elem(param)} elements", True
        return f"{dmg} to damage of {elem(param)} elements, {_fmt_signed(mn3, mx3)} accuracy", True
    if pid == 45:
        val = _fmt_pair(mn1, mx1, mn2, mx2)
        if mn3 >= 100 and mx3 >= 100:
            return f"{_cap_first(action(param))} {val}", True
        return f"{_cap_first(action(param))} {val}, chance: {_fmt_unsigned(mn3, mx3)}%", True
    if pid == 46:
        pct = _fmt_signed(mn1, mx1)
        if mn3 == 0 and mx3 == 0:
            return f"{_cap_first(action(param))} {pct}%", True
        return f"{_cap_first(action(param))} {pct}%, {_fmt_signed(mn3, mx3)} accuracy", True
    if pid == 47:
        val = _fmt_pair(mn1, mx1, mn2, mx2)
        if mn3 == 0 and mx3 == 0:
            return f"{_cap_first(action(param))} {val}", True
        return f"{_cap_first(action(param))} {val}, {_fmt_signed(mn3, mx3)} accuracy", True
    if pid == 48:
        tiers = ("Fast", "Faster", "Fastest")
        idx = max(0, min(2, mn1 - 1))
        return f"{tiers[idx]} casting speed", True
    if pid == 49:
        return f"{_fmt_signed(mn1, mx1)}% to all attributes", True
    if pid == 50:
        return f"{_fmt_signed(mn1, mx1)}% to {attr(param)}", True
    if pid == 51:
        return f"{_fmt_signed(mn1, mx1)} to life regeneration", True
    if pid == 52:
        return f"{_fmt_signed(mn1, mx1)} to mana regeneration", True
    if pid == 53:
        return f"{_fmt_signed(mn1, mx1)}% to life regeneration", True
    if pid == 54:
        return f"{_fmt_signed(mn1, mx1)}% to mana regeneration", True
    if pid == 55:
        return f"{_fmt_pair(mn1, mx1, mn2, mx2)} to experience gained", True
    if pid == 56:
        return f"{_fmt_signed(mn1, mx1)}% to experience gained", True
    if pid == 57:
        return f"{_fmt_signed(mn1, mx1)} to melee damage resistance", True
    if pid == 58:
        return f"{_fmt_signed(mn1, mx1)} to arrow damage resistance", True
    if pid == 59:
        return f"{_fmt_signed(mn1, mx1)}% to health of summoned minions", True
    if pid == 60:
        return f"{_fmt_signed(mn1, mx1)}% to damage of summoned minions", True
    if pid == 61:
        return f"{_fmt_signed(mn1, mx1)}% to armor of summoned minions", True
    if pid == 62:
        return f"{_fmt_signed(mn3, mx3)} to accuracy of summoned minions", True
    if pid == 63:
        return f"{_fmt_signed(mn1, mx1)} to health of summoned minions", True
    if pid == 64:
        return f"{_fmt_pair(mn1, mx1, mn2, mx2)} to damage of summoned minions", True
    if pid == 65:
        return f"{_fmt_signed(mn1, mx1)} to armor of summoned minions", True
    if pid == 66:
        return f"{_fmt_signed(mn3, mx3)} to block rating", True
    if pid == 67:
        return f"{_fmt_signed(mn3, mx3)}% crit chance", True
    if pid == 68:
        return f"{_fmt_signed(mn1, mx1)}% crit damage", True
    if pid == 69:
        return f"{_fmt_signed(mn1, mx1)}% to crit damage, {_fmt_signed(mn3, mx3)}% crit chance", True
    if pid == 70:
        return f"{_fmt_pair(mn1, mx1, mn2, mx2)} to crit damage", True
    if pid == 71:
        return f"{_fmt_pair(mn1, mx1, mn2, mx2)} damage to {mclass(param)}", True
    if pid == 72:
        return f"{_fmt_signed(mn1, mx1)}% weapon damage to {mclass(param)}", True
    if pid == 73:
        return f"{_fmt_signed(mn3, mx3)} accuracy against {mclass(param)}", True
    if pid == 74:
        return f"{_fmt_signed(mn1, mx1)} armor against {mclass(param)}", True
    if pid == 75:
        return f"{_fmt_signed(mn1, mx1)}% armor against {mclass(param)}", True
    if pid == 76:
        return f"{_fmt_signed(mn1, mx1)} damage taken from {mclass(param)}", True
    if pid == 77:
        return f"Hit points: {_fmt_signed(mn1, mx1)}%", True
    if pid == 78:
        return f"Mana: {_fmt_signed(mn1, mx1)}%", True
    if pid == 79:
        return f"{_fmt_signed(mn1, mx1)}% to {wtype(param)} dmg", True
    if pid == 80:
        return f"{_fmt_signed(mn1, mx1)} to {elem(param)} resistance", True
    if pid == 81:
        return f"{_fmt_signed(mn1, mx1)}% thorns damage", True
    if pid == 82:
        return f"{_fmt_signed(mn1, mx1)} to stun threshold", True
    if pid == 83:
        # ItemStruct._iReqLvl (+0x25) override (AffixEffect[83].fn == NULL, shown in tooltip required line)
        return f"Required level: {_fmt_unsigned(mn1, mx1)}", True
    if pid == 84:
        # ItemStruct._iSocketCount (+0xF2) guaranteed sockets (AffixEffect[84].fn == NULL)
        return f"Sockets: {_fmt_unsigned(mn1, mx1)}", True

    # CLVL-scaling powers (PIDs 85..112)
    clvl_specs: dict[int, tuple[str, bool]] = {
        85: ("AC: ", False),
        86: ("Accuracy: ", False),
        87: ("Damage: ", False),
        88: ("Weapon Damage: ", True),
        89: ("DFE: ", False),
        90: ("Resist all: ", False),
        91: ("All Attributes: ", False),
        92: ("Life: ", False),
        93: ("Mana: ", False),
        94: ("Resist Melee damage: ", False),
        95: ("Resist Arrow damage: ", False),
        96: ("Stun threshold: ", False),
        97: ("Gold found: ", True),
        98: ("Experience gained: ", True),
        99: ("Spell power: ", True),
        100: (f"{elem(param)} Resist: ", False),
        101: (f"{attr(param)}: ", False),
        102: (f"{spell(param)} level: ", False),
        103: (f"{elem(param)} Damage: ", True),
        104: (f"{spell(param)} damage: ", True),
        105: ("Crit chance: ", True),
        106: ("Crit damage: ", True),
        107: ("Minion damage: ", False),
        108: ("Minion damage: ", True),
        109: ("Minion Accuracy: ", False),
        110: ("Minion AC: ", False),
        111: ("Minion Health: ", False),
        112: ("Minion Health: ", True),
    }
    if pid in clvl_specs:
        lbl, is_pct = clvl_specs[pid]
        return _fmt_clvl(lbl, is_pct, mn1, mx1, mn2, mx2), True

    return f"Power #{pid} ({_fmt_signed(mn1, mx1)})", False


def export_all(exe_path: str | Path, mor_path: str | Path | None = None) -> None:
    t0 = time.time()
    exe_file = Path(exe_path)
    mor_file = Path(mor_path) if mor_path else (exe_file.parent / "TH4data.mor")
    if not mor_file.is_file():
        raise FileNotFoundError(f"Required TH4 sprite archive not found: {mor_file}")

    pe = PEImage(exe_file)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Start with static InvItemWidth/InvItemHeight from TH4.exe .data (indices 0..1668),
    # then populate indices 180..5643 identically to TH4 startup (0x01E5B022..0x01E5B076)!
    inv_w_tbl = bytearray(pe.read_va(VA_INV_ITEM_WIDTH, INV_DIM_COUNT))
    inv_h_tbl = bytearray(pe.read_va(VA_INV_ITEM_HEIGHT, INV_DIM_COUNT))
    cel_th2 = read_mpq_entry(mor_file, CEL_TH2_PATH)
    cel_th3 = read_mpq_entry(mor_file, CEL_TH3_PATH)
    n_th2 = calc_cel_frame_dims(cel_th2, CEL_TH2_START_IDX, inv_w_tbl, inv_h_tbl)
    n_th3 = calc_cel_frame_dims(cel_th3, CEL_TH3_START_IDX, inv_w_tbl, inv_h_tbl)

    missing_dim_cursors: set[int] = set()

    def get_dims(curs: int) -> tuple[int, int]:
        idx = curs + 12
        if 0 <= idx < INV_DIM_COUNT and inv_w_tbl[idx] > 0 and inv_h_tbl[idx] > 0:
            return clamp_dim(inv_w_tbl[idx]), clamp_dim(inv_h_tbl[idx])
        missing_dim_cursors.add(curs)
        return 1, 1

    # 1. items.json
    raw_items = emulate_item_data(pe)
    items: list[dict[str, object]] = []
    for raw in raw_items:
        item_id = struct.unpack_from("<i", raw, 0x00)[0]
        i_drop_mode = struct.unpack_from("<i", raw, 0x04)[0]
        i_rnd = struct.unpack_from("<i", raw, 0x08)[0]
        i_class = raw[0x0C]
        i_loc = raw[0x0D]
        i_curs = struct.unpack_from("<H", raw, 0x10)[0]
        i_type = struct.unpack_from("<b", raw, 0x14)[0]
        i_uid = struct.unpack_from("<i", raw, 0x15)[0]
        name = pe.read_cstr(struct.unpack_from("<I", raw, 0x1A)[0], 80)
        short_name = pe.read_cstr(struct.unpack_from("<I", raw, 0x1E)[0], 80)
        qlvl = struct.unpack_from("<i", raw, 0x22)[0]
        min_dur, max_dur = struct.unpack_from("<hh", raw, 0x26)
        min_dmg_lo, _min_dmg_hi, _max_dmg_lo, max_dmg_hi = struct.unpack_from("<hhhh", raw, 0x2A)
        min_ac, max_ac = struct.unpack_from("<hh", raw, 0x32)
        req_str = struct.unpack_from("<h", raw, 0x52)[0]
        req_mag = struct.unpack_from("<h", raw, 0x56)[0]
        req_dex = struct.unpack_from("<h", raw, 0x5A)[0]
        req_vit = struct.unpack_from("<h", raw, 0x5E)[0]
        req_lvl = raw[0x62]
        i_misc_id = raw[0x6A]
        i_spell = raw[0x6F]
        usable = bool(raw[0x19] & 1)
        value = struct.unpack_from("<i", raw, 0x7B)[0]
        w, h = get_dims(i_curs)

        items.append(
            {
                "id": item_id,
                "name": name,
                "shortName": short_name,
                "iClass": i_class,
                "iLoc": i_loc,
                "iCurs": i_curs,
                "iType": i_type,
                "iUid": i_uid,
                "iMiscId": i_misc_id,
                "iDropMode": i_drop_mode,
                "iRnd": i_rnd,
                "qlvl": qlvl,
                "minDur": min_dur,
                "maxDur": max_dur,
                "minDmg": min_dmg_lo,
                "maxDmg": max_dmg_hi,
                "minAC": min_ac,
                "maxAC": max_ac,
                "reqStr": req_str,
                "reqMag": req_mag,
                "reqDex": req_dex,
                "reqVit": req_vit,
                "reqLvl": req_lvl,
                "w": w,
                "h": h,
                "value": value,
                "iSpell": i_spell,
                "usable": usable,
            }
        )

    # Sanity checks required by spec
    assert len(items) == 2895, f"Expected 2895 items, got {len(items)}"
    assert items[0]["name"] == "Gold" and items[0]["iType"] == 11
    assert items[36]["name"] == "Reinforced Club" and items[36]["iUid"] == 92
    for sig_id in range(2504, 2509):
        assert items[sig_id]["iType"] == 12 and items[sig_id]["iMiscId"] == 0x19, f"Sigil {sig_id} mismatch"

    # Preload lookup tables needed by Unique/Set affix formatters and Gems/Classes
    elem_names = [pe.read_cstr(pe.read_u32(VA_ELEMENT_NAMES + k * 4), 32) for k in range(8)]
    mclass_names = [pe.read_cstr(pe.read_u32(VA_MONSTER_CLASS_NAMES + k * 4), 32) for k in range(4)]
    wtype_names = [pe.read_cstr(pe.read_u32(VA_WEAPON_TYPE_NAMES + k * 4), 32) for k in range(7)]
    attr_names = [pe.read_cstr(pe.read_u32(VA_ATTR_NAMES + k * 4), 32) for k in range(4)]

    spells: list[dict[str, object]] = []
    spell_name_map: dict[int, str] = {}
    for sp_id in range(1, SPELL_COUNT):
        raw = pe.read_va(VA_SPELL_DATA + sp_id * SPELL_STRIDE, SPELL_STRIDE)
        icon = struct.unpack_from("<H", raw, 0x01)[0]
        element = struct.unpack_from("<b", raw, 0x03)[0]
        sp_name = pe.read_cstr(struct.unpack_from("<I", raw, 0x06)[0], 64)
        book_id = struct.unpack_from("<i", raw, 0x0E)[0]
        subclass_mask = struct.unpack_from("<I", raw, 0x23)[0]
        spell_name_map[sp_id] = sp_name
        spells.append(
            {
                "id": sp_id,
                "name": sp_name,
                "bookId": book_id,
                "subclassMask": subclass_mask,
                "icon": icon,
                "element": element,
            }
        )

    # 2. uniques.json (UniqueList + SetList)
    u_base = pe.read_u32(VA_UNIQUE_LIST_PTR)
    u_count = pe.read_u32(VA_UNIQUE_LIST_COUNT)
    u_blob = pe.read_va(u_base, u_count * UNIQUE_STRIDE)
    uniques: list[dict[str, object]] = []
    uid_matched_true = 0
    set_piece_count = 0
    affix_slots_total = 0
    affix_slots_known = 0
    affix_lines_total = 0

    for u_idx in range(u_count):
        o = u_idx * UNIQUE_STRIDE
        uid = struct.unpack_from("<i", u_blob, o + 0x00)[0]
        if uid < 0:
            continue
        name = pe.read_cstr(struct.unpack_from("<I", u_blob, o + 0x04)[0], 96)
        base_idx = struct.unpack_from("<i", u_blob, o + 0x08)[0]
        u_uid = struct.unpack_from("<i", u_blob, o + 0x0C)[0]
        set_id = struct.unpack_from("<i", u_blob, o + 0x10)[0]
        min_lvl = struct.unpack_from("<i", u_blob, o + 0x14)[0]
        num_affixes = struct.unpack_from("<h", u_blob, o + 0x18)[0]
        value = struct.unpack_from("<i", u_blob, o + 0x1A)[0]
        curs_override = struct.unpack_from("<i", u_blob, o + 0x1E)[0]

        base_item = items[base_idx] if 0 <= base_idx < len(items) else None
        eff_curs = curs_override if curs_override >= 0 else (int(base_item["iCurs"]) if base_item else 0)
        w, h = get_dims(eff_curs)
        uid_matched = bool(base_item is not None and u_uid != 0 and int(base_item["iUid"]) == u_uid)
        if set_id >= 0:
            set_piece_count += 1
        elif uid_matched:
            uid_matched_true += 1

        affixes: list[str] = []
        slot_count = max(0, min(num_affixes, UNIQUE_MAX_AFFIXES))
        for k in range(slot_count):
            pid, param, mn1, mx1, mn2, mx2, mn3, mx3 = struct.unpack_from(
                "<BHhhhhhh", u_blob, o + UNIQUE_AFFIX_OFFSET + k * AFFIX_SPEC_STRIDE
            )
            line, known = format_affix_spec(
                pid,
                param,
                mn1,
                mx1,
                mn2,
                mx2,
                mn3,
                mx3,
                elem_names=elem_names,
                mclass_names=mclass_names,
                wtype_names=wtype_names,
                attr_names=attr_names,
                spell_names=spell_name_map,
            )
            affix_slots_total += 1
            if known:
                affix_slots_known += 1
            if line:
                affixes.append(line)
                affix_lines_total += 1

        entry: dict[str, object] = {
            "uIdx": u_idx,
            "name": name,
            "baseIdx": base_idx,
            "uUid": u_uid,
            "setId": set_id,
            "minLvl": min_lvl,
            "numAffixes": num_affixes,
            "value": value,
            "cursOverride": curs_override,
            "w": w,
            "h": h,
            "uidMatched": uid_matched,
        }
        if affixes:
            entry["affixes"] = affixes
        uniques.append(entry)

    set_count = pe.read_u32(VA_SET_COUNT)
    set_blob = pe.read_va(VA_SET_LIST, set_count * SET_STRIDE)
    sets: list[dict[str, object]] = []
    set_bonus_slots_total = 0
    set_bonus_slots_known = 0
    set_bonus_tiers_total = 0
    for s_idx in range(set_count):
        o = s_idx * SET_STRIDE
        s_name = pe.read_cstr(struct.unpack_from("<I", set_blob, o + 0x00)[0], 96)
        n_pieces = struct.unpack_from("<i", set_blob, o + 0x04)[0]
        piece_uids = list(struct.unpack_from(f"<{n_pieces}i", set_blob, o + 0x08)) if n_pieces > 0 else []

        n_bonuses = max(0, min(struct.unpack_from("<i", set_blob, o + SET_BONUS_COUNT_OFFSET)[0], SET_MAX_BONUSES))
        tiers_by_pieces: dict[int, list[str]] = {}
        for bi in range(n_bonuses):
            bo = o + SET_BONUSES_OFFSET + bi * SET_BONUS_STRIDE
            req_pieces = struct.unpack_from("<i", set_blob, bo)[0]
            if req_pieces <= 0:
                continue
            pid, param, mn1, mx1, mn2, mx2, mn3, mx3 = struct.unpack_from("<BHhhhhhh", set_blob, bo + 4)
            line, known = format_affix_spec(
                pid,
                param,
                mn1,
                mx1,
                mn2,
                mx2,
                mn3,
                mx3,
                elem_names=elem_names,
                mclass_names=mclass_names,
                wtype_names=wtype_names,
                attr_names=attr_names,
                spell_names=spell_name_map,
            )
            set_bonus_slots_total += 1
            if known:
                set_bonus_slots_known += 1
            if line:
                tiers_by_pieces.setdefault(req_pieces, []).append(line)

        bonuses = [{"pieces": p, "lines": tiers_by_pieces[p]} for p in sorted(tiers_by_pieces)]
        set_bonus_tiers_total += len(bonuses)
        set_entry: dict[str, object] = {"setId": s_idx, "name": s_name, "pieceUIds": piece_uids}
        if bonuses:
            set_entry["bonuses"] = bonuses
        sets.append(set_entry)

    # 3. gems.json
    gem_blob = pe.read_va(VA_GEM_TABLE, GEM_COUNT * GEM_STRIDE)
    gems: list[dict[str, object]] = []
    for k in range(GEM_COUNT):
        item_id, family, grade, wb_type, wb_val, ab_type, ab_val = struct.unpack_from(
            "<iBiihih", gem_blob, k * GEM_STRIDE
        )
        g_name = str(items[item_id]["name"]) if 0 <= item_id < len(items) else f"Gem #{item_id}"
        type_name = g_name.split(" (")[0].strip() if " (" in g_name else g_name
        w_text = format_gem_bonus(wb_type, wb_val, elem_names)
        a_text = format_gem_bonus(ab_type, ab_val, elem_names)
        gems.append(
            {
                "index": k,
                "itemId": item_id,
                "name": g_name,
                "family": family,
                "typeName": type_name,
                "grade": grade,
                "weaponBonusType": wb_type,
                "weaponVal": wb_val,
                "weaponMin": wb_val,
                "weaponMax": wb_val,
                "armorBonusType": ab_type,
                "armorVal": ab_val,
                "armorMin": ab_val,
                "armorMax": ab_val,
                "weaponText": w_text,
                "armorText": a_text,
            }
        )

    assert len(gems) == 120 and all(g["name"] for g in gems)

    # 4. classes.json (matches src/types/catalog.ts ClassData)
    classes: list[dict[str, object]] = []
    for c_idx in range(CLASS_COUNT):
        raw = pe.read_va(VA_CLASS_TABLE + c_idx * CLASS_STRIDE, CLASS_STRIDE)
        c_name = pe.read_cstr(struct.unpack_from("<I", raw, 0)[0], 48)
        b_str, b_mag, b_dex, b_vit = struct.unpack_from("<4i", raw, 0x04)
        classes.append(
            {
                "id": c_idx,
                "name": c_name,
                "baseStats": [b_str, b_mag, b_dex, b_vit],
            }
        )

    subclasses: list[dict[str, object]] = []
    for s_idx in range(SUBCLASS_COUNT):
        raw = pe.read_va(VA_SUBCLASS_TABLE + s_idx * SUBCLASS_STRIDE, SUBCLASS_STRIDE)
        s_name = pe.read_cstr(struct.unpack_from("<I", raw, 0)[0], 48)
        b_str, b_mag, b_dex, b_vit = struct.unpack_from("<4i", raw, 0x04)
        m_str, m_mag, m_dex, m_vit = struct.unpack_from("<4i", raw, 0x14)
        start_items = [x for x in struct.unpack_from("<5i", raw, 0x24) if x >= 0]
        class_id, sub1, sub2 = SUBCLASS_TRIPLETS[s_idx]
        subclasses.append(
            {
                "id": s_idx,
                "name": s_name,
                "classId": class_id,
                "sub1": sub1,
                "sub2": sub2,
                "baseStats": [b_str, b_mag, b_dex, b_vit],
                "maxStats": [m_str, m_mag, m_dex, m_vit],
                "startItems": start_items,
            }
        )

    exp_normal = list(struct.unpack(f"<{EXP_NORMAL_COUNT}q", pe.read_va(VA_EXP_NORMAL, EXP_NORMAL_COUNT * 8)))
    exp_classic = list(struct.unpack(f"<{EXP_CLASSIC_COUNT}q", pe.read_va(VA_EXP_CLASSIC, EXP_CLASSIC_COUNT * 8)))

    game_modes: list[dict[str, object]] = []
    for m_idx in range(GAME_MODE_COUNT):
        raw = pe.read_va(VA_GAME_MODE_TABLE + m_idx * GAME_MODE_STRIDE, GAME_MODE_STRIDE)
        m_name = pe.read_cstr(struct.unpack_from("<I", raw, 0)[0], 64)
        m_desc = pe.read_cstr(struct.unpack_from("<I", raw, 4)[0], 256)
        folder, ext, h_stream, s_stream = GAME_MODE_STREAMS[m_idx]
        game_modes.append(
            {
                "id": m_idx,
                "name": m_name,
                "description": m_desc,
                "folder": folder,
                "extension": ext,
                "heroStream": h_stream,
                "stashStream": s_stream,
            }
        )

    classes_payload = {
        "classes": classes,
        "subclasses": subclasses,
        "expNormal": exp_normal,
        "expClassic": exp_classic,
        "gameModes": game_modes,
        "spells": spells,
    }
    uniques_payload = {"uniques": uniques, "sets": sets}

    outputs = [
        ("items.json", items),
        ("uniques.json", uniques_payload),
        ("gems.json", gems),
        ("classes.json", classes_payload),
    ]
    print(f"Extracted TH4 v0.872 catalogs from {exe_path} in {time.time() - t0:.2f}s:")
    for fname, obj in outputs:
        out_path = OUT_DIR / fname
        txt = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
        out_path.write_text(txt, encoding="utf-8")
        # Round-trip JSON parse verify
        parsed = json.loads(out_path.read_text(encoding="utf-8"))
        assert parsed is not None
        print(f"  {out_path.name:14s}: {out_path.stat().st_size:9,d} bytes")

    print(f"\nVerification Summary:")
    print(f"  CEL dims     : TH2objcurs={n_th2} frames (idx {CEL_TH2_START_IDX}..{CEL_TH2_START_IDX+n_th2-1}), TH3objcurs={n_th3} frames (idx {CEL_TH3_START_IDX}..{CEL_TH3_START_IDX+n_th3-1}), missing cursors={len(missing_dim_cursors)} {sorted(missing_dim_cursors)[:10]}")
    print(f"  items.json   : {len(items)} items (id=0={items[0]['name']!r} {items[0]['w']}x{items[0]['h']}, id=36={items[36]['name']!r} iUid={items[36]['iUid']} {items[36]['w']}x{items[36]['h']}, id=56={items[56]['name']!r} {items[56]['w']}x{items[56]['h']}, id=110={items[110]['name']!r} {items[110]['w']}x{items[110]['h']})")
    total_slots = affix_slots_total + set_bonus_slots_total
    total_known = affix_slots_known + set_bonus_slots_known
    cov_pct = (100.0 * total_known / total_slots) if total_slots else 100.0
    print(f"  uniques.json : {len(uniques)} total entries ({uid_matched_true} uidMatched True Uniques, {set_piece_count} Set items, {len(sets)} Sets)")
    print(f"                 affixes={affix_lines_total} lines across {affix_slots_total} slots, setBonuses={set_bonus_tiers_total} tiers across {set_bonus_slots_total} slots, coverage={total_known}/{total_slots} ({cov_pct:.2f}%)")
    print(f"  gems.json    : {len(gems)} gems (12 families x 10 grades; sample: {gems[0]['name']} -> W={gems[0]['weaponText']!r} | A={gems[0]['armorText']!r})")
    print(f"  classes.json : {len(classes)} classes, {len(subclasses)} subclasses, expNormal={len(exp_normal)}, expClassic={len(exp_classic)}, gameModes={len(game_modes)}, spells={len(spells)}")


if __name__ == "__main__":
    target_exe = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_EXE
    target_mor = sys.argv[2] if len(sys.argv) > 2 else None
    export_all(target_exe, target_mor)
