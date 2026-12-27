import type { FeedbackCategory, TempUnit } from '../types';
import { auth } from './firebase';

export const MAX_FEEDBACK_LENGTH = 2000;
export const DEFAULT_FEEDBACK_ENDPOINT = 'https://weather-feedback.arizchang.com/feedback';
const PRODUCTION_FIREBASE_PROJECT_ID = 'weather-friends-4c3e7';
const REQUEST_TIMEOUT_MS = 15_000;

export function resolveFeedbackEndpoint(
  configuredEndpoint?: string,
  firebaseProjectId?: string,
): string {
  const explicit = configuredEndpoint?.trim() || '';
  if (explicit) return explicit;
  if ((firebaseProjectId?.trim() || '') === PRODUCTION_FIREBASE_PROJECT_ID) {
    return DEFAULT_FEEDBACK_ENDPOINT;
  }
  return '';
}

export const feedbackEndpoint = resolveFeedbackEndpoint(
  import.meta.env.VITE_FEEDBACK_ENDPOINT as string | undefined,
  import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
);

export const isFeedbackConfigured = Boolean(feedbackEndpoint);

export interface FeedbackContext {
  tempUnit: TempUnit;
  standalonePwa: boolean;
  viewport: string;
  appUrl: string;
}

export function collectFeedbackContext(tempUnit: TempUnit): FeedbackContext {
  if (typeof window === 'undefined') {
    return {
      tempUnit,
      standalonePwa: false,
      viewport: '',
      appUrl: '',
    };
  }

  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone,
  );

  return {
    tempUnit,
    standalonePwa: standaloneMedia || iosStandalone,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    // Deliberately exclude query params & hash so invite codes are never sent.
    appUrl: `${window.location.origin}${window.location.pathname}`,
  };
}

export interface SubmitFeedbackInput {
  message: string;
  category: FeedbackCategory;
  tempUnit: TempUnit;
}

interface FeedbackApiResponse {
  ok?: boolean;
  error?: string;
  code?: string;
  messageId?: string | null;
}

async function postFeedbackRequest(
  endpoint: string,
  idToken: string,
  body: {
    message: string;
    category: FeedbackCategory;
    context: FeedbackContext;
  },
): Promise<{ status: number; data: FeedbackApiResponse | null }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    let data: FeedbackApiResponse | null = null;
    try {
      data = (await response.json()) as FeedbackApiResponse;
    } catch {
      data = null;
    }

    return { status: response.status, data };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Sending timed out. Please try again.');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('You appear to be offline. Try sending again once reconnected.');
    }
    throw new Error('Could not reach the feedback service. Please try again.');
  } finally {
    window.clearTimeout(timer);
  }
}

export async function submitFeedback(input: SubmitFeedbackInput): Promise<void> {
  const trimmed = input.message.trim();
  if (!trimmed) {
    throw new Error('Please write a quick note before sending.');
  }
  if (trimmed.length > MAX_FEEDBACK_LENGTH) {
    throw new Error(`Feedback must be ${MAX_FEEDBACK_LENGTH} characters or fewer.`);
  }
  if (!feedbackEndpoint) {
    throw new Error('Feedback delivery is not configured.');
  }

  const currentUser = auth?.currentUser;
  if (!currentUser) {
    throw new Error('Sign in with Google to send feedback.');
  }

  const payload = {
    message: trimmed,
    category: input.category,
    context: collectFeedbackContext(input.tempUnit),
  };

  let idToken = await currentUser.getIdToken();
  let result = await postFeedbackRequest(feedbackEndpoint, idToken, payload);

  // Retry once with a force-refreshed token if the cached token just expired.
  if (result.status === 401 && result.data?.code === 'token_expired') {
    idToken = await currentUser.getIdToken(true);
    result = await postFeedbackRequest(feedbackEndpoint, idToken, payload);
  }

  if (result.status < 200 || result.status >= 300 || !result.data?.ok) {
    throw new Error(
      result.data?.error || 'Could not send feedback right now. Please try again shortly.',
    );
  }
}
