import type { FriendGroup, FriendMember } from '../types';

export const DEMO_SELF_UID = 'demo-self';

export const DEMO_GROUP: FriendGroup = {
  id: 'demo-group',
  name: 'Weekend Crew',
  inviteCode: 'SKY8R4',
  createdBy: DEMO_SELF_UID,
  createdAtMs: Date.now() - 1000 * 60 * 60 * 24 * 12,
};

export function createDemoMembers(nowMs = Date.now()): FriendMember[] {
  const min = 60 * 1000;
  const hr = 60 * min;

  return [
    {
      uid: DEMO_SELF_UID,
      displayName: 'You',
      avatarEmoji: '☀️',
      role: 'owner',
      inviteCode: DEMO_GROUP.inviteCode,
      city: 'San Francisco, CA',
      country: 'United States',
      lat: 37.8,
      lon: -122.4,
      locationSource: 'manual',
      joinedAtMs: nowMs - 10 * 24 * hr,
      updatedAtMs: nowMs - 14 * min,
    },
    {
      uid: 'demo-maya',
      displayName: 'Maya',
      avatarEmoji: '🍵',
      role: 'member',
      inviteCode: DEMO_GROUP.inviteCode,
      city: 'San Francisco, CA',
      country: 'United States',
      lat: 37.8,
      lon: -122.4,
      locationSource: 'gps',
      joinedAtMs: nowMs - 9 * 24 * hr,
      updatedAtMs: nowMs - 48 * min,
    },
    {
      uid: 'demo-kenji',
      displayName: 'Kenji',
      avatarEmoji: '🍜',
      role: 'member',
      inviteCode: DEMO_GROUP.inviteCode,
      city: 'Tokyo, JP',
      country: 'Japan',
      lat: 35.7,
      lon: 139.7,
      locationSource: 'gps',
      joinedAtMs: nowMs - 8 * 24 * hr,
      updatedAtMs: nowMs - 2 * hr,
    },
    {
      uid: 'demo-soren',
      displayName: 'Soren',
      avatarEmoji: '🚲',
      role: 'member',
      inviteCode: DEMO_GROUP.inviteCode,
      city: 'Copenhagen, DK',
      country: 'Denmark',
      lat: 55.7,
      lon: 12.6,
      locationSource: 'manual',
      joinedAtMs: nowMs - 7 * 24 * hr,
      updatedAtMs: nowMs - 3 * hr,
    },
    {
      uid: 'demo-elena',
      displayName: 'Elena',
      avatarEmoji: '🥐',
      role: 'member',
      inviteCode: DEMO_GROUP.inviteCode,
      city: 'New York, NY',
      country: 'United States',
      lat: 40.7,
      lon: -74.0,
      locationSource: 'gps',
      joinedAtMs: nowMs - 6 * 24 * hr,
      updatedAtMs: nowMs - 5 * hr,
    },
    {
      uid: 'demo-liam',
      displayName: 'Liam',
      avatarEmoji: '🌊',
      role: 'member',
      inviteCode: DEMO_GROUP.inviteCode,
      city: 'Sydney, AU',
      country: 'Australia',
      lat: -33.9,
      lon: 151.2,
      locationSource: 'manual',
      joinedAtMs: nowMs - 5 * 24 * hr,
      updatedAtMs: nowMs - 7 * hr,
    },
  ];
}
