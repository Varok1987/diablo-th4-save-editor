import { describe, expect, it } from 'vitest';
import { getEngineStatus } from '@/engine';
import { ITEM_RARITY_LIST, ITEM_RARITY_META } from '@/types';

describe('Design system & engine bootstrap', () => {
  it('defines all Diablo TH4 item rarity color tokens', () => {
    expect(ITEM_RARITY_LIST).toHaveLength(7);
    expect(ITEM_RARITY_META.normal.hex).toBe('#e2e8f0');
    expect(ITEM_RARITY_META.magic.hex).toBe('#5c8cff');
    expect(ITEM_RARITY_META.rare.hex).toBe('#f5d04c');
    expect(ITEM_RARITY_META.unique.hex).toBe('#c9a24b');
    expect(ITEM_RARITY_META.set.hex).toBe('#36d369');
    expect(ITEM_RARITY_META.gem.hex).toBe('#e066ff');
    expect(ITEM_RARITY_META.sigil.hex).toBe('#ff7b47');
  });

  it('reports complete save engine status as ready', () => {
    const status = getEngineStatus();
    expect(status.ready).toBe(true);
    expect(status.stage).toBe('complete');
  });
});
