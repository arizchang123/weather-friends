import { describe, expect, test } from 'bun:test';
import {
  formatInviteCodeDisplay,
  normalizeInviteCode,
  resolveConfirmedGroupId,
} from '../src/lib/groupStore';

describe('resolveConfirmedGroupId', () => {
  test('does not subscribe to a newly joined group while writeBatch is still pending', () => {
    expect(resolveConfirmedGroupId('', 'group-2', true)).toBe('');
  });

  test('subscribes once the server confirms the newly joined group', () => {
    expect(resolveConfirmedGroupId('', 'group-2', false)).toBe('group-2');
  });

  test('drops the previous group immediately when leaving so deletion cannot fail listeners', () => {
    expect(resolveConfirmedGroupId('group-1', '', true)).toBe('');
    expect(resolveConfirmedGroupId('', '', false)).toBe('');
  });

  test('drops the old group and waits before subscribing to the new group when switching', () => {
    const duringCommit = resolveConfirmedGroupId('group-1', 'group-2', true);
    expect(duringCommit).toBe('');
    const afterCommit = resolveConfirmedGroupId(duringCommit, 'group-2', false);
    expect(afterCommit).toBe('group-2');
  });

  test('keeps the active group subscribed during unrelated profile edits (temp unit, name, emoji)', () => {
    expect(resolveConfirmedGroupId('group-1', 'group-1', true)).toBe('group-1');
    expect(resolveConfirmedGroupId('group-1', 'group-1', false)).toBe('group-1');
  });

  test('does not bounce back if a delayed metadata snapshot arrives after batch.commit() confirms group', () => {
    expect(resolveConfirmedGroupId('group-2', 'group-2', true)).toBe('group-2');
  });
});

describe('invite code helpers', () => {
  test('normalizes and formats 6-character invite codes', () => {
    expect(normalizeInviteCode(' ab-c123 ')).toBe('ABC123');
    expect(formatInviteCodeDisplay('abc123')).toBe('ABC-123');
  });
});
