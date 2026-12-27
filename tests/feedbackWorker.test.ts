import { beforeAll, describe, expect, test } from 'bun:test';
import {
  buildFeedbackEmail,
  handleFeedbackRequest,
  isAllowedOrigin,
  parseAndValidatePayload,
} from '../workers/feedback/src/index.js';

const PROJECT_ID = 'weather-friends-4c3e7';
const BASE_ENV = {
  ALLOWED_ORIGINS: 'https://weather.arizchang.com',
  ALLOW_LOCALHOST: 'true',
  FIREBASE_PROJECT_ID: PROJECT_ID,
  FROM_EMAIL: 'weather-friends@arizchang.com',
  FROM_NAME: 'Weather Friends',
  TO_EMAIL: 'ariz.chang@gmail.com',
};

function encodeBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

let privateKey: CryptoKey;
let publicJwk: JsonWebKey & { kid: string; alg: string; use: string };

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  privateKey = pair.privateKey;
  const exported = await crypto.subtle.exportKey('jwk', pair.publicKey);
  publicJwk = {
    ...exported,
    kid: 'test-key-1',
    alg: 'RS256',
    use: 'sig',
  };
});

async function signTestJwt(
  payloadOverrides: Record<string, unknown> = {},
  headerOverrides: Record<string, unknown> = {},
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: 'test-key-1',
    ...headerOverrides,
  };
  const payload = {
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    aud: PROJECT_ID,
    sub: 'user-abc-123',
    iat: nowSec - 30,
    auth_time: nowSec - 60,
    exp: nowSec + 3600,
    email: 'friend@example.com',
    email_verified: true,
    name: 'Alex Chen',
    ...payloadOverrides,
  };
  const signingInput = `${encodeBase64Url(JSON.stringify(header))}.${encodeBase64Url(JSON.stringify(payload))}`;
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${encodeBase64Url(new Uint8Array(sig))}`;
}

function createMemoryCache() {
  const store = new Map<string, Response>();
  return {
    async match(req: Request) {
      return store.get(req.url)?.clone() ?? undefined;
    },
    async put(req: Request, res: Response) {
      store.set(req.url, res.clone());
    },
  };
}

describe('feedback worker origin & payload validation', () => {
  test('allows production origin and localhost, blocks unknown origins', () => {
    expect(isAllowedOrigin('https://weather.arizchang.com', BASE_ENV)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', BASE_ENV)).toBe(true);
    expect(isAllowedOrigin('https://evil.example.com', BASE_ENV)).toBe(false);
    expect(isAllowedOrigin('https://weather.arizchang.com.evil.com', BASE_ENV)).toBe(false);
  });

  test('validates message length and normalizes category & context', () => {
    const parsed = parseAndValidatePayload({
      message: '  Love the cards!\r\nMaybe add hourly rain?  ',
      category: 'IDEA',
      context: {
        tempUnit: 'F',
        standalonePwa: true,
        viewport: '390x844',
        appUrl: 'https://weather.arizchang.com/',
      },
    });
    expect(parsed.message).toBe('Love the cards!\nMaybe add hourly rain?');
    expect(parsed.category).toBe('idea');
    expect(parsed.context.standalonePwa).toBe(true);

    expect(() => parseAndValidatePayload({ message: '   ' })).toThrow();
    expect(() => parseAndValidatePayload({ message: 'a'.repeat(2001) })).toThrow();
  });

  test('escapes HTML and strips header injection characters in email output', () => {
    const email = buildFeedbackEmail({
      claims: {
        uid: 'uid-123',
        email: 'friend@example.com',
        emailVerified: true,
        name: 'Alex\r\nBcc: evil@example.com',
      },
      payload: {
        message: '<script>alert("xss")</script> & hello',
        category: 'bug',
        context: { tempUnit: 'C', standalonePwa: false, viewport: '1280x800', appUrl: 'https://weather.arizchang.com/' },
      },
      userAgent: 'TestBrowser/1.0',
      env: BASE_ENV,
      submittedAtIso: '2026-12-27T21:20:00.000Z',
    });

    expect(email.subject).toBe('[Weather Friends · Bug] Feedback from Alex Bcc: evil@example.com');
    expect(email.subject).not.toContain('\r');
    expect(email.subject).not.toContain('\n');
    expect(email.to).toBe('ariz.chang@gmail.com');
    expect(email.from).toEqual({ email: 'weather-friends@arizchang.com', name: 'Weather Friends' });
    expect(email.replyTo).toEqual({
      email: 'friend@example.com',
      name: 'Alex Bcc: evil@example.com',
    });
    expect(email.html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; hello');
    expect(email.html).not.toContain('<script>');
  });
});

describe('feedback worker request handling', () => {
  test('accepts valid Firebase ID token, sends email via binding, and enforces rate limit', async () => {
    const sentMessages: unknown[] = [];
    const env = {
      ...BASE_ENV,
      EMAIL: {
        async send(message: unknown) {
          sentMessages.push(message);
          return { messageId: '<msg-123@arizchang.com>' };
        },
      },
    };
    const cache = createMemoryCache();
    const token = await signTestJwt();

    const makeReq = () =>
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'Mozilla/5.0 iPhone',
        },
        body: JSON.stringify({
          message: 'Would love a rain alert toggle!',
          category: 'idea',
          context: { tempUnit: 'F', standalonePwa: true, viewport: '390x844' },
        }),
      });

    const res1 = await handleFeedbackRequest(makeReq(), env, null, {
      getJwks: async () => [publicJwk],
      cache,
      submittedAtIso: '2026-12-27T21:25:00.000Z',
    });

    expect(res1.status).toBe(200);
    expect(res1.headers.get('Access-Control-Allow-Origin')).toBe('https://weather.arizchang.com');
    expect(await res1.json()).toEqual({ ok: true, messageId: '<msg-123@arizchang.com>' });
    expect(sentMessages).toHaveLength(1);

    // Second immediate submission from same user should be rate-limited
    const res2 = await handleFeedbackRequest(makeReq(), env, null, {
      getJwks: async () => [publicJwk],
      cache,
    });
    expect(res2.status).toBe(429);
    expect(sentMessages).toHaveLength(1);
  });

  test('rejects missing auth, expired token, wrong audience, tampered signature, and disallowed origin', async () => {
    const env = {
      ...BASE_ENV,
      EMAIL: { async send() { return { messageId: '<unused>' }; } },
    };

    const badOriginRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk], cache: createMemoryCache() },
    );
    expect(badOriginRes.status).toBe(403);

    const noAuthRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: { Origin: 'https://weather.arizchang.com', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk], cache: createMemoryCache() },
    );
    expect(noAuthRes.status).toBe(401);

    const expiredToken = await signTestJwt({ exp: Math.floor(Date.now() / 1000) - 10 });
    const expiredRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${expiredToken}`,
        },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk], cache: createMemoryCache() },
    );
    expect(expiredRes.status).toBe(401);

    const wrongAudToken = await signTestJwt({ aud: 'some-other-project' });
    const wrongAudRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${wrongAudToken}`,
        },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk], cache: createMemoryCache() },
    );
    expect(wrongAudRes.status).toBe(401);

    const validToken = await signTestJwt();
    const tamperedToken = `${validToken.slice(0, -4)}AAAA`;
    const tamperedRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tamperedToken}`,
        },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk], cache: createMemoryCache() },
    );
    expect(tamperedRes.status).toBe(401);
  });

  test('rejects oversized body (>16KB) with 413', async () => {
    const token = await signTestJwt();
    const env = {
      ...BASE_ENV,
      EMAIL: { async send() { return { messageId: '<unused>' }; } },
    };
    const res = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message: 'x'.repeat(20_000) }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk], cache: createMemoryCache() },
    );
    expect(res.status).toBe(413);
  });
});
