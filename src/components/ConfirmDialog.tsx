import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Download,
  Keyboard,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';

export interface ExportGuardModalProps {
  open: boolean;
  errorCount: number;
  fileName: string;
  onClampAndExport: () => void;
  onExportAnyway: () => void;
  onCancel: () => void;
}

export function ExportGuardModal({
  open,
  errorCount,
  fileName,
  onClampAndExport,
  onExportAnyway,
  onCancel,
}: ExportGuardModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-guard-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="animate-modal-in stone-panel w-full max-w-md overflow-hidden rounded-md">
        <div className="flex items-center justify-between border-b border-crimson-bright/40 bg-crimson/15 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ShieldAlert className="h-5 w-5 text-crimson-bright" aria-hidden="true" />
            <h2
              id="export-guard-title"
              className="font-display text-sm font-bold tracking-wider text-crimson-bright uppercase"
            >
              Sanitizer Violation Detected
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="cursor-pointer rounded p-1 text-ash transition-colors hover:text-parchment"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-parchment">
            This hero currently has{' '}
            <strong className="font-mono text-crimson-bright">
              {errorCount} CheckStatsSanitizer error{errorCount === 1 ? '' : 's'}
            </strong>
            . If you load{' '}
            <code className="rounded bg-stone-recessed px-1.5 py-0.5 font-mono text-[11px] text-gold-bright">
              {fileName}
            </code>{' '}
            as-is, TH4 v0.872 may strip or clamp out-of-range stats, spells, or perks.
          </p>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onClampAndExport}
              className="btn-gold w-full rounded px-4 py-2 text-xs uppercase"
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              Clamp to Safe Caps &amp; Export .ssv
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onExportAnyway}
                className="btn-crimson rounded px-3 py-2 text-[11px] uppercase"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Export Anyway
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="btn-stone rounded px-3 py-2 text-[11px] uppercase"
              >
                Review Hero
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface UnsavedGuardModalProps {
  open: boolean;
  actionDescription: string;
  fileName: string;
  onExportFirst: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export function UnsavedGuardModal({
  open,
  actionDescription,
  fileName,
  onExportFirst,
  onDiscard,
  onCancel,
}: UnsavedGuardModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-guard-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="animate-modal-in stone-panel w-full max-w-md overflow-hidden rounded-md">
        <div className="flex items-center justify-between border-b border-rarity-rare/40 bg-rarity-rare/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 text-rarity-rare" aria-hidden="true" />
            <h2
              id="unsaved-guard-title"
              className="font-display text-sm font-bold tracking-wider text-rarity-rare uppercase"
            >
              Unsaved Changes
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="cursor-pointer rounded p-1 text-ash transition-colors hover:text-parchment"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <p className="text-xs leading-relaxed text-parchment">
            You have unexported edits in{' '}
            <code className="rounded bg-stone-recessed px-1.5 py-0.5 font-mono text-[11px] text-gold-bright">
              {fileName}
            </code>
            . Would you like to export before you {actionDescription}?
          </p>

          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onExportFirst}
              className="btn-gold w-full rounded px-4 py-2 text-xs uppercase"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Export .ssv Now
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onDiscard}
                className="btn-crimson rounded px-3 py-2 text-[11px] uppercase"
              >
                Discard Edits
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="btn-stone rounded px-3 py-2 text-[11px] uppercase"
              >
                Keep Editing
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_ROWS: ReadonlyArray<{
  readonly keys: readonly string[];
  readonly label: string;
  readonly detail: string;
}> = [
  {
    keys: ['Ctrl', 'K'],
    label: 'Global Vault Search',
    detail: 'Find any item across Gear, Bags & all 100 Shared Stash pages',
  },
  {
    keys: ['Ctrl', 'Z'],
    label: 'Undo Last Change',
    detail: 'Step backward through up to 30 save edits',
  },
  {
    keys: ['Ctrl', 'Y'],
    label: 'Redo Change',
    detail: 'Also supports Ctrl+Shift+Z to reapply undone edits',
  },
  {
    keys: ['Ctrl', 'S'],
    label: 'Export Save (.ssv)',
    detail: 'Repack MPQ archive and download immediately',
  },
  {
    keys: ['1', '–', '5'],
    label: 'Switch Editor Tabs',
    detail: 'Hero, Builds, Gear & Bags, Stash Vaults, Item Forge',
  },
  {
    keys: ['[', ']'],
    label: 'Step Shared Stash Pages',
    detail: 'Move backward or forward through Shared Stash pages 1–100',
  },
  {
    keys: ['Esc'],
    label: 'Dismiss / Cancel',
    detail: 'Close dialogs or cancel item Move mode',
  },
  {
    keys: ['?'],
    label: 'Toggle Shortcuts Guide',
    detail: 'Open or close this keyboard reference anytime',
  },
];

export function ShortcutsModal({ open, onClose }: ShortcutsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-modal-in stone-panel w-full max-w-lg overflow-hidden rounded-md">
        <div className="flex items-center justify-between border-b border-gold-dim/40 bg-stone-elevated/75 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Keyboard className="h-4.5 w-4.5 text-gold" aria-hidden="true" />
            <h2
              id="shortcuts-modal-title"
              className="font-display text-sm font-bold tracking-wider text-gold-bright uppercase"
            >
              Sanctuary Keyboard Shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts guide"
            className="cursor-pointer rounded p-1 text-ash transition-colors hover:text-parchment"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="divide-y divide-gold-dim/20 px-5 py-2">
          {SHORTCUT_ROWS.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-4 py-2.5">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-parchment">{row.label}</div>
                <div className="text-[11px] text-ash">{row.detail}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {row.keys.map((k, idx) =>
                  k === '–' ? (
                    <span key={idx} className="text-[10px] text-rune">
                      –
                    </span>
                  ) : (
                    <kbd key={idx} className="kbd-pill">
                      {k}
                    </kbd>
                  ),
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-gold-dim/25 bg-stone-recessed/75 px-5 py-2.5 text-center text-[11px] text-ash">
          Tip: You can also drag and drop any <span className="font-mono text-gold-bright">.ssv</span>{' '}
          or <span className="font-mono text-gold-bright">.msv</span> anywhere onto the window to open it.
        </div>
      </div>
    </div>,
    document.body,
  );
}
