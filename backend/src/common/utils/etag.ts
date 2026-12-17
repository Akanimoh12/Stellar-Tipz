import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';

/** Bump when the serialized profile shape changes so cached ETags are invalidated. */
export const PROFILE_REPRESENTATION_VERSION = '1';

/** Weak ETag derived from a resource id, its updatedAt and the representation version. */
export function computeWeakEtag(
  id: string,
  updatedAt: string | Date,
  version = PROFILE_REPRESENTATION_VERSION,
): string {
  const ts = updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt;
  const digest = createHash('sha1').update(`${id}:${ts}:v${version}`).digest('base64url');
  return `W/"${digest}"`;
}

/** True when any entity tag in If-None-Match weakly matches `etag` (or is `*`). */
export function ifNoneMatchHits(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const strip = (t: string) => t.trim().replace(/^W\//, '');
  const target = strip(etag);
  return header.split(',').some((t) => t.trim() === '*' || strip(t) === target);
}

/** Sends `{ data: resource }` with a weak ETag, or an empty 304 if the client already has it. */
export function sendWithEtag(
  req: Request,
  res: Response,
  resource: { id: string; updatedAt: string | Date },
): void {
  const etag = computeWeakEtag(resource.id, resource.updatedAt);
  res.set('ETag', etag);
  res.set('Cache-Control', 'no-cache');
  if (ifNoneMatchHits(req.headers['if-none-match'], etag)) {
    res.status(304).end();
    return;
  }
  res.json({ data: resource });
}
