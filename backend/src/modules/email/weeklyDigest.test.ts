import { describe, expect, it, vi } from 'vitest';

vi.mock('../../config/env.js', () => ({
  env: {
    JWT_SECRET: 'test-secret-key-for-vitest',
    EMAIL_UNSUBSCRIBE_URL: 'https://api.tipz.test/api/v1/email/unsubscribe',
  },
}));
vi.mock('../notifications/delivery.js', () => ({
  queueDelivery: vi.fn(),
  transitionDelivery: vi.fn(),
  acknowledgeDeliverySent: vi.fn(),
}));
vi.mock('../../db/prisma.js', () => ({ prisma: {} }));

import {
  buildDigestUnsubscribeUrl,
  buildWeeklyEarningsDigest,
  createDigestUnsubscribeToken,
  verifyDigestUnsubscribeToken,
  type WeeklyEarningsStats,
} from './email.service.js';

const stats: WeeklyEarningsStats = {
  periodStart: new Date('2026-12-07T09:00:00Z'),
  periodEnd: new Date('2026-12-14T09:00:00Z'),
  tipsCount: 3,
  totals: [{ tokenCode: 'XLM', count: 3, totalStroops: 125_000_000n }],
  topSupporter: { name: '<b>Ada</b>', tipsCount: 2, totalStroops: 100_000_000n, tokenCode: 'XLM' },
};

describe('weekly earnings digest template', () => {
  it('includes tips count, total, top supporter and the unsubscribe link', () => {
    const url = 'https://api.tipz.test/api/v1/email/unsubscribe?token=abc';
    const email = buildWeeklyEarningsDigest(stats, url);

    expect(email.subject).toBe('Your weekly Tipz earnings: 3 tips');
    expect(email.text).toContain('Tips received: 3');
    expect(email.text).toContain('Total earned: 12.5 XLM');
    expect(email.text).toContain('Top supporter: <b>Ada</b> (2 tips, 10 XLM)');
    expect(email.text).toContain(`Unsubscribe from weekly digests: ${url}`);
    expect(email.html).toContain('&lt;b&gt;Ada&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Ada</b>');
    expect(email.html).toContain('href="https://api.tipz.test/api/v1/email/unsubscribe?token=abc"');
  });

  it('handles weeks with only anonymous supporters', () => {
    const email = buildWeeklyEarningsDigest({ ...stats, tipsCount: 1, topSupporter: null }, 'https://x.test/u');
    expect(email.subject).toBe('Your weekly Tipz earnings: 1 tip');
    expect(email.text).toContain('Top supporter: Anonymous supporters only');
  });
});

describe('digest unsubscribe token', () => {
  it('round-trips the user id', () => {
    expect(verifyDigestUnsubscribeToken(createDigestUnsubscribeToken('user-1'))).toBe('user-1');
  });

  it('rejects tampered or malformed tokens', () => {
    const token = createDigestUnsubscribeToken('user-1');
    const [, signature] = token.split('.');
    const forged = `${Buffer.from('user-2').toString('base64url')}.${signature}`;
    expect(verifyDigestUnsubscribeToken(forged)).toBeNull();
    expect(verifyDigestUnsubscribeToken('garbage')).toBeNull();
    expect(verifyDigestUnsubscribeToken(`${token}.extra`)).toBeNull();
  });

  it('builds the public unsubscribe URL with the token', () => {
    const url = new URL(buildDigestUnsubscribeUrl('user-1'));
    expect(url.origin + url.pathname).toBe('https://api.tipz.test/api/v1/email/unsubscribe');
    expect(verifyDigestUnsubscribeToken(url.searchParams.get('token')!)).toBe('user-1');
  });
});
