import { DurableObject } from 'cloudflare:workers';
import { handleFeedbackRequest } from './index.js';
import {
  consumeQuotaSql,
  initRateLimiterSchema,
  refundDailyQuotaSql,
} from './rateLimiterCore.js';

export class FeedbackRateLimiter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      initRateLimiterSchema(this.ctx.storage.sql);
    });
  }

  async consume({ nowMs, cooldownSeconds, dailyLimit, expireAfterMs = 0 }) {
    const result = this.ctx.storage.transactionSync(() =>
      consumeQuotaSql(this.ctx.storage.sql, { nowMs, cooldownSeconds, dailyLimit }),
    );
    if (result.allowed && expireAfterMs > 0) {
      const existingAlarm = await this.ctx.storage.getAlarm();
      if (existingAlarm === null) {
        await this.ctx.storage.setAlarm(nowMs + expireAfterMs);
      }
    }
    return result;
  }

  async refundDaily({ dayKey }) {
    this.ctx.storage.transactionSync(() =>
      refundDailyQuotaSql(this.ctx.storage.sql, { dayKey }),
    );
  }

  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleFeedbackRequest(request, env, ctx);
  },
};
