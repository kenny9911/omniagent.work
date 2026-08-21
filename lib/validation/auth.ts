import { z } from "zod";

export const invitationTokenSchema = z
  .string()
  .trim()
  .min(40)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/, "Invitation token has an invalid format");

export const signUpSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    email: z.email().trim().toLowerCase(),
    password: z.string().min(12).max(128),
    organizationName: z.string().trim().min(2).max(100).optional(),
    invitationToken: invitationTokenSchema.optional(),
    locale: z.enum(["en", "zh-CN", "zh-TW", "ja", "ko"]).default("en"),
  })
  .superRefine((input, context) => {
    if (!input.invitationToken && !input.organizationName) {
      context.addIssue({
        code: "custom",
        path: ["organizationName"],
        message: "Organization name is required without an invitation",
      });
    }
  });

export const signInSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1).max(128),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
