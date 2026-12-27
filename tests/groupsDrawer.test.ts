import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GroupsDrawer, type GroupsDrawerInitialView } from '../src/components/GroupsDrawer';
import type { FriendGroup } from '../src/types';

const rootDir = resolve(import.meta.dir, '..');

const SAMPLE_GROUPS: FriendGroup[] = [
  {
    id: 'group-1',
    name: 'Weekend Crew',
    inviteCode: 'SKY8R4',
    createdBy: 'uid-1',
    createdAtMs: 1_700_000_000_000,
  },
];

function renderDrawer(overrides: {
  initialView: GroupsDrawerInitialView;
  groups?: FriendGroup[];
  pendingJoinCode?: string;
}): string {
  return renderToStaticMarkup(
    createElement(GroupsDrawer, {
      open: true,
      initialView: overrides.initialView,
      onClose: () => {},
      isPreviewMode: false,
      isSignedIn: true,
      groups: overrides.groups ?? SAMPLE_GROUPS,
      memberCountsByGroupId: { 'group-1': 3 },
      activeGroupId: overrides.groups?.length === 0 ? '' : 'group-1',
      pendingJoinCode: overrides.pendingJoinCode ?? '',
      onSelectGroup: () => {},
      onSignIn: async () => ({}),
      onCreateGroup: async () => {},
      onJoinGroup: async () => {},
    }),
  );
}

describe('GroupsDrawer scoped action views', () => {
  test('does not render a segmented Join/Create tab toggle in GroupsDrawer', () => {
    const source = readFileSync(resolve(rootDir, 'src/components/GroupsDrawer.tsx'), 'utf8');
    expect(source).not.toContain('role="tablist"');
    expect(source).not.toContain('sheet-tabs');
  });

  test('create view is scoped solely to creating a group', () => {
    const html = renderDrawer({ initialView: 'create' });

    expect(html).toContain('<h2 class="sheet-title">Create group</h2>');
    expect(html).toContain('id="group-name-input"');
    expect(html).toContain('id="btn-create-group-submit"');
    expect(html).toContain('Back to groups');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('Join with code');
    expect(html).not.toContain('id="invite-code-input"');
  });

  test('join view is scoped solely to joining with an invite code', () => {
    const html = renderDrawer({ initialView: 'join', pendingJoinCode: 'SUN4K2' });

    expect(html).toContain('<h2 class="sheet-title">Join with code</h2>');
    expect(html).toContain('id="invite-code-input"');
    expect(html).toContain('value="SUN4K2"');
    expect(html).toContain('id="btn-join-group-submit"');
    expect(html).toContain('Back to groups');
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('Create group');
    expect(html).not.toContain('id="group-name-input"');
  });

  test('list view presents existing groups plus Create group and Join with code actions', () => {
    const html = renderDrawer({ initialView: 'list' });

    expect(html).toContain('<h2 class="sheet-title">Groups</h2>');
    expect(html).toContain('Weekend Crew');
    expect(html).toContain('id="btn-drawer-create-group"');
    expect(html).toContain('id="btn-drawer-join-group"');
    expect(html).not.toContain('id="group-name-input"');
    expect(html).not.toContain('id="invite-code-input"');
  });

  test('zero-group direct create/join views stay scoped and omit back button', () => {
    const createHtml = renderDrawer({ initialView: 'create', groups: [] });
    expect(createHtml).toContain('<h2 class="sheet-title">Create group</h2>');
    expect(createHtml).toContain('id="group-name-input"');
    expect(createHtml).not.toContain('Join with code');
    expect(createHtml).not.toContain('sheet-back-btn');

    const joinHtml = renderDrawer({ initialView: 'join', groups: [] });
    expect(joinHtml).toContain('<h2 class="sheet-title">Join with code</h2>');
    expect(joinHtml).toContain('id="invite-code-input"');
    expect(joinHtml).not.toContain('Create group');
    expect(joinHtml).not.toContain('sheet-back-btn');

    const listHtml = renderDrawer({ initialView: 'list', groups: [] });
    expect(listHtml).toContain('<h2 class="sheet-title">Friend group</h2>');
    expect(listHtml).toContain('id="btn-drawer-create-group"');
    expect(listHtml).toContain('id="btn-drawer-join-group"');
  });
});
