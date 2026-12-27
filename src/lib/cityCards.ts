import type { FriendMember, SortMode, WeatherSnapshot } from '../types';
import { cellKeyFor } from './geo';
import { getLocalMinutesOfDay } from './time';

export interface CityWeatherGroup {
  id: string;
  hasLocation: boolean;
  isSelfUnset: boolean;
  city: string;
  shortCity: string;
  country: string;
  cellKey: string;
  members: FriendMember[];
  includesSelf: boolean;
  latestUpdatedAtMs: number;
}

const COARSE_COORD_LABEL_RE = /^\d+(?:\.\d+)?°[NS],\s*\d+(?:\.\d+)?°[EW]$/i;

export function memberHasLocation(member: FriendMember): boolean {
  return member.locationSource !== 'unset' && Boolean(member.city.trim());
}

export function extractShortCityName(city: string, country?: string): string {
  const trimmed = city.trim();
  if (!trimmed) return '';
  if (country?.trim() === 'Coarse grid' || COARSE_COORD_LABEL_RE.test(trimmed)) {
    return trimmed;
  }
  const firstSegment = trimmed.split(',')[0]?.trim();
  return firstSegment || trimmed;
}

export function cityGroupKeyForMember(member: FriendMember): string {
  const city = member.city.trim();
  const country = member.country.trim();
  const normalizedCountry = country.toLowerCase();

  if (country === 'Coarse grid' || COARSE_COORD_LABEL_RE.test(city)) {
    return `cell:${cellKeyFor(member.lat, member.lon)}`;
  }

  if (
    normalizedCountry === 'united states' ||
    normalizedCountry === 'us' ||
    normalizedCountry === 'usa'
  ) {
    return `city:${city.toLowerCase()}`;
  }

  if (normalizedCountry) {
    const baseCity = extractShortCityName(city, country).toLowerCase();
    return `city:${baseCity}|${normalizedCountry}`;
  }

  return `city:${city.toLowerCase()}`;
}

function compareMembersWithinCity(a: FriendMember, b: FriendMember, selfUid: string): number {
  const aIsSelf = a.uid === selfUid;
  const bIsSelf = b.uid === selfUid;
  if (aIsSelf !== bIsSelf) return aIsSelf ? -1 : 1;
  const nameCmp = a.displayName.localeCompare(b.displayName);
  if (nameCmp !== 0) return nameCmp;
  return a.uid.localeCompare(b.uid);
}

export function resolveGroupWeather(
  group: CityWeatherGroup,
  weatherByCell: Record<string, WeatherSnapshot>,
): WeatherSnapshot | undefined {
  if (!group.hasLocation) return undefined;
  if (group.cellKey && weatherByCell[group.cellKey]) {
    return weatherByCell[group.cellKey];
  }
  for (const member of group.members) {
    const snapshot = weatherByCell[cellKeyFor(member.lat, member.lon)];
    if (snapshot) return snapshot;
  }
  return undefined;
}

export function groupMembersByCity(
  members: FriendMember[],
  selfUid: string,
  weatherByCell: Record<string, WeatherSnapshot> = {},
): CityWeatherGroup[] {
  const locatedMap = new Map<string, FriendMember[]>();
  let selfUnset: FriendMember | null = null;
  const otherUnset: FriendMember[] = [];

  for (const member of members) {
    if (memberHasLocation(member)) {
      const key = cityGroupKeyForMember(member);
      const bucket = locatedMap.get(key);
      if (bucket) {
        bucket.push(member);
      } else {
        locatedMap.set(key, [member]);
      }
    } else if (member.uid === selfUid) {
      selfUnset = member;
    } else {
      otherUnset.push(member);
    }
  }

  const locatedGroups: CityWeatherGroup[] = [];

  for (const [groupKey, bucket] of locatedMap.entries()) {
    const sortedMembers = [...bucket].sort((a, b) => compareMembersWithinCity(a, b, selfUid));
    const latestFirst = [...bucket].sort((a, b) => {
      if (b.updatedAtMs !== a.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
      return compareMembersWithinCity(a, b, selfUid);
    });

    const representative =
      latestFirst.find((m) => Boolean(weatherByCell[cellKeyFor(m.lat, m.lon)])) ?? latestFirst[0];
    const latestUpdatedAtMs = latestFirst[0]?.updatedAtMs ?? 0;

    locatedGroups.push({
      id: groupKey,
      hasLocation: true,
      isSelfUnset: false,
      city: representative.city.trim(),
      shortCity: extractShortCityName(representative.city, representative.country),
      country: representative.country.trim(),
      cellKey: cellKeyFor(representative.lat, representative.lon),
      members: sortedMembers,
      includesSelf: sortedMembers.some((m) => m.uid === selfUid),
      latestUpdatedAtMs,
    });
  }

  // Disambiguate colliding short city names across distinct groups (e.g. Portland, OR vs Portland, ME)
  const shortNameCounts = new Map<string, number>();
  for (const group of locatedGroups) {
    const key = group.shortCity.toLowerCase();
    shortNameCounts.set(key, (shortNameCounts.get(key) ?? 0) + 1);
  }
  for (const group of locatedGroups) {
    if ((shortNameCounts.get(group.shortCity.toLowerCase()) ?? 0) > 1) {
      group.shortCity = group.city;
    }
  }

  const result: CityWeatherGroup[] = [...locatedGroups];

  if (selfUnset) {
    result.push({
      id: `unset-self:${selfUnset.uid}`,
      hasLocation: false,
      isSelfUnset: true,
      city: '',
      shortCity: '',
      country: '',
      cellKey: '',
      members: [selfUnset],
      includesSelf: true,
      latestUpdatedAtMs: selfUnset.updatedAtMs,
    });
  }

  if (otherUnset.length > 0) {
    const sortedUnset = [...otherUnset].sort((a, b) => compareMembersWithinCity(a, b, selfUid));
    const latestUpdatedAtMs = Math.max(...sortedUnset.map((m) => m.updatedAtMs));
    result.push({
      id: 'unset-others',
      hasLocation: false,
      isSelfUnset: false,
      city: '',
      shortCity: '',
      country: '',
      cellKey: '',
      members: sortedUnset,
      includesSelf: false,
      latestUpdatedAtMs,
    });
  }

  return result;
}

export function sortCityGroups(
  groups: CityWeatherGroup[],
  weatherByCell: Record<string, WeatherSnapshot>,
  sortMode: SortMode,
  now: Date,
): CityWeatherGroup[] {
  const list = [...groups];

  list.sort((a, b) => {
    if (a.hasLocation !== b.hasLocation) return a.hasLocation ? -1 : 1;

    if (!a.hasLocation && !b.hasLocation) {
      if (a.isSelfUnset !== b.isSelfUnset) return a.isSelfUnset ? -1 : 1;
      return b.latestUpdatedAtMs - a.latestUpdatedAtMs;
    }

    const wa = resolveGroupWeather(a, weatherByCell);
    const wb = resolveGroupWeather(b, weatherByCell);

    if (sortMode === 'warmest') {
      const ta = wa?.tempC ?? -999;
      const tb = wb?.tempC ?? -999;
      if (tb !== ta) return tb - ta;
    } else if (sortMode === 'coldest') {
      const ta = wa?.tempC ?? 999;
      const tb = wb?.tempC ?? 999;
      if (ta !== tb) return ta - tb;
    } else if (sortMode === 'localTime') {
      const ma = wa ? getLocalMinutesOfDay(wa.timezone, wa.utcOffsetSeconds, now) : 9999;
      const mb = wb ? getLocalMinutesOfDay(wb.timezone, wb.utcOffsetSeconds, now) : 9999;
      if (ma !== mb) return ma - mb;
    } else if (sortMode === 'updated') {
      if (b.latestUpdatedAtMs !== a.latestUpdatedAtMs) {
        return b.latestUpdatedAtMs - a.latestUpdatedAtMs;
      }
    }

    const shortCmp = a.shortCity.localeCompare(b.shortCity);
    if (shortCmp !== 0) return shortCmp;
    return a.city.localeCompare(b.city);
  });

  return list;
}

export function formatGroupPeopleSummary(members: FriendMember[], selfUid: string): string {
  if (members.length === 0) return '';

  const nonSelfFirstCounts = new Map<string, number>();
  for (const member of members) {
    if (member.uid === selfUid) continue;
    const first = member.displayName.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
    if (first) {
      nonSelfFirstCounts.set(first, (nonSelfFirstCounts.get(first) ?? 0) + 1);
    }
  }

  const names = members.map((member) => {
    if (member.uid === selfUid) return 'You';
    const parts = member.displayName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'Friend';
    const first = parts[0];
    if ((nonSelfFirstCounts.get(first.toLowerCase()) ?? 0) > 1 && parts.length > 1) {
      return `${first} ${parts[1][0].toUpperCase()}.`;
    }
    return first;
  });

  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} & ${names[2]}`;
  return `${names[0]}, ${names[1]} +${names.length - 2}`;
}
