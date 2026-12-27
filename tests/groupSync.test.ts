import { describe, expect, test } from 'bun:test';
import {
  formatInviteCodeDisplay,
  MAX_GROUPS_PER_USER,
  normalizeGroupIds,
  normalizeInviteCode,
  resolveActiveGroupId,
  resolveConfirmedGroupIds,
} from '../src/lib/groupStore';

describe('resolveConfirmedGroupIds', () => {
  test('does not subscribe to a newly joined group while writeBatch is still pending', () => {
    expect(resolveConfirmedGroupIds([], ['group-2'], true)).toEqual([]);
    expect(resolveConfirmedGroupIds(['group-1'], ['group-1', 'group-2'], true)).toEqual([
      'group-1',
    ]);
  });

  test('subscribes once the server confirms newly added groups', () => {
    expect(resolveConfirmedGroupIds([], ['group-2'], false)).toEqual(['group-2']);
    expect(resolveConfirmedGroupIds(['group-1'], ['group-1', 'group-2'], false)).toEqual([
      'group-1',
      'group-2',
    ]);
  });

  test('drops a left group immediately while keeping other active groups subscribed', () => {
    expect(resolveConfirmedGroupIds(['group-1', 'group-2'], ['group-2'], true)).toEqual([
      'group-2',
    ]);
    expect(resolveConfirmedGroupIds(['group-1'], [], true)).toEqual([]);
    expect(resolveConfirmedGroupIds([], [], false)).toEqual([]);
  });

  test('keeps all groups subscribed during unrelated profile edits (temp unit, name, emoji)', () => {
    expect(resolveConfirmedGroupIds(['group-1', 'group-2'], ['group-1', 'group-2'], true)).toEqual([
      'group-1',
      'group-2',
    ]);
    expect(
      resolveConfirmedGroupIds(['group-1', 'group-2'], ['group-1', 'group-2'], false),
    ).toEqual(['group-1', 'group-2']);
  });

  test('does not bounce back if a delayed metadata snapshot arrives after batch.commit() confirms group', () => {
    expect(resolveConfirmedGroupIds(['group-1', 'group-2'], ['group-1', 'group-2'], true)).toEqual([
      'group-1',
      'group-2',
    ]);
  });
});

describe('normalizeGroupIds', () => {
  test('folds legacy single groupId into groupIds without duplicates', () => {
    expect(normalizeGroupIds(undefined, 'legacy-1')).toEqual(['legacy-1']);
    expect(normalizeGroupIds(['group-1', 'group-2'], 'group-2')).toEqual(['group-1', 'group-2']);
    expect(normalizeGroupIds(['group-2'], 'group-1')).toEqual(['group-1', 'group-2']);
  });

  test('deduplicates, strips invalid entries, and enforces the 5-group cap', () => {
    expect(MAX_GROUPS_PER_USER).toBe(5);
    expect(
      normalizeGroupIds(['g1', 'g2', 'g2', '', '  ', 123, 'g3', 'g4', 'g5', 'g6']),
    ).toEqual(['g1', 'g2', 'g3', 'g4', 'g5']);
  });
});

describe('resolveActiveGroupId', () => {
  test('prefers valid locally selected group, then fallback groupId, then first confirmed group', () => {
    expect(resolveActiveGroupId(['g1', 'g2', 'g3'], 'g2', 'g1')).toBe('g2');
    expect(resolveActiveGroupId(['g1', 'g2'], 'stale-g9', 'g2')).toBe('g2');
    expect(resolveActiveGroupId(['g1', 'g2'], 'stale-g9', 'stale-g8')).toBe('g1');
    expect(resolveActiveGroupId([], 'g1', 'g1')).toBe('');
  });
});

describe('invite code helpers', () => {
  test('normalizes and formats 6-character invite codes', () => {
    expect(normalizeInviteCode(' ab-c123 ')).toBe('ABC123');
    expect(formatInviteCodeDisplay('abc123')).toBe('ABC-123');
  });
});
