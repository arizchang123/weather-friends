export type TempUnit = 'F' | 'C';

export type SortMode = 'warmest' | 'coldest' | 'localTime' | 'updated';

export type LocationSource = 'gps' | 'manual' | 'unset';

export type MemberRole = 'owner' | 'member';

export interface FriendMember {
  uid: string;
  displayName: string;
  avatarEmoji: string;
  photoURL?: string;
  role: MemberRole;
  inviteCode: string;
  city: string;
  country: string;
  lat: number;
  lon: number;
  locationSource: LocationSource;
  joinedAtMs: number;
  updatedAtMs: number;
}

export interface FriendGroup {
  id: string;
  name: string;
  inviteCode: string;
  createdBy: string;
  createdAtMs: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  avatarEmoji: string;
  photoURL?: string;
  groupId: string;
  tempUnit: TempUnit;
  updatedAtMs: number;
}

export interface WeatherSnapshot {
  cellKey: string;
  tempC: number;
  apparentTempC: number;
  highC: number;
  lowC: number;
  weatherCode: number;
  isDay: boolean;
  timezone: string;
  utcOffsetSeconds: number;
  sunriseIso: string;
  sunsetIso: string;
  fetchedAt: number;
}

export interface CitySuggestion {
  id: string;
  name: string;
  admin1?: string;
  country: string;
  countryCode: string;
  displayCity: string;
  lat: number;
  lon: number;
}

export interface CoarseLocation {
  city: string;
  country: string;
  lat: number;
  lon: number;
}

export type WeatherTheme =
  | 'clear-day'
  | 'clear-night'
  | 'partly-cloudy-day'
  | 'partly-cloudy-night'
  | 'overcast-day'
  | 'overcast-night'
  | 'rain-day'
  | 'rain-night'
  | 'snow-day'
  | 'snow-night'
  | 'storm';

export type WeatherIconKey =
  | 'sun'
  | 'moon'
  | 'cloud-sun'
  | 'cloud-moon'
  | 'cloud'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'snow'
  | 'storm';
