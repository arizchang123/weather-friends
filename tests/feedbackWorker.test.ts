import { beforeAll, describe, expect, test } from 'bun:test';
import {
  buildFeedbackEmail,
  fetchGoogleJwks,
  handleFeedbackRequest,
  isAllowedOrigin,
  parseAndValidatePayload,
} from '../workers/feedback/src/index.js';
import {
  createInMemoryRateLimiterNamespace,
  USER_COOLDOWN_SECONDS,
} from '../workers/feedback/src/rateLimiterCore.js';

const PROJECT_ID = 'weather-friends-4c3e7';
const BASE_ENV = {
  ALLOWED_ORIGINS: 'https://weather.arizchang.com',
  ALLOW_LOCALHOST: 'false',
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
  nowSecOverride?: number,
): Promise<string> {
  const nowSec = nowSecOverride ?? Math.floor(Date.now() / 1000);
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
  test('allows production origin, blocks localhost when ALLOW_LOCALHOST is false, and allows localhost when true', () => {
    expect(isAllowedOrigin('https://weather.arizchang.com', BASE_ENV)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173', BASE_ENV)).toBe(false);
    expect(isAllowedOrigin('http://localhost:5173', { ...BASE_ENV, ALLOW_LOCALHOST: 'true' })).toBe(
      true,
    );
    expect(isAllowedOrigin('https://evil.example.com', BASE_ENV)).toBe(false);
    expect(isAllowedOrigin('https://weather.arizchang.com.evil.com', BASE_ENV)).toBe(false);
  });

  test('validates message length, normalizes category & context, and strips untrusted appUrl origins', () => {
    const parsed = parseAndValidatePayload(
      {
        message: '  Love the cards!\r\nMaybe add hourly rain?  ',
        category: 'IDEA',
        context: {
          tempUnit: 'F',
          standalonePwa: true,
          viewport: '390x844',
          appUrl: 'https://weather.arizchang.com/?join=SECRET',
        },
      },
      BASE_ENV,
    );
    expect(parsed.message).toBe('Love the cards!\nMaybe add hourly rain?');
    expect(parsed.category).toBe('idea');
    expect(parsed.context.standalonePwa).toBe(true);
    expect(parsed.context.appUrl).toBe('https://weather.arizchang.com/');

    const spoofed = parseAndValidatePayload(
      {
        message: 'Check this link',
        context: { appUrl: 'https://phishing.evil.example/login' },
      },
      BASE_ENV,
    );
    expect(spoofed.context.appUrl).toBe('');

    expect(() => parseAndValidatePayload({ message: '   ' }, BASE_ENV)).toThrow();
    expect(() => parseAndValidatePayload({ message: 'a'.repeat(2001) }, BASE_ENV)).toThrow();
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
        context: {
          tempUnit: 'C',
          standalonePwa: false,
          viewport: '1280x800',
          appUrl: 'https://weather.arizchang.com/',
        },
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

describe('feedback worker JWKS refresh cooldown', () => {
  test('throttles unknown-kid JWKS bypass refreshes within the 60s cooldown window', async () => {
    const jwksCache = createMemoryCache();
    let fetchCount = 0;
    const fetchImpl = async () => {
      fetchCount += 1;
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=1800',
        },
      });
    };

    const baseSec = 1_798_500_000;
    await fetchGoogleJwks(null, {
      bypassCache: false,
      cacheOverride: jwksCache,
      fetchImpl,
      nowSec: baseSec,
    });
    expect(fetchCount).toBe(1);

    // Repeated unknown-kid bypass attempts within 60s must NOT trigger upstream Google fetches.
    for (let offset = 1; offset <= 10; offset += 1) {
      await fetchGoogleJwks(null, {
        bypassCache: true,
        cacheOverride: jwksCache,
        fetchImpl,
        nowSec: baseSec + offset,
      });
    }
    expect(fetchCount).toBe(1);

    // After 60s, a legitimate key rotation triggers a fresh fetch.
    await fetchGoogleJwks(null, {
      bypassCache: true,
      cacheOverride: jwksCache,
      fetchImpl,
      nowSec: baseSec + 61,
    });
    expect(fetchCount).toBe(2);
  });
});

describe('feedback worker request handling & atomic rate limiting', () => {
  test('accepts valid Firebase ID token, attaches security headers, and blocks concurrent bursts', async () => {
    const sentMessages: unknown[] = [];
    const env = {
      ...BASE_ENV,
      FEEDBACK_RATE_LIMITER: createInMemoryRateLimiterNamespace(),
      EMAIL: {
        async send(message: unknown) {
          // Simulate slow network I/O to expose any TOCTOU race condition.
          await new Promise((resolve) => setTimeout(resolve, 25));
          sentMessages.push(message);
          return { messageId: '<msg-123@arizchang.com>' };
        },
      },
    };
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

    // Fire 5 concurrent requests simultaneously — exactly 1 must succeed, 4 must be rejected with 429.
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        handleFeedbackRequest(makeReq(), env, null, {
          getJwks: async () => [publicJwk],
          submittedAtIso: '2026-12-27T21:25:00.000Z',
        }),
      ),
    );

    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 429, 429, 429, 429]);
    expect(sentMessages).toHaveLength(1);

    const okResponse = responses.find((r) => r.status === 200)!;
    expect(okResponse.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://weather.arizchang.com',
    );
    expect(okResponse.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(okResponse.headers.get('X-Frame-Options')).toBe('DENY');
    expect(okResponse.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(okResponse.headers.get('Content-Security-Policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(await okResponse.json()).toEqual({ ok: true, messageId: '<msg-123@arizchang.com>' });
  });

  test('enforces per-user daily cap and global daily cap, and resets on the next UTC day', async () => {
    const rateLimiter = createInMemoryRateLimiterNamespace();
    let sent = 0;
    const env = {
      ...BASE_ENV,
      FEEDBACK_RATE_LIMITER: rateLimiter,
      EMAIL: {
        async send() {
          sent += 1;
          return { messageId: `<msg-${sent}>` };
        },
      },
    };

    const day1StartSec = Math.floor(Date.UTC(2026, 11, 28, 12, 0, 0) / 1000);
    const tokenUserA = await signTestJwt({ sub: 'user-a' }, {}, day1StartSec);
    const tokenUserB = await signTestJwt({ sub: 'user-b' }, {}, day1StartSec);

    const sendAt = (token: string, nowSec: number) =>
      handleFeedbackRequest(
        new Request('https://weather-feedback.arizchang.com/feedback', {
          method: 'POST',
          headers: {
            Origin: 'https://weather.arizchang.com',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ message: 'Daily test' }),
        }),
        env,
        null,
        {
          getJwks: async () => [publicJwk],
          nowSec,
          userDailyLimit: 2,
          globalDailyLimit: 3,
        },
      );

    // User A sends 2 messages spaced past the cooldown -> both succeed.
    expect((await sendAt(tokenUserA, day1StartSec)).status).toBe(200);
    expect((await sendAt(tokenUserA, day1StartSec + USER_COOLDOWN_SECONDS + 1)).status).toBe(200);

    // User A's 3rd message on the same UTC day hits the per-user daily limit.
    const userDailyBlocked = await sendAt(
      tokenUserA,
      day1StartSec + (USER_COOLDOWN_SECONDS + 1) * 2,
    );
    expect(userDailyBlocked.status).toBe(429);

    // User B sends 1 message -> hits global count 3/3.
    expect((await sendAt(tokenUserB, day1StartSec + 200)).status).toBe(200);

    // User B's 2nd message hits the global daily limit (3/3).
    const globalBlocked = await sendAt(tokenUserB, day1StartSec + 300);
    expect(globalBlocked.status).toBe(429);
    expect((await globalBlocked.json()).code).toBe('global_rate_limited');
    expect(sent).toBe(3);

    // Next UTC day resets both quotas.
    const day2Sec = Math.floor(Date.UTC(2026, 11, 29, 0, 5, 0) / 1000);
    const tokenUserADay2 = await signTestJwt({ sub: 'user-a' }, {}, day2Sec);
    expect((await sendAt(tokenUserADay2, day2Sec)).status).toBe(200);
    expect(sent).toBe(4);
  });

  test('refunds daily quota on email delivery failure while keeping cooldown active', async () => {
    const rateLimiter = createInMemoryRateLimiterNamespace();
    let shouldFail = true;
    const env = {
      ...BASE_ENV,
      FEEDBACK_RATE_LIMITER: rateLimiter,
      EMAIL: {
        async send() {
          if (shouldFail) {
            throw new Error('Temporary SMTP failure');
          }
          return { messageId: '<msg-recovered>' };
        },
      },
    };
    const baseSec = Math.floor(Date.UTC(2026, 11, 28, 15, 0, 0) / 1000);
    const token = await signTestJwt({ sub: 'user-refund' }, {}, baseSec);

    const sendAt = (nowSec: number) =>
      handleFeedbackRequest(
        new Request('https://weather-feedback.arizchang.com/feedback', {
          method: 'POST',
          headers: {
            Origin: 'https://weather.arizchang.com',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ message: 'Testing refund' }),
        }),
        env,
        null,
        { getJwks: async () => [publicJwk], nowSec, userDailyLimit: 1 },
      );

    // First attempt fails upstream -> returns 502 and refunds the daily slot.
    expect((await sendAt(baseSec)).status).toBe(502);

    // Immediate retry within cooldown is still blocked (prevents tight retry loops).
    shouldFail = false;
    expect((await sendAt(baseSec + 5)).status).toBe(429);

    // Retry after cooldown succeeds because the daily slot (limit=1) was refunded.
    expect((await sendAt(baseSec + USER_COOLDOWN_SECONDS + 1)).status).toBe(200);
  });

  test('rejects missing auth, oversized auth header, IP-limited requests, expired/wrong-aud/tampered tokens, and disallowed origin', async () => {
    const env = {
      ...BASE_ENV,
      FEEDBACK_RATE_LIMITER: createInMemoryRateLimiterNamespace(),
      EMAIL: {
        async send() {
          return { messageId: '<unused>' };
        },
      },
    };

    const ipLimitedRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '203.0.113.10',
        },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      {
        getJwks: async () => [publicJwk],
        ipRateLimiter: { async limit() { return { success: false }; } },
      },
    );
    expect(ipLimitedRes.status).toBe(429);

    const badOriginRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk] },
    );
    expect(badOriginRes.status).toBe(403);
    expect(badOriginRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const hugeAuthRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://weather.arizchang.com',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${'a'.repeat(9000)}`,
        },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk] },
    );
    expect(hugeAuthRes.status).toBe(401);

    const noAuthRes = await handleFeedbackRequest(
      new Request('https://weather-feedback.arizchang.com/feedback', {
        method: 'POST',
        headers: { Origin: 'https://weather.arizchang.com', 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'hi' }),
      }),
      env,
      null,
      { getJwks: async () => [publicJwk] },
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
      { getJwks: async () => [publicJwk] },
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
      { getJwks: async () => [publicJwk] },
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
      { getJwks: async () => [publicJwk] },
    );
    expect(tamperedRes.status).toBe(401);
  });

  test('rejects oversized body (>16KB) with 413', async () => {
    const token = await signTestJwt();
    const env = {
      ...BASE_ENV,
      FEEDBACK_RATE_LIMITER: createInMemoryRateLimiterNamespace(),
      EMAIL: {
        async send() {
          return { messageId: '<unused>' };
        },
      },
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
      { getJwks: async () => [publicJwk] },
    );
    expect(res.status).toBe(413);
  });
});
