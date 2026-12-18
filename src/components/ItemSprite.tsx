import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getItemSpriteCurs,
  loadSpriteManifest,
  resolveSprite,
  type SpriteManifest,
} from '@/engine/sprites';
import type { GameCatalogs } from '@/types/catalog';
import type { PkItem } from '@/types/save';

export interface SpriteContextValue {
  readonly manifest: SpriteManifest | null;
  readonly baseUrl: string;
  readonly loaded: boolean;
}

const DEFAULT_BASE_URL = './sprites';

const SpriteContext = createContext<SpriteContextValue>({
  manifest: null,
  baseUrl: DEFAULT_BASE_URL,
  loaded: false,
});

export interface SpriteProviderProps {
  baseUrl?: string;
  children: ReactNode;
}

function getDefaultSpritesBaseUrl(): string {
  const base = import.meta.env.BASE_URL || './';
  return `${base.replace(/\/+$/, '')}/sprites`;
}

/**
 * Loads `manifest.json` once on mount and supplies sprite atlas resolution to all `<ItemSprite />` descendants.
 */
export function SpriteProvider({ baseUrl, children }: SpriteProviderProps) {
  const resolvedBaseUrl = (baseUrl ?? getDefaultSpritesBaseUrl()).replace(/\/+$/, '');
  const [manifest, setManifest] = useState<SpriteManifest | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);

    loadSpriteManifest(resolvedBaseUrl).then((data) => {
      if (cancelled) return;
      setManifest(data);
      setLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [resolvedBaseUrl]);

  const value = useMemo<SpriteContextValue>(
    () => ({
      manifest,
      baseUrl: resolvedBaseUrl,
      loaded,
    }),
    [manifest, resolvedBaseUrl, loaded],
  );

  return <SpriteContext.Provider value={value}>{children}</SpriteContext.Provider>;
}

export function useSpriteContext(): SpriteContextValue {
  return useContext(SpriteContext);
}

export interface ItemSpriteProps {
  curs: number | null;
  alt?: string;
  className?: string;
  fallback?: ReactNode;
  crispShadow?: boolean;
}

/**
 * Zero-distortion crisp pixel-art renderer slicing an exact frame out of a WebP sprite atlas via `<svg>`.
 */
export function ItemSprite({
  curs,
  alt,
  className = '',
  fallback = null,
  crispShadow = true,
}: ItemSpriteProps) {
  const { manifest, baseUrl } = useSpriteContext();
  const clipId = useId();
  const sprite = resolveSprite(manifest, curs, baseUrl);

  if (!sprite) {
    return <>{fallback}</>;
  }

  return (
    <svg
      viewBox={`0 0 ${sprite.w} ${sprite.h}`}
      preserveAspectRatio="xMidYMid meet"
      overflow="hidden"
      className={`pointer-events-none select-none ${className}`.trim()}
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      style={
        crispShadow
          ? { filter: 'drop-shadow(0 2px 3px rgba(0, 0, 0, 0.88))' }
          : undefined
      }
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={0} y={0} width={sprite.w} height={sprite.h} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <image
          href={sprite.url}
          x={-sprite.x}
          y={-sprite.y}
          width={sprite.atlasW}
          height={sprite.atlasH}
          style={{ imageRendering: 'pixelated' }}
        />
      </g>
    </svg>
  );
}

export interface PkItemSpriteProps extends Omit<ItemSpriteProps, 'curs'> {
  item: PkItem;
  catalogs: GameCatalogs | null;
}

/**
 * Convenience wrapper resolving a `PkItem`'s authentic TH4 sprite cursor (Gold pile, Unique/Set override, or base item).
 */
export function PkItemSprite({ item, catalogs, ...rest }: PkItemSpriteProps) {
  const curs = getItemSpriteCurs(item, catalogs);
  return <ItemSprite curs={curs} {...rest} />;
}
