import { Request, Response, NextFunction } from "express";
import { z } from "zod";
import {
  BadRequestError,
  NotFoundError,
} from "../../common/errors/AppError.js";
import { prisma } from "../../db/prisma.js";
import {
  createChallenge,
  verifyChallenge,
  refreshToken as refreshTokens,
  revokeRefreshToken,
  getSessionMetadata,
  listSessions,
  revokeSession,
  revokeOtherSessions,
} from "./auth.service.js";
import { challengeSchema, verifySchema, refreshSchema } from "./auth.schema.js";
import type { AuthPayload } from "./auth.types.js";
import {
  assertMatchingCsrfToken,
  clearRefreshTokenCookies,
  cookieModeRequested,
  generateCsrfToken,
  refreshTokenFromRequest,
  setRefreshTokenCookies,
} from "./auth.cookies.js";

/** Origin supplied in the body wins; browsers always send an Origin header. */
function resolveOrigin(req: Request, bodyOrigin?: string): string | undefined {
  return bodyOrigin || req.get('origin') || undefined;
}

/**
 * POST /auth/challenge
 * Creates an authentication challenge for a Stellar wallet address.
 */
export async function challengeController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { stellarAddress, network, origin } = challengeSchema.parse(req.body);
    const response = await createChallenge(
      stellarAddress,
      network,
      req.ip,
      resolveOrigin(req, origin),
    );
    res.json(response);
  } catch (error) {
    if (error instanceof z.ZodError) {
      next(new BadRequestError("Invalid request body", error.issues));
    } else {
      next(error);
    }
  }
}

/**
 * POST /auth/verify
 * Verifies a signed challenge and returns JWT tokens.
 */
export async function verifyController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const { stellarAddress, signature, challenge, network, origin } =
      verifySchema.parse(req.body);
    const tokens = await verifyChallenge(
      stellarAddress,
      signature,
      challenge,
      network,
      req.ip,
      getSessionMetadata(req.get("user-agent"), req.ip),
      resolveOrigin(req, origin),
    );

    if (cookieModeRequested(req)) {
      const csrfToken = generateCsrfToken();
      setRefreshTokenCookies(res, tokens.refreshToken, csrfToken);
      // The refresh token is httpOnly now — never mirror it into the JSON body.
      res.json({ accessToken: tokens.accessToken, csrfToken, tokenType: "Bearer" });
      return;
    }

    res.json(tokens);
  } catch (error) {
    if (error instanceof z.ZodError) {
      next(new BadRequestError("Invalid request body", error.issues));
    } else {
      next(error);
    }
  }
}

/**
 * GET /auth/me
 * Returns the current authenticated user's profile summary.
 * Requires: authMiddleware (populates req.auth).
 */
export async function meController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth as AuthPayload;
    const user = await prisma.user.findUnique({
      where: { id: auth.userId },
      select: {
        id: true,
        stellarAddress: true,
        username: true,
        role: true,
        scopes: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new NotFoundError("User not found");
    }

    const payload = {
      id: user.id,
      stellarAddress: user.stellarAddress,
      username: user.username,
      role: user.role,
      scopes: user.scopes,
      createdAt: user.createdAt.toISOString(),
    };
    // Return both flat and wrapped for backward compatibility (tests expect flat, docs may expect data wrapper)
    res.json({
      ...payload,
      status: "success",
      data: payload,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /auth/refresh
 * Refreshes an access token using a refresh token.
 */
export async function refreshController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const fromCookie = refreshTokenFromRequest(req);
    let refreshToken: string;
    if (fromCookie) {
      // Cookie mode: require the double-submit CSRF token before rotating.
      assertMatchingCsrfToken(req);
      refreshToken = fromCookie;
    } else {
      refreshToken = refreshSchema.parse(req.body).refreshToken;
    }

    const tokens = await refreshTokens(
      refreshToken,
      getSessionMetadata(req.get("user-agent"), req.ip),
    );

    if (fromCookie) {
      const csrfToken = generateCsrfToken();
      setRefreshTokenCookies(res, tokens.refreshToken, csrfToken);
      res.json({ accessToken: tokens.accessToken, csrfToken, tokenType: "Bearer" });
      return;
    }

    res.json(tokens);
  } catch (error) {
    if (error instanceof z.ZodError) {
      next(new BadRequestError("Invalid request body", error.issues));
    } else {
      next(error);
    }
  }
}

/**
 * POST /auth/logout
 * Revokes the current refresh token.
 */
export async function logoutController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const fromCookie = refreshTokenFromRequest(req);
    const refreshToken = fromCookie ?? refreshSchema.parse(req.body).refreshToken;
    await revokeRefreshToken(refreshToken);
    if (fromCookie) clearRefreshTokenCookies(res);
    res.json({ message: "Logged out successfully" });
  } catch (error) {
    if (error instanceof z.ZodError) {
      next(new BadRequestError("Invalid request body", error.issues));
    } else {
      next(error);
    }
  }
}

export async function sessionsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth as AuthPayload;
    res.json({ sessions: await listSessions(auth.userId, auth.sessionId) });
  } catch (error) {
    next(error);
  }
}

export async function revokeSessionController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth as AuthPayload;
    await revokeSession(auth.userId, req.params.id);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
}

export async function revokeOtherSessionsController(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const auth = req.auth as AuthPayload;
    await revokeOtherSessions(auth.userId, auth.sessionId);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
}
