import { randomBytes, timingSafeEqual } from 'crypto';
import { Networks } from '@stellar/stellar-sdk';
import { prisma } from '../../db/prisma.js';
import { redis } from '../../db/redis.js';
import { env } from '../../config/env.js';
import { logger } from '../../common/utils/logger.js';
import { observeRegistration } from '../../common/observability/businessMetrics.js';
import { invalidateCreatorSearch } from '../search/search.cache.js';
import {
  BadRequestError,
  UnauthorizedError,
  ConflictError,
  TooManyRequestsError,
} from '../../common/errors/AppError.js';
import type {
  AuthPayload,
  TokenPair,
  ChallengeResponse,
} from './auth.types.js';
import { verifyEd25519Signature } from './signature.js';
import type { SessionMetadata } from './auth-session.service.js';
import {
  generateAccessToken,
  generateRefreshToken,
} from './auth-token.service.js';

/**
 * Domain constant included in every signed challenge message.
 * Prevents cross-domain replay attacks — a signature produced for
 * tipz.app cannot be replayed against a different service.
 */
export const AUTH_DOMAIN = 'tipz.app';

/**
 * Each supported network maps to its real, distinct passphrase so the
 * "Network:" line in the signed message actually varies between
 * LOCAL/TESTNET/FUTURENET/MAINNET — this is what makes cross-network replay
 * protection real rather than cosmetic.
 */
export const NETWORK_PASSPHRASES: Record<string, string> = {
  LOCAL: 'Standalone Network ; February 2017',
  TESTNET: Networks.TESTNET,
  FUTURENET: Networks.FUTURENET,
  MAINNET: Networks.PUBLIC,
};

export const ALLOWED_NETWORKS = new Set(Object.keys(NETWORK_PASSPHRASES));

/**
 * Rate limit config for challenge issuance and verification.
 */
const RATE_LIMIT_WINDOW_SECONDS = Number(
  process.env.AUTH_RATE_LIMIT_WINDOW_SECONDS ?? 60,
);
const CHALLENGE_RATE_LIMIT_MAX_PER_ADDRESS = Number(
  process.env.AUTH_CHALLENGE_RATE_LIMIT_MAX_PER_ADDRESS ?? 5,
);
const CHALLENGE_RATE_LIMIT_MAX_PER_IP = Number(
  process.env.AUTH_CHALLENGE_RATE_LIMIT_MAX_PER_IP ?? 20,
);
const VERIFY_RATE_LIMIT_MAX_PER_ADDRESS = Number(
  process.env.AUTH_VERIFY_RATE_LIMIT_MAX_PER_ADDRESS ?? 10,
);
const VERIFY_RATE_LIMIT_MAX_PER_IP = Number(
  process.env.AUTH_VERIFY_RATE_LIMIT_MAX_PER_IP ?? 40,
);

/**
 * Per-address lockout after repeated failed signature verifications (#1885).
 * Defaults keep the previous behaviour conservative; operators can tune via env.
 */
const MAX_FAILED_VERIFICATIONS = Number(
  process.env.AUTH_MAX_FAILED_VERIFICATIONS ??
    env.AUTH_MAX_FAILED_VERIFICATIONS ??
    5,
);
const VERIFICATION_LOCKOUT_SECONDS = Number(
  process.env.AUTH_VERIFICATION_LOCKOUT_SECONDS ??
    env.AUTH_VERIFICATION_LOCKOUT_SECONDS ??
    900,
);

/**
 * Fixed-window rate limiter backed by Redis INCR/EXPIRE.
 */
async function checkAndIncrementRateLimit(
  scope: string,
  key: string,
  max: number,
): Promise<void> {
  const redisKey = `authchallenge:ratelimit:${scope}:${key}`;
  const count = await redis.incr(redisKey);
  if (count === 1) {
    await redis.expire(redisKey, RATE_LIMIT_WINDOW_SECONDS);
  }
  if (count > max) {
    logger.warn({ scope, key }, 'Auth rate limit exceeded');
    throw new TooManyRequestsError(
      'Too many requests. Please try again shortly.',
    );
  }
}

/**
 * Generates a random challenge string for wallet signature verification.
 */
function generateChallenge(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Resolves the real Stellar network passphrase for a given network
 * identifier. Throws if the identifier isn't one this deployment supports.
 */
export function resolveNetworkPassphrase(network: string): string {
  const passphrase = NETWORK_PASSPHRASES[network];
  if (!passphrase) {
    throw new BadRequestError(`Unsupported network: ${network}`);
  }
  return passphrase;
}

/**
 * Canonicalises an origin so the same origin always produces the same signed
 * message. Accepts either a bare domain (SEP-10 style, e.g. `tipz.app`) or an
 * absolute http(s) origin (e.g. `https://tipz.app`). Paths/queries are rejected
 * so a phishing page cannot smuggle its own URL into the challenge.
 */
export function normalizeOrigin(origin?: string): string | undefined {
  if (typeof origin !== 'string' || origin.trim().length === 0) {
    return undefined;
  }
  const trimmed = origin.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new BadRequestError('Invalid origin');
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      throw new BadRequestError('Invalid origin: paths are not allowed');
    }
    if (parsed.search || parsed.hash || parsed.username || parsed.password) {
      throw new BadRequestError('Invalid origin');
    }
    return parsed.origin;
  }
  if (/^[a-z0-9.-]+(?::\d+)?$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  throw new BadRequestError('Invalid origin');
}

/**
 * Optional operator-configured origin allowlist. When unset, any well-formed
 * origin may be bound to a challenge; origin mismatches are still rejected at
 * verification time.
 */
export function resolveAllowedOrigins(): string[] {
  const configured =
    env.AUTH_CHALLENGE_ALLOWED_ORIGINS ??
    process.env.AUTH_CHALLENGE_ALLOWED_ORIGINS;
  if (!configured) return [];

  return configured
    .split(',')
    .map((entry) => normalizeOrigin(entry))
    .filter((entry): entry is string => entry !== undefined);
}

/** Validates an origin against the optional allowlist and returns its canonical form. */
export function resolveRequestOrigin(origin?: string): string | undefined {
  const canonical = normalizeOrigin(origin);
  if (!canonical) return undefined;

  const allowed = resolveAllowedOrigins();
  if (allowed.length > 0 && !allowed.includes(canonical) && canonical !== AUTH_DOMAIN) {
    throw new BadRequestError('Origin is not allowed');
  }
  return canonical;
}

/**
 * Builds the domain-bound message that the wallet must sign.
 * The origin line binds the signature to the site that requested it, so a
 * challenge signed on a phishing site cannot be replayed against the real API.
 */
export function buildSignedMessage(
  stellarAddress: string,
  networkPassphrase: string,
  challenge: string,
  expiresAt: Date,
  origin?: string,
): string {
  const lines = [
    AUTH_DOMAIN,
    `Wallet: ${stellarAddress}`,
    `Network: ${networkPassphrase}`,
    `Nonce: ${challenge}`,
    `Expires: ${expiresAt.toISOString()}`,
  ];
  const canonicalOrigin = normalizeOrigin(origin);
  if (canonicalOrigin) {
    lines.push(`Origin: ${canonicalOrigin}`);
  }
  return lines.join('\n');
}

/**
 * Constant-time string comparison to prevent timing attacks on any
 * secret material.
 */
export function constantTimeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) {
    timingSafeEqual(Buffer.from(a), Buffer.from(a));
    return false;
  }
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

const failedVerificationKey = (address: string): string =>
  `authchallenge:failedverify:${address}`;
const lockoutKey = (address: string): string =>
  `authchallenge:lockout:${address}`;

export interface VerificationLockout {
  locked: boolean;
  retryAfterSeconds: number;
}

/**
 * Reads the current per-address lockout remaining time. Stored as the epoch
 * millisecond expiry so no extra Redis command (TTL) is required (#1885).
 */
export async function getVerificationLockout(
  address: string,
): Promise<VerificationLockout> {
  const raw = await redis.get(lockoutKey(address));
  if (!raw) return { locked: false, retryAfterSeconds: 0 };

  const lockedUntil = Number(raw);
  const retryAfterSeconds = Number.isFinite(lockedUntil)
    ? Math.max(1, Math.ceil((lockedUntil - Date.now()) / 1000))
    : 0;
  return {
    locked: retryAfterSeconds > 0,
    retryAfterSeconds,
  };
}

/** Rejects requests from an address that is still in its verification cooldown. */
export async function assertVerificationAllowed(address: string): Promise<void> {
  const lockout = await getVerificationLockout(address);
  if (lockout.locked) {
    logger.warn({ address, retryAfterSeconds: lockout.retryAfterSeconds }, 'Auth verification locked');
    throw new TooManyRequestsError(
      `Account temporarily locked after too many failed signature attempts. Try again in ${lockout.retryAfterSeconds} seconds.`,
      { reason: 'SIGNATURE_FAILURE_LOCKOUT', retryAfterSeconds: lockout.retryAfterSeconds },
    );
  }
}

/** Records one failed signature attempt and locks the address once the limit is reached. */
export async function recordFailedVerification(address: string): Promise<void> {
  const failures = await redis.incr(failedVerificationKey(address));
  if (failures === 1) {
    await redis.expire(failedVerificationKey(address), VERIFICATION_LOCKOUT_SECONDS);
  }

  if (failures >= MAX_FAILED_VERIFICATIONS) {
    await redis.setex(
      lockoutKey(address),
      VERIFICATION_LOCKOUT_SECONDS,
      String(Date.now() + VERIFICATION_LOCKOUT_SECONDS * 1000),
    );
    await redis.del(failedVerificationKey(address));
    logger.warn({ address, failures }, 'Auth verification address locked');
  }
}

/** Clears the failure counter and any active lockout after a successful verification. */
export async function resetFailedVerifications(address: string): Promise<void> {
  await redis.del(failedVerificationKey(address), lockoutKey(address));
}

/**
 * Creates an authentication challenge for a Stellar wallet address.
 */
export async function createChallenge(
  stellarAddress: string,
  network: string | undefined,
  requestIp = 'unknown',
  origin?: string,
): Promise<ChallengeResponse> {
  const boundNetwork = network || env.STELLAR_NETWORK;
  const networkPassphrase = resolveNetworkPassphrase(boundNetwork);
  const boundOrigin = resolveRequestOrigin(origin);

  await assertVerificationAllowed(stellarAddress);
  await checkAndIncrementRateLimit(
    'challenge:addr',
    stellarAddress,
    CHALLENGE_RATE_LIMIT_MAX_PER_ADDRESS,
  );
  await checkAndIncrementRateLimit(
    'challenge:ip',
    requestIp,
    CHALLENGE_RATE_LIMIT_MAX_PER_IP,
  );

  // Cleanup outside transaction (short, non-blocking).
  await prisma.authChallenge.deleteMany({
    where: {
      stellarAddress,
      expiresAt: { lt: new Date() },
    },
  });

  // Fast path: return an existing, unused, unexpired challenge without
  // opening a transaction.
  const existingChallenge = await prisma.authChallenge.findFirst({
    where: {
      stellarAddress,
      network: boundNetwork,
      origin: boundOrigin ?? null,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
  });

  if (existingChallenge) {
    logger.info(
      { stellarAddress, network: boundNetwork, origin: boundOrigin },
      'Returning existing challenge',
    );
    return {
      challenge: existingChallenge.challenge,
      expiresAt: existingChallenge.expiresAt.toISOString(),
      network: existingChallenge.network,
      networkPassphrase,
      domain: AUTH_DOMAIN,
      origin: existingChallenge.origin ?? boundOrigin ?? AUTH_DOMAIN,
    };
  }

  // Wrap find-or-create in a transaction to prevent a race creating
  // duplicate challenges for the same address/network.
  return prisma.$transaction(
    async (tx) => {
      const existing = await tx.authChallenge.findFirst({
        where: {
          stellarAddress,
          network: boundNetwork,
          origin: boundOrigin ?? null,
          usedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (existing) {
        return {
          challenge: existing.challenge,
          expiresAt: existing.expiresAt.toISOString(),
          network: existing.network,
          networkPassphrase,
          domain: AUTH_DOMAIN,
          origin: existing.origin ?? boundOrigin ?? AUTH_DOMAIN,
        };
      }

      const challenge = generateChallenge();
      const expiresAt = new Date(
        Date.now() + env.AUTH_CHALLENGE_TTL_SECONDS * 1000,
      );

      await tx.authChallenge.create({
        data: {
          stellarAddress,
          challenge,
          network: boundNetwork,
          origin: boundOrigin,
          expiresAt,
        },
      });

      logger.info(
        { stellarAddress, network: boundNetwork, origin: boundOrigin },
        'Created new auth challenge',
      );

      return {
        challenge,
        expiresAt: expiresAt.toISOString(),
        network: boundNetwork,
        networkPassphrase,
        domain: AUTH_DOMAIN,
        origin: boundOrigin ?? AUTH_DOMAIN,
      };
    },
    {
      timeout: 5000,
      maxWait: 2000,
      isolationLevel: 'ReadCommitted',
    },
  );
}

/**
 * Verifies a signed challenge and returns JWT tokens.
 */
export async function verifyChallenge(
  stellarAddress: string,
  signature: string,
  challenge: string,
  network: string | undefined,
  requestIp = 'unknown',
  metadata: SessionMetadata = { device: 'Unknown device', ipAddress: 'unknown' },
  origin?: string,
): Promise<TokenPair> {
  const expectedNetwork = network || env.STELLAR_NETWORK;
  resolveNetworkPassphrase(expectedNetwork); // throws BadRequestError if unsupported
  const requestOrigin = resolveRequestOrigin(origin);

  await assertVerificationAllowed(stellarAddress);
  await checkAndIncrementRateLimit(
    'verify:addr',
    stellarAddress,
    VERIFY_RATE_LIMIT_MAX_PER_ADDRESS,
  );
  await checkAndIncrementRateLimit(
    'verify:ip',
    requestIp,
    VERIFY_RATE_LIMIT_MAX_PER_IP,
  );

  const authChallenge = await prisma.authChallenge.findUnique({
    where: { challenge },
  });

  if (!authChallenge) {
    throw new BadRequestError('Invalid challenge');
  }

  if (!constantTimeCompare(authChallenge.stellarAddress, stellarAddress)) {
    throw new BadRequestError('Challenge address mismatch');
  }

  if (authChallenge.network !== expectedNetwork) {
    throw new BadRequestError('Challenge network mismatch');
  }

  // A challenge is signed for one specific origin. Reject a signature replayed
  // from another site (including a missing origin for newer challenges).
  const boundOrigin = authChallenge.origin as string | null | undefined;
  const originMismatch = boundOrigin
    ? !requestOrigin || !constantTimeCompare(boundOrigin, requestOrigin)
    : !!requestOrigin && !constantTimeCompare(AUTH_DOMAIN, requestOrigin);
  if (originMismatch) {
    await recordFailedVerification(stellarAddress);
    throw new BadRequestError('Challenge origin mismatch');
  }

  if (authChallenge.usedAt) {
    throw new ConflictError('Challenge already used');
  }

  if (authChallenge.expiresAt < new Date()) {
    throw new BadRequestError('Challenge expired');
  }

  const networkPassphrase = resolveNetworkPassphrase(authChallenge.network);
  const expectedMessage = buildSignedMessage(
    stellarAddress,
    networkPassphrase,
    challenge,
    authChallenge.expiresAt,
    authChallenge.origin ?? undefined,
  );

  const isValidSignature = verifyEd25519Signature(
    stellarAddress,
    expectedMessage,
    signature,
  );

  if (!isValidSignature) {
    await recordFailedVerification(stellarAddress);
    throw new UnauthorizedError('Invalid signature');
  }

  await resetFailedVerifications(stellarAddress);

  const { user, refreshToken: newRefreshToken, sessionId, registered } = await prisma.$transaction(
    async (tx) => {
      const fresh = await tx.authChallenge.findUnique({
        where: { id: authChallenge.id },
      });
      if (!fresh || fresh.usedAt) {
        throw new ConflictError('Challenge already used');
      }
      await tx.authChallenge.update({
        where: { id: fresh.id },
        data: { usedAt: new Date() },
      });

      const existingUser = await tx.user.findUnique({
        where: { stellarAddress },
        select: { id: true },
      });

      const user = await tx.user.upsert({
        where: { stellarAddress },
        create: { stellarAddress },
        update: {},
      });

      const session = await generateRefreshToken(user.id, metadata, tx);

      return {
        user,
        refreshToken: session.token,
        sessionId: session.sessionId,
        registered: existingUser === null,
      };
    },
    {
      timeout: 8000,
      maxWait: 2000,
      isolationLevel: 'RepeatableRead',
    },
  );

  if (registered) {
    observeRegistration('auth', 'success');
    await invalidateCreatorSearch([]);
  }

  const payload: AuthPayload = {
    userId: user.id,
    stellarAddress: user.stellarAddress,
    role: user.role,
    scopes: user.scopes,
    sessionId,
  };

  const accessToken = generateAccessToken(payload);

  logger.info(
    { stellarAddress, userId: user.id },
    'User authenticated successfully',
  );

  return {
    accessToken,
    refreshToken: newRefreshToken,
  };
}

/**
 * Prunes expired auth challenges from the database.
 */
export async function pruneExpiredChallenges(): Promise<number> {
  const result = await prisma.authChallenge.deleteMany({
    where: {
      expiresAt: { lt: new Date() },
    },
  });

  if (result.count > 0) {
    logger.info({ count: result.count }, 'Pruned expired auth challenges');
  }

  return result.count;
}
