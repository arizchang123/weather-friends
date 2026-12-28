import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'bun:test';
import {
  formatInviteCodeDisplay,
  generateInviteCode,
  MAX_GROUPS_PER_USER,
  normalizeGroupIds,
  normalizeInviteCode,
  removeGroupIdsFromList,
  resolveActiveGroupId,
  resolveConfirmedGroupIds,
  sanitizePhotoUrl,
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
  test('normalizes and formats 6-character and 8-character invite codes', () => {
    expect(normalizeInviteCode(' ab-c123 ')).toBe('ABC123');
    expect(formatInviteCodeDisplay('abc123')).toBe('ABC-123');
    expect(formatInviteCodeDisplay('sky8-r4m2')).toBe('SKY8-R4M2');
  });

  test('generates 8-character unbiased invite codes from unambiguous alphabet by default', () => {
    const code = generateInviteCode();
    expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/);
    expect(generateInviteCode(6)).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  });
});

describe('sanitizePhotoUrl', () => {
  test('allows Google avatar URLs on lh*.googleusercontent.com', () => {
    expect(sanitizePhotoUrl('https://lh3.googleusercontent.com/a/ACg8ocL_test-123=s96-c')).toBe(
      'https://lh3.googleusercontent.com/a/ACg8ocL_test-123=s96-c',
    );
    expect(sanitizePhotoUrl('  https://lh6.googleusercontent.com/a-/ALV-Uj123=s96-c  ')).toBe(
      'https://lh6.googleusercontent.com/a-/ALV-Uj123=s96-c',
    );
  });

  test('rejects arbitrary third-party domains, spoofed hosts, non-HTTPS, and userinfo URLs', () => {
    expect(sanitizePhotoUrl('https://tracker.evil.example/pixel.png')).toBe('');
    expect(sanitizePhotoUrl('https://lh3.googleusercontent.com.evil.example/a/test')).toBe('');
    expect(sanitizePhotoUrl('https://lh3.googleusercontent.com@evil.example/a/test')).toBe('');
    expect(sanitizePhotoUrl('http://lh3.googleusercontent.com/a/test')).toBe('');
    expect(sanitizePhotoUrl('https://lh3.googleusercontent.com:8443/a/test')).toBe('');
    expect(sanitizePhotoUrl('https://lh3.googleusercontent.com/')).toBe('');
    expect(sanitizePhotoUrl('javascript:alert(1)')).toBe('');
    expect(sanitizePhotoUrl('')).toBe('');
  });
});

describe('hardened Firestore rules invariants', () => {
  const rulesSource = readFileSync(resolve(import.meta.dir, '../firestore.rules'), 'utf8');

  test('restricts photoURL to trusted Google avatar hosts only', () => {
    expect(rulesSource).toContain(
      "data.photoURL.matches('^https://lh[0-9]+[.]googleusercontent[.]com/[A-Za-z0-9_.~/%+:=?-]+$')",
    );
    expect(rulesSource).not.toContain("data.photoURL.matches('^https://.*')");
  });

  test('locks /invites/{code} and /groups/{groupId} against client hard-delete and enforces atomic tombstones', () => {
    expect(rulesSource.match(/allow delete: if false;/g)?.length).toBe(2);
    expect(rulesSource).toContain("&& !('deletedAt' in resource.data)");
    expect(rulesSource).toContain('&& request.resource.data.deletedAt == request.time');
    expect(rulesSource).toContain(
      "|| 'deletedAt' in getAfter(/databases/$(database)/documents/invites/$(resource.data.inviteCode)).data)",
    );
    expect(rulesSource).toContain(
      "&& !('deletedAt' in getAfter(/databases/$(database)/documents/invites/$(request.resource.data.inviteCode)).data)",
    );
    expect(rulesSource).toContain(
      '&& !existsAfter(/databases/$(database)/documents/groups/$(groupId)/members/$(request.auth.uid))',
    );
    expect(rulesSource).toContain('&& !userTracksGroupAfter(request.auth.uid, groupId)');
    expect(rulesSource).toContain('&& canSelfDeleteMember(groupId))');
    expect(rulesSource).toContain(
      '|| (canOwnerDeleteMember(groupId) && request.auth.uid != memberUid);',
    );
  });
});
