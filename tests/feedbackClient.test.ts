import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_FEEDBACK_ENDPOINT,
  resolveFeedbackEndpoint,
} from '../src/lib/feedback';

describe('resolveFeedbackEndpoint', () => {
  test('prefers an explicit VITE_FEEDBACK_ENDPOINT when provided', () => {
    expect(
      resolveFeedbackEndpoint('  https://custom.example.com/feedback  ', 'other-project'),
    ).toBe('https://custom.example.com/feedback');
  });

  test('defaults to the production Worker endpoint for the Weather Friends Firebase project', () => {
    expect(resolveFeedbackEndpoint(undefined, 'weather-friends-4c3e7')).toBe(
      DEFAULT_FEEDBACK_ENDPOINT,
    );
    expect(resolveFeedbackEndpoint('', 'weather-friends-4c3e7')).toBe(DEFAULT_FEEDBACK_ENDPOINT);
  });

  test('returns empty string for unconfigured or unrelated Firebase projects', () => {
    expect(resolveFeedbackEndpoint(undefined, undefined)).toBe('');
    expect(resolveFeedbackEndpoint('', 'some-fork-project')).toBe('');
  });
});
