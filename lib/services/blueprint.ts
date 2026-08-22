import { z } from "zod";
import type { Locale } from "@/lib/i18n/config";
import { extractJson, generateWithGateway } from "@/lib/llm/gateway";

export const blueprintInputSchema = z.object({
  objective: z.string().trim().min(15).max(5000),
  businessContext: z.string().trim().max(4000).default(""),
  trigger: z.string().trim().max(500).default("Manual or event-based trigger to be confirmed"),
  systems: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  approvalBoundary: z.string().trim().max(1000).default("Review prepared artifacts before closing a run; external connector execution is disabled"),
  locale: z.enum(["en", "zh-CN", "zh-TW", "ja", "ko"]).default("en"),
});

const blueprintIdentifierSchema = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const blueprintText = (maximum: number) => z.string().trim().min(1).max(maximum);

const blueprintSchema = z.object({
  title: z.string().min(2).max(100),
  summary: z.string().min(10).max(500),
  userStory: z.string().min(10).max(800),
  questions: z.array(z.object({
    id: blueprintIdentifierSchema,
    question: blueprintText(500),
    why: blueprintText(500),
    defaultAnswer: blueprintText(1_000),
  })).min(3).max(6),
  brief: z.object({
    problem: z.string().trim().max(2_000),
    audience: z.array(blueprintText(160)).min(1).max(50),
    outcomes: z.array(blueprintText(500)).min(2).max(50),
    scope: z.array(blueprintText(500)).min(2).max(50),
    nonGoals: z.array(blueprintText(500)).min(1).max(50),
    constraints: z.array(blueprintText(500)).min(1).max(50),
    successMetrics: z.array(blueprintText(500)).min(2).max(50),
    assumptions: z.array(blueprintText(2_000)).max(50),
    approvalPolicy: z.string().trim().max(2_000),
  }),
  agents: z.array(z.object({
    name: blueprintText(80),
    role: blueprintText(120),
    goal: blueprintText(2_000),
    model: blueprintText(160),
    tools: z.array(blueprintText(120)).max(50),
    guardrails: z.array(blueprintText(500)).max(50),
    color: z.string().trim().regex(/^#[0-9a-f]{6}$/i),
  })).min(2).max(6),
  workflow: z.object({
    name: blueprintText(120),
    trigger: z.enum(["manual", "schedule", "webhook"]),
    steps: z.array(z.object({
      id: blueprintIdentifierSchema,
      name: blueprintText(120),
      description: z.string().trim().max(2_000),
      agentIndex: z.number().int().min(0).max(5),
      needs: z.array(blueprintIdentifierSchema).max(50),
      approval: z.enum(["none", "before_write", "always"]),
      output: z.string().trim().max(500),
    })).min(2).max(10),
  }),
  acceptanceTests: z.array(blueprintText(500)).min(3).max(50),
  estimatedRun: z.object({ latency: blueprintText(200), cost: blueprintText(500), notes: blueprintText(1_000) }),
}).superRefine((blueprint, context) => {
  const questionIds = new Set<string>();
  for (const [questionIndex, question] of blueprint.questions.entries()) {
    if (questionIds.has(question.id)) {
      context.addIssue({
        code: "custom",
        path: ["questions", questionIndex, "id"],
        message: `Duplicate clarification question identifier: ${question.id}`,
      });
    }
    questionIds.add(question.id);
  }

  const stepIndexes = new Map<string, number>();
  for (const [stepIndex, step] of blueprint.workflow.steps.entries()) {
    if (stepIndexes.has(step.id)) {
      context.addIssue({
        code: "custom",
        path: ["workflow", "steps", stepIndex, "id"],
        message: `Duplicate workflow step identifier: ${step.id}`,
      });
    } else {
      stepIndexes.set(step.id, stepIndex);
    }
  }

  for (const [stepIndex, step] of blueprint.workflow.steps.entries()) {
    if (step.agentIndex >= blueprint.agents.length) {
      context.addIssue({
        code: "custom",
        path: ["workflow", "steps", stepIndex, "agentIndex"],
        message: `Agent index ${step.agentIndex} does not reference a generated agent`,
      });
    }

    const dependencies = new Set<string>();
    for (const [dependencyIndex, dependency] of step.needs.entries()) {
      if (dependencies.has(dependency)) {
        context.addIssue({
          code: "custom",
          path: ["workflow", "steps", stepIndex, "needs", dependencyIndex],
          message: `Duplicate workflow dependency: ${dependency}`,
        });
        continue;
      }
      dependencies.add(dependency);

      const referencedStepIndex = stepIndexes.get(dependency);
      if (referencedStepIndex === undefined) {
        context.addIssue({
          code: "custom",
          path: ["workflow", "steps", stepIndex, "needs", dependencyIndex],
          message: `Unknown workflow dependency: ${dependency}`,
        });
      } else if (referencedStepIndex >= stepIndex) {
        context.addIssue({
          code: "custom",
          path: ["workflow", "steps", stepIndex, "needs", dependencyIndex],
          message: `Workflow dependency ${dependency} must reference an earlier step`,
        });
      }
    }
  }
});

export type BlueprintInput = z.infer<typeof blueprintInputSchema>;
export type Blueprint = z.infer<typeof blueprintSchema> & { source: "gateway" | "mock"; model: string };

type DefaultAnswerSource = "metric" | "systems" | "approval" | "exception";

interface FallbackCopy {
  title: string;
  audience: string;
  metric: string;
  review: string;
  unknown: string;
  defaultSystems: string;
  defaultTrigger: string;
  defaultApproval: string;
  userStory(objective: string): string;
  questions: Array<{ id: string; question: string; why: string; defaultAnswer: DefaultAnswerSource }>;
  exception: string;
  scope: string[];
  nonGoals: string[];
  leastPrivilege: string;
  auditTrail: string;
  approvalMetric: string;
  agents: Array<{ role: string; goal: string; guardrails: string[] }>;
  steps: Array<{
    id: string;
    name: string;
    description: string;
    agentIndex: number;
    needs: string[];
    approval: "none" | "before_write" | "always";
    output: string;
  }>;
  acceptanceTests: string[];
  estimatedRun: { latency: string; cost: string; notes: string };
}

const localized: Record<Locale, FallbackCopy> = {
  en: {
    title: "Outcome operations",
    audience: "Business operator",
    metric: "Reduce manual handling time by at least 60%",
    review: "Human reviewer",
    unknown: "Confirm the live data sources before deployment",
    defaultSystems: "Approved business sources",
    defaultTrigger: "Manual or event-based trigger to be confirmed",
    defaultApproval: "Review prepared artifacts before closing a run; external connector execution is disabled",
    userStory: (objective) => `As a business operator, I want OmniAgent to ${objective.charAt(0).toLowerCase()}${objective.slice(1)}, producing a reviewable artifact while keeping external connector actions outside this release.`,
    questions: [
      { id: "success", question: "What measurable result would make this workflow successful?", why: "This becomes the acceptance test.", defaultAnswer: "metric" },
      { id: "source", question: "Which system is the source of truth?", why: "Agents need a clear evidence boundary.", defaultAnswer: "systems" },
      { id: "approval", question: "Which prepared artifacts require human sign-off?", why: "This determines the artifact review policy.", defaultAnswer: "approval" },
      { id: "exception", question: "What must the workflow never do?", why: "Explicit non-goals prevent unsafe scope growth.", defaultAnswer: "exception" },
    ],
    exception: "Never send, delete, purchase, publish, or authorize an external system change",
    scope: ["Collect and validate the required context", "Prepare a traceable recommendation", "Prepare artifacts for human handoff without external execution"],
    nonGoals: ["External writes or connector execution", "Decisions outside the reviewed outcome"],
    leastPrivilege: "Use least-privilege tool access",
    auditTrail: "Preserve a run audit trail",
    approvalMetric: "100% of artifact decisions are recorded without external execution",
    agents: [
      { role: "Conductor", goal: "Frame the outcome, delegate the work, and enforce the approved brief.", guardrails: ["Never widen scope silently"] },
      { role: "Context researcher", goal: "Gather current evidence from approved sources and cite every material claim.", guardrails: ["Read only", "Cite sources"] },
      { role: "Artifact producer", goal: "Prepare a reviewable result and never execute or authorize an external system change.", guardrails: ["Artifact acceptance is sign-off only"] },
    ],
    steps: [
      { id: "intake", name: "Frame the outcome", description: "Normalize the request, validate scope, and surface missing decisions.", agentIndex: 0, needs: [], approval: "none", output: "Validated work order" },
      { id: "research", name: "Gather evidence", description: "Read approved systems and build a cited context pack.", agentIndex: 1, needs: ["intake"], approval: "none", output: "Evidence pack" },
      { id: "prepare", name: "Prepare the artifact", description: "Create the requested result and a traceable review package.", agentIndex: 2, needs: ["research"], approval: "before_write", output: "Reviewable artifact" },
      { id: "review", name: "Record artifact decision", description: "Record acceptance or rejection and close the run without external execution.", agentIndex: 2, needs: ["prepare"], approval: "always", output: "Audited artifact decision" },
    ],
    acceptanceTests: ["All required evidence is present and attributed", "No external connector action is authorized or executed", "A failed tool call produces a resumable run", "The prepared artifact matches the reviewed success measure"],
    estimatedRun: { latency: "2–8 minutes", cost: "Depends on selected model route and context size", notes: "A sandbox run will produce a measured estimate before operator handoff." },
  },
  "zh-CN": {
    title: "目标运营工作流",
    audience: "业务运营人员",
    metric: "将人工处理时间至少缩短 60%",
    review: "人工审核员",
    unknown: "部署前确认实际数据来源",
    defaultSystems: "已批准的业务数据源",
    defaultTrigger: "手动触发，或待确认的业务事件",
    defaultApproval: "运行关闭前审核准备好的产物；外部连接器执行保持禁用",
    userStory: (objective) => `作为业务运营人员，我希望 OmniAgent 能够${objective}，生成可审核产物，并确保外部连接器操作不属于此版本的执行范围。`,
    questions: [
      { id: "success", question: "什么可衡量的结果代表此工作流成功？", why: "此答案将成为验收标准。", defaultAnswer: "metric" },
      { id: "source", question: "哪个系统是权威数据源？", why: "代理需要明确的证据边界。", defaultAnswer: "systems" },
      { id: "approval", question: "哪些准备好的产物需要人工签核？", why: "此答案决定产物审核策略。", defaultAnswer: "approval" },
      { id: "exception", question: "工作流绝不能做什么？", why: "明确的非目标可防止范围被不安全地扩大。", defaultAnswer: "exception" },
    ],
    exception: "绝不发送、删除、购买、发布或授权外部系统变更",
    scope: ["收集并验证所需上下文", "准备可追溯的建议", "在不执行外部操作的前提下准备产物供人工交接"],
    nonGoals: ["外部写入或连接器执行", "超出已审核目标的决策"],
    leastPrivilege: "仅授予工具完成任务所需的最低权限",
    auditTrail: "保留完整的运行审计记录",
    approvalMetric: "100% 的产物决策均被记录且不发生外部执行",
    agents: [
      { role: "协调主管", goal: "明确目标、分派工作并执行已批准的简报。", guardrails: ["不得静默扩大范围"] },
      { role: "上下文研究员", goal: "从已批准的数据源收集最新证据，并为重要结论提供出处。", guardrails: ["只读", "标注来源"] },
      { role: "产物制作员", goal: "准备可审核结果，绝不执行或授权外部系统变更。", guardrails: ["产物验收仅代表签核"] },
    ],
    steps: [
      { id: "intake", name: "明确目标", description: "规范请求、验证范围并指出缺失的决策。", agentIndex: 0, needs: [], approval: "none", output: "已验证的工作单" },
      { id: "research", name: "收集证据", description: "读取已批准的系统并建立带出处的上下文包。", agentIndex: 1, needs: ["intake"], approval: "none", output: "证据包" },
      { id: "prepare", name: "准备产物", description: "创建所需结果和可追溯的审核资料包。", agentIndex: 2, needs: ["research"], approval: "before_write", output: "可审核产物" },
      { id: "review", name: "记录产物决策", description: "记录验收或拒绝并关闭运行，不执行任何外部操作。", agentIndex: 2, needs: ["prepare"], approval: "always", output: "已审计的产物决策" },
    ],
    acceptanceTests: ["所有必需证据均已提供并标注来源", "不会授权或执行外部连接器操作", "工具调用失败后仍可恢复运行", "准备好的产物符合已审核的成功标准"],
    estimatedRun: { latency: "2–8 分钟", cost: "取决于所选模型路由和上下文大小", notes: "沙盒运行会在交接给操作人员前给出实测估算。" },
  },
  "zh-TW": {
    title: "成果營運工作流程",
    audience: "業務營運人員",
    metric: "將人工處理時間至少縮短 60%",
    review: "人工審核者",
    unknown: "部署前確認實際資料來源",
    defaultSystems: "已核准的業務資料來源",
    defaultTrigger: "手動觸發，或待確認的業務事件",
    defaultApproval: "關閉執行前審核準備好的產物；外部連接器執行維持停用",
    userStory: (objective) => `身為業務營運人員，我希望 OmniAgent 能夠${objective}，產生可審核產物，並確保外部連接器操作不在此版本的執行範圍內。`,
    questions: [
      { id: "success", question: "什麼可衡量的結果代表此工作流程成功？", why: "此答案將成為驗收標準。", defaultAnswer: "metric" },
      { id: "source", question: "哪個系統是權威資料來源？", why: "代理需要明確的證據邊界。", defaultAnswer: "systems" },
      { id: "approval", question: "哪些準備好的產物需要人工簽核？", why: "此答案決定產物審核政策。", defaultAnswer: "approval" },
      { id: "exception", question: "工作流程絕不能做什麼？", why: "明確的非目標可防止範圍被不安全地擴大。", defaultAnswer: "exception" },
    ],
    exception: "絕不傳送、刪除、購買、發布或授權外部系統變更",
    scope: ["收集並驗證所需脈絡", "準備可追溯的建議", "在不執行外部操作的前提下準備產物供人工交接"],
    nonGoals: ["外部寫入或連接器執行", "超出已審核成果的決策"],
    leastPrivilege: "僅授予工具完成任務所需的最低權限",
    auditTrail: "保留完整的執行稽核紀錄",
    approvalMetric: "100% 的產物決策皆被記錄且不發生外部執行",
    agents: [
      { role: "協調主管", goal: "釐清成果、分派工作並執行已核准的簡報。", guardrails: ["不得默默擴大範圍"] },
      { role: "脈絡研究員", goal: "從已核准的來源收集最新證據，並為重要結論標註出處。", guardrails: ["唯讀", "標註來源"] },
      { role: "產物製作員", goal: "準備可審核成果，絕不執行或授權外部系統變更。", guardrails: ["產物驗收僅代表簽核"] },
    ],
    steps: [
      { id: "intake", name: "釐清成果", description: "整理請求、驗證範圍並指出缺少的決策。", agentIndex: 0, needs: [], approval: "none", output: "已驗證的工作單" },
      { id: "research", name: "收集證據", description: "讀取已核准的系統並建立附來源的脈絡包。", agentIndex: 1, needs: ["intake"], approval: "none", output: "證據包" },
      { id: "prepare", name: "準備產物", description: "建立所需成果和可追溯的審核資料包。", agentIndex: 2, needs: ["research"], approval: "before_write", output: "可審核產物" },
      { id: "review", name: "記錄產物決策", description: "記錄驗收或拒絕並關閉執行，不執行任何外部操作。", agentIndex: 2, needs: ["prepare"], approval: "always", output: "已稽核的產物決策" },
    ],
    acceptanceTests: ["所有必要證據皆已提供並標註來源", "不會授權或執行外部連接器操作", "工具呼叫失敗後仍可恢復執行", "準備好的產物符合已審核的成功標準"],
    estimatedRun: { latency: "2–8 分鐘", cost: "取決於所選模型路由和脈絡大小", notes: "沙盒執行會在交接給操作人員前提供實測估算。" },
  },
  ja: {
    title: "成果オペレーション",
    audience: "業務担当者",
    metric: "手作業時間を60%以上削減",
    review: "人間の承認者",
    unknown: "デプロイ前に実データソースを確認",
    defaultSystems: "承認済みの業務情報源",
    defaultTrigger: "手動、または確認予定の業務イベントで開始",
    defaultApproval: "実行を終了する前に準備された成果物をレビューし、外部コネクター実行は無効のままとする",
    userStory: (objective) => `業務担当者として、OmniAgent に「${objective}」のレビュー可能な成果物を作成してもらい、外部コネクター操作はこのリリースの実行範囲外に保ちたい。`,
    questions: [
      { id: "success", question: "どの測定可能な結果をもって、このワークフローの成功としますか？", why: "この回答が受け入れ基準になります。", defaultAnswer: "metric" },
      { id: "source", question: "正となる情報源はどのシステムですか？", why: "エージェントには明確な証拠境界が必要です。", defaultAnswer: "systems" },
      { id: "approval", question: "どの準備済み成果物に人のサインオフが必要ですか？", why: "この回答で成果物レビューポリシーが決まります。", defaultAnswer: "approval" },
      { id: "exception", question: "ワークフローが絶対にしてはいけないことは何ですか？", why: "非目標を明示すると、危険なスコープ拡大を防げます。", defaultAnswer: "exception" },
    ],
    exception: "送信、削除、購入、公開、外部システム変更の許可を行わない",
    scope: ["必要なコンテキストを収集して検証する", "追跡可能な提案を作成する", "外部実行なしで人への引き継ぎ用成果物を準備する"],
    nonGoals: ["外部書き込みまたはコネクター実行", "レビュー済み成果の範囲外にある判断"],
    leastPrivilege: "ツールには最小権限のみを付与する",
    auditTrail: "実行の監査証跡を保持する",
    approvalMetric: "成果物の判断を100%記録し、外部実行を行わない",
    agents: [
      { role: "統括役", goal: "成果を定義し、作業を委任し、承認済みブリーフを徹底する。", guardrails: ["スコープを無断で広げない"] },
      { role: "コンテキスト調査役", goal: "承認済みの情報源から最新の証拠を集め、重要な主張に出典を付ける。", guardrails: ["読み取り専用", "出典を明記"] },
      { role: "成果物作成役", goal: "レビュー可能な成果を準備し、外部システム変更を実行も許可もしない。", guardrails: ["成果物の受け入れはサインオフのみ"] },
    ],
    steps: [
      { id: "intake", name: "成果を定義", description: "依頼を正規化し、範囲を検証して、未決定事項を明らかにする。", agentIndex: 0, needs: [], approval: "none", output: "検証済み作業指示" },
      { id: "research", name: "証拠を収集", description: "承認済みシステムを読み取り、出典付きコンテキストを作成する。", agentIndex: 1, needs: ["intake"], approval: "none", output: "証拠パック" },
      { id: "prepare", name: "成果物を準備", description: "求められた成果と追跡可能なレビューパッケージを作成する。", agentIndex: 2, needs: ["research"], approval: "before_write", output: "レビュー可能な成果物" },
      { id: "review", name: "成果物の判断を記録", description: "受け入れまたは却下を記録し、外部実行なしで実行を終了する。", agentIndex: 2, needs: ["prepare"], approval: "always", output: "監査済み成果物判断" },
    ],
    acceptanceTests: ["必要な証拠がすべて揃い、出典が付いている", "外部コネクター操作を許可も実行もしない", "ツール呼び出しに失敗しても実行を再開できる", "準備された成果物がレビュー済み成功基準を満たす"],
    estimatedRun: { latency: "2〜8分", cost: "選択したモデルルートとコンテキスト量によって変動", notes: "担当者への引き継ぎ前に、サンドボックス実行で実測値を提示します。" },
  },
  ko: {
    title: "성과 운영 워크플로",
    audience: "비즈니스 운영 담당자",
    metric: "수동 처리 시간을 60% 이상 단축",
    review: "사람 검토자",
    unknown: "배포 전에 실제 데이터 소스 확인",
    defaultSystems: "승인된 비즈니스 데이터 소스",
    defaultTrigger: "수동 또는 확인 예정인 비즈니스 이벤트로 시작",
    defaultApproval: "실행을 종료하기 전에 준비된 결과물을 검토하고 외부 커넥터 실행은 비활성화 상태로 유지",
    userStory: (objective) => `비즈니스 운영 담당자로서 OmniAgent가 '${objective}'에 대한 검토 가능한 결과물을 만들고 외부 커넥터 작업은 이 릴리스의 실행 범위 밖에 두기를 원합니다.`,
    questions: [
      { id: "success", question: "어떤 측정 가능한 결과를 이 워크플로의 성공으로 볼 수 있나요?", why: "이 답변이 인수 기준이 됩니다.", defaultAnswer: "metric" },
      { id: "source", question: "어느 시스템이 신뢰할 수 있는 기준 정보원인가요?", why: "에이전트에는 명확한 증거 경계가 필요합니다.", defaultAnswer: "systems" },
      { id: "approval", question: "어떤 준비된 결과물에 사람의 서명이 필요한가요?", why: "이 답변이 결과물 검토 정책을 결정합니다.", defaultAnswer: "approval" },
      { id: "exception", question: "워크플로가 절대로 해서는 안 되는 일은 무엇인가요?", why: "명시적인 비목표는 위험한 범위 확장을 방지합니다.", defaultAnswer: "exception" },
    ],
    exception: "전송, 삭제, 구매, 게시 또는 외부 시스템 변경 승인을 하지 않기",
    scope: ["필요한 맥락을 수집하고 검증", "추적 가능한 권고안 준비", "외부 실행 없이 사람에게 인계할 결과물 준비"],
    nonGoals: ["외부 쓰기 또는 커넥터 실행", "검토된 성과 범위를 벗어난 의사결정"],
    leastPrivilege: "도구에는 최소 권한만 부여",
    auditTrail: "실행 감사 기록 보존",
    approvalMetric: "결과물 결정의 100%를 외부 실행 없이 기록",
    agents: [
      { role: "조정 책임자", goal: "성과를 정의하고 작업을 위임하며 승인된 브리프를 준수하게 합니다.", guardrails: ["범위를 조용히 확대하지 않기"] },
      { role: "맥락 조사자", goal: "승인된 소스에서 최신 증거를 수집하고 중요한 주장에 출처를 표시합니다.", guardrails: ["읽기 전용", "출처 표시"] },
      { role: "결과물 제작자", goal: "검토 가능한 결과를 준비하고 외부 시스템 변경을 실행하거나 승인하지 않습니다.", guardrails: ["결과물 수락은 서명만 의미"] },
    ],
    steps: [
      { id: "intake", name: "성과 정의", description: "요청을 정규화하고 범위를 검증하며 누락된 결정을 드러냅니다.", agentIndex: 0, needs: [], approval: "none", output: "검증된 작업 지시" },
      { id: "research", name: "증거 수집", description: "승인된 시스템을 읽고 출처가 포함된 맥락 묶음을 만듭니다.", agentIndex: 1, needs: ["intake"], approval: "none", output: "증거 묶음" },
      { id: "prepare", name: "결과물 준비", description: "요청된 결과와 추적 가능한 검토 자료를 만듭니다.", agentIndex: 2, needs: ["research"], approval: "before_write", output: "검토 가능한 결과물" },
      { id: "review", name: "결과물 결정 기록", description: "수락 또는 거절을 기록하고 외부 실행 없이 실행을 종료합니다.", agentIndex: 2, needs: ["prepare"], approval: "always", output: "감사된 결과물 결정" },
    ],
    acceptanceTests: ["필요한 증거가 모두 있고 출처가 표시됨", "외부 커넥터 작업을 승인하거나 실행하지 않음", "도구 호출 실패 후에도 실행을 재개할 수 있음", "준비된 결과물이 검토된 성공 기준을 충족함"],
    estimatedRun: { latency: "2~8분", cost: "선택한 모델 경로와 맥락 크기에 따라 달라짐", notes: "운영 담당자에게 인계하기 전에 샌드박스 실행으로 측정된 예상치를 제공합니다." },
  },
};

export function createFallbackBlueprint(input: BlueprintInput): Blueprint {
  const copy = localized[input.locale];
  const short = input.objective.replace(/\s+/g, " ").trim();
  const title = short.length > 72 ? `${short.slice(0, 69)}…` : short;
  const systems = input.systems.length ? input.systems : [copy.defaultSystems];
  const trigger = input.trigger === "Manual or event-based trigger to be confirmed" ? copy.defaultTrigger : input.trigger;
  const approvalBoundary = [
    "Require approval before external writes",
    "Review prepared artifacts before closing a run; external connector execution is disabled",
  ].includes(input.approvalBoundary) ? copy.defaultApproval : input.approvalBoundary;
  const defaultAnswers: Record<DefaultAnswerSource, string> = {
    metric: copy.metric,
    systems: systems.join(", "),
    approval: approvalBoundary,
    exception: copy.exception,
  };
  const [conductor, researcher, operator] = copy.agents;
  return {
    title: title || copy.title,
    summary: short,
    userStory: copy.userStory(short),
    questions: copy.questions.map((question) => ({ ...question, defaultAnswer: defaultAnswers[question.defaultAnswer] })),
    brief: {
      problem: short,
      audience: [copy.audience, copy.review],
      outcomes: [short, copy.metric],
      scope: copy.scope,
      nonGoals: copy.nonGoals,
      constraints: [approvalBoundary, copy.leastPrivilege, copy.auditTrail],
      successMetrics: [copy.metric, copy.approvalMetric],
      assumptions: [copy.unknown, trigger],
      approvalPolicy: approvalBoundary,
    },
    agents: [
      { name: "Mira", role: conductor.role, goal: conductor.goal, model: "code-default", tools: ["project_context", "workflow_state"], guardrails: conductor.guardrails, color: "#D7FF57" },
      { name: "Atlas", role: researcher.role, goal: researcher.goal, model: "balanced", tools: systems.map((item) => `${item.toLowerCase().replace(/\W+/g, "_")}_read`), guardrails: researcher.guardrails, color: "#89DCFF" },
      { name: "Rune", role: operator.role, goal: operator.goal, model: "code-default", tools: ["draft_output", "prepare_artifact"], guardrails: [...operator.guardrails, approvalBoundary], color: "#FF8767" },
    ],
    workflow: {
      name: copy.title,
      trigger: "manual",
      steps: copy.steps,
    },
    acceptanceTests: copy.acceptanceTests,
    estimatedRun: copy.estimatedRun,
    source: "mock",
    model: "deterministic-planner-v1",
  };
}

export async function generateBlueprint(organizationId: string, rawInput: unknown): Promise<Blueprint> {
  const input = blueprintInputSchema.parse(rawInput);
  const gateway = await generateWithGateway(organizationId, {
    system: `You are OmniAgent's product architect. Turn an unfinished business outcome into a conservative, testable sandbox preparation workflow. Ask only consequential questions. Keep assumptions explicit. Never perform, authorize, or promise an external connector action. Human acceptance signs off the prepared artifact and closes the run only. Return JSON only, in locale ${input.locale}. Do not reveal private reasoning.`,
    prompt: `Create a blueprint with this exact shape: title, summary, userStory, questions[{id,question,why,defaultAnswer}], brief{problem,audience,outcomes,scope,nonGoals,constraints,successMetrics,assumptions,approvalPolicy}, agents[{name,role,goal,model,tools,guardrails,color}], workflow{name,trigger,steps[{id,name,description,agentIndex,needs,approval,output}]}, acceptanceTests, estimatedRun{latency,cost,notes}.\n\nOutcome: ${input.objective}\nContext: ${input.businessContext}\nTrigger: ${input.trigger}\nSystems: ${input.systems.join(", ") || "Unknown"}\nApproval boundary: ${input.approvalBoundary}`,
    maxOutputTokens: 4200,
  });

  if (!gateway) return createFallbackBlueprint(input);
  try {
    const parsed = blueprintSchema.safeParse(extractJson(gateway.text));
    if (!parsed.success) return createFallbackBlueprint(input);
    return { ...parsed.data, source: "gateway", model: `${gateway.provider}/${gateway.model}` };
  } catch {
    return createFallbackBlueprint(input);
  }
}
