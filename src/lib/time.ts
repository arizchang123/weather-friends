export function formatLocalTime(
  timezone: string | undefined,
  utcOffsetSeconds: number | undefined,
  now: Date,
): string {
  if (timezone) {
    try {
      return new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: timezone,
      }).format(now);
    } catch {
      // Fallback to UTC offset arithmetic.
    }
  }

  if (typeof utcOffsetSeconds === 'number') {
    const shifted = new Date(now.getTime() + utcOffsetSeconds * 1000);
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'UTC',
    }).format(shifted);
  }

  return '';
}

export function getLocalMinutesOfDay(
  timezone: string | undefined,
  utcOffsetSeconds: number | undefined,
  now: Date,
): number {
  if (timezone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: timezone,
      }).formatToParts(now);
      const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
      const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
      return hour * 60 + minute;
    } catch {
      // Fallback below.
    }
  }

  if (typeof utcOffsetSeconds === 'number') {
    const shifted = new Date(now.getTime() + utcOffsetSeconds * 1000);
    return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
  }

  return 0;
}

/**
 * Formats an Open-Meteo local ISO timestamp (e.g., "2026-12-26T07:22")
 * without reinterpreting it in the browser's local timezone.
 */
export function formatSunTime(isoLocal: string): string {
  const match = isoLocal.match(/T(\d{2}):(\d{2})/);
  if (!match) return '—';
  const rawHour = Number(match[1]);
  const minute = match[2];
  const suffix = rawHour >= 12 ? 'p' : 'a';
  const hour12 = rawHour % 12 === 0 ? 12 : rawHour % 12;
  return `${hour12}:${minute}${suffix}`;
}

export function formatRelativeTime(timestampMs: number, nowMs: number): string {
  if (!timestampMs || timestampMs <= 0) return 'not synced';
  const diffSec = Math.max(0, Math.floor((nowMs - timestampMs) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return '1d ago';
  if (diffDays < 30) return `${diffDays}d ago`;
  return `${Math.floor(diffDays / 30)}mo ago`;
}
