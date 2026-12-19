import { prisma } from '../../db/prisma.js';
import { redis } from '../../db/redis.js';
import { config } from '../../config/index.js';
import { logger } from '../../common/utils/logger.js';
import { getCreditScoreByUsername } from '../credit/credit.service.js';
import { renderOgPng, renderDefaultOgPng, type OgData } from './ogRenderer.js';

export interface OgImageResult {
  buffer: Buffer;
  contentType: string;
}

const DEFAULT_CACHE_KEY = 'og:default';

/** Creator images embed the tip total, which does not bump the profile version, so bound its staleness. */
const CREATOR_CACHE_MAX_TTL_SECONDS = 3600;

interface CreatorProfile {
  displayName: string | null;
  username: string | null;
  imageUrl: string | null;
  avatarCid: string | null;
  stellarAddress: string;
  updatedAt: Date;
}

/** The profile version is `updatedAt`: any profile edit changes the key and orphans the old PNG. */
function creatorCacheKey(user: CreatorProfile, username: string): string {
  return `og:creator:${username.toLowerCase()}:${user.updatedAt.getTime()}`;
}

function findCreatorProfile(username: string): Promise<CreatorProfile | null> {
  return prisma.user.findUnique({
    where: { username },
    select: {
      displayName: true,
      username: true,
      imageUrl: true,
      avatarCid: true,
      stellarAddress: true,
      updatedAt: true,
    },
  });
}

async function buildCreatorData(user: CreatorProfile, username: string): Promise<OgData> {
  const [credit, tipAgg] = await Promise.all([
    getCreditScoreByUsername(username).catch(() => null),
    prisma.tip.aggregate({
      where: { toAddress: user.stellarAddress, status: 'CONFIRMED' },
      _sum: { amountStroops: true },
    }),
  ]);

  const avatarUrl = user.imageUrl ?? (user.avatarCid ? `${config.ipfs.gatewayUrl}${user.avatarCid}` : undefined);

  return {
    displayName: user.displayName ?? user.username ?? 'Creator',
    username: user.username ?? '',
    avatarUrl,
    creditTier: credit?.tier ?? 'New',
    totalTipsStroops: (tipAgg._sum.amountStroops ?? BigInt(0)).toString(),
  };
}

/**
 * Returns a PNG OG image for a creator. The rendered PNG is cached in Redis
 * keyed by profile version, and the cache is checked before the credit/tip
 * queries run, so repeat requests cost a single profile lookup. Returns null
 * when the creator does not exist so the caller can serve the default image.
 */
export async function getCreatorOgImage(username: string): Promise<OgImageResult | null> {
  const user = await findCreatorProfile(username);
  if (!user) return null;

  const key = creatorCacheKey(user, username);
  try {
    const cached = await redis.get(key);
    if (cached) return { buffer: Buffer.from(cached, 'base64'), contentType: 'image/png' };
  } catch (err) {
    logger.warn({ err, username }, 'OG cache read failed');
  }

  try {
    const data = await buildCreatorData(user, username);
    const buffer = await renderOgPng(data, config.og.timeoutMs);
    try {
      await redis.set(
        key,
        buffer.toString('base64'),
        'EX',
        Math.min(config.og.cacheTtlSeconds, CREATOR_CACHE_MAX_TTL_SECONDS),
      );
    } catch (err) {
      logger.warn({ err, username }, 'OG cache write failed');
    }
    return { buffer, contentType: 'image/png' };
  } catch (err) {
    // Render or timeout failure — caller serves the default image.
    logger.warn({ err, username }, 'OG render failed, falling back to default');
    return null;
  }
}

/**
 * Returns the default OG image (for unknown/errored creators). Cached so we only
 * rasterize it once.
 */
export async function getDefaultOgImage(): Promise<OgImageResult> {
  try {
    const cached = await redis.get(DEFAULT_CACHE_KEY);
    if (cached) return { buffer: Buffer.from(cached, 'base64'), contentType: 'image/png' };
  } catch (err) {
    logger.warn({ err }, 'OG default cache read failed');
  }

  const buffer = await renderDefaultOgPng();
  try {
    await redis.set(DEFAULT_CACHE_KEY, buffer.toString('base64'), 'EX', config.og.cacheTtlSeconds);
  } catch (err) {
    logger.warn({ err }, 'OG default cache write failed');
  }
  return { buffer, contentType: 'image/png' };
}
