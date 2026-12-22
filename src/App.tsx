import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Flame,
  Info,
  Keyboard,
  Swords,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  BuildsPanel,
  CharacterPanel,
  DropZone,
  ExportGuardModal,
  GlobalSearchModal,
  HeaderBar,
  InventoryView,
  ItemInspector,
  ItemSpawner,
  ShortcutsModal,
  SpriteProvider,
  UnsavedGuardModal,
  VisitorCounter,
  type DropZoneCatalogStats,
  type SampleHeroPreset,
} from '@/components';
import {
  ADDITIONAL_HERO_DATA_SIZE,
  INVBODY_SLOTS,
  autoSortSaveContainer,
  clampToSafe,
  cloneHero,
  cloneItemAtRef,
  computeEquippedSets,
  countSaveMaintenanceStats,
  deleteItemAtRef,
  describeItem,
  equipItemToBodySlot,
  exportSaveArchive,
  getItemAtRef,
  identifyAllItemsInSave,
  isEmptyPkItem,
  loadCatalogs,
  loadSaveArchive,
  moveItemInGridContainer,
  placeDraggedItemInContainer,
  repairAndRechargeAllInSave,
  spawnItemIntoSave,
  syncGoldPiles,
  transferItemBetweenContainers,
  triggerSaveDownload,
  updateItemAtRef,
  validateHero,
  type SaveSearchResult,
} from '@/engine';
import type {
  AdditionalHeroData,
  EditorTabId,
  GameCatalogs,
  HeroData,
  LoadedSave,
  PkItem,
  SelectedItemRef,
  SpawnTargetContainer,
  ToastAction,
  ToastNotice,
} from '@/types';

const TOAST_DURATION_MS = 5000;
const MAX_HISTORY_ENTRIES = 30;
const HISTORY_COALESCE_MS = 850;

const TAB_ORDER: readonly EditorTabId[] = [
  'character',
  'builds',
  'inventory',
  'stash',
  'forge',
];

interface HistorySnapshot {
  readonly save: LoadedSave;
  readonly selectedRef: SelectedItemRef | null;
  readonly activeStashPage: number;
  readonly label: string;
  readonly timestamp: number;
}

type PendingGuardAction =
  | { readonly kind: 'close' }
  | { readonly kind: 'openFile'; readonly file: File };

const SAMPLE_HERO_PRESETS: readonly SampleHeroPreset[] = [
  {
    id: 'templar',
    fileName: 'sample_hero.ssv',
    name: 'Aurelius',
    badge: 'Lv. 50 Templar',
    description: "Uniques, Midas' Finery Set & 6-Socket Gems",
    icon: 'templar',
    previewCurs: 3872,
  },
  {
    id: 'bow-archer',
    fileName: 'sample_bow_archer.ssv',
    name: 'Artemis',
    badge: 'Lv. 150 Bow Build',
    description: 'Endgame "Avalanche" 5-Arrow Crit-Pierce Archer',
    icon: 'bow',
    previewCurs: 5046,
  },
];

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function formatSpawnTargetLabel(target: SpawnTargetContainer, stashPage?: number): string {
  switch (target) {
    case 'invList':
      return 'Backpack';
    case 'sigilList':
      return 'Sigil Bag';
    case 'personalStash':
      return 'Personal Stash';
    case 'sharedStash':
      return `Shared Stash Page ${(stashPage ?? 0) + 1}`;
    case 'spdList':
      return 'Belt';
  }
}

function createDefaultAdditionalHeroData(unlockedStashTabs: number): AdditionalHeroData {
  return {
    createdVersion: 'v0.872',
    lastSavedVersion: 'v0.872',
    unlockedStashTabs,
    currentStashTab: 0,
    rawBuffer: new Uint8Array(ADDITIONAL_HERO_DATA_SIZE),
  };
}

function getToastChrome(tone: ToastNotice['tone']): {
  border: string;
  iconColor: string;
  Icon: typeof Info;
} {
  switch (tone) {
    case 'success':
      return {
        border: 'border-rarity-set/60',
        iconColor: 'text-rarity-set',
        Icon: CheckCircle2,
      };
    case 'warning':
      return {
        border: 'border-rarity-rare/60',
        iconColor: 'text-rarity-rare',
        Icon: AlertTriangle,
      };
    case 'error':
      return {
        border: 'border-crimson-bright/70',
        iconColor: 'text-crimson-bright',
        Icon: XCircle,
      };
    default:
      return {
        border: 'border-gold/60',
        iconColor: 'text-gold-bright',
        Icon: Info,
      };
  }
}

export function App() {
  const [catalogs, setCatalogs] = useState<GameCatalogs | null>(null);
  const [catalogReady, setCatalogReady] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [save, setSave] = useState<LoadedSave | null>(null);
  const [activeTab, setActiveTab] = useState<EditorTabId>('character');
  const [selectedRef, setSelectedRef] = useState<SelectedItemRef | null>(null);
  const [activeStashPage, setActiveStashPage] = useState<number>(0);
  const [stripSpSession, setStripSpSession] = useState<boolean>(true);
  const [dirty, setDirty] = useState<boolean>(false);
  const [loadingFile, setLoadingFile] = useState<boolean>(false);
  const [loadingSampleId, setLoadingSampleId] = useState<string | null>(null);
  const [isSampleSave, setIsSampleSave] = useState<boolean>(false);
  const [samplePresetLabel, setSamplePresetLabel] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  // Undo / Redo history stacks
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  // Utility modals & full-window file drag overlay
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [exportGuardOpen, setExportGuardOpen] = useState<boolean>(false);
  const [pendingGuard, setPendingGuard] = useState<PendingGuardAction | null>(null);
  const [windowFileDragActive, setWindowFileDragActive] = useState<boolean>(false);

  const nextToastIdRef = useRef(1);
  const toastTimersRef = useRef<Map<number, number>>(new Map());
  const windowDragDepthRef = useRef(0);

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (tone: ToastNotice['tone'], message: string, action?: ToastAction) => {
      const id = nextToastIdRef.current++;
      setToasts((prev) => [...prev.slice(-4), { id, tone, message, action }]);
      const timer = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, TOAST_DURATION_MS);
      toastTimersRef.current.set(id, timer);
    },
    [],
  );

  // Clean up any active toast timers on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Load TH4 v0.872 JSON catalogs on mount
  useEffect(() => {
    let cancelled = false;
    const base = import.meta.env.BASE_URL || './';
    const dataUrl = `${base.replace(/\/+$/, '')}/data`;

    loadCatalogs(dataUrl)
      .then((loaded) => {
        if (cancelled) return;
        setCatalogs(loaded);
        setCatalogReady(true);
        setCatalogError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Failed to fetch TH4 catalogs.';
        setCatalogError(msg);
        setCatalogReady(false);
        pushToast('warning', `Catalogs unavailable (${msg}). Raw binary editing still works.`);
      });

    return () => {
      cancelled = true;
    };
  }, [pushToast]);

  const catalogStats = useMemo<DropZoneCatalogStats | undefined>(() => {
    if (!catalogs) return undefined;
    return {
      items: catalogs.items.length,
      uniques: catalogs.uniques.filter((u) => u.uidMatched && u.setId < 0).length,
      sets: catalogs.sets.length,
      gems: catalogs.gems.length,
    };
  }, [catalogs]);

  const sanitizerReport = useMemo(() => {
    if (!save) return null;
    return validateHero(save.hero, catalogs?.classData);
  }, [save, catalogs]);

  const sanitizerErrorCount = useMemo(() => {
    if (!sanitizerReport) return 0;
    return sanitizerReport.warnings.filter((w) => w.severity === 'error').length;
  }, [sanitizerReport]);

  const equippedSets = useMemo(() => {
    if (!save) return null;
    return computeEquippedSets(save.hero, catalogs);
  }, [save, catalogs]);

  const maintenanceStats = useMemo(() => {
    if (!save) return undefined;
    return countSaveMaintenanceStats(save);
  }, [save]);

  // Warn before accidentally closing/refreshing tab with unsaved edits
  useEffect(() => {
    if (!save || !dirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [save, dirty]);

  /**
   * Commit a save mutation while recording an undo snapshot (coalescing rapid
   * consecutive edits with the same label, such as typing hero stats or name).
   */
  const commitSaveChange = useCallback(
    (
      nextSave: LoadedSave,
      label: string,
      opts?: {
        nextSelectedRef?: SelectedItemRef | null;
        preserveSelectedRef?: boolean;
        coalesce?: boolean;
      },
    ) => {
      if (!save) return;
      const now = Date.now();
      const snapshot: HistorySnapshot = {
        save,
        selectedRef,
        activeStashPage,
        label,
        timestamp: now,
      };

      setUndoStack((prev) => {
        if (opts?.coalesce && prev.length > 0) {
          const top = prev[prev.length - 1]!;
          if (top.label === label && now - top.timestamp < HISTORY_COALESCE_MS) {
            // Keep the earlier base snapshot so one Undo reverts the whole burst
            const updatedTop: HistorySnapshot = { ...top, timestamp: now };
            return [...prev.slice(0, -1), updatedTop];
          }
        }
        return [...prev.slice(-(MAX_HISTORY_ENTRIES - 1)), snapshot];
      });
      setRedoStack([]);
      setSave(nextSave);
      if (!opts?.preserveSelectedRef && opts && 'nextSelectedRef' in opts) {
        setSelectedRef(opts.nextSelectedRef ?? null);
      }
      setDirty(true);
    },
    [save, selectedRef, activeStashPage],
  );

  const handleUndo = useCallback(() => {
    if (!save || undoStack.length === 0) return;
    const prevSnapshot = undoStack[undoStack.length - 1]!;
    const currentSnapshot: HistorySnapshot = {
      save,
      selectedRef,
      activeStashPage,
      label: prevSnapshot.label,
      timestamp: Date.now(),
    };

    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-(MAX_HISTORY_ENTRIES - 1)), currentSnapshot]);
    setSave(prevSnapshot.save);
    setSelectedRef(prevSnapshot.selectedRef);
    setActiveStashPage(prevSnapshot.activeStashPage);
    setDirty(true);
    pushToast('info', `Undid: ${prevSnapshot.label}`);
  }, [save, selectedRef, activeStashPage, undoStack, pushToast]);

  const handleRedo = useCallback(() => {
    if (!save || redoStack.length === 0) return;
    const nextSnapshot = redoStack[redoStack.length - 1]!;
    const currentSnapshot: HistorySnapshot = {
      save,
      selectedRef,
      activeStashPage,
      label: nextSnapshot.label,
      timestamp: Date.now(),
    };

    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-(MAX_HISTORY_ENTRIES - 1)), currentSnapshot]);
    setSave(nextSnapshot.save);
    setSelectedRef(nextSnapshot.selectedRef);
    setActiveStashPage(nextSnapshot.activeStashPage);
    setDirty(true);
    pushToast('info', `Redid: ${nextSnapshot.label}`);
  }, [save, selectedRef, activeStashPage, redoStack, pushToast]);

  const jumpToItemRef = useCallback((ref: SelectedItemRef) => {
    if (ref.container === 'sharedStash') {
      setActiveStashPage(ref.stashPage ?? 0);
      setActiveTab('stash');
    } else if (ref.container === 'personalStash') {
      setActiveTab('stash');
    } else {
      setActiveTab('inventory');
    }
    setSelectedRef(ref);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleSelectSearchResult = useCallback(
    (result: SaveSearchResult) => {
      jumpToItemRef(result.ref);
    },
    [jumpToItemRef],
  );

  const openFileImmediately = useCallback(
    async (file: File) => {
      setLoadingFile(true);
      setLoadError(null);
      try {
        const buffer = await file.arrayBuffer();
        const loaded = loadSaveArchive(buffer, file.name);
        const initialPage = Math.max(
          0,
          Math.min(99, loaded.additionalHeroData?.currentStashTab ?? 0),
        );

        setSave(loaded);
        setIsSampleSave(false);
        setSamplePresetLabel(null);
        setActiveTab('character');
        setSelectedRef(null);
        setActiveStashPage(initialPage);
        setStripSpSession(loaded.hasSpSessionStreams);
        setDirty(false);
        setUndoStack([]);
        setRedoStack([]);
        setSearchOpen(false);
        setExportGuardOpen(false);
        setPendingGuard(null);

        pushToast(
          'info',
          `Loaded ${loaded.hero.name || 'Unnamed Hero'} (Lv. ${loaded.hero.level}) from ${file.name}.`,
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Invalid or corrupted Diablo: The Hell 4 save archive.';
        setLoadError(msg);
        pushToast('error', `Failed to open ${file.name}: ${msg}`);
      } finally {
        setLoadingFile(false);
      }
    },
    [pushToast],
  );

  const handleOpenFile = useCallback(
    (file: File) => {
      if (save && dirty) {
        setPendingGuard({ kind: 'openFile', file });
        return;
      }
      void openFileImmediately(file);
    },
    [save, dirty, openFileImmediately],
  );

  const handleLoadSample = useCallback(
    async (preset: SampleHeroPreset) => {
      setLoadingSampleId(preset.id);
      setLoadError(null);
      try {
        const base = import.meta.env.BASE_URL || './';
        const sampleUrl = `${base.replace(/\/+$/, '')}/samples/${preset.fileName}`;
        const resp = await fetch(sampleUrl);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} while loading sample hero archive.`);
        }
        const buffer = await resp.arrayBuffer();
        const loaded = loadSaveArchive(buffer, preset.fileName);
        const initialPage = Math.max(
          0,
          Math.min(99, loaded.additionalHeroData?.currentStashTab ?? 0),
        );

        setSave(loaded);
        setIsSampleSave(true);
        setSamplePresetLabel(`${preset.name} · ${preset.badge}`);
        setActiveTab('inventory');
        setSelectedRef({ container: 'invBody', index: 4 });
        setActiveStashPage(initialPage);
        setStripSpSession(loaded.hasSpSessionStreams);
        setDirty(false);
        setUndoStack([]);
        setRedoStack([]);
        setSearchOpen(false);
        setExportGuardOpen(false);
        setPendingGuard(null);

        pushToast(
          'info',
          `Loaded Sample Hero ${loaded.hero.name} (${preset.badge}) — explore freely or click Open Save for your own .ssv.`,
        );
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Unable to load built-in sample hero archive.';
        setLoadError(msg);
        pushToast('error', `Failed to load sample hero: ${msg}`);
      } finally {
        setLoadingSampleId(null);
      }
    },
    [pushToast],
  );

  const closeSaveImmediately = useCallback(() => {
    setSave(null);
    setIsSampleSave(false);
    setSamplePresetLabel(null);
    setSelectedRef(null);
    setDirty(false);
    setLoadError(null);
    setActiveTab('character');
    setUndoStack([]);
    setRedoStack([]);
    setSearchOpen(false);
    setExportGuardOpen(false);
    setPendingGuard(null);
  }, []);

  const handleCloseSave = useCallback(() => {
    if (save && dirty) {
      setPendingGuard({ kind: 'close' });
      return;
    }
    closeSaveImmediately();
  }, [save, dirty, closeSaveImmediately]);

  const handleHeroChange = useCallback(
    (nextHero: HeroData) => {
      if (!save) return;
      commitSaveChange({ ...save, hero: nextHero }, 'Edit Hero & Build', {
        preserveSelectedRef: true,
        coalesce: true,
      });
    },
    [save, commitSaveChange],
  );

  const handleGoldChange = useCallback(
    (targetGold: number) => {
      if (!save) return;
      const nextHero = cloneHero(save.hero);
      const res = syncGoldPiles(nextHero, targetGold);
      commitSaveChange({ ...save, hero: nextHero }, 'Update Gold', {
        preserveSelectedRef: true,
        coalesce: true,
      });

      if (res.truncated) {
        pushToast(
          'warning',
          `Backpack space limited gold piles to ${res.actualGold.toLocaleString()} across ${res.pileCount} pile(s).`,
        );
      }
    },
    [save, commitSaveChange, pushToast],
  );

  const handleUnlockedStashTabsChange = useCallback(
    (tabs: number) => {
      if (!save) return;
      const clamped = Math.max(1, Math.min(100, Math.trunc(tabs)));
      const nextAdditional: AdditionalHeroData = save.additionalHeroData
        ? {
            ...save.additionalHeroData,
            unlockedStashTabs: clamped,
            rawBuffer: save.additionalHeroData.rawBuffer.slice(),
          }
        : createDefaultAdditionalHeroData(clamped);
      commitSaveChange(
        { ...save, additionalHeroData: nextAdditional },
        `Unlock ${clamped} Stash Tabs`,
        { preserveSelectedRef: true, coalesce: true },
      );
    },
    [save, commitSaveChange],
  );

  const handleUpdateItem = useCallback(
    (ref: SelectedItemRef, nextItem: PkItem) => {
      if (!save) return;
      const info = describeItem(nextItem, catalogs);
      const nextSave = updateItemAtRef(save, ref, nextItem);
      commitSaveChange(nextSave, `Edit ${info.name}`, {
        preserveSelectedRef: true,
        coalesce: true,
      });
    },
    [save, catalogs, commitSaveChange],
  );

  const handleDeleteItem = useCallback(
    (ref: SelectedItemRef) => {
      if (!save) return;
      const existing = getItemAtRef(save, ref);
      const itemName = existing ? describeItem(existing, catalogs).name : 'item';
      const nextSave = deleteItemAtRef(save, ref);
      commitSaveChange(nextSave, `Delete ${itemName}`, { nextSelectedRef: null });
      pushToast('info', `Removed ${itemName} from save.`, {
        label: 'Undo',
        onClick: () => {
          // Dispatch synthetic Undo via stack directly on next tick via event
          window.dispatchEvent(new CustomEvent('th4-undo-request'));
        },
      });
    },
    [save, catalogs, commitSaveChange, pushToast],
  );

  // Listen for toast inline Undo button requests cleanly with latest handleUndo closure
  useEffect(() => {
    const onUndoReq = () => handleUndo();
    window.addEventListener('th4-undo-request', onUndoReq);
    return () => window.removeEventListener('th4-undo-request', onUndoReq);
  }, [handleUndo]);

  const handleCloneItem = useCallback(
    (ref: SelectedItemRef) => {
      if (!save) return;
      const res = cloneItemAtRef(save, ref, catalogs);
      if (res.placed && res.ref) {
        const cloned = getItemAtRef(res.save, res.ref);
        const itemName = cloned ? describeItem(cloned, catalogs).name : 'item';
        commitSaveChange(res.save, `Clone ${itemName}`, { nextSelectedRef: res.ref });
        pushToast('success', `Cloned ${itemName} with fresh RNG seed.`);
      } else {
        pushToast('warning', res.error ?? 'No free space available to clone item.');
      }
    },
    [save, catalogs, commitSaveChange, pushToast],
  );

  const handleMoveItem = useCallback(
    (
      container: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
      index: number,
      destCol: number,
      destRow: number,
      stashPage?: number,
    ) => {
      if (!save) return;
      const res = moveItemInGridContainer(
        save,
        container,
        index,
        destCol,
        destRow,
        catalogs,
        stashPage,
      );
      if (res.moved) {
        commitSaveChange(res.save, 'Move Item', { preserveSelectedRef: true });
      }
    },
    [save, catalogs, commitSaveChange],
  );

  const handleEquipToSlot = useCallback(
    (ref: SelectedItemRef, slotIndex: number) => {
      if (!save) return;
      if (ref.container === 'invBody' && ref.index === slotIndex) return;

      const sourceItem = getItemAtRef(save, ref);
      if (!sourceItem || isEmptyPkItem(sourceItem)) return;

      const prevEquipped = save.hero.invBody[slotIndex];
      const afterRemove = deleteItemAtRef(save, ref);
      const afterEquip = equipItemToBodySlot(afterRemove, slotIndex, sourceItem);

      let finalSave = afterEquip;
      let displacedTo: string | null = null;

      if (prevEquipped && !isEmptyPkItem(prevEquipped)) {
        const tryInv = spawnItemIntoSave(afterEquip, 'invList', prevEquipped, catalogs);
        if (tryInv.placed) {
          finalSave = tryInv.save;
          displacedTo = 'Backpack';
        } else {
          const tryPersonal = spawnItemIntoSave(
            afterEquip,
            'personalStash',
            prevEquipped,
            catalogs,
          );
          if (tryPersonal.placed) {
            finalSave = tryPersonal.save;
            displacedTo = 'Personal Stash';
          } else {
            const tryShared = spawnItemIntoSave(
              afterEquip,
              'sharedStash',
              prevEquipped,
              catalogs,
              activeStashPage,
            );
            if (tryShared.placed) {
              finalSave = tryShared.save;
              displacedTo = `Shared Stash Page ${activeStashPage + 1}`;
            } else {
              pushToast(
                'error',
                'Cannot swap equipped item: Backpack, Personal Stash, and active Shared Stash page are all full.',
              );
              return;
            }
          }
        }
      }

      const slotName = INVBODY_SLOTS[slotIndex]?.name ?? `Slot #${slotIndex}`;
      const info = describeItem(sourceItem, catalogs);
      commitSaveChange(finalSave, `Equip ${info.name}`, {
        nextSelectedRef: { container: 'invBody', index: slotIndex },
      });
      pushToast(
        'success',
        displacedTo
          ? `Equipped ${info.name} to ${slotName} (previous item moved to ${displacedTo}).`
          : `Equipped ${info.name} to ${slotName}.`,
      );
    },
    [save, catalogs, activeStashPage, commitSaveChange, pushToast],
  );

  const handleSpawnItem = useCallback(
    (item: PkItem, target: SpawnTargetContainer, stashPage?: number) => {
      if (!save) return;
      const effectivePage = stashPage ?? activeStashPage;
      const res = spawnItemIntoSave(save, target, item, catalogs, effectivePage);
      if (res.placed && res.ref) {
        const spawnedRef = res.ref;
        const info = describeItem(item, catalogs);
        commitSaveChange(res.save, `Spawn ${info.name}`, { nextSelectedRef: spawnedRef });
        pushToast(
          'success',
          `Spawned ${info.name} into ${formatSpawnTargetLabel(target, effectivePage)}.`,
          {
            label: 'Inspect →',
            onClick: () => jumpToItemRef(spawnedRef),
          },
        );
      } else {
        pushToast(
          'warning',
          res.error ??
            `No free space in ${formatSpawnTargetLabel(target, effectivePage)} for this item.`,
        );
      }
    },
    [save, catalogs, activeStashPage, commitSaveChange, pushToast, jumpToItemRef],
  );

  const handleSpawnBatch = useCallback(
    (items: PkItem[], target: SpawnTargetContainer, stashPage?: number) => {
      if (!save || items.length === 0) return;
      const effectivePage = stashPage ?? activeStashPage;
      let curSave = save;
      let placedCount = 0;
      let lastRef: SelectedItemRef | null = null;

      for (const item of items) {
        const res = spawnItemIntoSave(curSave, target, item, catalogs, effectivePage);
        if (res.placed) {
          curSave = res.save;
          placedCount += 1;
          lastRef = res.ref;
        }
      }

      const label = formatSpawnTargetLabel(target, effectivePage);
      if (placedCount > 0) {
        commitSaveChange(curSave, `Spawn ${placedCount} Items`, {
          nextSelectedRef: lastRef ?? selectedRef,
        });
      }

      const inspectAction = lastRef
        ? { label: 'Inspect →', onClick: () => jumpToItemRef(lastRef) }
        : undefined;

      if (placedCount === items.length) {
        pushToast(
          'success',
          `Spawned ${placedCount}/${items.length} items into ${label}.`,
          inspectAction,
        );
      } else if (placedCount > 0) {
        pushToast(
          'warning',
          `Spawned ${placedCount}/${items.length} items into ${label} — target container ran out of space.`,
          inspectAction,
        );
      } else {
        pushToast('error', `Could not spawn into ${label} — no free space available.`);
      }
    },
    [save, catalogs, activeStashPage, selectedRef, commitSaveChange, pushToast, jumpToItemRef],
  );

  const handleTransferItem = useCallback(
    (ref: SelectedItemRef, target: SpawnTargetContainer, stashPage?: number) => {
      if (!save) return;
      const effectivePage = stashPage ?? activeStashPage;
      const sourceItem = getItemAtRef(save, ref);
      const itemName = sourceItem ? describeItem(sourceItem, catalogs).name : 'Item';
      const res = transferItemBetweenContainers(save, ref, target, catalogs, effectivePage);
      if (res.transferred) {
        commitSaveChange(res.save, `Move ${itemName}`, { nextSelectedRef: res.ref });
        pushToast(
          'success',
          `Moved ${itemName} to ${formatSpawnTargetLabel(target, effectivePage)}.`,
        );
      } else {
        pushToast('warning', res.error ?? 'Could not move item to destination container.');
      }
    },
    [save, catalogs, activeStashPage, commitSaveChange, pushToast],
  );

  const handleAutoSort = useCallback(
    (
      container: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
      stashPage?: number,
    ) => {
      if (!save) return;
      const effectivePage = stashPage ?? activeStashPage;
      const res = autoSortSaveContainer(save, container, catalogs, effectivePage);
      if (res.sorted) {
        const containerLabel = formatSpawnTargetLabel(container, effectivePage);
        commitSaveChange(res.save, `Auto-Sort ${containerLabel}`, { nextSelectedRef: null });
        pushToast('success', `Auto-sorted ${containerLabel} cleanly.`);
      } else {
        pushToast('warning', res.error ?? 'Could not auto-sort container.');
      }
    },
    [save, catalogs, activeStashPage, commitSaveChange, pushToast],
  );

  const handleDropItemToGrid = useCallback(
    (
      fromRef: SelectedItemRef,
      destContainer: 'invList' | 'sigilList' | 'personalStash' | 'sharedStash',
      destCol: number,
      destRow: number,
      destStashPage?: number,
    ) => {
      if (!save) return;
      const effectivePage = destStashPage ?? activeStashPage;
      const res = placeDraggedItemInContainer(
        save,
        fromRef,
        destContainer,
        destCol,
        destRow,
        catalogs,
        effectivePage,
      );
      if (res.moved) {
        commitSaveChange(res.save, 'Relocate Item', { nextSelectedRef: res.ref ?? null });
      } else {
        pushToast('warning', res.error ?? 'Target cells are occupied or out of bounds.');
      }
    },
    [save, catalogs, activeStashPage, commitSaveChange, pushToast],
  );

  const handleDropItemToBodySlot = useCallback(
    (fromRef: SelectedItemRef, slotIndex: number) => {
      handleEquipToSlot(fromRef, slotIndex);
    },
    [handleEquipToSlot],
  );

  const handleIdentifyAll = useCallback(() => {
    if (!save) return;
    const res = identifyAllItemsInSave(save);
    if (res.identifiedCount === 0) {
      pushToast('info', 'All items across your save are already identified.');
      return;
    }
    commitSaveChange(res.save, `Identify ${res.identifiedCount} Items`, {
      preserveSelectedRef: true,
    });
    pushToast(
      'success',
      `Identified ${res.identifiedCount} item${res.identifiedCount === 1 ? '' : 's'} across Gear, Bags & Stashes.`,
    );
  }, [save, commitSaveChange, pushToast]);

  const handleRepairAll = useCallback(() => {
    if (!save) return;
    const res = repairAndRechargeAllInSave(save);
    if (res.repairedCount === 0 && res.rechargedCount === 0) {
      pushToast('info', 'All items are already at full durability and full charges.');
      return;
    }
    const parts: string[] = [];
    if (res.repairedCount > 0) {
      parts.push(`repaired ${res.repairedCount} item${res.repairedCount === 1 ? '' : 's'}`);
    }
    if (res.rechargedCount > 0) {
      parts.push(`recharged ${res.rechargedCount} item${res.rechargedCount === 1 ? '' : 's'}`);
    }
    commitSaveChange(res.save, 'Repair & Recharge All', {
      preserveSelectedRef: true,
    });
    pushToast('success', `Armory restored: ${parts.join(' & ')}.`);
  }, [save, commitSaveChange, pushToast]);

  const executeExport = useCallback(
    (targetSave: LoadedSave): boolean => {
      try {
        const res = exportSaveArchive(targetSave, {
          stripSpSession,
          validateGrids: true,
          catalogs,
        });
        triggerSaveDownload(res.bytes, res.fileName);
        setDirty(false);

        if (res.strippedStreams.length > 0) {
          pushToast(
            'success',
            `Exported ${res.fileName} (${res.bytes.byteLength.toLocaleString()} B) — stripped ${res.strippedStreams.length} SP session stream(s) for Town reload.`,
          );
        } else {
          pushToast(
            'success',
            `Exported ${res.fileName} (${res.bytes.byteLength.toLocaleString()} B, ${res.includedStreams.length} streams).`,
          );
        }
        return true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unexpected export failure.';
        pushToast('error', `Export failed: ${msg}`);
        return false;
      }
    },
    [stripSpSession, catalogs, pushToast],
  );

  const handleExport = useCallback(() => {
    if (!save) return;
    if (sanitizerErrorCount > 0) {
      setExportGuardOpen(true);
      return;
    }
    executeExport(save);
  }, [save, sanitizerErrorCount, executeExport]);

  const handleClampAndExport = useCallback(() => {
    if (!save) return;
    const clamped = clampToSafe(save.hero, catalogs?.classData);
    const nextSave: LoadedSave = { ...save, hero: clamped.hero };
    commitSaveChange(nextSave, 'Clamp to Sanitizer-Safe Caps', { preserveSelectedRef: true });
    setExportGuardOpen(false);
    executeExport(nextSave);
  }, [save, catalogs, commitSaveChange, executeExport]);

  const handleExportAnyway = useCallback(() => {
    if (!save) return;
    setExportGuardOpen(false);
    executeExport(save);
  }, [save, executeExport]);

  const runPendingGuardAction = useCallback(
    (action: PendingGuardAction) => {
      setPendingGuard(null);
      if (action.kind === 'close') {
        closeSaveImmediately();
      } else {
        void openFileImmediately(action.file);
      }
    },
    [closeSaveImmediately, openFileImmediately],
  );

  // Full-window drag-and-drop overlay when a save is already loaded (only for real OS file drags)
  useEffect(() => {
    if (!save) {
      setWindowFileDragActive(false);
      windowDragDepthRef.current = 0;
      return;
    }

    const isFileDrag = (dt: DataTransfer | null): boolean =>
      Boolean(dt && Array.from(dt.types).includes('Files'));

    const onDragEnter = (e: DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      windowDragDepthRef.current += 1;
      setWindowFileDragActive(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
    };

    const onDragLeave = (e: DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      windowDragDepthRef.current = Math.max(0, windowDragDepthRef.current - 1);
      if (windowDragDepthRef.current === 0) {
        setWindowFileDragActive(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!isFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      windowDragDepthRef.current = 0;
      setWindowFileDragActive(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        handleOpenFile(file);
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [save, handleOpenFile]);

  // Global keyboard shortcuts (Ctrl+K, Ctrl+Z, Ctrl+Y/Shift+Z, Ctrl+S, 1..5, [/], ?)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const keyLower = e.key.toLowerCase();

      // Ctrl/Cmd+K -> Global Vault Search
      if (mod && keyLower === 'k') {
        if (!save) return;
        e.preventDefault();
        setShortcutsOpen(false);
        setSearchOpen((prev) => !prev);
        return;
      }

      // Ctrl/Cmd+S -> Export .ssv
      if (mod && keyLower === 's') {
        if (!save) return;
        e.preventDefault();
        handleExport();
        return;
      }

      const inInput = isEditableElement(e.target);

      // Ctrl/Cmd+Z & Ctrl/Cmd+Y / Ctrl+Shift+Z -> Undo / Redo (when not typing inside text input)
      if (mod && !inInput && save) {
        if (keyLower === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (keyLower === 'y' || (keyLower === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (mod || e.altKey || inInput) return;

      // '?' -> Toggle Keyboard Shortcuts guide
      if (e.key === '?' && !searchOpen && !exportGuardOpen && !pendingGuard) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (!save || searchOpen || shortcutsOpen || exportGuardOpen || pendingGuard) return;

      // '1'..'5' -> Switch main editor tabs
      if (e.key >= '1' && e.key <= '5') {
        const nextTab = TAB_ORDER[Number(e.key) - 1];
        if (nextTab) {
          e.preventDefault();
          setActiveTab(nextTab);
          window.scrollTo({ top: 0, behavior: 'instant' });
        }
        return;
      }

      // '[' / ']' -> Step Shared Stash pages when on Stash tab
      if (activeTab === 'stash' && e.key === '[') {
        e.preventDefault();
        setActiveStashPage((prev) => Math.max(0, prev - 1));
      } else if (activeTab === 'stash' && e.key === ']') {
        e.preventDefault();
        setActiveStashPage((prev) => Math.min(99, prev + 1));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    save,
    activeTab,
    searchOpen,
    shortcutsOpen,
    exportGuardOpen,
    pendingGuard,
    handleExport,
    handleUndo,
    handleRedo,
  ]);

  const sharedStashPageItemCount =
    save?.sharedStash?.pages[activeStashPage]?.items.length ?? 0;

  const topUndoLabel = undoStack.length > 0 ? undoStack[undoStack.length - 1]!.label : null;
  const topRedoLabel = redoStack.length > 0 ? redoStack[redoStack.length - 1]!.label : null;

  return (
    <SpriteProvider>
      <div className="flex min-h-screen flex-col">
        {save === null ? (
          <main className="flex flex-1 flex-col justify-center">
            <DropZone
              onFileSelected={handleOpenFile}
              samplePresets={SAMPLE_HERO_PRESETS}
              onLoadSample={handleLoadSample}
              isLoading={loadingFile}
              loadingSampleId={loadingSampleId}
              error={loadError ?? catalogError}
              catalogReady={catalogReady}
              catalogStats={catalogStats}
            />
          </main>
        ) : (
          <>
            <HeaderBar
              save={save}
              catalogs={catalogs}
              activeTab={activeTab}
              onTabChange={(nextTab) => {
                setActiveTab(nextTab);
                window.scrollTo({ top: 0, behavior: 'instant' });
              }}
              dirty={dirty}
              stripSpSession={stripSpSession}
              onStripSpSessionChange={setStripSpSession}
              onOpenFile={handleOpenFile}
              onExport={handleExport}
              onCloseSave={handleCloseSave}
              sanitizerSafe={sanitizerReport?.safe ?? true}
              sanitizerErrorCount={sanitizerErrorCount}
              isSampleSave={isSampleSave}
              samplePresetLabel={samplePresetLabel}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
              undoLabel={topUndoLabel}
              redoLabel={topRedoLabel}
              onUndo={handleUndo}
              onRedo={handleRedo}
              onOpenSearch={() => setSearchOpen(true)}
              onOpenShortcuts={() => setShortcutsOpen(true)}
            />

            <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
              {activeTab === 'character' && sanitizerReport && (
                <CharacterPanel
                  hero={save.hero}
                  catalogs={catalogs}
                  report={sanitizerReport}
                  onHeroChange={handleHeroChange}
                  onGoldChange={handleGoldChange}
                />
              )}

              {activeTab === 'builds' && sanitizerReport && (
                <BuildsPanel
                  hero={save.hero}
                  catalogs={catalogs}
                  report={sanitizerReport}
                  onHeroChange={handleHeroChange}
                />
              )}

              {(activeTab === 'inventory' || activeTab === 'stash') && (
                <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_390px]">
                  <InventoryView
                    mode={activeTab}
                    save={save}
                    catalogs={catalogs}
                    selectedRef={selectedRef}
                    onSelect={setSelectedRef}
                    onMoveItem={handleMoveItem}
                    activeStashPage={activeStashPage}
                    onActiveStashPageChange={setActiveStashPage}
                    onUnlockedStashTabsChange={handleUnlockedStashTabsChange}
                    onAutoSort={handleAutoSort}
                    onDropItemToGrid={handleDropItemToGrid}
                    onDropItemToBodySlot={handleDropItemToBodySlot}
                    equippedSetCounts={equippedSets?.countsBySetId}
                    maintenanceStats={maintenanceStats}
                    onIdentifyAll={handleIdentifyAll}
                    onRepairAll={handleRepairAll}
                  />

                  <div className="xl:sticky xl:top-28">
                    <ItemInspector
                      save={save}
                      selectedRef={selectedRef}
                      catalogs={catalogs}
                      onUpdateItem={handleUpdateItem}
                      onDeleteItem={handleDeleteItem}
                      onCloneItem={handleCloneItem}
                      onEquipToSlot={handleEquipToSlot}
                      onOpenForgeForSlot={() => setActiveTab('forge')}
                      activeStashPage={activeStashPage}
                      onTransferItem={handleTransferItem}
                      equippedSetCounts={equippedSets?.countsBySetId}
                    />
                  </div>
                </div>
              )}

              {activeTab === 'forge' && (
                <div className="flex flex-col gap-5">
                  {/* Compact Forge Target Summary & Quick Jump Banner */}
                  <div className="stone-panel flex flex-wrap items-center justify-between gap-3 rounded-md px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <span className="inline-flex items-center gap-1.5 font-display font-semibold tracking-wider text-gold-bright uppercase">
                        <Flame className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                        Active Containers
                      </span>
                      <span className="font-mono text-ash">
                        Backpack:{' '}
                        <span className="text-parchment">{save.hero.numInv}</span>/70
                      </span>
                      <span className="font-mono text-ash">
                        Sigils:{' '}
                        <span className="text-parchment">{save.hero.numSigils}</span>/70
                      </span>
                      <span className="font-mono text-ash">
                        Personal Stash:{' '}
                        <span className="text-parchment">
                          {save.personalStash?.items.length ?? 0}
                        </span>
                        /50
                      </span>
                      <span className="font-mono text-ash">
                        Shared Page {activeStashPage + 1}:{' '}
                        <span className="text-parchment">{sharedStashPageItemCount}</span>/130
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTab('inventory')}
                        className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                      >
                        <Swords className="h-3 w-3" aria-hidden="true" />
                        Gear &amp; Bags
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab('stash')}
                        className="btn-stone rounded px-2.5 py-1 text-[11px] uppercase"
                      >
                        <Archive className="h-3 w-3" aria-hidden="true" />
                        Stash Vaults
                      </button>
                    </div>
                  </div>

                  <ItemSpawner
                    catalogs={catalogs}
                    heroLevel={save.hero.level}
                    activeStashPage={activeStashPage}
                    onSpawnItem={handleSpawnItem}
                    onSpawnBatch={handleSpawnBatch}
                  />
                </div>
              )}
            </main>
          </>
        )}

        {/* Full-Window Drop Portal Overlay when dragging a save file over an active editor session */}
        {save !== null && windowFileDragActive && (
          <div
            className="animate-backdrop-in pointer-events-none fixed inset-0 z-60 flex items-center justify-center bg-obsidian/85 p-6 backdrop-blur-xs"
            aria-hidden="true"
          >
            <div className="stone-panel flex max-w-md flex-col items-center rounded-md border-2 border-dashed border-gold-bright px-10 py-10 text-center shadow-[var(--shadow-gold-glow)]">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full border border-gold-bright bg-gold/15 text-gold-bright">
                <Upload className="h-7 w-7" />
              </div>
              <h2 className="text-gold-engraved font-display text-xl font-bold tracking-wider uppercase">
                Drop Save Archive to Open
              </h2>
              <p className="mt-2 text-xs text-ash">
                Release your <span className="font-mono text-gold-bright">.ssv</span> /{' '}
                <span className="font-mono text-gold-bright">.msv</span> file anywhere to switch
                heroes.
              </p>
            </div>
          </div>
        )}

        {/* Global Vault & Inventory Search Modal (Ctrl+K) */}
        {save && (
          <GlobalSearchModal
            open={searchOpen}
            save={save}
            catalogs={catalogs}
            onClose={() => setSearchOpen(false)}
            onSelectResult={handleSelectSearchResult}
          />
        )}

        {/* Sanitizer Pre-Flight Export Confirmation */}
        {save && (
          <ExportGuardModal
            open={exportGuardOpen}
            errorCount={sanitizerErrorCount}
            fileName={save.fileName}
            onClampAndExport={handleClampAndExport}
            onExportAnyway={handleExportAnyway}
            onCancel={() => setExportGuardOpen(false)}
          />
        )}

        {/* Unsaved Changes Guard Modal */}
        {save && pendingGuard && (
          <UnsavedGuardModal
            open={true}
            actionDescription={
              pendingGuard.kind === 'close'
                ? 'close this save'
                : `open ${pendingGuard.file.name}`
            }
            fileName={save.fileName}
            onExportFirst={() => {
              const exported = executeExport(save);
              if (exported) {
                runPendingGuardAction(pendingGuard);
              }
            }}
            onDiscard={() => runPendingGuardAction(pendingGuard)}
            onCancel={() => setPendingGuard(null)}
          />
        )}

        {/* Keyboard Shortcuts Guide Modal (?) */}
        <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

        {/* Gothic Sanctuary Footer */}
        <footer className="mt-auto border-t border-gold-dim/25 bg-obsidian/80 px-4 py-4 text-center text-xs text-rune">
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <span>
              TH4 v0.872 · 100% Client-Side Browser Engine · Always back up your{' '}
              <span className="font-mono text-ash">.ssv</span> before replacing
            </span>
            <span className="text-gold-muted" aria-hidden="true">
              ·
            </span>
            <button
              type="button"
              onClick={() => setShortcutsOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1 text-ash underline-offset-2 transition-colors hover:text-gold-bright hover:underline"
            >
              <Keyboard className="h-3 w-3" aria-hidden="true" />
              Shortcuts
            </button>
            <span className="text-gold-muted" aria-hidden="true">
              ·
            </span>
            <a
              href="https://github.com/Varok1987/diablo-th4-save-editor"
              target="_blank"
              rel="noreferrer noopener"
              className="text-ash underline-offset-2 transition-colors hover:text-gold-bright hover:underline"
            >
              GitHub
            </a>
            <span className="text-gold-muted" aria-hidden="true">
              ·
            </span>
            <a
              href="https://fearlessrevolution.com/viewtopic.php?f=4&t=37149&start=75"
              target="_blank"
              rel="noreferrer noopener"
              className="text-ash underline-offset-2 transition-colors hover:text-gold-bright hover:underline"
            >
              Companion Cheat Table
            </a>
            <VisitorCounter />
          </div>
        </footer>

        {/* Bottom-Right Toast Notification Stack */}
        {toasts.length > 0 && (
          <div
            aria-live="polite"
            className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2"
          >
            {toasts.map((toast) => {
              const { border, iconColor, Icon } = getToastChrome(toast.tone);
              return (
                <div
                  key={toast.id}
                  role="status"
                  className={`animate-toast-in pointer-events-auto stone-panel flex items-start gap-2.5 rounded-md border px-3.5 py-2.5 text-xs text-parchment shadow-2xl ${border}`}
                >
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="leading-relaxed">{toast.message}</p>
                    {toast.action && (
                      <button
                        type="button"
                        onClick={() => {
                          toast.action?.onClick();
                          dismissToast(toast.id);
                        }}
                        className="mt-1.5 inline-flex cursor-pointer items-center rounded border border-gold/55 bg-gold/15 px-2 py-0.5 font-display text-[10px] font-semibold tracking-wider text-gold-bright uppercase transition-colors hover:border-gold-bright hover:bg-gold/25"
                      >
                        {toast.action.label}
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissToast(toast.id)}
                    aria-label="Dismiss notification"
                    className="cursor-pointer rounded p-0.5 text-rune transition-colors hover:text-parchment"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SpriteProvider>
  );
}

export default App;
