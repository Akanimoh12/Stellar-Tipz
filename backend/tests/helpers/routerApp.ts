import express, { type Express, type Router } from 'express';
import { errorHandler, notFoundHandler } from '../../src/common/middleware/errorHandler.js';

/** Minimal app mounting only the given routers under /api/v1, for focused route tests. */
export function routerApp(mounts: Record<string, Router>): Express {
  const app = express();
  app.use(express.json());
  for (const [path, router] of Object.entries(mounts)) app.use(`/api/v1${path}`, router);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
