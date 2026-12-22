import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Coins,
  Crown,
  Heart,
  Info,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unlock,
  Wrench,
  XCircle,
  Zap,
} from 'lucide-react';
import { StonePanel } from '@/components/StonePanel';
import {
  GAME_MODE_NAMES,
  MASTERY_NAMES,
  SUBCLASS_MAPPINGS,
  cloneHero,
  displayToFixedPoint,
  fixedPointToDisplay,
  getCompositeSubclassId,
  getSubclassTriple,
} from '@/engine/hero';
import {
  MAX_HP_MANA_DISPLAY,
  clampToSafe,
  getExpBoundsForLevel,
  type SanitizerReport,
  type SanitizerSeverity,
} from '@/engine/sanitizer';
import type { GameCatalogs } from '@/types/catalog';
import type { HeroData } from '@/types/save';

export interface CharacterPanelProps {
  hero: HeroData;
  catalogs: GameCatalogs | null;
  report: SanitizerReport;
  onHeroChange: (nextHero: HeroData) => void;
  onGoldChange: (targetGold: number) => void;
}

const DIFFICULTY_OPTIONS: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 0, label: '0 — Normal (Horror)' },
  { value: 1, label: '1 — Nightmare (Purgatory)' },
  { value: 2, label: '2 — Hell (Doom)' },
  { value: 3, label: '3 — Difficulty 3' },
  { value: 4, label: '4 — Difficulty 4' },
  { value: 5, label: '5 — Difficulty 5' },
  { value: 6, label: '6 — Difficulty 6' },
  { value: 7, label: '7 — Difficulty 7' },
  { value: 8, label: '8 — Difficulty 8 (Max)' },
];

const CLASS_GROUP_LABELS = [
  'Warrior',
  'Archer',
  'Mage',
  'Monk',
  'Rogue',
  'Savage',
] as const;

const SUBCLASS_GROUPS = CLASS_GROUP_LABELS.map((groupName, classId) => ({
  classId,
  groupName,
  subclasses: SUBCLASS_MAPPINGS.filter((m) => m.pClass === classId),
}));

function parseSafeInt(raw: string, fallback: number): number {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '-') return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clampNum(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function formatMasteryLabel(raw: string): string {
  return raw.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getSeverityStyles(severity: SanitizerSeverity): {
  container: string;
  iconColor: string;
  Icon: typeof Info;
} {
  switch (severity) {
    case 'error':
      return {
        container: 'border-crimson-bright/55 bg-crimson/15 text-parchment',
        iconColor: 'text-crimson-bright',
        Icon: XCircle,
      };
    case 'warning':
      return {
        container: 'border-rarity-rare/45 bg-rarity-rare/10 text-parchment',
        iconColor: 'text-rarity-rare',
        Icon: AlertTriangle,
      };
    default:
      return {
        container: 'border-mana-bright/40 bg-mana/12 text-parchment',
        iconColor: 'text-mana-bright',
        Icon: Info,
      };
  }
}

export function CharacterPanel({
  hero,
  catalogs,
  report,
  onHeroChange,
  onGoldChange,
}: CharacterPanelProps) {
  const [xpInput, setXpInput] = useState<string>(() => hero.experience.toString());
  const [goldInput, setGoldInput] = useState<string>(() => String(hero.gold));
  const [masteriesOpen, setMasteriesOpen] = useState<boolean>(false);

  useEffect(() => {
    setXpInput(hero.experience.toString());
  }, [hero.experience]);

  useEffect(() => {
    setGoldInput(String(hero.gold));
  }, [hero.gold]);

  const mutateHero = (updater: (draft: HeroData) => void) => {
    const next = cloneHero(hero);
    updater(next);
    onHeroChange(next);
  };

  const compositeSubclassId = getCompositeSubclassId(
    hero.pClass,
    hero.pSubClass1,
    hero.pSubClass2,
  );

  const errorCount = report.warnings.filter((w) => w.severity === 'error').length;
  const warningCount = report.warnings.filter((w) => w.severity === 'warning').length;

  const hpDisplay = Math.round(fixedPointToDisplay(hero.hpBase));
  const maxHpDisplay = Math.round(fixedPointToDisplay(hero.maxHpBase));
  const manaDisplay = Math.round(fixedPointToDisplay(hero.manaBase));
  const maxManaDisplay = Math.round(fixedPointToDisplay(hero.maxManaBase));

  const handleXpChange = (raw: string) => {
    setXpInput(raw);
    const cleaned = raw.replace(/[,\s_]/g, '');
    if (cleaned === '') return;
    if (/^\d+$/.test(cleaned)) {
      const parsed = BigInt(cleaned);
      if (parsed <= 0xffffffffffffffffn) {
        mutateHero((d) => {
          d.experience = parsed;
        });
      }
    }
  };

  const handleXpBlur = () => {
    const cleaned = xpInput.replace(/[,\s_]/g, '');
    if (cleaned === '') {
      mutateHero((d) => {
        d.experience = 0n;
      });
      setXpInput('0');
    } else if (!/^\d+$/.test(cleaned)) {
      setXpInput(hero.experience.toString());
    }
  };

  const handleSyncXpToLevel = () => {
    const bounds = getExpBoundsForLevel(hero.level, hero.gameMode, catalogs?.classData);
    if (!bounds) return;
    mutateHero((d) => {
      d.experience = bounds.minXp;
    });
  };

  const handleGoldInputChange = (raw: string) => {
    setGoldInput(raw);
    const cleaned = raw.replace(/[,\s_]/g, '');
    if (cleaned === '') return;
    if (/^\d+$/.test(cleaned)) {
      const parsed = Number.parseInt(cleaned, 10);
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        onGoldChange(Math.min(parsed, 2_000_000_000));
      }
    }
  };

  const handleGoldInputBlur = () => {
    const cleaned = goldInput.replace(/[,\s_]/g, '');
    if (cleaned === '') {
      onGoldChange(0);
      setGoldInput('0');
    } else if (!/^\d+$/.test(cleaned)) {
      setGoldInput(String(hero.gold));
    }
  };

  const handleClampToSafe = () => {
    const clamped = clampToSafe(hero, catalogs?.classData);
    onHeroChange(clamped.hero);
  };

  const statRows: ReadonlyArray<{
    readonly key: 'baseStr' | 'baseMag' | 'baseDex' | 'baseVit';
    readonly label: string;
    readonly abbr: string;
    readonly value: number;
    readonly cap: number;
  }> = [
    {
      key: 'baseStr',
      label: 'Strength',
      abbr: 'STR',
      value: hero.baseStr,
      cap: report.statCaps.maxStr,
    },
    {
      key: 'baseMag',
      label: 'Magic',
      abbr: 'MAG',
      value: hero.baseMag,
      cap: report.statCaps.maxMag,
    },
    {
      key: 'baseDex',
      label: 'Dexterity',
      abbr: 'DEX',
      value: hero.baseDex,
      cap: report.statCaps.maxDex,
    },
    {
      key: 'baseVit',
      label: 'Vitality',
      abbr: 'VIT',
      value: hero.baseVit,
      cap: report.statCaps.maxVit,
    },
  ];

  const sumOverCap = report.statCaps.curSum > report.statCaps.maxSum;
  const sumPct =
    report.statCaps.maxSum > 0
      ? Math.min(100, Math.max(0, (report.statCaps.curSum / report.statCaps.maxSum) * 100))
      : 100;
  const remainingBudget = report.statCaps.maxSum - report.statCaps.curSum;

  const activeMasteriesCount = hero.masteries.filter((v) => v > 0).length;
  const totalMasteryRanks = hero.masteries.reduce((acc, v) => acc + v, 0);

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* 1. Live CheckStatsSanitizer Safety Card (Full Width) */}
      <StonePanel
        className="lg:col-span-2"
        title="CheckStatsSanitizer Guard"
        subtitle="Real-time TH4 v0.872 anti-cheat & cap verification"
        headerRight={
          <button
            type="button"
            onClick={handleClampToSafe}
            className={`${
              !report.safe || warningCount > 0 ? 'btn-gold' : 'btn-stone'
            } rounded px-3.5 py-1.5 text-xs uppercase`}
          >
            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            Clamp to Sanitizer-Safe Caps
          </button>
        }
      >
        {/* Prominent Status Banner */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 ${
            !report.safe
              ? 'border-crimson-bright/65 bg-crimson/18'
              : warningCount > 0
                ? 'border-rarity-rare/50 bg-rarity-rare/10'
                : 'border-rarity-set/45 bg-rarity-set/10'
          }`}
        >
          <div className="flex items-center gap-3">
            {!report.safe ? (
              <ShieldAlert
                className="h-5 w-5 shrink-0 text-crimson-bright"
                aria-hidden="true"
              />
            ) : (
              <ShieldCheck
                className={`h-5 w-5 shrink-0 ${
                  warningCount > 0 ? 'text-rarity-rare' : 'text-rarity-set'
                }`}
                aria-hidden="true"
              />
            )}
            <div>
              <p
                className={`font-display text-sm font-bold tracking-wide ${
                  !report.safe
                    ? 'text-crimson-bright'
                    : warningCount > 0
                      ? 'text-rarity-rare'
                      : 'text-rarity-set'
                }`}
              >
                {!report.safe
                  ? `${errorCount} Sanitizer Violation${errorCount === 1 ? '' : 's'} — TH4 will strip or clamp stats on load!`
                  : warningCount > 0
                    ? `Sanitizer Safe (${warningCount} advisory warning${warningCount === 1 ? '' : 's'})`
                    : 'Sanitizer Safe — Ready for TH4'}
              </p>
              <p className="mt-0.5 text-xs text-ash">
                Subclass cap profile:{' '}
                <span className="text-parchment">
                  {report.statCaps.subclassName ?? `Subclass #${report.statCaps.compositeSubclassId}`}
                </span>{' '}
                · Max Lv <span className="font-mono text-parchment">{report.maxLevel}</span> · Max
                Stat Sum{' '}
                <span className="font-mono text-parchment">{report.statCaps.maxSum}</span> · Max
                Spell Lv{' '}
                <span className="font-mono text-parchment">{report.maxSpellLevel}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono text-xs">
            <span
              className={`rounded border px-2 py-0.5 ${
                errorCount > 0
                  ? 'border-crimson-bright/60 bg-crimson/25 text-crimson-bright'
                  : 'border-rarity-set/40 bg-rarity-set/10 text-rarity-set'
              }`}
            >
              {errorCount} ERR
            </span>
            <span
              className={`rounded border px-2 py-0.5 ${
                warningCount > 0
                  ? 'border-rarity-rare/50 bg-rarity-rare/15 text-rarity-rare'
                  : 'border-gold-dim/35 bg-stone-recessed text-rune'
              }`}
            >
              {warningCount} WARN
            </span>
          </div>
        </div>

        {/* Warning List */}
        {report.warnings.length > 0 && (
          <ul className="mt-3.5 flex flex-col gap-2">
            {report.warnings.map((w, idx) => {
              const { container, iconColor, Icon } = getSeverityStyles(w.severity);
              return (
                <li
                  key={`${w.code}-${w.field}-${idx}`}
                  className={`flex flex-wrap items-start justify-between gap-2 rounded border px-3 py-2 text-xs ${container}`}
                >
                  <div className="flex items-start gap-2">
                    <Icon
                      className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconColor}`}
                      aria-hidden="true"
                    />
                    <span>{w.message}</span>
                  </div>
                  {(w.current !== undefined || w.limit !== undefined) && (
                    <span className="shrink-0 rounded bg-stone-recessed/90 px-2 py-0.5 font-mono text-[11px] text-ash">
                      {w.current !== undefined ? String(w.current) : '—'} /{' '}
                      {w.limit !== undefined ? String(w.limit) : '—'}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </StonePanel>

      {/* 2. Identity & Progression Card */}
      <StonePanel
        title="Identity & Progression"
        subtitle="Class lineage, mode, difficulty & experience"
      >
        <div className="flex flex-col gap-4">
          {/* Hero Name */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="hero-name"
                className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
              >
                Hero Name
              </label>
              <span className="font-mono text-[11px] text-rune">{hero.name.length} / 31</span>
            </div>
            <input
              id="hero-name"
              type="text"
              maxLength={31}
              value={hero.name}
              onChange={(e) => {
                const val = e.target.value.slice(0, 31);
                mutateHero((d) => {
                  d.name = val;
                });
              }}
              className="stone-input w-full rounded px-3 py-2 text-sm font-medium"
              placeholder="Enter hero name..."
            />
          </div>

          {/* Subclass & Game Mode */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="hero-subclass"
                className="mb-1.5 block font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
              >
                Subclass (31 Classes)
              </label>
              <select
                id="hero-subclass"
                value={compositeSubclassId}
                onChange={(e) => {
                  const triple = getSubclassTriple(Number(e.target.value));
                  mutateHero((d) => {
                    d.pClass = triple.pClass;
                    d.pSubClass1 = triple.pSubClass1;
                    d.pSubClass2 = triple.pSubClass2;
                  });
                }}
                className="stone-input w-full rounded px-3 py-2 text-sm"
              >
                {SUBCLASS_GROUPS.map((grp) => (
                  <optgroup key={grp.classId} label={grp.groupName} className="bg-stone">
                    {grp.subclasses.map((sub) => (
                      <option key={sub.id} value={sub.id} className="bg-stone text-parchment">
                        {sub.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="hero-gamemode"
                className="mb-1.5 block font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
              >
                Game Mode
              </label>
              <select
                id="hero-gamemode"
                value={hero.gameMode}
                onChange={(e) => {
                  const nextMode = clampNum(Number(e.target.value), 0, 15);
                  mutateHero((d) => {
                    d.gameMode = nextMode;
                  });
                }}
                className="stone-input w-full rounded px-3 py-2 text-sm"
              >
                {GAME_MODE_NAMES.map((modeLabel, idx) => (
                  <option key={idx} value={idx} className="bg-stone text-parchment">
                    {idx} — {modeLabel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Difficulty Progress */}
          <div className="stone-card rounded-md p-3.5">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
                <Crown className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                Difficulty Unlocks
              </span>
              <button
                type="button"
                onClick={() => {
                  mutateHero((d) => {
                    d.highestDiffCompleted = 8;
                  });
                }}
                className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
              >
                <Unlock className="h-3 w-3" aria-hidden="true" />
                Unlock All Difficulties
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="hero-cur-diff" className="mb-1 block text-xs text-ash">
                  Current Difficulty
                </label>
                <select
                  id="hero-cur-diff"
                  value={clampNum(hero.currentDiff, 0, 8)}
                  onChange={(e) => {
                    const val = clampNum(Number(e.target.value), 0, 8);
                    mutateHero((d) => {
                      d.currentDiff = val;
                    });
                  }}
                  className="stone-input w-full rounded px-2.5 py-1.5 text-xs"
                >
                  {DIFFICULTY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-stone text-parchment">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="hero-max-diff" className="mb-1 block text-xs text-ash">
                  Highest Completed
                </label>
                <select
                  id="hero-max-diff"
                  value={clampNum(hero.highestDiffCompleted, 0, 8)}
                  onChange={(e) => {
                    const val = clampNum(Number(e.target.value), 0, 8);
                    mutateHero((d) => {
                      d.highestDiffCompleted = val;
                    });
                  }}
                  className="stone-input w-full rounded px-2.5 py-1.5 text-xs"
                >
                  {DIFFICULTY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-stone text-parchment">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Level & XP */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="hero-level"
                  className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
                >
                  Level
                </label>
                <span className="font-mono text-[11px] text-rune">1 .. {report.maxLevel}</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="hero-level"
                  type="number"
                  min={1}
                  max={report.maxLevel}
                  value={hero.level}
                  onChange={(e) => {
                    const val = parseSafeInt(e.target.value, hero.level);
                    mutateHero((d) => {
                      d.level = clampNum(val, 1, 32767);
                    });
                  }}
                  className={`stone-input w-24 rounded px-3 py-2 font-mono text-sm ${
                    hero.level < 1 || hero.level > report.maxLevel
                      ? 'border-crimson-bright text-crimson-bright'
                      : ''
                  }`}
                />
                <button
                  type="button"
                  onClick={handleSyncXpToLevel}
                  disabled={!report.expBounds}
                  className="btn-stone flex-1 rounded px-2.5 py-2 text-[11px] uppercase"
                  title="Set Experience to the exact minimum XP required for this Level"
                >
                  <Sparkles className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                  Sync XP to Level
                </button>
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="hero-xp"
                  className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
                >
                  Experience (u64)
                </label>
                {report.expBounds && (
                  <span
                    className="font-mono text-[10px] text-rune"
                    title={`Safe range for Lv ${hero.level}: ${report.expBounds.minXp.toLocaleString()} to ${report.expBounds.maxXp.toLocaleString()}`}
                  >
                    Cap {report.expBounds.nextLevelXp.toLocaleString()}
                  </span>
                )}
              </div>
              <input
                id="hero-xp"
                type="text"
                inputMode="numeric"
                value={xpInput}
                onChange={(e) => handleXpChange(e.target.value)}
                onBlur={handleXpBlur}
                className={`stone-input w-full rounded px-3 py-2 font-mono text-sm ${
                  report.expBounds && hero.experience > report.expBounds.nextLevelXp
                    ? 'border-crimson-bright text-crimson-bright'
                    : ''
                }`}
              />
              {report.expBounds && (
                <p className="mt-1 font-mono text-[10px] text-rune">
                  Lv {hero.level} band: {report.expBounds.minXp.toLocaleString()} –{' '}
                  {report.expBounds.maxXp.toLocaleString()}
                </p>
              )}
            </div>
          </div>

          {/* Vendor Rank & Monsters Killed */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="hero-vendor-rank"
                  className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
                >
                  Vendor Upgrade Rank
                </label>
                <span className="font-mono text-[11px] text-rune">0 .. 25</span>
              </div>
              <input
                id="hero-vendor-rank"
                type="number"
                min={0}
                max={25}
                value={hero.vendorUpgradeLvl}
                onChange={(e) => {
                  const val = parseSafeInt(e.target.value, hero.vendorUpgradeLvl);
                  mutateHero((d) => {
                    d.vendorUpgradeLvl = clampNum(val, 0, 25);
                  });
                }}
                className="stone-input w-full rounded px-3 py-2 font-mono text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="hero-kills"
                className="mb-1.5 block font-display text-xs font-semibold tracking-wider text-gold-bright uppercase"
              >
                Monsters Killed
              </label>
              <input
                id="hero-kills"
                type="number"
                min={0}
                max={0xffffffff}
                value={hero.monstersKilled}
                onChange={(e) => {
                  const val = parseSafeInt(e.target.value, hero.monstersKilled);
                  mutateHero((d) => {
                    d.monstersKilled = clampNum(val, 0, 0xffffffff);
                  });
                }}
                className="stone-input w-full rounded px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>
        </div>
      </StonePanel>

      {/* 3. Attributes, Vital Pools & Gold Column */}
      <div className="flex flex-col gap-6">
        {/* Attributes & Vital Pools */}
        <StonePanel
          title="Attributes & Vital Pools"
          subtitle="Base stats checked against Subclass & CheckPlrStats caps"
        >
          <div className="flex flex-col gap-4">
            {/* Base 4 Attributes */}
            <div className="grid gap-3 sm:grid-cols-2">
              {statRows.map((row) => {
                const overCap = row.value > row.cap || row.value < 0;
                const pct =
                  row.cap > 0 ? Math.min(100, Math.max(0, (row.value / row.cap) * 100)) : 100;

                return (
                  <div
                    key={row.key}
                    className={`stone-card rounded-md p-3 ${
                      overCap ? 'border-crimson-bright/70' : ''
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label
                        htmlFor={`stat-${row.key}`}
                        className="font-display text-xs font-semibold tracking-wider text-parchment uppercase"
                      >
                        {row.label}
                      </label>
                      <span
                        className={`font-mono text-[11px] ${
                          overCap ? 'font-bold text-crimson-bright' : 'text-ash'
                        }`}
                      >
                        {row.value} / {row.cap}
                      </span>
                    </div>

                    <input
                      id={`stat-${row.key}`}
                      type="number"
                      min={0}
                      max={4000}
                      value={row.value}
                      onChange={(e) => {
                        const val = parseSafeInt(e.target.value, row.value);
                        mutateHero((d) => {
                          d[row.key] = clampNum(val, 0, 32767);
                        });
                      }}
                      className={`stone-input w-full rounded px-2.5 py-1.5 font-mono text-sm ${
                        overCap ? 'border-crimson-bright text-crimson-bright' : ''
                      }`}
                    />

                    {/* Stat Cap Progress Bar */}
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-stone-recessed">
                      <div
                        className={`h-full transition-all duration-150 ${
                          overCap
                            ? 'bg-crimson-bright'
                            : 'bg-gradient-to-r from-gold-dim to-gold-bright'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Total Base Stat Sum Bar & Unspent Stat Points */}
            <div className="stone-inset rounded-md p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
                  Total Base Stat Sum
                </span>
                <span
                  className={`font-mono text-xs font-semibold ${
                    sumOverCap ? 'text-crimson-bright' : 'text-parchment'
                  }`}
                >
                  {report.statCaps.curSum} / {report.statCaps.maxSum}{' '}
                  <span className="text-[11px] font-normal text-ash">
                    ({remainingBudget >= 0 ? `${remainingBudget} left` : `${-remainingBudget} over`})
                  </span>
                </span>
              </div>
              <div className="relative mt-2 h-2.5 w-full overflow-hidden rounded-full border border-gold-dim/30 bg-obsidian shadow-inner">
                <div
                  className={`h-full transition-all duration-150 ${
                    sumOverCap
                      ? 'bg-gradient-to-r from-crimson to-crimson-bright'
                      : 'bg-gradient-to-r from-gold-dim via-gold to-gold-bright shadow-[0_0_10px_rgba(224,189,111,0.45)]'
                  }`}
                  style={{ width: `${sumPct}%` }}
                />
                <div
                  className="pointer-events-none absolute inset-0 flex justify-evenly"
                  aria-hidden="true"
                >
                  <span className="h-full w-px bg-obsidian/65" />
                  <span className="h-full w-px bg-obsidian/65" />
                  <span className="h-full w-px bg-obsidian/65" />
                </div>
              </div>
              {sumOverCap && (
                <p className="mt-1.5 text-[11px] text-crimson-bright">
                  Exceeding CheckPlrStats total cap causes TH4 to strip base stats down toward 15!
                </p>
              )}

              <div className="mt-3 flex items-center justify-between gap-3 border-t border-gold-dim/20 pt-3">
                <label
                  htmlFor="hero-stat-pts"
                  className="font-display text-xs font-semibold tracking-wider text-parchment uppercase"
                >
                  Unspent Stat Points
                </label>
                <input
                  id="hero-stat-pts"
                  type="number"
                  min={0}
                  max={32767}
                  value={hero.statPts}
                  onChange={(e) => {
                    const val = parseSafeInt(e.target.value, hero.statPts);
                    mutateHero((d) => {
                      d.statPts = clampNum(val, 0, 32767);
                    });
                  }}
                  className="stone-input w-28 rounded px-2.5 py-1.5 text-right font-mono text-sm"
                />
              </div>
            </div>

            <div className="gold-divider-ornate" aria-hidden="true" />

            {/* Vital Pools (HP / Mana, fixed-point << 6) with Diablo Crystal Orbs */}
            <div className="flex items-center justify-between">
              <span className="font-display text-xs font-semibold tracking-wider text-gold-bright uppercase">
                Base Life &amp; Mana Pools
              </span>
              <span className="font-mono text-[11px] text-rune">
                Cap: {MAX_HP_MANA_DISPLAY.toLocaleString()}
              </span>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              {(() => {
                const hpFillPct =
                  maxHpDisplay > 0
                    ? Math.max(8, Math.min(100, (hpDisplay / maxHpDisplay) * 100))
                    : 0;
                return (
                  <div className="stone-card flex items-center gap-3 rounded-md border-crimson/35 p-3">
                    <div
                      className="sanctuary-orb sanctuary-orb-life"
                      title={`Life: ${hpDisplay.toLocaleString()} / ${maxHpDisplay.toLocaleString()}`}
                      aria-hidden="true"
                    >
                      <div
                        className="sanctuary-orb-fill"
                        style={{ height: `${hpFillPct}%` }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-crimson-bright">
                        <Heart className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="font-display tracking-wider uppercase">Base Life</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="hero-hp" className="mb-1 block text-[11px] text-ash">
                            Current
                          </label>
                          <input
                            id="hero-hp"
                            type="number"
                            min={0}
                            max={MAX_HP_MANA_DISPLAY}
                            value={hpDisplay}
                            onChange={(e) => {
                              const val = parseSafeInt(e.target.value, hpDisplay);
                              mutateHero((d) => {
                                d.hpBase = displayToFixedPoint(Math.max(0, val));
                              });
                            }}
                            className={`stone-input w-full rounded px-2 py-1.5 font-mono text-xs ${
                              hpDisplay > MAX_HP_MANA_DISPLAY || hpDisplay < 0
                                ? 'border-crimson-bright text-crimson-bright'
                                : ''
                            }`}
                          />
                        </div>
                        <div>
                          <label htmlFor="hero-max-hp" className="mb-1 block text-[11px] text-ash">
                            Max
                          </label>
                          <input
                            id="hero-max-hp"
                            type="number"
                            min={0}
                            max={MAX_HP_MANA_DISPLAY}
                            value={maxHpDisplay}
                            onChange={(e) => {
                              const val = parseSafeInt(e.target.value, maxHpDisplay);
                              mutateHero((d) => {
                                d.maxHpBase = displayToFixedPoint(Math.max(0, val));
                              });
                            }}
                            className={`stone-input w-full rounded px-2 py-1.5 font-mono text-xs ${
                              maxHpDisplay > MAX_HP_MANA_DISPLAY || maxHpDisplay < 0
                                ? 'border-crimson-bright text-crimson-bright'
                                : ''
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {(() => {
                const manaFillPct =
                  maxManaDisplay > 0
                    ? Math.max(8, Math.min(100, (manaDisplay / maxManaDisplay) * 100))
                    : 0;
                return (
                  <div className="stone-card flex items-center gap-3 rounded-md border-mana/35 p-3">
                    <div
                      className="sanctuary-orb sanctuary-orb-mana"
                      title={`Mana: ${manaDisplay.toLocaleString()} / ${maxManaDisplay.toLocaleString()}`}
                      aria-hidden="true"
                    >
                      <div
                        className="sanctuary-orb-fill"
                        style={{ height: `${manaFillPct}%` }}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-mana-bright">
                        <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="font-display tracking-wider uppercase">Base Mana</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="hero-mana" className="mb-1 block text-[11px] text-ash">
                            Current
                          </label>
                          <input
                            id="hero-mana"
                            type="number"
                            min={0}
                            max={MAX_HP_MANA_DISPLAY}
                            value={manaDisplay}
                            onChange={(e) => {
                              const val = parseSafeInt(e.target.value, manaDisplay);
                              mutateHero((d) => {
                                d.manaBase = displayToFixedPoint(Math.max(0, val));
                              });
                            }}
                            className={`stone-input w-full rounded px-2 py-1.5 font-mono text-xs ${
                              manaDisplay > MAX_HP_MANA_DISPLAY || manaDisplay < 0
                                ? 'border-crimson-bright text-crimson-bright'
                                : ''
                            }`}
                          />
                        </div>
                        <div>
                          <label htmlFor="hero-max-mana" className="mb-1 block text-[11px] text-ash">
                            Max
                          </label>
                          <input
                            id="hero-max-mana"
                            type="number"
                            min={0}
                            max={MAX_HP_MANA_DISPLAY}
                            value={maxManaDisplay}
                            onChange={(e) => {
                              const val = parseSafeInt(e.target.value, maxManaDisplay);
                              mutateHero((d) => {
                                d.maxManaBase = displayToFixedPoint(Math.max(0, val));
                              });
                            }}
                            className={`stone-input w-full rounded px-2 py-1.5 font-mono text-xs ${
                              maxManaDisplay > MAX_HP_MANA_DISPLAY || maxManaDisplay < 0
                                ? 'border-crimson-bright text-crimson-bright'
                                : ''
                            }`}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </StonePanel>

        {/* Gold Vault Card */}
        <StonePanel
          title="Gold Vault"
          subtitle="Synchronized with backpack & belt gold piles"
          headerRight={
            <span className="inline-flex items-center gap-1.5 rounded border border-gold-dim/45 bg-stone-recessed px-2.5 py-1 font-mono text-xs text-gold-bright">
              <Coins className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
              Piles: {report.goldPileSum.toLocaleString()}
            </span>
          }
        >
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="Hero gold total"
                type="text"
                inputMode="numeric"
                value={goldInput}
                onChange={(e) => handleGoldInputChange(e.target.value)}
                onBlur={handleGoldInputBlur}
                className="stone-input min-w-[160px] flex-1 rounded px-3 py-2 font-mono text-sm font-semibold text-gold-bright"
              />
              <button
                type="button"
                onClick={() => onGoldChange(Math.min(hero.gold + 10_000_000, 2_000_000_000))}
                className="btn-stone rounded px-3 py-2 font-mono text-xs"
              >
                +10M
              </button>
              <button
                type="button"
                onClick={() => onGoldChange(100_000_000)}
                className="btn-stone rounded px-3 py-2 font-mono text-xs"
              >
                100M
              </button>
              <button
                type="button"
                onClick={() => onGoldChange(500_000_000)}
                className="btn-gold rounded px-3 py-2 font-mono text-xs"
              >
                500M
              </button>
            </div>

            <div className="stone-inset flex items-start gap-2.5 rounded px-3 py-2.5 text-xs text-ash">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
              <p>
                TH4&apos;s <code className="font-mono text-parchment">CalculateGold</code>{' '}
                overwrites <code className="font-mono text-parchment">_pGold</code> on load by
                summing gold piles in your backpack &amp; belt (max 100M per stack). Editing gold
                here automatically updates your inventory gold piles so your balance persists in
                game.
              </p>
            </div>
          </div>
        </StonePanel>
      </div>

      {/* 4. Collapsible Permanent Masteries (15 ranks) */}
      <section className="stone-panel rounded-md lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <button
            type="button"
            onClick={() => setMasteriesOpen((prev) => !prev)}
            aria-expanded={masteriesOpen}
            className="flex cursor-pointer items-center gap-2.5 text-left"
          >
            {masteriesOpen ? (
              <ChevronDown className="h-4 w-4 text-gold" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-4 w-4 text-gold" aria-hidden="true" />
            )}
            <div>
              <h2 className="text-base font-semibold tracking-wider text-gold-bright uppercase">
                Permanent Masteries (15 Ranks)
              </h2>
              <p className="text-xs text-ash">
                {activeMasteriesCount} / 15 active · Total ranks:{' '}
                <span className="font-mono text-parchment">{totalMasteryRanks}</span>
              </p>
            </div>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                mutateHero((d) => {
                  d.masteries = d.masteries.map((v) => clampNum(v + 10, 0, 255));
                });
                setMasteriesOpen(true);
              }}
              className="btn-stone rounded px-3 py-1.5 text-xs uppercase"
            >
              +10 All
            </button>
            <button
              type="button"
              onClick={() => {
                mutateHero((d) => {
                  d.masteries = new Array<number>(15).fill(0);
                });
              }}
              className="btn-stone rounded px-3 py-1.5 text-xs uppercase"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset
            </button>
          </div>
        </div>

        {masteriesOpen && (
          <div className="border-t border-gold-dim/30 p-5">
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {MASTERY_NAMES.map((name, idx) => {
                const rank = hero.masteries[idx] ?? 0;
                return (
                  <div key={name} className="stone-card rounded p-3">
                    <div className="mb-1.5 flex items-center justify-between gap-1">
                      <label
                        htmlFor={`mastery-${idx}`}
                        className="truncate text-xs font-medium text-parchment"
                        title={formatMasteryLabel(name)}
                      >
                        {formatMasteryLabel(name)}
                      </label>
                      <span className="font-mono text-[10px] text-rune">#{idx}</span>
                    </div>
                    <input
                      id={`mastery-${idx}`}
                      type="number"
                      min={0}
                      max={255}
                      value={rank}
                      onChange={(e) => {
                        const val = parseSafeInt(e.target.value, rank);
                        mutateHero((d) => {
                          d.masteries[idx] = clampNum(val, 0, 255);
                        });
                      }}
                      className="stone-input w-full rounded px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
