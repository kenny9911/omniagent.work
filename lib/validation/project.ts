import { z } from "zod";

const identifierSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, "Use letters, numbers, dots, colons, underscores, or hyphens");

const nonEmptyTrimmedString = (maximum: number) => z.string().trim().min(1).max(maximum);

const stringListSchema = (maximum: number) => z.array(nonEmptyTrimmedString(maximum)).max(50).default([]);

export const projectBriefSchema = z.object({
  problem: z.string().trim().max(2_000).default(""),
  audience: stringListSchema(160),
  outcomes: stringListSchema(500),
  scope: stringListSchema(500),
  nonGoals: stringListSchema(500),
  constraints: stringListSchema(500),
  successMetrics: stringListSchema(500),
  assumptions: stringListSchema(2_000),
  approvalPolicy: z.string().trim().max(2_000).default(""),
});

export const agentInputSchema = z.object({
  id: identifierSchema.optional(),
  name: nonEmptyTrimmedString(80),
  role: nonEmptyTrimmedString(120),
  goal: nonEmptyTrimmedString(2_000),
  model: nonEmptyTrimmedString(160).optional(),
  tools: z.array(nonEmptyTrimmedString(120)).max(50).default([]),
  guardrails: z.array(nonEmptyTrimmedString(500)).max(50).default([]),
  color: z.string().trim().regex(/^#[0-9a-f]{6}$/i, "Use a six-digit hex color").default("#D8FF52"),
  position: z.number().int().min(0).max(1_000).optional(),
});

export const workflowStepInputSchema = z.object({
  id: identifierSchema,
  name: nonEmptyTrimmedString(120),
  description: z.string().trim().max(2_000).default(""),
  agentId: identifierSchema,
  needs: z.array(identifierSchema).max(50).default([]),
  approval: z.enum(["none", "before_write", "always"]).default("none"),
  output: z.string().trim().max(500).default(""),
});

export const workflowInputSchema = z.object({
  name: nonEmptyTrimmedString(120),
  status: z.enum(["draft", "active", "archived"]).default("draft"),
  version: z.number().int().min(1).max(1_000_000).default(1),
  trigger: z.enum(["manual", "schedule", "webhook"]).default("manual"),
  acceptanceTests: z.array(nonEmptyTrimmedString(500)).max(50).default([]),
  steps: z.array(workflowStepInputSchema).min(1).max(100),
});

export const createProjectSchema = z
  .object({
    name: nonEmptyTrimmedString(120),
    summary: z.string().trim().max(1_000).default(""),
    objective: nonEmptyTrimmedString(4_000),
    stage: z.enum(["discovery", "brief", "design", "ready", "running"]).default("discovery"),
    brief: projectBriefSchema.optional(),
    agents: z.array(agentInputSchema).max(30).optional(),
    workflow: workflowInputSchema.optional(),
  })
  .superRefine((input, context) => {
    const suppliedAgentIds = new Set<string>();
    for (const [index, agent] of (input.agents ?? []).entries()) {
      if (!agent.id) continue;
      if (suppliedAgentIds.has(agent.id)) {
        context.addIssue({
          code: "custom",
          path: ["agents", index, "id"],
          message: "Agent identifiers must be unique",
        });
      }
      suppliedAgentIds.add(agent.id);
    }

    if (!input.workflow) return;
    if (!input.agents?.length || input.agents.some((agent) => !agent.id)) {
      context.addIssue({
        code: "custom",
        path: ["workflow"],
        message: "Custom workflows require agents with explicit identifiers",
      });
      return;
    }

    const stepIds = new Set<string>();
    for (const [index, step] of input.workflow.steps.entries()) {
      if (stepIds.has(step.id)) {
        context.addIssue({ code: "custom", path: ["workflow", "steps", index, "id"], message: "Step identifiers must be unique" });
      }
      stepIds.add(step.id);
      if (!suppliedAgentIds.has(step.agentId)) {
        context.addIssue({
          code: "custom",
          path: ["workflow", "steps", index, "agentId"],
          message: "Workflow steps must reference an agent in this project",
        });
      }
    }

    const dependencies = new Map(input.workflow.steps.map((step) => [step.id, step.needs]));
    for (const [index, step] of input.workflow.steps.entries()) {
      for (const dependency of step.needs) {
        if (!stepIds.has(dependency)) {
          context.addIssue({
            code: "custom",
            path: ["workflow", "steps", index, "needs"],
            message: `Unknown dependency: ${dependency}`,
          });
        }
        if (dependency === step.id) {
          context.addIssue({
            code: "custom",
            path: ["workflow", "steps", index, "needs"],
            message: "A workflow step cannot depend on itself",
          });
        }
      }
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const hasCycle = (stepId: string): boolean => {
      if (visiting.has(stepId)) return true;
      if (visited.has(stepId)) return false;
      visiting.add(stepId);
      for (const dependency of dependencies.get(stepId) ?? []) {
        if (dependencies.has(dependency) && hasCycle(dependency)) return true;
      }
      visiting.delete(stepId);
      visited.add(stepId);
      return false;
    };
    if (input.workflow.steps.some((step) => hasCycle(step.id))) {
      context.addIssue({ code: "custom", path: ["workflow", "steps"], message: "Workflow dependencies must be acyclic" });
    }
  });

export const updateProjectSchema = z
  .object({
    name: nonEmptyTrimmedString(120).optional(),
    summary: z.string().trim().max(1_000).optional(),
    objective: nonEmptyTrimmedString(4_000).optional(),
    stage: z.enum(["discovery", "brief", "design", "ready", "running"]).optional(),
    brief: projectBriefSchema.nullable().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, "Provide at least one project field to update");

export const projectIdentifierSchema = identifierSchema;

export const providerCreateSchema = z
  .object({
    provider: z.enum(["openai", "anthropic", "google", "openrouter", "custom"]),
    label: nonEmptyTrimmedString(80),
    baseUrl: z.url().trim().max(2_048).nullable().optional(),
    apiKey: z.string().trim().min(1).max(4_096).optional(),
    defaultModel: nonEmptyTrimmedString(160),
    enabled: z.boolean().default(true),
    isDefault: z.boolean().default(false),
  })
  .refine((input) => !input.isDefault || input.enabled, {
    path: ["isDefault"],
    message: "A disabled provider cannot be the default",
  })
  .refine((input) => input.provider !== "custom" || Boolean(input.baseUrl), {
    path: ["baseUrl"],
    message: "A custom provider requires a base URL",
  });

export const providerUpdateSchema = z
  .object({
    id: identifierSchema,
    label: nonEmptyTrimmedString(80).optional(),
    baseUrl: z.url().trim().max(2_048).nullable().optional(),
    apiKey: z.string().trim().min(1).max(4_096).nullable().optional(),
    defaultModel: nonEmptyTrimmedString(160).optional(),
    enabled: z.boolean().optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "id"), "Provide at least one provider field to update")
  .refine((input) => !(input.isDefault && input.enabled === false), {
    path: ["isDefault"],
    message: "A disabled provider cannot be the default",
  });

export const profileUpdateSchema = z
  .object({
    name: nonEmptyTrimmedString(80).optional(),
    locale: z.enum(["en", "zh-CN", "zh-TW", "ja", "ko"]).optional(),
    avatarUrl: z.url().trim().max(2_048).nullable().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, "Provide at least one profile field to update");

export const memberInviteSchema = z.object({
  email: z.email().trim().toLowerCase(),
  role: z.enum(["owner", "admin", "builder", "viewer"]).default("viewer"),
  locale: z.enum(["en", "zh-CN", "zh-TW", "ja", "ko"]).optional(),
});

export const memberUpdateSchema = z
  .object({
    userId: identifierSchema,
    role: z.enum(["owner", "admin", "builder", "viewer"]).optional(),
    status: z.enum(["active", "suspended"]).optional(),
  })
  .refine((input) => input.role !== undefined || input.status !== undefined, "Provide a role or status to update");

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ProviderCreateInput = z.infer<typeof providerCreateSchema>;
export type ProviderUpdateInput = z.infer<typeof providerUpdateSchema>;
export type ProfileUpdateInput = z.infer<typeof profileUpdateSchema>;
export type MemberInviteInput = z.infer<typeof memberInviteSchema>;
export type MemberUpdateInput = z.infer<typeof memberUpdateSchema>;
