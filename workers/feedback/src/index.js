import {
  BUCKET_RETENTION_MS,
  GLOBAL_DAILY_LIMIT,
  USER_COOLDOWN_SECONDS,
  USER_DAILY_LIMIT,
  utcDayKey,
} from './rateLimiterCore.js';

const GOOGLE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_AUTH_HEADER_BYTES = 8 * 1024;
const MAX_MESSAGE_LENGTH = 2000;
const CLOCK_SKEW_SECONDS = 300;
const JWKS_MIN_REFRESH_SECONDS = 60;
const JWKS_MIN_TTL_SECONDS = 300;
const JWKS_MAX_TTL_SECONDS = 3600;
const VALID_CATEGORIES = new Set(['general', 'bug', 'idea']);
const EMAIL_PATTERN = /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]+$/;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};

export class HttpError extends Error {
  constructor(status, message, code = 'bad_request', retryAfterSeconds = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function isAllowedOrigin(origin, env) {
  if (!origin) return false;

  const configured = String(env.ALLOWED_ORIGINS || 'https://weather.arizchang.com')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (configured.includes(origin)) {
    return true;
  }

  if (String(env.ALLOW_LOCALHOST || '').toLowerCase() === 'true') {
    try {
      const parsed = new URL(origin);
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }

  return false;
}

function buildCorsHeaders(origin, allowed) {
  const headers = {
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  };
  if (origin && allowed) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(body, status, corsHeaders, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

function decodeBase64UrlToBytes(input) {
  if (typeof input !== 'string' || !/^[A-Za-z0-9_-]+$/.test(input)) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_token');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson(segment) {
  try {
    const text = new TextDecoder().decode(decodeBase64UrlToBytes(segment));
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Not an object');
    }
    return parsed;
  } catch {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_token');
  }
}

function parseMaxAgeSeconds(cacheControlHeader) {
  if (typeof cacheControlHeader !== 'string') return JWKS_MAX_TTL_SECONDS;
  const match = cacheControlHeader.match(/(?:^|,)\s*max-age=(\d+)/i);
  if (!match) return JWKS_MAX_TTL_SECONDS;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) return JWKS_MAX_TTL_SECONDS;
  return Math.max(JWKS_MIN_TTL_SECONDS, Math.min(JWKS_MAX_TTL_SECONDS, parsed));
}

function resolveCache(cacheOverride) {
  return cacheOverride !== undefined
    ? cacheOverride
    : typeof caches !== 'undefined'
      ? caches.default
      : null;
}

export async function fetchGoogleJwks(
  ctx,
  {
    bypassCache = false,
    cacheOverride = undefined,
    fetchImpl = fetch,
    nowSec = Math.floor(Date.now() / 1000),
  } = {},
) {
  const cache = resolveCache(cacheOverride);
  const cacheRequest = new Request(GOOGLE_JWKS_URL, { method: 'GET' });

  let cachedKeys = null;
  let cachedFetchedAtSec = 0;
  if (cache) {
    const cached = await cache.match(cacheRequest);
    if (cached) {
      cachedFetchedAtSec = Number(cached.headers.get('X-Jwks-Fetched-At') || '0');
      const data = await cached.json();
      if (Array.isArray(data?.keys)) {
        cachedKeys = data.keys;
      }
    }
  }

  if (cachedKeys) {
    if (!bypassCache) {
      return cachedKeys;
    }
    // Cooldown prevents unauthenticated unknown-kid floods from forcing live Google fetches.
    if (cachedFetchedAtSec > 0 && nowSec - cachedFetchedAtSec < JWKS_MIN_REFRESH_SECONDS) {
      return cachedKeys;
    }
  }

  const response = await fetchImpl(GOOGLE_JWKS_URL, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new HttpError(503, 'Could not verify sign-in right now. Please try again.', 'jwks_unavailable');
  }

  const ttlSeconds = parseMaxAgeSeconds(response.headers.get('Cache-Control'));
  const data = await response.json();
  if (!Array.isArray(data?.keys)) {
    throw new HttpError(503, 'Could not verify sign-in right now. Please try again.', 'jwks_invalid');
  }

  if (cache) {
    const cacheable = new Response(JSON.stringify({ keys: data.keys }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': `public, max-age=${ttlSeconds}`,
        'X-Jwks-Fetched-At': String(nowSec),
      },
    });
    if (ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(cache.put(cacheRequest, cacheable));
    } else {
      await cache.put(cacheRequest, cacheable);
    }
  }

  return data.keys;
}

export async function verifyFirebaseIdToken(token, projectId, options = {}) {
  if (!token || typeof token !== 'string') {
    throw new HttpError(401, 'Sign in to submit feedback.', 'missing_token');
  }
  if (token.length > MAX_AUTH_HEADER_BYTES) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_token');
  }
  if (!projectId) {
    throw new HttpError(500, 'Feedback service is not configured.', 'missing_project_id');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_token');
  }

  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson(headerSeg);
  const payload = decodeBase64UrlJson(payloadSeg);

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.kid.length > 128) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_header');
  }

  const nowSec = typeof options.nowSec === 'number' ? options.nowSec : Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.iss !== expectedIssuer || payload.aud !== projectId) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_claims');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_subject');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new HttpError(401, 'Your session expired. Please refresh and try again.', 'token_expired');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + CLOCK_SKEW_SECONDS) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_iat');
  }
  if (typeof payload.auth_time !== 'number' || payload.auth_time > nowSec + CLOCK_SKEW_SECONDS) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_auth_time');
  }

  const getJwks =
    options.getJwks ||
    ((opts) =>
      fetchGoogleJwks(options.ctx, {
        ...opts,
        cacheOverride: options.jwksCache,
        fetchImpl: options.fetchImpl,
        nowSec,
      }));
  let keys = await getJwks({ bypassCache: false });
  let jwk = keys.find((candidate) => candidate && candidate.kid === header.kid);

  if (!jwk) {
    keys = await getJwks({ bypassCache: true });
    jwk = keys.find((candidate) => candidate && candidate.kid === header.kid);
  }
  if (!jwk) {
    throw new HttpError(401, 'Invalid authentication token.', 'unknown_kid');
  }

  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
  } catch {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_key');
  }

  const signingInput = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const signature = decodeBase64UrlToBytes(sigSeg);
  const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, signature, signingInput);
  if (!valid) {
    throw new HttpError(401, 'Invalid authentication token.', 'invalid_signature');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? sanitizeSingleLine(payload.email, 254) : '',
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
  };
}

function sanitizeSingleLine(value, maxLength) {
  let cleaned = '';
  for (const ch of String(value || '')) {
    const code = ch.charCodeAt(0);
    cleaned += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  return cleaned.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function sanitizeAllowedAppUrl(rawUrl, env) {
  const cleaned = sanitizeSingleLine(rawUrl, 120);
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    if (!isAllowedOrigin(parsed.origin, env)) {
      return '';
    }
    return `${parsed.origin}${parsed.pathname}`.slice(0, 120);
  } catch {
    return '';
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function readBoundedJson(request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new HttpError(415, 'Content-Type must be application/json.', 'unsupported_media_type');
  }

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    throw new HttpError(413, 'Feedback payload is too large.', 'payload_too_large');
  }

  if (!request.body) {
    throw new HttpError(400, 'Request body is required.', 'empty_body');
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new HttpError(413, 'Feedback payload is too large.', 'payload_too_large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const parsed = JSON.parse(new TextDecoder().decode(combined));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Not an object');
    }
    return parsed;
  } catch {
    throw new HttpError(400, 'Invalid JSON body.', 'invalid_json');
  }
}

export function parseAndValidatePayload(raw, env = {}) {
  const message =
    typeof raw.message === 'string'
      ? raw.message.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
      : '';

  if (!message) {
    throw new HttpError(400, 'Please enter your feedback before sending.', 'empty_message');
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new HttpError(
      400,
      `Feedback must be ${MAX_MESSAGE_LENGTH} characters or fewer.`,
      'message_too_long',
    );
  }

  const rawCategory = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : 'general';
  const category = VALID_CATEGORIES.has(rawCategory) ? rawCategory : 'general';

  const rawContext =
    raw.context && typeof raw.context === 'object' && !Array.isArray(raw.context) ? raw.context : {};

  const context = {
    tempUnit: rawContext.tempUnit === 'C' ? 'C' : rawContext.tempUnit === 'F' ? 'F' : '',
    standalonePwa: typeof rawContext.standalonePwa === 'boolean' ? rawContext.standalonePwa : null,
    viewport: sanitizeSingleLine(rawContext.viewport, 32),
    appUrl: sanitizeAllowedAppUrl(rawContext.appUrl, env),
  };

  return { message, category, context };
}

export function buildFeedbackEmail({
  claims,
  payload,
  userAgent,
  env,
  submittedAtIso = new Date().toISOString(),
}) {
  const fromEmail = sanitizeSingleLine(env.FROM_EMAIL || 'weather-friends@arizchang.com', 120);
  const fromName = sanitizeSingleLine(env.FROM_NAME || 'Weather Friends', 80);
  const toEmail = sanitizeSingleLine(env.TO_EMAIL || 'ariz.chang@gmail.com', 120);

  const senderName = sanitizeSingleLine(claims.name, 60);
  const cleanEmail = sanitizeSingleLine(claims.email, 254);
  const senderEmail = EMAIL_PATTERN.test(cleanEmail) ? cleanEmail : '';
  const senderLabel = senderName || senderEmail || `User ${claims.uid.slice(0, 8)}`;

  const categoryLabel =
    payload.category === 'bug'
      ? 'Bug'
      : payload.category === 'idea'
        ? 'Idea'
        : 'General';

  const subjectPrefix =
    payload.category === 'general' ? '[Weather Friends]' : `[Weather Friends · ${categoryLabel}]`;
  const subject = `${subjectPrefix} Feedback from ${senderLabel}`;

  const cleanUserAgent = sanitizeSingleLine(userAgent, 200);
  const metadataRows = [
    ['From', senderName && senderEmail ? `${senderName} <${senderEmail}>` : senderLabel],
    ['Category', categoryLabel],
    ['Submitted', submittedAtIso],
    ['Firebase UID', claims.uid],
  ];
  if (payload.context.tempUnit) {
    metadataRows.push(['Unit', `°${payload.context.tempUnit}`]);
  }
  if (payload.context.standalonePwa !== null) {
    metadataRows.push(['Mode', payload.context.standalonePwa ? 'Installed PWA' : 'Browser']);
  }
  if (payload.context.viewport) {
    metadataRows.push(['Viewport', payload.context.viewport]);
  }
  if (payload.context.appUrl) {
    metadataRows.push(['URL', payload.context.appUrl]);
  }
  if (cleanUserAgent) {
    metadataRows.push(['Device', cleanUserAgent]);
  }

  const text = [
    payload.message,
    '',
    '---',
    ...metadataRows.map(([label, value]) => `${label}: ${value}`),
  ].join('\n');

  const htmlMessage = escapeHtml(payload.message).replace(/\n/g, '<br>');
  const htmlRows = metadataRows
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#64748b;font-size:12px;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td><td style="padding:4px 0;color:#0f172a;font-size:12px;word-break:break-word;">${escapeHtml(value)}</td></tr>`,
    )
    .join('');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;padding:22px 24px;">
      <div style="font-size:12px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:#475569;margin-bottom:8px;">
        Weather Friends · ${escapeHtml(categoryLabel)}
      </div>
      <div style="font-size:15px;line-height:1.55;color:#0f172a;white-space:normal;margin-bottom:20px;">
        ${htmlMessage}
      </div>
      <div style="border-top:1px solid #e2e8f0;padding-top:14px;">
        <table role="presentation" cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;">
          ${htmlRows}
        </table>
      </div>
    </div>
  </body>
</html>`;

  const emailMessage = {
    from: fromName ? { email: fromEmail, name: fromName } : fromEmail,
    to: toEmail,
    subject,
    text,
    html,
  };

  if (senderEmail && claims.emailVerified) {
    emailMessage.replyTo = senderName ? { email: senderEmail, name: senderName } : senderEmail;
  }

  return emailMessage;
}

async function enforceIpRateLimit(request, env, options) {
  const ipLimiter = options.ipRateLimiter ?? env.IP_RATE_LIMITER;
  if (!ipLimiter || typeof ipLimiter.limit !== 'function') return;

  const clientIp =
    sanitizeSingleLine(request.headers.get('CF-Connecting-IP') || 'unknown', 64) || 'unknown';
  const result = await ipLimiter.limit({ key: `ip:${clientIp}` });
  if (!result?.success) {
    throw new HttpError(
      429,
      'Too many requests. Please wait a minute before trying again.',
      'ip_rate_limited',
      60,
    );
  }
}

async function reserveFeedbackQuotas({ uid, nowMs, env, options }) {
  const rateLimiter = options.rateLimiter ?? env.FEEDBACK_RATE_LIMITER;
  if (!rateLimiter || typeof rateLimiter.getByName !== 'function') {
    throw new HttpError(500, 'Rate limiting is not configured.', 'missing_rate_limiter');
  }

  const userDailyLimit =
    typeof options.userDailyLimit === 'number' ? options.userDailyLimit : USER_DAILY_LIMIT;
  const userCooldownSeconds =
    typeof options.userCooldownSeconds === 'number'
      ? options.userCooldownSeconds
      : USER_COOLDOWN_SECONDS;
  const globalDailyLimit =
    typeof options.globalDailyLimit === 'number' ? options.globalDailyLimit : GLOBAL_DAILY_LIMIT;

  const userStub = rateLimiter.getByName(`user:${uid}`);
  const userResult = await userStub.consume({
    nowMs,
    cooldownSeconds: userCooldownSeconds,
    dailyLimit: userDailyLimit,
  });

  if (!userResult.allowed) {
    const message =
      userResult.reason === 'daily_limit'
        ? 'You reached today’s feedback limit. Please try again tomorrow.'
        : 'You just sent feedback a moment ago. Please wait a minute before sending again.';
    throw new HttpError(429, message, 'rate_limited', userResult.retryAfterSeconds);
  }

  const dayKey = userResult.dayKey || utcDayKey(nowMs);
  const globalStub = rateLimiter.getByName(`global:${dayKey}`);
  const globalResult = await globalStub.consume({
    nowMs,
    cooldownSeconds: 0,
    dailyLimit: globalDailyLimit,
    expireAfterMs: BUCKET_RETENTION_MS,
  });

  if (!globalResult.allowed) {
    await userStub.refundDaily({ dayKey });
    throw new HttpError(
      429,
      'Feedback is temporarily busy today. Please try again tomorrow.',
      'global_rate_limited',
      globalResult.retryAfterSeconds,
    );
  }

  return {
    dayKey,
    refundAll: async () => {
      await Promise.allSettled([
        userStub.refundDaily({ dayKey }),
        globalStub.refundDaily({ dayKey }),
      ]);
    },
  };
}

export async function handleFeedbackRequest(request, env, ctx, options = {}) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const originAllowed = isAllowedOrigin(origin, env);
  const corsHeaders = buildCorsHeaders(origin, originAllowed);

  if (request.method === 'GET' && url.pathname === '/health') {
    return jsonResponse({ ok: true, service: 'weather-friends-feedback' }, 200, corsHeaders);
  }

  if (request.method === 'OPTIONS') {
    if (origin && !originAllowed) {
      return jsonResponse({ error: 'Origin not allowed.' }, 403, { Vary: 'Origin' });
    }
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (request.method !== 'POST' || (url.pathname !== '/feedback' && url.pathname !== '/')) {
    return jsonResponse({ error: 'Not found.' }, 404, corsHeaders);
  }

  if (origin && !originAllowed) {
    return jsonResponse({ error: 'Origin not allowed.' }, 403, { Vary: 'Origin' });
  }

  let quotaReservation = null;

  try {
    await enforceIpRateLimit(request, env, options);

    const authHeader = request.headers.get('Authorization') || '';
    if (authHeader.length > MAX_AUTH_HEADER_BYTES) {
      throw new HttpError(401, 'Invalid authentication token.', 'invalid_token');
    }
    const match = authHeader.match(/^Bearer\s+([^\s]+)$/i);
    if (!match) {
      throw new HttpError(401, 'Sign in to submit feedback.', 'missing_token');
    }

    const nowSec =
      typeof options.nowSec === 'number' ? options.nowSec : Math.floor(Date.now() / 1000);
    const nowMs = typeof options.nowMs === 'number' ? options.nowMs : nowSec * 1000;

    const claims = await verifyFirebaseIdToken(match[1], env.FIREBASE_PROJECT_ID, {
      ctx,
      getJwks: options.getJwks,
      jwksCache: options.jwksCache,
      fetchImpl: options.fetchImpl,
      nowSec,
    });

    const rawBody = await readBoundedJson(request);
    const payload = parseAndValidatePayload(rawBody, env);

    if (!env.EMAIL || typeof env.EMAIL.send !== 'function') {
      throw new HttpError(500, 'Email delivery is not configured.', 'missing_email_binding');
    }

    // Reserve per-user cooldown + daily quota and global daily quota atomically BEFORE sending email.
    quotaReservation = await reserveFeedbackQuotas({
      uid: claims.uid,
      nowMs,
      env,
      options,
    });

    const emailMessage = buildFeedbackEmail({
      claims,
      payload,
      userAgent: request.headers.get('User-Agent') || '',
      env,
      submittedAtIso: options.submittedAtIso || new Date(nowMs).toISOString(),
    });

    const result = await env.EMAIL.send(emailMessage);
    quotaReservation = null;

    console.log(
      JSON.stringify({
        event: 'feedback_sent',
        uid: claims.uid,
        category: payload.category,
        messageLength: payload.message.length,
        messageId: result?.messageId || null,
      }),
    );

    return jsonResponse({ ok: true, messageId: result?.messageId || null }, 200, corsHeaders);
  } catch (error) {
    if (quotaReservation) {
      const refundPromise = quotaReservation.refundAll();
      if (ctx && typeof ctx.waitUntil === 'function') {
        ctx.waitUntil(refundPromise);
      } else {
        await refundPromise;
      }
    }

    if (error instanceof HttpError) {
      console.warn(
        JSON.stringify({
          event: 'feedback_rejected',
          status: error.status,
          code: error.code,
          path: url.pathname,
        }),
      );
      const extraHeaders =
        error.status === 429 && error.retryAfterSeconds
          ? { 'Retry-After': String(error.retryAfterSeconds) }
          : {};
      return jsonResponse({ error: error.message, code: error.code }, error.status, corsHeaders, extraHeaders);
    }

    const errorCode =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    console.error(
      JSON.stringify({
        event: 'feedback_send_failed',
        errorCode,
        errorMessage: error instanceof Error ? error.message : String(error),
      }),
    );
    return jsonResponse(
      { error: 'Could not send feedback right now. Please try again shortly.', code: 'delivery_failed' },
      502,
      corsHeaders,
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleFeedbackRequest(request, env, ctx);
  },
};
