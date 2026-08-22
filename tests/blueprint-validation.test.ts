import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/llm/gateway", () => ({
  extractJson: (value: string) => JSON.parse(value) as unknown,
  generateWithGateway: vi.fn(),
}));

import type { GenerateResult } from "@/lib/llm/types";
import { generateWithGateway } from "@/lib/llm/gateway";
import {
  createFallbackBlueprint,
  generateBlueprint,
  type Blueprint,
  type BlueprintInput,
} from "@/lib/services/blueprint";

const input = {
  objective: "Prepare a governed onboarding plan for every new customer",
  businessContext: "The plan must be reviewable before any external action.",
  trigger: "Manual",
  systems: ["CRM"],
  approvalBoundary: "Review prepared artifacts before closing a run; external connector execution is disabled",
  locale: "en",
} satisfies BlueprintInput;

const gatewayResult: Omit<GenerateResult, "text"> = {
  provider: "openai",
  model: "blueprint-validation-test",
};

const generateWithGatewayMock = vi.mocked(generateWithGateway);
const invalidBlueprintCases: Array<[string, (blueprint: Blueprint) => void]> = [
  ["duplicate clarification question identifier", (blueprint) => {
    blueprint.questions[1].id = blueprint.questions[0].id;
  }],
  ["out-of-range agent index", (blueprint) => {
    blueprint.workflow.steps[0].agentIndex = blueprint.agents.length;
  }],
  ["duplicate step identifier", (blueprint) => {
    blueprint.workflow.steps[1].id = blueprint.workflow.steps[0].id;
  }],
  ["duplicate dependency", (blueprint) => {
    const dependency = blueprint.workflow.steps[2].needs[0];
    blueprint.workflow.steps[2].needs = [dependency, dependency];
  }],
  ["unknown dependency", (blueprint) => {
    blueprint.workflow.steps[2].needs = ["missing_step"];
  }],
  ["forward or cyclic dependency", (blueprint) => {
    blueprint.workflow.steps[0].needs = [blueprint.workflow.steps[1].id];
  }],
];

beforeEach(() => {
  generateWithGatewayMock.mockReset();
});

describe("generated blueprint relational validation", () => {
  it.each(invalidBlueprintCases)("falls back for an invalid %s", async (_label, mutate) => {
    const generated = structuredClone(createFallbackBlueprint(input));
    mutate(generated);
    generateWithGatewayMock.mockResolvedValue({ ...gatewayResult, text: JSON.stringify(generated) });

    const blueprint = await generateBlueprint("org_blueprint_validation", input);

    expect(blueprint).toMatchObject({ source: "mock", model: "deterministic-planner-v1" });
    expect(blueprint.workflow.steps.map((step) => step.id)).toEqual(["intake", "research", "prepare", "review"]);
  });

  it("accepts a valid generated workflow graph", async () => {
    const generated = createFallbackBlueprint(input);
    generateWithGatewayMock.mockResolvedValue({ ...gatewayResult, text: JSON.stringify(generated) });

    const blueprint = await generateBlueprint("org_blueprint_validation", input);

    expect(blueprint).toMatchObject({ source: "gateway", model: "openai/blueprint-validation-test" });
  });
});
