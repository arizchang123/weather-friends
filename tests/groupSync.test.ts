import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import {
  formatInviteCodeDisplay,
  MAX_GROUPS_PER_USER,
  normalizeGroupIds,
  normalizeInviteCode,
  removeGroupIdsFromList,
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

describe('removeGroupIdsFromList', () => {
  test('removes a single group while preserving an unaffected currentGroupId', () => {
    expect(removeGroupIdsFromList(['g1', 'g2', 'g3'], ['g2'], 'g3')).toEqual({
      remainingGroupIds: ['g1', 'g3'],
      nextGroupId: 'g3',
    });
  });

  test('advances nextGroupId when the active group is deleted or left', () => {
    expect(removeGroupIdsFromList(['g1', 'g2', 'g3'], ['g1'], 'g1')).toEqual({
      remainingGroupIds: ['g2', 'g3'],
      nextGroupId: 'g2',
    });
  });

  test('prunes multiple deleted groups at once and returns empty fallback when none remain', () => {
    expect(removeGroupIdsFromList(['g1', 'g2', 'g3'], ['g1', 'g3'], 'g1')).toEqual({
      remainingGroupIds: ['g2'],
      nextGroupId: 'g2',
    });
    expect(removeGroupIdsFromList(['g1', 'g2'], ['g1', 'g2'], 'g2')).toEqual({
      remainingGroupIds: [],
      nextGroupId: '',
    });
  });

  test('handles legacy single groupId cleanly when removing it', () => {
    expect(removeGroupIdsFromList([], ['legacy-1'], 'legacy-1')).toEqual({
      remainingGroupIds: [],
      nextGroupId: '',
    });
  });
});

describe('invite code helpers', () => {
  test('normalizes and formats 6-character invite codes', () => {
    expect(normalizeInviteCode(' ab-c123 ')).toBe('ABC123');
    expect(formatInviteCodeDisplay('abc123')).toBe('ABC-123');
  });
});

describe('delete group Firestore rules invariants', () => {
  const rulesSource = readFileSync(resolve(import.meta.dir, '../firestore.rules'), 'utf8');

  test('keeps client hard-delete disabled on /groups/{groupId} and enforces atomic soft-delete tombstones', () => {
    expect(rulesSource).toContain('allow delete: if false;');
    expect(rulesSource).toContain("&& !('deletedAt' in resource.data)");
    expect(rulesSource).toContain('&& request.resource.data.deletedAt == request.time');
    expect(rulesSource).toContain(
      '&& (!existsAfter(/databases/$(database)/documents/invites/$(resource.data.inviteCode))',
    );
    expect(rulesSource).toContain(
      '|| getAfter(/databases/$(database)/documents/invites/$(resource.data.inviteCode)).data.groupId != groupId)',
    );
    expect(rulesSource).toContain(
      '&& !existsAfter(/databases/$(database)/documents/groups/$(groupId)/members/$(request.auth.uid))',
    );
    expect(rulesSource).toContain('&& !userTracksGroupAfter(request.auth.uid, groupId)');
    expect(rulesSource).toContain(
      'allow delete: if (isOwner(memberUid) && !userTracksGroupAfter(memberUid, groupId))',
    );
    expect(rulesSource).toContain(
      '|| (canOwnerDeleteMember(groupId) && request.auth.uid != memberUid);',
    );
  });
});
