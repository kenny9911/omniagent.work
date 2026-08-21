import { z } from "zod";

export const createRunSchema = z.object({
  projectId: z.string().trim().min(1).max(128),
  workflowId: z.string().trim().min(1).max(128).nullable().optional(),
  input: z.string().trim().min(3).max(10_000),
  mode: z.enum(["safe", "sandbox", "live"]).default("safe"),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  note: z.string().trim().max(2_000).default(""),
});
