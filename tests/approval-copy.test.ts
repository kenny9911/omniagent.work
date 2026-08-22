import { describe, expect, it } from "vitest";

import { dictionaries, type Locale } from "@/lib/i18n/dictionaries";

const expected: Record<Locale, {
  title: string;
  context: string;
  accept: string;
  noExecutionMarker: string;
  governanceMarker: string;
  noteMarker: string;
  stale: string[];
}> = {
  en: {
    title: "Accept the prepared artifact?",
    context: "Request context",
    accept: "Accept artifact",
    noExecutionMarker: "does not execute or authorize",
    governanceMarker: "does not execute or authorize",
    noteMarker: "no external action was authorized or executed",
    stale: ["Proposed action", "Review action", "Approve once", "consequential actions"],
  },
  "zh-CN": {
    title: "是否验收准备好的产物？",
    context: "请求上下文",
    accept: "验收产物",
    noExecutionMarker: "不会执行或授权",
    governanceMarker: "不会执行或授权",
    noteMarker: "未授权或执行任何外部操作",
    stale: ["拟执行操作", "审核操作", "仅本次批准", "重要操作"],
  },
  "zh-TW": {
    title: "是否驗收準備好的產物？",
    context: "要求脈絡",
    accept: "驗收產物",
    noExecutionMarker: "不會執行或授權",
    governanceMarker: "不會執行或授權",
    noteMarker: "未授權或執行任何外部操作",
    stale: ["建議操作", "審核操作", "僅核准本次", "重要操作"],
  },
  ja: {
    title: "準備された成果物を受け入れますか？",
    context: "依頼のコンテキスト",
    accept: "成果物を受け入れ",
    noExecutionMarker: "実行または許可",
    governanceMarker: "実行も許可も",
    noteMarker: "許可も実行もされていません",
    stale: ["提案された操作", "実行内容を確認", "今回のみ承認", "重要な操作"],
  },
  ko: {
    title: "준비된 결과물을 수락하시겠습니까?",
    context: "요청 맥락",
    accept: "결과물 수락",
    noExecutionMarker: "실행하거나 승인하지",
    governanceMarker: "실행하거나 승인하지",
    noteMarker: "승인되거나 실행되지 않았습니다",
    stale: ["제안된 작업", "작업 검토", "이번만 승인", "중요한 작업"],
  },
};

describe("artifact review copy", () => {
  for (const locale of Object.keys(expected) as Locale[]) {
    it(`keeps the ${locale} decision scoped to the prepared artifact`, () => {
      const dictionary = dictionaries[locale];
      const contract = expected[locale];
      const renderedApprovalCopy = JSON.stringify({
        approval: dictionary.approvals,
        dashboard: dictionary.dashboard.approvals,
        governance: dictionary.marketing.governance.approvalsBody,
        deployWarning: dictionary.builder.deploy.liveWarning,
      });

      expect(dictionary.approvals.detail.artifactTitle).toBe(contract.title);
      expect(dictionary.approvals.card.requestContext).toBe(contract.context);
      expect(dictionary.approvals.actions.approveOnce).toBe(contract.accept);
      expect(dictionary.approvals.detail.artifactBody).toContain(contract.noExecutionMarker);
      expect(dictionary.approvals.actions.acceptanceNote).toContain(contract.noteMarker);
      expect(dictionary.marketing.governance.approvalsBody).toContain(contract.governanceMarker);
      expect(dictionary.builder.deploy.liveWarning).toContain(contract.governanceMarker);
      for (const stale of contract.stale) expect(renderedApprovalCopy).not.toContain(stale);
    });
  }
});
