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
  switch (iconKey) {
    case 'sun':
      return <Sun size={size} strokeWidth={strokeWidth} color="#FFE28A" aria-hidden="true" />;
    case 'moon':
      return <Moon size={size} strokeWidth={strokeWidth} color="#D8E6FF" aria-hidden="true" />;
    case 'cloud-sun':
      return <CloudSun size={size} strokeWidth={strokeWidth} color="#FFF3C4" aria-hidden="true" />;
    case 'cloud-moon':
      return <CloudMoon size={size} strokeWidth={strokeWidth} color="#DCE8FF" aria-hidden="true" />;
    case 'fog':
      return <CloudFog size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'drizzle':
      return <CloudDrizzle size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'rain':
      return <CloudRain size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'snow':
      return <Snowflake size={size} strokeWidth={strokeWidth} color="#E8F6FF" aria-hidden="true" />;
    case 'storm':
      return <CloudLightning size={size} strokeWidth={strokeWidth} color="#FFE599" aria-hidden="true" />;
    case 'cloud':
    default:
      return <Cloud size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
  }
}
