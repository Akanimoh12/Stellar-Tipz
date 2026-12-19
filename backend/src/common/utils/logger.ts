import pino from 'pino';
import { env } from '../../config/env.js';
import { getTraceId, getSpanId, isTracingActive } from '../observability/tracing.js';
import { redactStellarAddressesDeep } from './logRedaction.js';

/** Log levels at which full Stellar addresses are written to the log. */
const FULL_ADDRESS_LOG_LEVELS = new Set(['debug', 'trace']);

/** Shared structured logger. Import this everywhere instead of console.log. */
export const logger = pino({
  level: env.LOG_LEVEL,
  transport:
    env.NODE_ENV === 'development'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
  // Outside debug logging, log Stellar addresses as GABC...WXYZ. Audit records are
  // stored separately and are not affected by this logger.
  formatters: {
    log(object) {
      if (FULL_ADDRESS_LOG_LEVELS.has(env.LOG_LEVEL)) {
        return object;
      }
      return redactStellarAddressesDeep(object) as Record<string, unknown>;
    },
  },
  mixin() {
    const traceId = isTracingActive() ? getTraceId() : undefined;
    const spanId = isTracingActive() ? getSpanId() : undefined;
    const result: Record<string, string> = {};
    if (traceId) result.trace_id = traceId;
    if (spanId) result.span_id = spanId;
    return result;
  },
});
