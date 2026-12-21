import { z } from "zod";

/**
 * Zod validation schemas for profiles endpoints.
 */

/** Max number of social links a creator may publish (issue #1897). */
export const MAX_PROFILE_LINKS = 5;

/** A single creator social link. Only https URLs are accepted (issue #1897). */
export const profileLinkSchema = z.object({
  type: z
    .string()
    .min(1)
    .max(30)
    .regex(/^[a-z0-9_-]+$/, "Link type must be lowercase letters, digits, - or _"),
  url: z
    .string()
    .url()
    .refine((value) => {
      try {
        return new URL(value).protocol === "https:";
      } catch {
        return false;
      }
    }, "Link URL must use https"),
}).strict();

/** Creator social links array, capped at MAX_PROFILE_LINKS. */
export const profileLinksSchema = z
  .array(profileLinkSchema)
  .max(MAX_PROFILE_LINKS, `At most ${MAX_PROFILE_LINKS} links are allowed`);

export const updateProfileSchema = z.object({
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_-]+$/)
    .optional(),
  displayName: z
    .string()
    .min(1)
    .max(50)
    .refine((value) => value.trim() === value, {
      message: "Display name cannot start or end with whitespace",
    })
    .optional(),
  bio: z.string().max(500).optional(),
  imageUrl: z.string().url().optional(),
  avatarCid: z.string().optional(),
  xHandle: z
    .string()
    .min(1)
    .max(15)
    .regex(/^[a-zA-Z0-9_]+$/)
    .optional(),
  links: profileLinksSchema.optional(),
}).strict();

export const profileIdSchema = z.object({
  id: z.string().min(1),
}).strict();

export const usernameSchema = z.object({
  username: z.string().min(1),
}).strict();

export const uploadProfileImageSchema = z.object({
  dataUrl: z.string().startsWith("data:"),
}).strict();

export type ProfileLinkInput = z.infer<typeof profileLinkSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ProfileIdInput = z.infer<typeof profileIdSchema>;
export type UsernameInput = z.infer<typeof usernameSchema>;
export type UploadProfileImageInput = z.infer<typeof uploadProfileImageSchema>;
