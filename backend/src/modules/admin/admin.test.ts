import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../../app.js'

const {
  mockAuditLogFindMany,
  mockAuditLogCreate,
  mockUserCount,
  mockTipCount,
  mockTipAggregate,
  mockSubscriptionCount,
  mockRefundCount,
  mockTriggerManualJob,
  mockListDeadLetters,
  mockRequeueDeadLetter,
  mockRequeueDeadLetterQueue,
  mockPurgeDeadLetters,
} = vi.hoisted(() => ({
  mockAuditLogFindMany: vi.fn(),
  mockAuditLogCreate: vi.fn(),
  mockUserCount: vi.fn(),
  mockTipCount: vi.fn(),
  mockTipAggregate: vi.fn(),
  mockSubscriptionCount: vi.fn(),
  mockRefundCount: vi.fn(),
  mockTriggerManualJob: vi.fn(),
  mockListDeadLetters: vi.fn(),
  mockRequeueDeadLetter: vi.fn(),
  mockRequeueDeadLetterQueue: vi.fn(),
  mockPurgeDeadLetters: vi.fn(),
}))

vi.mock('./manual-jobs.service.js', () => ({
  MANUAL_JOB_NAMES: [
    'credit-recompute',
    'analytics-daily',
    'subscription-charge',
    'leaderboard-snapshot',
    'x-metrics-refresh',
    'discovery',
    'platform-stats',
    'payout',
    'auth-challenge-cleanup',
    'retention',
  ],
  triggerManualJob: mockTriggerManualJob,
  listDeadLetters: mockListDeadLetters,
  requeueDeadLetter: mockRequeueDeadLetter,
  requeueDeadLetterQueue: mockRequeueDeadLetterQueue,
  purgeDeadLetters: mockPurgeDeadLetters,
}))

vi.mock('../../db/prisma.js', () => ({
  prisma: {
    auditLog: {
      findMany: mockAuditLogFindMany,
      create: mockAuditLogCreate,
    },
    user: { count: mockUserCount },
    tip: { count: mockTipCount, aggregate: mockTipAggregate },
    subscription: { count: mockSubscriptionCount },
    refund: { count: mockRefundCount },
    $disconnect: vi.fn(),
  },
}))

// The global rate limiter talks to Redis on every request; without this the
// whole suite blocks on a connection that never opens.
vi.mock('../../db/redis.js', () => ({
  redis: {
    zcount: vi.fn().mockResolvedValue(0),
    zadd: vi.fn().mockResolvedValue(1),
    expire: vi.fn().mockResolvedValue(1),
    quit: vi.fn().mockResolvedValue('OK'),
  },
}))

vi.mock('jsonwebtoken', () => ({
  default: { verify: vi.fn() },
}))

const jwt = await import('jsonwebtoken')
const ADDRESS = 'GF5YV3FQRHRMA7IQWCZKGRRJ5P7CEPIVBQLM4X2FEHS2IU57KF3U4CLN'

/**
 * Stubs a verified access token. The payload mirrors AuthPayload, whose
 * subject field is `userId` — that is what the audit trail records as actor.
 */
function mockAuth(userId = 'admin-1', role = 'admin'): void {
  ;(jwt.default.verify as ReturnType<typeof vi.fn>).mockReturnValue({
    userId,
    stellarAddress: ADDRESS,
    role,
    scopes: [],
  })
}

const AUDIT_ROW = {
  id: 'log-1',
  actor: 'admin-1',
  action: 'suspend_user',
  target: 'user-1',
  metadata: { reason: 'spam' },
  createdAt: new Date('2024-01-01T00:00:00Z'),
}

beforeEach(() => {
  vi.clearAllMocks()
  // The audit middleware writes after the response flushes; give it a row so
  // the fire-and-forget write resolves cleanly.
  mockAuditLogCreate.mockResolvedValue(AUDIT_ROW)
})

describe('GET /api/v1/admin/audit-logs', () => {
  it('returns 401 without authorization', async () => {
    const res = await request(createApp()).get('/api/v1/admin/audit-logs')

    expect(res.status).toBe(401)
  })

  it('returns 403 for non-admin users', async () => {
    mockAuth('user-1', 'user')
    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(403)
    expect(mockAuditLogFindMany).not.toHaveBeenCalled()
  })

  it('returns audit logs for admin users', async () => {
    mockAuth()
    mockAuditLogFindMany.mockResolvedValue([AUDIT_ROW])

    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
    expect(res.body.data[0].action).toBe('suspend_user')
  })

  it('defaults null metadata to an empty object', async () => {
    mockAuth()
    mockAuditLogFindMany.mockResolvedValue([{ ...AUDIT_ROW, metadata: null }])

    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.body.data[0].metadata).toEqual({})
  })

  it('filters audit logs by action and actor', async () => {
    mockAuth()
    mockAuditLogFindMany.mockResolvedValue([])

    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs?action=suspend_user&actor=admin-1')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(mockAuditLogFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { action: 'suspend_user', actor: 'admin-1' },
      }),
    )
  })

  it('filters audit logs by inclusive date range', async () => {
    mockAuth()
    mockAuditLogFindMany.mockResolvedValue([])

    await request(createApp())
      .get('/api/v1/admin/audit-logs?from=2024-01-01T00:00:00.000Z&to=2024-01-31T23:59:59.999Z')
      .set('Authorization', 'Bearer valid-token')

    expect(mockAuditLogFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          createdAt: {
            gte: new Date('2024-01-01T00:00:00.000Z'),
            lte: new Date('2024-01-31T23:59:59.999Z'),
          },
        },
      }),
    )
  })

  it('exports matching audit logs as spreadsheet-safe CSV', async () => {
    mockAuth()
    mockAuditLogFindMany.mockResolvedValue([{
      ...AUDIT_ROW,
      action: '=HYPERLINK("https://example.test")',
    }])

    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs/export?action=suspend_user&actor=admin-1&from=2024-01-01T00:00:00.000Z')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.headers['content-type']).toContain('text/csv')
    expect(res.headers['content-disposition']).toContain('audit-logs.csv')
    expect(res.text).toContain('"id","actor","action","target","metadata","createdAt"')
    expect(res.text).toContain(`"'=HYPERLINK(""https://example.test"")"`)
    expect(mockAuditLogFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        action: 'suspend_user',
        actor: 'admin-1',
        createdAt: { gte: new Date('2024-01-01T00:00:00.000Z') },
      },
    }))
  })

  it('rejects an inverted audit-log date range', async () => {
    mockAuth()

    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs?from=2024-02-01T00:00:00.000Z&to=2024-01-01T00:00:00.000Z')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(400)
    expect(mockAuditLogFindMany).not.toHaveBeenCalled()
  })

  it('uses default pagination values', async () => {
    mockAuth()
    mockAuditLogFindMany.mockResolvedValue([])

    await request(createApp())
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', 'Bearer valid-token')

    expect(mockAuditLogFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 20 }),
    )
  })

  it('rejects an out-of-range limit', async () => {
    mockAuth()

    const res = await request(createApp())
      .get('/api/v1/admin/audit-logs?limit=500')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(400)
    expect(mockAuditLogFindMany).not.toHaveBeenCalled()
  })
})

describe('GET /api/v1/admin/stats', () => {
  function mockStats(): void {
    mockUserCount.mockResolvedValueOnce(100) // totalUsers
    mockUserCount.mockResolvedValueOnce(10) // totalCreators
    mockTipCount.mockResolvedValue(500)
    mockTipAggregate.mockResolvedValue({
      _sum: { amountStroops: BigInt(1_000_000_000) },
    })
    mockUserCount.mockResolvedValueOnce(50) // activeUsersLast30Days
    mockSubscriptionCount.mockResolvedValue(25)
    mockRefundCount.mockResolvedValue(5)
  }

  it('returns 401 without authorization', async () => {
    const res = await request(createApp()).get('/api/v1/admin/stats')

    expect(res.status).toBe(401)
  })

  it('returns 403 for non-admin users', async () => {
    mockAuth('user-1', 'user')
    const res = await request(createApp())
      .get('/api/v1/admin/stats')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(403)
  })

  it('returns platform statistics', async () => {
    mockAuth()
    mockStats()

    const res = await request(createApp())
      .get('/api/v1/admin/stats')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({
      totalUsers: 100,
      totalCreators: 10,
      totalTips: 500,
      totalSubscriptions: 25,
      totalRefunds: 5,
      activeUsersLast30Days: 50,
    })
    // bigint stroops are serialised as a decimal string.
    expect(res.body.data.totalTipAmountStroops).toBe('1000000000')
    expect(res.body.data.averageTipAmount).toBe('2000000')
  })

  it('handles zero tips gracefully', async () => {
    mockAuth()
    mockUserCount.mockResolvedValueOnce(10)
    mockUserCount.mockResolvedValueOnce(2)
    mockTipCount.mockResolvedValue(0)
    mockTipAggregate.mockResolvedValue({ _sum: { amountStroops: null } })
    mockUserCount.mockResolvedValueOnce(5)
    mockSubscriptionCount.mockResolvedValue(0)
    mockRefundCount.mockResolvedValue(0)

    const res = await request(createApp())
      .get('/api/v1/admin/stats')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.body.data.averageTipAmount).toBe('0')
    expect(res.body.data.totalTipAmountStroops).toBe('0')
  })
})

describe('POST /api/v1/admin/audit-log', () => {
  it('returns 401 without authorization', async () => {
    const res = await request(createApp()).post('/api/v1/admin/audit-log').send({ action: 'test' })

    expect(res.status).toBe(401)
  })

  it('returns 403 for non-admin users', async () => {
    mockAuth('user-1', 'user')
    const res = await request(createApp())
      .post('/api/v1/admin/audit-log')
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'test' })

    expect(res.status).toBe(403)
    expect(mockAuditLogCreate).not.toHaveBeenCalled()
  })

  it('creates an audit log entry attributed to the calling admin', async () => {
    mockAuth('admin-1', 'admin')

    const res = await request(createApp())
      .post('/api/v1/admin/audit-log')
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'suspend_user', target: 'user-1', metadata: { reason: 'spam' } })

    expect(res.status).toBe(201)
    expect(res.body.data.action).toBe('suspend_user')
    expect(mockAuditLogCreate).toHaveBeenCalledWith({
      data: {
        actor: 'admin-1',
        action: 'suspend_user',
        target: 'user-1',
        metadata: { reason: 'spam' },
      },
    })
  })

  it('defaults target and metadata when omitted', async () => {
    mockAuth()

    const res = await request(createApp())
      .post('/api/v1/admin/audit-log')
      .set('Authorization', 'Bearer valid-token')
      .send({ action: 'rotate_keys' })

    expect(res.status).toBe(201)
    expect(mockAuditLogCreate).toHaveBeenCalledWith({
      data: {
        actor: 'admin-1',
        action: 'rotate_keys',
        target: null,
        metadata: {},
      },
    })
  })

  it('rejects a body with no action', async () => {
    mockAuth()

    const res = await request(createApp())
      .post('/api/v1/admin/audit-log')
      .set('Authorization', 'Bearer valid-token')
      .send({ target: 'user-1' })

    expect(res.status).toBe(400)
    expect(mockAuditLogCreate).not.toHaveBeenCalled()
  })

  it('rejects an empty action', async () => {
    mockAuth()

    const res = await request(createApp())
      .post('/api/v1/admin/audit-log')
      .set('Authorization', 'Bearer valid-token')
      .send({ action: '' })

    expect(res.status).toBe(400)
    expect(mockAuditLogCreate).not.toHaveBeenCalled()
  })
})

describe('POST /api/v1/admin/jobs/:name/trigger', () => {
  it('returns 401 without authorization', async () => {
    const res = await request(createApp())
      .post('/api/v1/admin/jobs/analytics-daily/trigger')
      .send({ params: { date: '2026-09-24' } })

    expect(res.status).toBe(401)
    expect(mockTriggerManualJob).not.toHaveBeenCalled()
  })

  it('returns 403 for non-admin users', async () => {
    mockAuth('user-1', 'user')
    const res = await request(createApp())
      .post('/api/v1/admin/jobs/analytics-daily/trigger')
      .set('Authorization', 'Bearer valid-token')
      .send({ params: { date: '2026-09-24' } })

    expect(res.status).toBe(403)
    expect(mockTriggerManualJob).not.toHaveBeenCalled()
  })

  it('allows an admin to trigger a scheduled job with parameters', async () => {
    mockAuth('admin-1', 'admin')
    mockTriggerManualJob.mockResolvedValueOnce({
      queue: 'analytics-daily',
      jobName: 'rollup',
      jobId: 'manual:analytics-daily:rollup',
    })

    const res = await request(createApp())
      .post('/api/v1/admin/jobs/analytics-daily/trigger')
      .set('Authorization', 'Bearer valid-token')
      .send({ params: { date: '2026-09-24' } })

    expect(res.status).toBe(202)
    expect(mockTriggerManualJob).toHaveBeenCalledWith('analytics-daily', 'admin-1', {
      date: '2026-09-24',
    })
  })

  it('rejects an unknown job name', async () => {
    mockAuth('admin-1', 'admin')
    const res = await request(createApp())
      .post('/api/v1/admin/jobs/not-a-job/trigger')
      .set('Authorization', 'Bearer valid-token')
      .send({})

    expect(res.status).toBe(400)
    expect(mockTriggerManualJob).not.toHaveBeenCalled()
  })
})

describe('dead-letter job admin API (issue #1928)', () => {
  const DEAD_JOB = {
    id: 'dlq-1',
    queue: 'payout',
    jobId: 'job-1',
    jobName: 'sweep',
    data: {},
    failedReason: 'boom',
    attemptsMade: 3,
    failedAt: '2026-01-01T00:00:00.000Z',
  }

  it('requires the admin role', async () => {
    mockAuth('user-1', 'user')
    const res = await request(createApp())
      .get('/api/v1/admin/jobs/dead-letter')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(403)
    expect(mockListDeadLetters).not.toHaveBeenCalled()
  })

  it('lists dead jobs with validated filters', async () => {
    mockAuth()
    mockListDeadLetters.mockResolvedValueOnce([DEAD_JOB])

    const res = await request(createApp())
      .get('/api/v1/admin/jobs/dead-letter?queue=payout&jobName=sweep&from=2026-01-01&limit=10&offset=5')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.body.data).toEqual([DEAD_JOB])
    expect(res.body.pagination).toEqual({ limit: 10, offset: 5, count: 1 })
    expect(mockListDeadLetters).toHaveBeenCalledWith({
      queue: 'payout',
      jobName: 'sweep',
      from: new Date('2026-01-01'),
      limit: 10,
      offset: 5,
    })
  })

  it('rejects unknown list filters', async () => {
    mockAuth()
    const res = await request(createApp())
      .get('/api/v1/admin/jobs/dead-letter?status=failed')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(400)
    expect(mockListDeadLetters).not.toHaveBeenCalled()
  })

  it('requeues one dead job as the calling admin', async () => {
    mockAuth('admin-7')
    mockRequeueDeadLetter.mockResolvedValueOnce({
      id: 'dlq-1',
      queue: 'payout',
      jobName: 'sweep',
      jobId: 'dlq-requeue-dlq-1',
    })

    const res = await request(createApp())
      .post('/api/v1/admin/jobs/dead-letter/dlq-1/requeue')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(202)
    expect(res.body.data.jobId).toBe('dlq-requeue-dlq-1')
    expect(mockRequeueDeadLetter).toHaveBeenCalledWith('admin-7', 'dlq-1')
  })

  it('requeues every dead job of a queue', async () => {
    mockAuth()
    mockRequeueDeadLetterQueue.mockResolvedValueOnce({ queue: 'payout', requeued: 2, remaining: 0 })

    const res = await request(createApp())
      .post('/api/v1/admin/jobs/dead-letter/requeue')
      .set('Authorization', 'Bearer valid-token')
      .send({ queue: 'payout' })

    expect(res.status).toBe(202)
    expect(res.body.data).toEqual({ queue: 'payout', requeued: 2, remaining: 0 })
    expect(mockRequeueDeadLetterQueue).toHaveBeenCalledWith('admin-1', 'payout')
  })

  it('requires a queue to requeue all', async () => {
    mockAuth()
    const res = await request(createApp())
      .post('/api/v1/admin/jobs/dead-letter/requeue')
      .set('Authorization', 'Bearer valid-token')
      .send({})

    expect(res.status).toBe(400)
    expect(mockRequeueDeadLetterQueue).not.toHaveBeenCalled()
  })

  it('purges dead jobs older than N days', async () => {
    mockAuth()
    mockPurgeDeadLetters.mockResolvedValueOnce({ purged: 5, cutoff: new Date('2026-03-01T00:00:00Z') })

    const res = await request(createApp())
      .delete('/api/v1/admin/jobs/dead-letter?olderThanDays=30&queue=payout')
      .set('Authorization', 'Bearer valid-token')

    expect(res.status).toBe(200)
    expect(res.body.data.purged).toBe(5)
    expect(mockPurgeDeadLetters).toHaveBeenCalledWith('admin-1', { olderThanDays: 30, queue: 'payout' })
  })

  it('rejects a purge without a positive day count', async () => {
    mockAuth()
    for (const query of ['', '?olderThanDays=0', '?olderThanDays=abc']) {
      const res = await request(createApp())
        .delete(`/api/v1/admin/jobs/dead-letter${query}`)
        .set('Authorization', 'Bearer valid-token')
      expect(res.status).toBe(400)
    }
    expect(mockPurgeDeadLetters).not.toHaveBeenCalled()
  })
})
