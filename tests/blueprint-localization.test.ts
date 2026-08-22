import { describe, expect, it } from "vitest";

import type { Locale } from "@/lib/i18n/config";
import { createFallbackBlueprint, type BlueprintInput } from "@/lib/services/blueprint";

const objectives: Record<Locale, string> = {
  en: "Build a governed onboarding workflow for new customers",
  "zh-CN": "为新客户构建一个受治理的入职工作流",
  "zh-TW": "為新客戶建立一個受治理的導入工作流程",
  ja: "新規顧客向けに管理されたオンボーディングを構築する",
  ko: "신규 고객을 위한 관리형 온보딩 워크플로를 구축합니다",
};

describe("deterministic blueprint localization", () => {
  for (const locale of Object.keys(objectives) as Locale[]) {
    it(`returns a complete ${locale} fallback`, () => {
      const input: BlueprintInput = {
        objective: objectives[locale],
        businessContext: "",
        trigger: "Manual or event-based trigger to be confirmed",
        systems: [],
        approvalBoundary: "Require approval before external writes",
        locale,
      };
      const blueprint = createFallbackBlueprint(input);
      expect(blueprint).toMatchObject({ source: "mock", model: "deterministic-planner-v1" });
      expect(blueprint.questions).toHaveLength(4);
      expect(blueprint.agents).toHaveLength(3);
      expect(blueprint.workflow.steps).toHaveLength(4);
      expect(blueprint.acceptanceTests).toHaveLength(4);
      expect(blueprint.workflow.steps.at(-1)).toMatchObject({ id: "review", approval: "always" });
      expect(blueprint.agents.at(-1)?.tools).toContain("prepare_artifact");
      expect(blueprint.agents.at(-1)?.tools).not.toContain("propose_action");
      expect(blueprint.questions.every((question) => question.question && question.why && question.defaultAnswer)).toBe(true);
      expect(blueprint.workflow.steps.every((step) => step.name && step.description && step.output)).toBe(true);
      const completeBlueprint = JSON.stringify(blueprint);
      expect(completeBlueprint).not.toContain("Execute or hand off");
      expect(completeBlueprint).not.toContain("After approval, perform the action");
      if (locale !== "en") {
        const visibleCopy = JSON.stringify({
          userStory: blueprint.userStory,
          questions: blueprint.questions,
          brief: blueprint.brief,
          agents: blueprint.agents,
          steps: blueprint.workflow.steps,
          acceptanceTests: blueprint.acceptanceTests,
          estimate: blueprint.estimatedRun,
        });
        expect(visibleCopy).not.toContain("What measurable result");
        expect(visibleCopy).not.toContain("Frame the outcome");
        expect(visibleCopy).not.toContain("Approved business sources");
      }
    });
  }
});
