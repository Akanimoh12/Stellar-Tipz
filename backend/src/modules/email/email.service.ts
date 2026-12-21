import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { queueDelivery, transitionDelivery, acknowledgeDeliverySent } from '../notifications/delivery.js';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { BadGatewayError, BadRequestError } from '../../common/errors/AppError.js';
import { logger } from '../../common/utils/logger.js';

export type EmailNotificationInput = {
  userId: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  type?: string;
  metadata?: Record<string, unknown>;
  unsubscribeUrl?: string;
};

export type EmailDeliveryResult = {
  status: 'sent' | 'queued' | 'suppressed';
  provider: 'webhook' | 'audit-log' | 'suppression';
  auditId: string;
  deliveryId: string;
};

function getEmailWebhookUrl(): string | undefined {
  return env.EMAIL_WEBHOOK_URL;
}

function assertValidRecipient(to: string): void {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    throw new BadRequestError('A valid email recipient is required');
  }
}

async function postToEmailWebhook(input: EmailNotificationInput): Promise<void> {
  const webhookUrl = getEmailWebhookUrl();
  if (!webhookUrl) {
    return;
  }

  // Include unsubscribe handling and headers/payload (refs #1647)
  const unsubscribeUrl = input.unsubscribeUrl ?? (input.metadata?.unsubscribeUrl as string | undefined);
  // Templates that already carry their own unsubscribe link are not given a second one.
  const textContent = unsubscribeUrl && !input.text.includes(unsubscribeUrl)
    ? `${input.text}\n\nUnsubscribe: ${unsubscribeUrl}`
    : input.text;
  const htmlContent = unsubscribeUrl && input.html && !input.html.includes('Unsubscribe')
    ? `${input.html}<p><a href="${unsubscribeUrl}">Unsubscribe</a></p>`
    : input.html;

  const response = await fetch(webhookUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(unsubscribeUrl ? { 'List-Unsubscribe': `<${unsubscribeUrl}>` } : {}),
    },
    body: JSON.stringify({
      to: input.to,
      subject: input.subject,
      text: textContent,
      html: htmlContent,
      type: input.type ?? 'notification',
      metadata: { ...input.metadata, ...(unsubscribeUrl ? { unsubscribeUrl } : {}) },
    }),
  });

  if (!response.ok) {
    throw new BadGatewayError('Email provider rejected the delivery request', {
      status: response.status,
    });
  }
}

export async function sendEmailNotification(
  input: EmailNotificationInput,
): Promise<EmailDeliveryResult> {
  assertValidRecipient(input.to);

  const webhookUrl = getEmailWebhookUrl();
  const provider = webhookUrl ? 'webhook' : 'audit-log';
  const status = webhookUrl ? 'sent' : 'queued';

  const delivery = await queueDelivery(input.userId, 'email');
  if (webhookUrl) {
    try {
      await postToEmailWebhook({ ...input, metadata: { ...input.metadata, deliveryId: delivery.id } });
      await acknowledgeDeliverySent(delivery.id);
    } catch (err) {
      await transitionDelivery(delivery.id, 'failed', err instanceof Error ? err.message : 'Provider request failed');
      throw err;
    }
  } else {
    logger.info(
      { userId: input.userId, type: input.type, to: input.to },
      'EMAIL_WEBHOOK_URL is not configured; recording email notification for async delivery',
    );
  }

  const audit = await prisma.auditLog.create({
    data: {
      actorId: input.userId,
      actorType: 'user',
      outcome: 'success',
      action: 'email.notification.delivery',
      resourceId: delivery.id,
      resourceType: 'notification_delivery',
      input: {
        provider,
        status,
        type: input.type ?? 'notification',
        subject: input.subject,
        metadata: input.metadata ?? {},
      } as Prisma.InputJsonValue,
    },
  });

  return { status, provider, auditId: audit.id, deliveryId: delivery.id };
}

// ── Weekly earnings digest (issue #1909) ─────────────────────────────────────

const STROOPS_PER_UNIT = 10_000_000n;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const DIGEST_PAGE_SIZE = 100;

export type TokenTotal = { tokenCode: string; count: number; totalStroops: bigint };

export type WeeklyEarningsStats = {
  periodStart: Date;
  periodEnd: Date;
  tipsCount: number;
  totals: TokenTotal[];
  topSupporter: { name: string; tipsCount: number; totalStroops: bigint; tokenCode: string } | null;
};

export type EmailTemplate = { subject: string; text: string; html: string };

function formatStroops(stroops: bigint): string {
  const whole = stroops / STROOPS_PER_UNIT;
  const fraction = (stroops % STROOPS_PER_UNIT).toString().padStart(7, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function signDigestPayload(userId: string): string {
  return createHmac('sha256', env.JWT_SECRET).update(`weekly-digest-unsubscribe:${userId}`).digest('base64url');
}

/** Signed, non-expiring token identifying whose weekly digest to switch off. */
export function createDigestUnsubscribeToken(userId: string): string {
  return `${Buffer.from(userId, 'utf8').toString('base64url')}.${signDigestPayload(userId)}`;
}

/** Returns the user id a valid token was issued for, or null when it is malformed or forged. */
export function verifyDigestUnsubscribeToken(token: string): string | null {
  const [encodedUserId, signature, extra] = token.split('.');
  if (!encodedUserId || !signature || extra !== undefined) return null;
  const userId = Buffer.from(encodedUserId, 'base64url').toString('utf8');
  if (!userId) return null;
  const expected = Buffer.from(signDigestPayload(userId));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  return userId;
}

export function buildDigestUnsubscribeUrl(userId: string): string {
  const url = new URL(env.EMAIL_UNSUBSCRIBE_URL);
  url.searchParams.set('token', createDigestUnsubscribeToken(userId));
  return url.toString();
}

/** Renders the weekly earnings digest: tips count, totals per token and top supporter. */
export function buildWeeklyEarningsDigest(
  stats: WeeklyEarningsStats,
  unsubscribeUrl: string,
): EmailTemplate {
  const period = `${formatDay(stats.periodStart)} to ${formatDay(stats.periodEnd)}`;
  const tipsLabel = `${stats.tipsCount} tip${stats.tipsCount === 1 ? '' : 's'}`;
  const totals = stats.totals.map((t) => `${formatStroops(t.totalStroops)} ${t.tokenCode}`);
  const supporter = stats.topSupporter
    ? `${stats.topSupporter.name} (${stats.topSupporter.tipsCount} tip${stats.topSupporter.tipsCount === 1 ? '' : 's'}, ${formatStroops(stats.topSupporter.totalStroops)} ${stats.topSupporter.tokenCode})`
    : null;

  const subject = `Your weekly Tipz earnings: ${tipsLabel}`;
  const text = [
    `Here is your earnings summary for ${period}.`,
    '',
    `Tips received: ${stats.tipsCount}`,
    `Total earned: ${totals.length ? totals.join(', ') : '0'}`,
    `Top supporter: ${supporter ?? 'Anonymous supporters only'}`,
    '',
    'Thanks for creating on Tipz.',
    '',
    `Unsubscribe from weekly digests: ${unsubscribeUrl}`,
  ].join('\n');

  const href = escapeHtml(unsubscribeUrl);
  const html = [
    '<div style="font-family:sans-serif;max-width:560px">',
    '<h2>Your weekly Tipz earnings</h2>',
    `<p>Here is your earnings summary for ${escapeHtml(period)}.</p>`,
    '<table cellpadding="6" style="border-collapse:collapse">',
    `<tr><td>Tips received</td><td><strong>${stats.tipsCount}</strong></td></tr>`,
    `<tr><td>Total earned</td><td><strong>${escapeHtml(totals.length ? totals.join(', ') : '0')}</strong></td></tr>`,
    `<tr><td>Top supporter</td><td><strong>${escapeHtml(supporter ?? 'Anonymous supporters only')}</strong></td></tr>`,
    '</table>',
    '<p>Thanks for creating on Tipz.</p>',
    `<p style="font-size:12px;color:#666"><a href="${href}">Unsubscribe from weekly digests</a></p>`,
    '</div>',
  ].join('');

  return { subject, text, html };
}

/** Aggregates confirmed tips a creator received in [periodStart, periodEnd). */
export async function getWeeklyEarningsStats(
  userId: string,
  periodEnd: Date,
): Promise<WeeklyEarningsStats> {
  const periodStart = new Date(periodEnd.getTime() - WEEK_MS);
  const where = {
    recipientId: userId,
    status: 'CONFIRMED' as const,
    createdAt: { gte: periodStart, lt: periodEnd },
  };

  const grouped = await prisma.tip.groupBy({
    by: ['tokenCode'],
    where,
    _count: { _all: true },
    _sum: { amountStroops: true },
  });
  const totals: TokenTotal[] = grouped
    .map((g) => ({ tokenCode: g.tokenCode, count: g._count._all, totalStroops: g._sum.amountStroops ?? 0n }))
    .sort((a, b) => b.count - a.count || a.tokenCode.localeCompare(b.tokenCode));
  const tipsCount = totals.reduce((sum, t) => sum + t.count, 0);

  // Amounts in different tokens are not comparable, so rank supporters in the main token.
  let topSupporter: WeeklyEarningsStats['topSupporter'] = null;
  const mainToken = totals[0]?.tokenCode;
  if (mainToken) {
    const [top] = await prisma.tip.groupBy({
      by: ['fromAddress'],
      where: { ...where, tokenCode: mainToken, isAnonymous: false },
      _count: { _all: true },
      _sum: { amountStroops: true },
      orderBy: { _sum: { amountStroops: 'desc' } },
      take: 1,
    });
    if (top) {
      const sender = await prisma.user.findUnique({
        where: { stellarAddress: top.fromAddress },
        select: { username: true, displayName: true },
      });
      const shortAddress = `${top.fromAddress.slice(0, 4)}…${top.fromAddress.slice(-4)}`;
      topSupporter = {
        name: sender?.displayName ?? (sender?.username ? `@${sender.username}` : shortAddress),
        tipsCount: top._count._all,
        totalStroops: top._sum.amountStroops ?? 0n,
        tokenCode: mainToken,
      };
    }
  }

  return { periodStart, periodEnd, tipsCount, totals, topSupporter };
}

/**
 * Sends the weekly earnings digest to every opted-in creator with a digest email
 * who received at least one tip in the past week. One failing recipient does not
 * stop the sweep. Returns the number of digests sent.
 */
export async function sendWeeklyEarningsDigests(now = new Date()): Promise<number> {
  let sent = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.notificationPreference.findMany({
      where: { weeklyDigest: true, digestEmail: { not: null }, user: { deletedAt: null } },
      select: { id: true, userId: true, digestEmail: true },
      orderBy: { id: 'asc' },
      take: DIGEST_PAGE_SIZE,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (page.length === 0) break;

    for (const pref of page) {
      try {
        const stats = await getWeeklyEarningsStats(pref.userId, now);
        if (stats.tipsCount === 0) continue;
        const unsubscribeUrl = buildDigestUnsubscribeUrl(pref.userId);
        const template = buildWeeklyEarningsDigest(stats, unsubscribeUrl);
        await sendEmailNotification({
          userId: pref.userId,
          to: pref.digestEmail!,
          ...template,
          type: 'weekly_earnings_digest',
          metadata: {
            periodStart: stats.periodStart.toISOString(),
            periodEnd: stats.periodEnd.toISOString(),
            tipsCount: stats.tipsCount,
          },
          unsubscribeUrl,
        });
        sent += 1;
      } catch (err) {
        logger.error({ err, userId: pref.userId }, 'Weekly earnings digest failed for user');
      }
    }

    if (page.length < DIGEST_PAGE_SIZE) break;
    cursor = page[page.length - 1]!.id;
  }
  return sent;
}

/** Switches off the weekly digest for the user a valid unsubscribe token names. */
export async function unsubscribeFromWeeklyDigest(token: string): Promise<void> {
  const userId = verifyDigestUnsubscribeToken(token);
  if (!userId) throw new BadRequestError('Invalid unsubscribe token');
  await prisma.notificationPreference.updateMany({ where: { userId }, data: { weeklyDigest: false } });
}
