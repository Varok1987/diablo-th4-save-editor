import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';

export interface VisitorCounts {
  readonly todayHits: number;
  readonly totalHits: number;
}

const SITE_URL = 'https://varok1987.github.io/diablo-th4-save-editor/';
const COUNTER_ENDPOINT = `https://hitscounter.dev/api/hit?url=${encodeURIComponent(SITE_URL)}&output=json`;
const HISTORY_URL = `https://hitscounter.dev/history?url=${encodeURIComponent(SITE_URL)}`;
const SESSION_KEY = 'th4_save_editor_visitor_counts_v1';

// Module-level singleton prevents React 19 StrictMode double-effect from double-counting
let inflightRequest: Promise<VisitorCounts | null> | null = null;

function readSessionCache(): VisitorCounts | null {
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VisitorCounts>;
    if (
      typeof parsed.todayHits === 'number' &&
      typeof parsed.totalHits === 'number' &&
      Number.isFinite(parsed.todayHits) &&
      Number.isFinite(parsed.totalHits)
    ) {
      return { todayHits: parsed.todayHits, totalHits: parsed.totalHits };
    }
  } catch {
    // Ignore storage errors (private browsing / restricted storage)
  }
  return null;
}

function writeSessionCache(counts: VisitorCounts): void {
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(counts));
  } catch {
    // Ignore storage errors
  }
}

async function fetchVisitorCounts(): Promise<VisitorCounts | null> {
  const cached = readSessionCache();
  if (cached) return cached;

  if (!inflightRequest) {
    inflightRequest = (async () => {
      try {
        const res = await fetch(COUNTER_ENDPOINT, {
          method: 'GET',
          mode: 'cors',
          cache: 'no-store',
        });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          today_hits?: unknown;
          total_hits?: unknown;
        };
        const todayHits = Number(data.today_hits);
        const totalHits = Number(data.total_hits);
        if (!Number.isFinite(todayHits) || !Number.isFinite(totalHits)) {
          return null;
        }
        const counts: VisitorCounts = {
          todayHits: Math.max(0, Math.trunc(todayHits)),
          totalHits: Math.max(0, Math.trunc(totalHits)),
        };
        writeSessionCache(counts);
        return counts;
      } catch {
        // Silently degrade if offline or blocked by a privacy extension
        return null;
      }
    })();
  }

  return inflightRequest;
}

export function VisitorCounter() {
  const [counts, setCounts] = useState<VisitorCounts | null>(() => readSessionCache());

  useEffect(() => {
    let active = true;
    void fetchVisitorCounts().then((res) => {
      if (active && res) {
        setCounts(res);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  if (!counts) {
    return null;
  }

  return (
    <a
      href={HISTORY_URL}
      target="_blank"
      rel="noreferrer noopener"
      title={`Total visits: ${counts.totalHits.toLocaleString()} (${counts.todayHits.toLocaleString()} today) — click to view daily history`}
      className="stone-inset inline-flex items-center gap-1.5 rounded border border-gold-dim/35 px-2.5 py-0.5 font-mono text-[11px] text-ash transition-colors hover:border-gold/60 hover:text-parchment"
    >
      <Eye className="h-3 w-3 text-gold" aria-hidden="true" />
      <span className="font-semibold text-gold-bright">
        {counts.totalHits.toLocaleString()}
      </span>
      <span className="text-rune">visits</span>
      <span className="text-gold-muted" aria-hidden="true">
        ·
      </span>
      <span className="text-ash">{counts.todayHits.toLocaleString()} today</span>
    </a>
  );
}
