import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { WeatherIconKey, WeatherTheme } from '../types';
import {
  computeBackdropPhaseSeconds,
  resolveWeatherBackdropVariant,
  type WeatherBackdropVariant,
} from '../lib/weatherBackdrop';

type VisibilityCallback = (visible: boolean) => void;

const observedElements = new WeakMap<Element, VisibilityCallback>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedIntersectionObserver(): IntersectionObserver | null {
  if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
    return null;
  }
  if (!sharedObserver) {
    sharedObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const callback = observedElements.get(entry.target);
          callback?.(entry.isIntersecting);
        }
      },
      { rootMargin: '80px 0px' },
    );
  }
  return sharedObserver;
}

interface StarSpec {
  cx: number;
  cy: number;
  r: number;
  o: number;
  group: 1 | 2 | 3;
  glint?: boolean;
}

const NIGHT_STARS: readonly StarSpec[] = [
  { cx: 28, cy: 20, r: 1.15, o: 0.8, group: 1 },
  { cx: 64, cy: 42, r: 0.95, o: 0.62, group: 2 },
  { cx: 102, cy: 16, r: 1.35, o: 0.9, group: 3, glint: true },
  { cx: 142, cy: 36, r: 0.9, o: 0.56, group: 1 },
  { cx: 174, cy: 18, r: 1.15, o: 0.78, group: 2 },
  { cx: 208, cy: 52, r: 1.0, o: 0.64, group: 3 },
  { cx: 236, cy: 24, r: 1.4, o: 0.92, group: 1, glint: true },
  { cx: 268, cy: 44, r: 0.95, o: 0.6, group: 2 },
  { cx: 294, cy: 18, r: 1.05, o: 0.68, group: 3 },
  { cx: 332, cy: 58, r: 0.95, o: 0.54, group: 1 },
  { cx: 46, cy: 76, r: 0.9, o: 0.52, group: 3 },
  { cx: 126, cy: 68, r: 1.1, o: 0.66, group: 2 },
  { cx: 188, cy: 84, r: 0.95, o: 0.56, group: 1 },
  { cx: 254, cy: 78, r: 1.25, o: 0.8, group: 3, glint: true },
  { cx: 312, cy: 92, r: 0.95, o: 0.5, group: 2 },
  { cx: 84, cy: 104, r: 1.0, o: 0.48, group: 1 },
  { cx: 222, cy: 112, r: 0.9, o: 0.44, group: 2 },
];

const PARTLY_NIGHT_STARS: readonly StarSpec[] = NIGHT_STARS.filter((_, idx) => idx % 2 === 0);

interface StreakSpec {
  x: number;
  y: number;
  len: number;
  o: number;
}

const RAIN_NEAR_STREAKS: readonly StreakSpec[] = [
  { x: 14, y: 12, len: 18, o: 0.92 },
  { x: 46, y: 64, len: 16, o: 0.78 },
  { x: 78, y: 28, len: 20, o: 0.96 },
  { x: 108, y: 96, len: 17, o: 0.84 },
  { x: 28, y: 128, len: 19, o: 0.88 },
  { x: 92, y: 146, len: 16, o: 0.76 },
  { x: 128, y: 42, len: 18, o: 0.86 },
];

const RAIN_FAR_STREAKS: readonly StreakSpec[] = [
  { x: 22, y: 38, len: 12, o: 0.78 },
  { x: 58, y: 10, len: 11, o: 0.68 },
  { x: 88, y: 82, len: 13, o: 0.82 },
  { x: 122, y: 120, len: 11, o: 0.72 },
  { x: 40, y: 150, len: 12, o: 0.74 },
  { x: 70, y: 112, len: 11, o: 0.66 },
  { x: 104, y: 24, len: 12, o: 0.76 },
  { x: 8, y: 92, len: 11, o: 0.68 },
];

const DRIZZLE_NEAR_STREAKS: readonly StreakSpec[] = [
  { x: 18, y: 22, len: 10, o: 0.82 },
  { x: 64, y: 78, len: 9, o: 0.72 },
  { x: 104, y: 36, len: 11, o: 0.86 },
  { x: 38, y: 132, len: 10, o: 0.76 },
  { x: 124, y: 118, len: 9, o: 0.7 },
];

const DRIZZLE_FAR_STREAKS: readonly StreakSpec[] = [
  { x: 34, y: 54, len: 8, o: 0.66 },
  { x: 84, y: 16, len: 8, o: 0.62 },
  { x: 116, y: 92, len: 9, o: 0.68 },
  { x: 52, y: 152, len: 8, o: 0.6 },
  { x: 12, y: 114, len: 8, o: 0.64 },
];

interface FlakeSpec {
  cx: number;
  cy: number;
  r: number;
  o: number;
}

const SNOW_NEAR_FLAKES: readonly FlakeSpec[] = [
  { cx: 18, cy: 20, r: 2.1, o: 0.85 },
  { cx: 64, cy: 58, r: 1.7, o: 0.72 },
  { cx: 114, cy: 28, r: 2.3, o: 0.88 },
  { cx: 146, cy: 96, r: 1.8, o: 0.76 },
  { cx: 42, cy: 124, r: 2.2, o: 0.82 },
  { cx: 92, cy: 146, r: 1.9, o: 0.78 },
];

const SNOW_FAR_FLAKES: readonly FlakeSpec[] = [
  { cx: 34, cy: 42, r: 1.25, o: 0.62 },
  { cx: 82, cy: 14, r: 1.1, o: 0.54 },
  { cx: 128, cy: 66, r: 1.35, o: 0.66 },
  { cx: 14, cy: 96, r: 1.15, o: 0.58 },
  { cx: 68, cy: 112, r: 1.25, o: 0.6 },
  { cx: 118, cy: 158, r: 1.15, o: 0.55 },
  { cx: 152, cy: 36, r: 1.1, o: 0.5 },
  { cx: 48, cy: 168, r: 1.2, o: 0.56 },
];

function Starfield({
  stars,
  sparse = false,
}: {
  stars: readonly StarSpec[];
  sparse?: boolean;
}) {
  return (
    <svg
      className={sparse ? 'fx-stars fx-stars-sparse' : 'fx-stars'}
      viewBox="0 0 360 130"
      preserveAspectRatio="xMidYMin slice"
      aria-hidden="true"
    >
      {([1, 2, 3] as const).map((group) => (
        <g key={group} className={`fx-star-group fx-star-g${group}`}>
          {stars
            .filter((star) => star.group === group)
            .map((star, idx) => (
              <g key={`${group}-${idx}`}>
                <circle cx={star.cx} cy={star.cy} r={star.r} fill="#ffffff" fillOpacity={star.o} />
                {star.glint && (
                  <path
                    d={`M${star.cx - star.r * 2.5} ${star.cy} H${star.cx + star.r * 2.5} M${star.cx} ${star.cy - star.r * 2.5} V${star.cy + star.r * 2.5}`}
                    stroke="#dbeafe"
                    strokeOpacity={star.o * 0.45}
                    strokeWidth="0.6"
                    strokeLinecap="round"
                  />
                )}
              </g>
            ))}
        </g>
      ))}
    </svg>
  );
}

function CloudBand({
  idPrefix,
  tone,
  layer,
}: {
  idPrefix: string;
  tone: 'day' | 'night' | 'overcast-day' | 'overcast-night' | 'storm';
  layer: 'back' | 'front';
}) {
  const gradId = `${idPrefix}-cloud-${layer}`;

  const stopColor =
    tone === 'day'
      ? '#ffffff'
      : tone === 'overcast-day'
        ? '#f1f5f9'
        : tone === 'storm'
          ? '#cbd5e1'
          : '#c7dcf7';

  const coreOpacity =
    tone === 'day'
      ? layer === 'front'
        ? 0.24
        : 0.16
      : tone === 'overcast-day'
        ? layer === 'front'
          ? 0.2
          : 0.14
        : tone === 'storm'
          ? layer === 'front'
            ? 0.15
            : 0.1
          : layer === 'front'
            ? 0.14
            : 0.09;

  const puffs =
    layer === 'back'
      ? [
          { cx: 110, cy: 32, rx: 145, ry: 44 },
          { cx: 225, cy: 20, rx: 120, ry: 38 },
          { cx: 430, cy: 36, rx: 165, ry: 48 },
          { cx: 565, cy: 24, rx: 130, ry: 40 },
          { cx: 690, cy: 34, rx: 120, ry: 36 },
        ]
      : [
          { cx: 70, cy: 52, rx: 115, ry: 34 },
          { cx: 310, cy: 46, rx: 140, ry: 38 },
          { cx: 410, cy: 58, rx: 105, ry: 30 },
          { cx: 615, cy: 48, rx: 130, ry: 36 },
        ];

  const renderTile = (offsetX: number) => (
    <g transform={`translate(${offsetX}, 0)`}>
      {puffs.map((puff, idx) => (
        <ellipse
          key={idx}
          cx={puff.cx}
          cy={puff.cy}
          rx={puff.rx}
          ry={puff.ry}
          fill={`url(#${gradId})`}
        />
      ))}
    </g>
  );

  return (
    <div className={`fx-cloud-track fx-cloud-${layer}`} aria-hidden="true">
      <svg className="fx-cloud-svg" width="1440" height="140" viewBox="0 0 1440 140">
        <defs>
          <radialGradient id={gradId} cx="50%" cy="46%" r="50%">
            <stop offset="0%" stopColor={stopColor} stopOpacity={coreOpacity} />
            <stop offset="52%" stopColor={stopColor} stopOpacity={coreOpacity * 0.48} />
            <stop offset="100%" stopColor={stopColor} stopOpacity="0" />
          </radialGradient>
        </defs>
        {renderTile(0)}
        {renderTile(720)}
      </svg>
    </div>
  );
}

function FogBands({ idPrefix, isNight }: { idPrefix: string; isNight: boolean }) {
  const gradA = `${idPrefix}-fog-a`;
  const gradB = `${idPrefix}-fog-b`;
  const color = isNight ? '#cbd5e1' : '#f8fafc';
  const alphaA = isNight ? 0.14 : 0.24;
  const alphaB = isNight ? 0.1 : 0.18;

  const renderMistTile = (offsetX: number, gradId: string, yBase: number) => (
    <g transform={`translate(${offsetX}, 0)`}>
      <ellipse cx="145" cy={yBase} rx="210" ry="34" fill={`url(#${gradId})`} />
      <ellipse cx="440" cy={yBase + 10} rx="235" ry="36" fill={`url(#${gradId})`} />
      <ellipse cx="660" cy={yBase - 4} rx="185" ry="30" fill={`url(#${gradId})`} />
    </g>
  );

  return (
    <>
      <div className="fx-fog-track fx-fog-a" aria-hidden="true">
        <svg className="fx-fog-svg" width="1440" height="140" viewBox="0 0 1440 140">
          <defs>
            <radialGradient id={gradA} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={color} stopOpacity={alphaA} />
              <stop offset="58%" stopColor={color} stopOpacity={alphaA * 0.42} />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </radialGradient>
          </defs>
          {renderMistTile(0, gradA, 42)}
          {renderMistTile(720, gradA, 42)}
        </svg>
      </div>
      <div className="fx-fog-track fx-fog-b" aria-hidden="true">
        <svg className="fx-fog-svg" width="1440" height="140" viewBox="0 0 1440 140">
          <defs>
            <radialGradient id={gradB} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={color} stopOpacity={alphaB} />
              <stop offset="58%" stopColor={color} stopOpacity={alphaB * 0.4} />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </radialGradient>
          </defs>
          {renderMistTile(0, gradB, 78)}
          {renderMistTile(720, gradB, 78)}
        </svg>
      </div>
    </>
  );
}

function RainField({
  idPrefix,
  intensity,
  isNight,
}: {
  idPrefix: string;
  intensity: 'drizzle' | 'rain' | 'heavy';
  isNight: boolean;
}) {
  const nearPatId = `${idPrefix}-rain-near`;
  const farPatId = `${idPrefix}-rain-far`;
  const nearGradId = `${idPrefix}-rain-grad-near`;
  const farGradId = `${idPrefix}-rain-grad-far`;

  const nearStreaks = intensity === 'drizzle' ? DRIZZLE_NEAR_STREAKS : RAIN_NEAR_STREAKS;
  const farStreaks = intensity === 'drizzle' ? DRIZZLE_FAR_STREAKS : RAIN_FAR_STREAKS;
  const lenScale = intensity === 'heavy' ? 1.24 : 1;
  const strokeColor = isNight ? '#dbeafe' : '#f1f5f9';
  const nearWidth = intensity === 'drizzle' ? 1.05 : intensity === 'heavy' ? 1.45 : 1.25;
  const farWidth = intensity === 'drizzle' ? 0.85 : 1.0;

  return (
    <div className={`fx-rain-field fx-rain-${intensity}`} aria-hidden="true">
      <div className="fx-precip-layer fx-rain-far">
        <svg className="fx-tile-svg" width="100%" height="100%">
          <defs>
            <linearGradient id={farGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0" />
              <stop offset="55%" stopColor={strokeColor} stopOpacity="0.65" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="1" />
            </linearGradient>
            <pattern
              id={farPatId}
              width="140"
              height="180"
              patternUnits="userSpaceOnUse"
            >
              {farStreaks.map((drop, idx) => (
                <rect
                  key={idx}
                  x={drop.x}
                  y={drop.y}
                  width={farWidth}
                  height={drop.len * lenScale}
                  rx={farWidth / 2}
                  fill={`url(#${farGradId})`}
                  fillOpacity={drop.o}
                />
              ))}
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${farPatId})`} />
        </svg>
      </div>

      <div className="fx-precip-layer fx-rain-near">
        <svg className="fx-tile-svg" width="100%" height="100%">
          <defs>
            <linearGradient id={nearGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0" />
              <stop offset="52%" stopColor={strokeColor} stopOpacity="0.72" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="1" />
            </linearGradient>
            <pattern
              id={nearPatId}
              width="140"
              height="180"
              patternUnits="userSpaceOnUse"
            >
              {nearStreaks.map((drop, idx) => (
                <rect
                  key={idx}
                  x={drop.x}
                  y={drop.y}
                  width={nearWidth}
                  height={drop.len * lenScale}
                  rx={nearWidth / 2}
                  fill={`url(#${nearGradId})`}
                  fillOpacity={drop.o}
                />
              ))}
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={`url(#${nearPatId})`} />
        </svg>
      </div>
    </div>
  );
}

function SnowField({ idPrefix }: { idPrefix: string }) {
  const nearPatId = `${idPrefix}-snow-near`;
  const farPatId = `${idPrefix}-snow-far`;
  const flakeGradId = `${idPrefix}-snow-flake`;

  return (
    <div className="fx-snow-field" aria-hidden="true">
      <div className="fx-snow-sway fx-snow-sway-far">
        <div className="fx-precip-layer fx-snow-far">
          <svg className="fx-tile-svg" width="100%" height="100%">
            <defs>
              <pattern
                id={farPatId}
                width="160"
                height="180"
                patternUnits="userSpaceOnUse"
              >
                {SNOW_FAR_FLAKES.map((flake, idx) => (
                  <circle
                    key={idx}
                    cx={flake.cx}
                    cy={flake.cy}
                    r={flake.r}
                    fill="#ffffff"
                    fillOpacity={flake.o}
                  />
                ))}
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${farPatId})`} />
          </svg>
        </div>
      </div>

      <div className="fx-snow-sway fx-snow-sway-near">
        <div className="fx-precip-layer fx-snow-near">
          <svg className="fx-tile-svg" width="100%" height="100%">
            <defs>
              <radialGradient id={flakeGradId}>
                <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
                <stop offset="65%" stopColor="#f0f9ff" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </radialGradient>
              <pattern
                id={nearPatId}
                width="160"
                height="180"
                patternUnits="userSpaceOnUse"
              >
                {SNOW_NEAR_FLAKES.map((flake, idx) => (
                  <circle
                    key={idx}
                    cx={flake.cx}
                    cy={flake.cy}
                    r={flake.r * 1.35}
                    fill={`url(#${flakeGradId})`}
                    fillOpacity={flake.o}
                  />
                ))}
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#${nearPatId})`} />
          </svg>
        </div>
      </div>
    </div>
  );
}

function renderVariantLayers(variant: WeatherBackdropVariant, idPrefix: string) {
  switch (variant) {
    case 'clear-day':
      return (
        <>
          <div className="fx-sun-aura" />
          <div className="fx-sun-ring" />
          <div className="fx-sun-sheen" />
        </>
      );
    case 'clear-night':
      return (
        <>
          <div className="fx-moon-glow" />
          <Starfield stars={NIGHT_STARS} />
        </>
      );
    case 'partly-cloudy-day':
      return (
        <>
          <div className="fx-sun-aura fx-sun-aura-soft" />
          <CloudBand idPrefix={idPrefix} tone="day" layer="back" />
          <CloudBand idPrefix={idPrefix} tone="day" layer="front" />
        </>
      );
    case 'partly-cloudy-night':
      return (
        <>
          <div className="fx-moon-glow fx-moon-glow-soft" />
          <Starfield stars={PARTLY_NIGHT_STARS} sparse />
          <CloudBand idPrefix={idPrefix} tone="night" layer="back" />
          <CloudBand idPrefix={idPrefix} tone="night" layer="front" />
        </>
      );
    case 'overcast-day':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-day" layer="back" />
          <CloudBand idPrefix={idPrefix} tone="overcast-day" layer="front" />
        </>
      );
    case 'overcast-night':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-night" layer="back" />
          <CloudBand idPrefix={idPrefix} tone="overcast-night" layer="front" />
        </>
      );
    case 'fog-day':
      return <FogBands idPrefix={idPrefix} isNight={false} />;
    case 'fog-night':
      return <FogBands idPrefix={idPrefix} isNight />;
    case 'drizzle-day':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-day" layer="back" />
          <RainField idPrefix={idPrefix} intensity="drizzle" isNight={false} />
        </>
      );
    case 'drizzle-night':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-night" layer="back" />
          <RainField idPrefix={idPrefix} intensity="drizzle" isNight />
        </>
      );
    case 'rain-day':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-day" layer="back" />
          <RainField idPrefix={idPrefix} intensity="rain" isNight={false} />
        </>
      );
    case 'rain-night':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-night" layer="back" />
          <RainField idPrefix={idPrefix} intensity="rain" isNight />
        </>
      );
    case 'heavy-rain-day':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-day" layer="back" />
          <RainField idPrefix={idPrefix} intensity="heavy" isNight={false} />
        </>
      );
    case 'heavy-rain-night':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="overcast-night" layer="back" />
          <RainField idPrefix={idPrefix} intensity="heavy" isNight />
        </>
      );
    case 'snow-day':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="day" layer="back" />
          <SnowField idPrefix={idPrefix} />
        </>
      );
    case 'snow-night':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="night" layer="back" />
          <SnowField idPrefix={idPrefix} />
        </>
      );
    case 'storm':
      return (
        <>
          <CloudBand idPrefix={idPrefix} tone="storm" layer="back" />
          <div className="fx-lightning" />
          <RainField idPrefix={idPrefix} intensity="heavy" isNight />
        </>
      );
    case 'none':
    default:
      return null;
  }
}

interface WeatherBackdropProps {
  theme: WeatherTheme | 'unset';
  iconKey?: WeatherIconKey;
  weatherCode?: number;
  seed: string;
}

export function WeatherBackdrop({ theme, iconKey, weatherCode, seed }: WeatherBackdropProps) {
  const variant = resolveWeatherBackdropVariant(theme, iconKey, weatherCode);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rawId = useId();
  const idPrefix = useMemo(() => `wf-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [rawId]);
  const phaseSec = useMemo(() => computeBackdropPhaseSeconds(seed), [seed]);

  const [inView, setInView] = useState(true);
  const [pageHidden, setPageHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );

  useEffect(() => {
    if (variant === 'none') return;
    const node = containerRef.current;
    const observer = getSharedIntersectionObserver();
    if (!node || !observer) return;

    observedElements.set(node, setInView);
    observer.observe(node);

    return () => {
      observedElements.delete(node);
      observer.unobserve(node);
    };
  }, [variant]);

  useEffect(() => {
    if (variant === 'none' || typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      setPageHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [variant]);

  if (variant === 'none') {
    return null;
  }

  const paused = !inView || pageHidden;
  const style = { '--fx-phase': `-${phaseSec}s` } as CSSProperties;

  return (
    <div
      ref={containerRef}
      className="card-weather-fx"
      data-fx-variant={variant}
      data-fx-paused={paused ? 'true' : 'false'}
      style={style}
      aria-hidden="true"
    >
      {renderVariantLayers(variant, idPrefix)}
    </div>
  );
}
