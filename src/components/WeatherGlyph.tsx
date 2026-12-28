import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSun,
  Moon,
  Snowflake,
  Sun,
} from 'lucide-react';
import type { WeatherIconKey } from '../types';

interface WeatherGlyphProps {
  iconKey: WeatherIconKey;
  size?: number;
}

export function WeatherGlyph({ iconKey, size = 15 }: WeatherGlyphProps) {
  const strokeWidth = 1.9;
  const cls = `weather-glyph weather-glyph-${iconKey}`;
  switch (iconKey) {
    case 'sun':
      return <Sun className={cls} size={size} strokeWidth={strokeWidth} color="#FFE28A" aria-hidden="true" />;
    case 'moon':
      return <Moon className={cls} size={size} strokeWidth={strokeWidth} color="#D8E6FF" aria-hidden="true" />;
    case 'cloud-sun':
      return <CloudSun className={cls} size={size} strokeWidth={strokeWidth} color="#FFF3C4" aria-hidden="true" />;
    case 'cloud-moon':
      return <CloudMoon className={cls} size={size} strokeWidth={strokeWidth} color="#DCE8FF" aria-hidden="true" />;
    case 'fog':
      return <CloudFog className={cls} size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'drizzle':
      return <CloudDrizzle className={cls} size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'rain':
      return <CloudRain className={cls} size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'snow':
      return <Snowflake className={cls} size={size} strokeWidth={strokeWidth} color="#E8F6FF" aria-hidden="true" />;
    case 'storm':
      return <CloudLightning className={cls} size={size} strokeWidth={strokeWidth} color="#FFE599" aria-hidden="true" />;
    case 'cloud':
    default:
      return <Cloud className={cls} size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
  }
}
