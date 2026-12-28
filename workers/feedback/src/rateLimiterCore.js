export const USER_COOLDOWN_SECONDS = 60;
export const USER_DAILY_LIMIT = 5;
export const GLOBAL_DAILY_LIMIT = 50;
export const BUCKET_RETENTION_MS = 48 * 60 * 60 * 1000;

export function utcDayKey(nowMs) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function secondsUntilNextUtcDay(nowMs) {
  const date = new Date(nowMs);
  const nextMidnightMs = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() + 1,
  );
  return Math.max(60, Math.ceil((nextMidnightMs - nowMs) / 1000));
}

export function initRateLimiterSchema(sql) {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS quota_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      day_key TEXT NOT NULL,
      day_count INTEGER NOT NULL,
      last_sent_ms INTEGER NOT NULL
    )
  `);
}

/**
 * Atomically checks cooldown and daily quota inside a Durable Object SQLite transaction
 * and reserves one slot before upstream email delivery runs.
 */
export function consumeQuotaSql(sql, { nowMs, cooldownSeconds, dailyLimit }) {
  const dayKey = utcDayKey(nowMs);
  const rows = sql
    .exec('SELECT day_key, day_count, last_sent_ms FROM quota_state WHERE id = 1')
    .toArray();
  const existing = rows[0] || null;

  if (existing && cooldownSeconds > 0) {
    const elapsedMs = nowMs - Number(existing.last_sent_ms);
    const cooldownMs = cooldownSeconds * 1000;
    if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
      return {
        allowed: false,
        reason: 'cooldown',
        retryAfterSeconds: Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000)),
        dayKey,
      };
    }
  }

  const currentCount = existing && existing.day_key === dayKey ? Number(existing.day_count) : 0;
  if (currentCount >= dailyLimit) {
    return {
      allowed: false,
      reason: 'daily_limit',
      retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
      dayKey,
    };
  }

  const nextCount = currentCount + 1;
  sql.exec(
    `INSERT INTO quota_state (id, day_key, day_count, last_sent_ms)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       day_key = excluded.day_key,
       day_count = excluded.day_count,
       last_sent_ms = excluded.last_sent_ms`,
    dayKey,
    nextCount,
    nowMs,
  );

  return {
    allowed: true,
    dayKey,
    remainingToday: Math.max(0, dailyLimit - nextCount),
  };
}

/**
 * Refunds one daily-count slot when upstream delivery fails, while preserving last_sent_ms
 * so repeated upstream errors cannot be hammered in a tight loop.
 */
export function refundDailyQuotaSql(sql, { dayKey }) {
  sql.exec(
    `UPDATE quota_state
     SET day_count = CASE WHEN day_count > 0 THEN day_count - 1 ELSE 0 END
     WHERE id = 1 AND day_key = ?`,
    dayKey,
  );
}

/**
 * Deterministic in-memory DurableObjectNamespace test double matching FeedbackRateLimiter RPC.
 */
export function createInMemoryRateLimiterNamespace() {
  const buckets = new Map();

  function getOrCreateBucket(name) {
    let state = buckets.get(name);
    if (!state) {
      state = { day_key: '', day_count: 0, last_sent_ms: -Infinity };
      buckets.set(name, state);
    }
    return state;
  }

  return {
    getByName(name) {
      return {
        async consume({ nowMs, cooldownSeconds, dailyLimit }) {
          const state = getOrCreateBucket(name);
          const dayKey = utcDayKey(nowMs);
          if (state.last_sent_ms !== -Infinity && cooldownSeconds > 0) {
            const elapsedMs = nowMs - state.last_sent_ms;
            const cooldownMs = cooldownSeconds * 1000;
            if (elapsedMs >= 0 && elapsedMs < cooldownMs) {
              return {
                allowed: false,
                reason: 'cooldown',
                retryAfterSeconds: Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000)),
                dayKey,
              };
            }
          }
          const currentCount = state.day_key === dayKey ? state.day_count : 0;
          if (currentCount >= dailyLimit) {
            return {
              allowed: false,
              reason: 'daily_limit',
              retryAfterSeconds: secondsUntilNextUtcDay(nowMs),
              dayKey,
            };
          }
          state.day_key = dayKey;
          state.day_count = currentCount + 1;
          state.last_sent_ms = nowMs;
          return {
            allowed: true,
            dayKey,
            remainingToday: Math.max(0, dailyLimit - state.day_count),
          };
        },
        async refundDaily({ dayKey }) {
          const state = buckets.get(name);
          if (state && state.day_key === dayKey && state.day_count > 0) {
            state.day_count -= 1;
          }
        },
      };
    },
  };
}
