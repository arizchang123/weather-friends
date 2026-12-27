import { describe, expect, test } from 'bun:test';
import type { FriendMember, WeatherSnapshot } from '../src/types';
import {
  formatGroupPeopleSummary,
  groupMembersByCity,
  resolveGroupWeather,
  sortCityGroups,
} from '../src/lib/cityCards';

function makeMember(overrides: Partial<FriendMember> & { uid: string; displayName: string }): FriendMember {
  return {
    avatarEmoji: '☀️',
    role: 'member',
    inviteCode: 'SKY8R4',
    city: 'San Francisco, CA',
    country: 'United States',
    lat: 37.8,
    lon: -122.4,
    locationSource: 'gps',
    joinedAtMs: 1_000,
    updatedAtMs: 2_000,
    ...overrides,
  };
}

function makeWeather(overrides: Partial<WeatherSnapshot> & { cellKey: string }): WeatherSnapshot {
  return {
    tempC: 16,
    apparentTempC: 15,
    highC: 19,
    lowC: 11,
    weatherCode: 2,
    isDay: true,
    timezone: 'America/Los_Angeles',
    utcOffsetSeconds: -28800,
    sunriseIso: '2026-12-26T07:24',
    sunsetIso: '2026-12-26T16:57',
    fetchedAt: 10_000,
    ...overrides,
  };
}

describe('groupMembersByCity', () => {
  test('merges friends in the same city even across adjacent 0.1 degree cells and puts self first', () => {
    const members = [
      makeMember({ uid: 'cassie', displayName: 'Cassie', lat: 37.7, lon: -122.4, updatedAtMs: 5_000 }),
      makeMember({ uid: 'self', displayName: 'Ariz Chang', lat: 37.8, lon: -122.4, updatedAtMs: 4_000 }),
      makeMember({
        uid: 'kenji',
        displayName: 'Kenji',
        city: 'Tokyo, JP',
        country: 'Japan',
        lat: 35.7,
        lon: 139.7,
        updatedAtMs: 3_000,
      }),
    ];

    const groups = groupMembersByCity(members, 'self');
    expect(groups).toHaveLength(2);

    const sf = groups.find((g) => g.shortCity === 'San Francisco');
    expect(sf).toBeDefined();
    expect(sf?.members.map((m) => m.uid)).toEqual(['self', 'cassie']);
    expect(sf?.includesSelf).toBe(true);
    expect(sf?.latestUpdatedAtMs).toBe(5_000);
    expect(sf?.cellKey).toBe('37.7,-122.4');
  });

  test('merges non-US GPS and manual city formats for the same city and country', () => {
    const members = [
      makeMember({
        uid: 'liam',
        displayName: 'Liam',
        city: 'Sydney, AU',
        country: 'Australia',
        lat: -33.9,
        lon: 151.2,
      }),
      makeMember({
        uid: 'zoe',
        displayName: 'Zoe',
        city: 'Sydney, New South Wales',
        country: 'Australia',
        lat: -33.9,
        lon: 151.2,
      }),
    ];

    const groups = groupMembersByCity(members, 'self');
    expect(groups).toHaveLength(1);
    expect(groups[0].shortCity).toBe('Sydney');
    expect(groups[0].members.map((m) => m.uid)).toEqual(['liam', 'zoe']);
  });

  test('keeps same-name cities in different states separate and disambiguates titles', () => {
    const members = [
      makeMember({
        uid: 'a',
        displayName: 'Alice',
        city: 'Portland, OR',
        country: 'United States',
        lat: 45.5,
        lon: -122.7,
      }),
      makeMember({
        uid: 'b',
        displayName: 'Bob',
        city: 'Portland, ME',
        country: 'United States',
        lat: 43.7,
        lon: -70.3,
      }),
    ];

    const groups = groupMembersByCity(members, 'self');
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.shortCity).sort()).toEqual(['Portland, ME', 'Portland, OR']);
  });

  test('keeps self unset actionable separately and collapses other unset friends together', () => {
    const members = [
      makeMember({ uid: 'self', displayName: 'Ariz', city: '', locationSource: 'unset' }),
      makeMember({ uid: 'maya', displayName: 'Maya', city: '', locationSource: 'unset' }),
      makeMember({ uid: 'liam', displayName: 'Liam', city: '', locationSource: 'unset' }),
      makeMember({ uid: 'kenji', displayName: 'Kenji', city: 'Tokyo, JP', country: 'Japan', lat: 35.7, lon: 139.7 }),
    ];

    const groups = groupMembersByCity(members, 'self');
    const sorted = sortCityGroups(groups, {}, 'warmest', new Date('2026-12-26T20:00:00Z'));

    expect(sorted).toHaveLength(3);
    expect(sorted[0].shortCity).toBe('Tokyo');
    expect(sorted[1].isSelfUnset).toBe(true);
    expect(sorted[1].members.map((m) => m.uid)).toEqual(['self']);
    expect(sorted[2].hasLocation).toBe(false);
    expect(sorted[2].isSelfUnset).toBe(false);
    expect(sorted[2].members.map((m) => m.uid)).toEqual(['liam', 'maya']);
  });

  test('falls back to any member weather snapshot inside a shared city', () => {
    const members = [
      makeMember({ uid: 'a', displayName: 'Alice', lat: 37.7, lon: -122.4, updatedAtMs: 9_000 }),
      makeMember({ uid: 'b', displayName: 'Bob', lat: 37.8, lon: -122.4, updatedAtMs: 4_000 }),
    ];
    const weatherByCell = {
      '37.8,-122.4': makeWeather({ cellKey: '37.8,-122.4', tempC: 18 }),
    };

    const [group] = groupMembersByCity(members, 'self');
    expect(resolveGroupWeather(group, weatherByCell)?.tempC).toBe(18);
  });
});

describe('sortCityGroups', () => {
  test('sorts grouped cities by warmest, coldest, and most recently updated member', () => {
    const members = [
      makeMember({ uid: 'a', displayName: 'Ariz', city: 'San Francisco, CA', lat: 37.8, lon: -122.4, updatedAtMs: 1_000 }),
      makeMember({ uid: 'b', displayName: 'Cassie', city: 'San Francisco, CA', lat: 37.8, lon: -122.4, updatedAtMs: 9_000 }),
      makeMember({ uid: 'c', displayName: 'Liam', city: 'Sydney, AU', country: 'Australia', lat: -33.9, lon: 151.2, updatedAtMs: 5_000 }),
      makeMember({ uid: 'd', displayName: 'Elena', city: 'New York, NY', lat: 40.7, lon: -74.0, updatedAtMs: 7_000 }),
    ];
    const weatherByCell = {
      '37.8,-122.4': makeWeather({ cellKey: '37.8,-122.4', tempC: 16 }),
      '-33.9,151.2': makeWeather({ cellKey: '-33.9,151.2', tempC: 26 }),
      '40.7,-74.0': makeWeather({ cellKey: '40.7,-74.0', tempC: 4 }),
    };

    const groups = groupMembersByCity(members, 'a', weatherByCell);
    const now = new Date('2026-12-26T20:00:00Z');

    expect(sortCityGroups(groups, weatherByCell, 'warmest', now).map((g) => g.shortCity)).toEqual([
      'Sydney',
      'San Francisco',
      'New York',
    ]);
    expect(sortCityGroups(groups, weatherByCell, 'coldest', now).map((g) => g.shortCity)).toEqual([
      'New York',
      'San Francisco',
      'Sydney',
    ]);
    expect(sortCityGroups(groups, weatherByCell, 'updated', now).map((g) => g.shortCity)).toEqual([
      'San Francisco',
      'New York',
      'Sydney',
    ]);
  });
});

describe('formatGroupPeopleSummary', () => {
  test('formats 1, 2, 3, and 4+ friends cleanly and disambiguates duplicate first names', () => {
    const self = makeMember({ uid: 'self', displayName: 'Ariz Chang' });
    const cassie = makeMember({ uid: 'cassie', displayName: 'Cassandra Quach' });
    const soren = makeMember({ uid: 'soren', displayName: 'Soren Lind' });
    const devon = makeMember({ uid: 'devon', displayName: 'Devon Park' });

    expect(formatGroupPeopleSummary([self], 'self')).toBe('You');
    expect(formatGroupPeopleSummary([self, cassie], 'self')).toBe('You & Cassandra');
    expect(formatGroupPeopleSummary([self, cassie, soren], 'self')).toBe('You, Cassandra & Soren');
    expect(formatGroupPeopleSummary([self, cassie, soren, devon], 'self')).toBe(
      'You, Cassandra +2',
    );

    const alexC = makeMember({ uid: 'ac', displayName: 'Alex Chen' });
    const alexK = makeMember({ uid: 'ak', displayName: 'Alex Kim' });
    expect(formatGroupPeopleSummary([alexC, alexK], 'self')).toBe('Alex C. & Alex K.');
  });
});
