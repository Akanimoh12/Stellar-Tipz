import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/db/prisma.js', () => ({
  prisma: {},
  prismaRead: {},
  prismaIncludingDeleted: {},
}));

vi.mock('../src/db/redis.js', () => ({
  redis: { ping: vi.fn().mockResolvedValue('PONG'), status: 'ready', info: vi.fn().mockResolvedValue('') },
}));

vi.mock('../src/common/middleware/rateLimiter.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/common/middleware/rateLimiter.js')>()),
  globalRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
  mutationRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
  authRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
  ipfsUploadRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
  searchRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import { createV1Router } from '../src/api/v1.routes.js';
import { openApiDocument } from '../docs/openapi.js';
import { env } from '../src/config/env.js';

// Import route modules so they register their OpenAPI paths (side-effect registration).
import '../src/modules/notifications/notifications.routes.js';
import '../src/modules/webhooks/webhooks.routes.js';
import '../src/modules/admin/admin.routes.js';
import '../src/modules/moderation/moderation.routes.js';
import '../src/modules/email/email.routes.js';
import '../src/modules/search/search.routes.js';
import '../src/modules/discovery/discovery.routes.js';
import '../src/modules/stats/stats.routes.js';
import '../src/modules/leaderboard/leaderboard.routes.js';
import '../src/modules/withdrawals/withdrawals.routes.js';
import '../src/modules/streaks/streaks.routes.js';
import '../src/modules/apiKeys/apiKeys.routes.js';
import '../src/modules/credit/credit.routes.js';
import '../src/modules/x/x.routes.js';
import '../src/modules/og/og.routes.js';
import '../src/modules/refunds/refunds.routes.js';
import '../src/modules/ipfs/ipfs.routes.js';
import '../src/modules/privacy/privacy.routes.js';
import '../src/modules/profiles/profiles.routes.js';
import '../src/modules/auth/auth.routes.js';
import '../src/modules/financial/index.js';

type RouteRecord = { method: string; path: string };

function normalizePath(base: string, path: string): string {
  const joined = `${base}/${path}`.replace(/\/+/g, '/').replace(/\/$/, '') || '/';
  return joined.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function decodeMountPath(layer: any): string {
  if (typeof layer.path === 'string' && layer.path !== '/') return layer.path;
  const keys: Array<{ name: string }> = layer.keys ?? [];
  const source: string = layer.regexp?.source ?? '';
  if (source === '^\\/?$' || source === '^\\/?(?=\\/|$)' || source === '^$') return '/';

  // Express mount regexp: /^\/analytics\/?(?=\/|$)/i
  const m = source.match(/^\^\\\/(.*)\\\/\?\(\?=\\\/\|\$\)/i) || source.match(/^\^\\\/(.*)\\\/?$/i);
  if (m && m[1]) {
    let p = '/' + m[1].replace(/\\\//g, '/').replace(/\\\./g, '.');
    for (const key of keys) {
      p = p.replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/, `:${key.name}`);
    }
    p = p.replace(/\/\?$/, '');
    return p === '/' ? '' : p;
  }

  if (keys.length > 0 && typeof layer.path === 'string') return layer.path;
  return '';
}

function enumerateMounts(router: any, base = ''): RouteRecord[] {
  const routes: RouteRecord[] = [];
  const stack = router?.stack ?? [];
  for (const layer of stack) {
    if (layer.route) {
      const raw = layer.route.path;
      const paths = Array.isArray(raw) ? raw : [raw];
      for (const p of paths) {
        const routePath = normalizePath(base, p ?? '');
        const methods = layer.route.methods ?? {};
        for (const method of Object.keys(methods)) {
          if (methods[method]) routes.push({ method: method.toUpperCase(), path: routePath });
        }
      }
    } else if (layer.name === 'router' && layer.handle?.stack) {
      const mount = decodeMountPath(layer);
      const nextBase = mount === '/' ? base : normalizePath(base, mount);
      routes.push(...enumerateMounts(layer.handle, nextBase));
    }
  }
  return routes;
}

function toSpecPath(routePath: string): string {
  const base = env.API_BASE_PATH.replace(/\/$/, '');
  if (routePath === '/') return base;
  return `${base}${routePath}`.replace(/\/+/g, '/');
}

describe('OpenAPI contract (issue #1917)', () => {
  it('documents every mounted v1 route and has no orphaned spec paths', () => {
    const router = createV1Router();
    const mounted = enumerateMounts(router).map((r) => ({ ...r, specPath: toSpecPath(r.path) }));

    const isPublicApiRoute = (p: string) =>
      p.startsWith(env.API_BASE_PATH) && !p.includes('/docs');

    // Routes intentionally undocumented or mounted outside v1 API docs.
    const allowUndocumented = new Set<string>([
      // docs endpoints are self-describing
    ]);

    const documentedAppRoutes = mounted.filter((r) => isPublicApiRoute(r.specPath));

    const specPaths = openApiDocument.paths as Record<string, Record<string, unknown>>;
    const undocumented = documentedAppRoutes.filter((r) => {
      const key = `${r.method} ${r.specPath}`;
      if (allowUndocumented.has(key)) return false;
      const pathItem = specPaths[r.specPath];
      return !pathItem || !pathItem[r.method.toLowerCase()];
    });

    const mountedKeys = new Set(documentedAppRoutes.map((r) => `${r.method} ${r.specPath}`));
    const orphaned: string[] = [];
    for (const [path, methods] of Object.entries(specPaths)) {
      if (!isPublicApiRoute(path)) continue;
      for (const method of Object.keys(methods)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
        const key = `${method.toUpperCase()} ${path}`;
        if (!mountedKeys.has(key)) orphaned.push(key);
      }
    }

    expect(undocumented, `Undocumented routes:\n${undocumented.map((r) => `${r.method} ${r.specPath}`).join('\n')}`).toEqual([]);
    expect(orphaned, `Orphaned spec paths:\n${orphaned.join('\n')}`).toEqual([]);
  });
});
