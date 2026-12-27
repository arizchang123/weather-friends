import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rootDir = resolve(import.meta.dir, '..');

describe('weather card collapse stability invariants', () => {
  test('friend card button is explicitly block-level to avoid inline-block baseline shifts inside slot wrappers', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');
    const cardRule = css.match(/\.friend-card\s*\{([\s\S]*?)\}/);

    expect(cardRule).not.toBeNull();
    expect(cardRule?.[1] ?? '').toMatch(/display:\s*block;/);
  });

  test('expandable card details use CSS grid-row transitions without AnimatePresence unmount jumps', () => {
    const css = readFileSync(resolve(rootDir, 'src/index.css'), 'utf8');
    const cardSource = readFileSync(resolve(rootDir, 'src/components/FriendCard.tsx'), 'utf8');

    const motionRule = css.match(/\.card-details-motion\s*\{([\s\S]*?)\}/);
    const expandedRule = css.match(/\.card-details-motion\[data-expanded='true'\]\s*\{([\s\S]*?)\}/);
    const clipRule = css.match(/\.card-details-clip\s*\{([\s\S]*?)\}/);

    expect(motionRule?.[1] ?? '').toMatch(/display:\s*grid;/);
    expect(motionRule?.[1] ?? '').toMatch(/grid-template-rows:\s*0fr;/);
    expect(expandedRule?.[1] ?? '').toMatch(/grid-template-rows:\s*1fr;/);
    expect(clipRule?.[1] ?? '').toMatch(/min-height:\s*0;/);
    expect(clipRule?.[1] ?? '').toMatch(/overflow:\s*hidden;/);

    expect(cardSource).not.toContain('AnimatePresence');
    expect(cardSource).not.toContain("height: 'auto'");
    expect(cardSource).toContain('card-details-clip');
  });

  test('cards grid does not wrap FriendCard inside a LayoutGroup that triggers extra layout passes on collapse', () => {
    const appSource = readFileSync(resolve(rootDir, 'src/App.tsx'), 'utf8');

    expect(appSource).not.toContain('<LayoutGroup id="weather-cards">');
    expect(appSource).toContain('layout="position"');
  });
});
