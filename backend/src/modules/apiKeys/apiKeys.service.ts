import { randomBytes, createHash, timingSafeEqual } from "crypto";
import { prisma } from "../../db/prisma.js";
import { logger } from "../../common/utils/logger.js";
import {
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
} from "../../common/errors/AppError.js";
import type {
  ApiKeyResponse,
  CreateApiKeyResponse,
  RotateApiKeyResponse,
  VerifyApiKeyOptions,
} from "./apiKeys.types.js";
import type { CreateApiKeyInput, RotateApiKeyInput } from "./apiKeys.schema.js";

const API_KEY_PREFIX_MARKER = "tkz_";
const API_KEY_PREFIX_LENGTH = 12;

/**
 * Hash a secret with a key-specific salt. Omitting the salt keeps verification
 * working for keys created before per-key salting (legacy unsalted SHA-256).
 */
export function hashApiKeySecret(secret: string, salt?: string): string {
  return createHash("sha256")
    .update(salt ? `${salt}:${secret}` : secret)
    .digest("hex");
}

/** Only this short identifier is ever stored/returned in plaintext. */
export function apiKeyPrefix(secret: string): string {
  return `${API_KEY_PREFIX_MARKER}${secret.slice(0, API_KEY_PREFIX_LENGTH)}`;
}

function generateApiKeySecret(): string {
  return randomBytes(32).toString("hex");
}

/** Creates fresh secret material; the secret is returned to the caller only once. */
function generateApiKeyMaterial(): {
  secret: string;
  salt: string;
  prefix: string;
  hashedKey: string;
} {
  const secret = generateApiKeySecret();
  const salt = randomBytes(16).toString("hex");
  return {
    secret,
    salt,
    prefix: apiKeyPrefix(secret),
    hashedKey: hashApiKeySecret(secret, salt),
  };
}

/** Constant-time hash comparison, including for mismatched lengths. */
function safeHashCompare(expected: string | null | undefined, actual: string): boolean {
  const candidate = typeof expected === "string" ? expected : "";
  if (candidate.length !== actual.length) {
    timingSafeEqual(Buffer.from(actual), Buffer.from(actual));
    return false;
  }
  return timingSafeEqual(Buffer.from(candidate), Buffer.from(actual));
}

type ApiKeyRow = {
  id: string;
  scopes: string[];
  prefix?: string | null;
  salt?: string | null;
  previousHashedKey?: string | null;
  previousSalt?: string | null;
  previousPrefix?: string | null;
  expiresAt?: Date | null;
  lastUsedAt?: Date | null;
  lastUsedIp?: string | null;
  usageCount?: number | null;
  createdAt: Date;
  updatedAt: Date;
};

function toApiKeyResponse(key: ApiKeyRow): ApiKeyResponse {
  return {
    id: key.id,
    scopes: key.scopes,
    prefix: key.prefix ?? undefined,
    expiresAt: key.expiresAt?.toISOString(),
    lastUsedAt: key.lastUsedAt?.toISOString(),
    lastUsedIp: key.lastUsedIp ?? undefined,
    usageCount: key.usageCount ?? 0,
    createdAt: key.createdAt.toISOString(),
    updatedAt: key.updatedAt.toISOString(),
  };
}

export async function createApiKey(
  userId: string,
  input: CreateApiKeyInput,
): Promise<CreateApiKeyResponse> {
  logger.info({ userId, scopes: input.scopes }, "Creating API key");

  const { secret, salt, prefix, hashedKey } = generateApiKeyMaterial();
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : undefined;

  const apiKey = await prisma.apiKey.create({
    data: {
      hashedKey,
      salt,
      prefix,
      scopes: input.scopes,
      expiresAt,
      createdById: userId,
    },
  });

  logger.info({ apiKeyId: apiKey.id, userId }, "API key created");

  return { ...toApiKeyResponse(apiKey as ApiKeyRow), secret };
}

export async function listApiKeys(userId: string): Promise<ApiKeyResponse[]> {
  logger.info({ userId }, "Listing API keys");

  const apiKeys = await prisma.apiKey.findMany({
    where: { createdById: userId, deletedAt: null },
    orderBy: { createdAt: "desc" },
  });

  return apiKeys.map((key) => toApiKeyResponse(key as ApiKeyRow));
}

export async function getApiKeyById(
  userId: string,
  id: string,
): Promise<ApiKeyResponse> {
  const apiKey = await prisma.apiKey.findUnique({ where: { id } });

  if (!apiKey || apiKey.deletedAt) {
    throw new NotFoundError("API key not found");
  }

  if (apiKey.createdById !== userId) {
    throw new ForbiddenError("You can only access your own API keys");
  }

  return toApiKeyResponse(apiKey as ApiKeyRow);
}

export async function rotateApiKey(
  userId: string,
  id: string,
  input: RotateApiKeyInput,
): Promise<RotateApiKeyResponse> {
  logger.info({ userId, apiKeyId: id }, "Rotating API key");

  const existing = await prisma.apiKey.findUnique({ where: { id } });

  if (!existing || existing.deletedAt) {
    throw new NotFoundError("API key not found");
  }

  if (existing.createdById !== userId) {
    throw new ForbiddenError("You can only rotate your own API keys");
  }

  const gracePeriodMinutes = input.gracePeriodMinutes ?? 60;
  const graceExpiresAt = new Date(
    Date.now() + gracePeriodMinutes * 60 * 1000,
  );

  const { secret, salt, prefix, hashedKey } = generateApiKeyMaterial();

  const rotated = await prisma.apiKey.update({
    where: { id },
    data: {
      hashedKey,
      salt,
      prefix,
      previousHashedKey: existing.hashedKey,
      previousSalt: existing.salt ?? null,
      previousPrefix: existing.prefix ?? null,
      previousGraceExpiresAt: graceExpiresAt,
    },
  });

  logger.info(
    { apiKeyId: id, userId, graceExpiresAt },
    "API key rotated",
  );

  return {
    id: rotated.id,
    scopes: rotated.scopes,
    prefix,
    secret,
    graceExpiresAt: graceExpiresAt.toISOString(),
    createdAt: rotated.createdAt.toISOString(),
  };
}

export async function deleteApiKey(userId: string, id: string): Promise<void> {
  const existing = await prisma.apiKey.findUnique({ where: { id } });

  if (!existing || existing.deletedAt) {
    throw new NotFoundError("API key not found");
  }

  if (existing.createdById !== userId) {
    throw new ForbiddenError("You can only delete your own API keys");
  }

  await prisma.apiKey.update({
    where: { id },
    data: { deletedAt: new Date() },
  });

  logger.info({ apiKeyId: id, userId }, "API key deleted");
}

export async function verifyApiKey(
  secret: string,
  options: VerifyApiKeyOptions = {},
): Promise<ApiKeyResponse> {
  const now = new Date();
  const prefix = apiKeyPrefix(secret);
  const expiryFilter = {
    deletedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
  };

  let apiKey: ApiKeyRow | null = null;

  // Look up by the short, non-secret prefix, then compare hashes in constant
  // time. Never query by a hash derived from user input.
  const current = await prisma.apiKey.findFirst({
    where: { prefix, ...expiryFilter },
    orderBy: { createdAt: "desc" },
  });
  if (
    current &&
    safeHashCompare(
      hashApiKeySecret(secret, (current as ApiKeyRow).salt ?? undefined),
      current.hashedKey,
    )
  ) {
    apiKey = current as ApiKeyRow;
  }

  if (!apiKey) {
    const previous = await prisma.apiKey.findFirst({
      where: {
        previousPrefix: prefix,
        previousGraceExpiresAt: { gt: now },
        ...expiryFilter,
      },
      orderBy: { createdAt: "desc" },
    });
    if (
      previous &&
      safeHashCompare(
        hashApiKeySecret(secret, (previous as ApiKeyRow).previousSalt ?? undefined),
        previous.previousHashedKey,
      )
    ) {
      apiKey = previous as ApiKeyRow;
    }
  }

  if (!apiKey) {
    // Legacy rows predate prefix/salt; they are verified by the old unsalted
    // hash until the key is rotated, so the migration is non-breaking.
    const legacyHash = hashApiKeySecret(secret);
    const legacy = await prisma.apiKey.findFirst({
      where: { hashedKey: legacyHash, ...expiryFilter },
      orderBy: { createdAt: "desc" },
    });
    if (legacy && safeHashCompare(legacyHash, legacy.hashedKey)) {
      apiKey = legacy as ApiKeyRow;
    }
  }

  if (!apiKey) {
    throw new UnauthorizedError("Invalid API key");
  }

  const updateData: Record<string, unknown> = {
    lastUsedAt: now,
    usageCount: { increment: 1 },
  };
  if (options.ipAddress) {
    updateData.lastUsedIp = options.ipAddress;
  }

  const updated = await prisma.apiKey.update({
    where: { id: apiKey.id },
    data: updateData as never,
  });

  const nextUsageCount =
    (updated as ApiKeyRow | undefined)?.usageCount ??
    ((apiKey as ApiKeyRow).usageCount ?? 0) + 1;
  const nextLastUsedIp =
    (updated as ApiKeyRow | undefined)?.lastUsedIp ??
    options.ipAddress ??
    (apiKey as ApiKeyRow).lastUsedIp ??
    undefined;

  return {
    ...toApiKeyResponse(apiKey),
    lastUsedAt: now.toISOString(),
    lastUsedIp: nextLastUsedIp,
    usageCount: nextUsageCount,
  };
}
