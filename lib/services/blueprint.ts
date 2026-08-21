import { z } from "zod";
import type { Locale } from "@/lib/i18n/config";
import { extractJson, generateWithGateway } from "@/lib/llm/gateway";

export const blueprintInputSchema = z.object({
  objective: z.string().trim().min(15).max(5000),
  businessContext: z.string().trim().max(4000).default(""),
  trigger: z.string().trim().max(500).default("Manual or event-based trigger to be confirmed"),
  systems: z.array(z.string().trim().min(1).max(100)).max(20).default([]),
  approvalBoundary: z.string().trim().max(1000).default("Require approval before external writes"),
  locale: z.enum(["en", "zh-CN", "zh-TW", "ja", "ko"]).default("en"),
});

const blueprintSchema = z.object({
  title: z.string().min(2).max(100),
  summary: z.string().min(10).max(500),
  userStory: z.string().min(10).max(800),
  questions: z.array(z.object({ id: z.string(), question: z.string(), why: z.string(), defaultAnswer: z.string() })).min(3).max(6),
  brief: z.object({
    problem: z.string(),
    audience: z.array(z.string()).min(1),
    outcomes: z.array(z.string()).min(2),
    scope: z.array(z.string()).min(2),
    nonGoals: z.array(z.string()).min(1),
    constraints: z.array(z.string()).min(1),
    successMetrics: z.array(z.string()).min(2),
    assumptions: z.array(z.string()),
    approvalPolicy: z.string(),
  }),
  agents: z.array(z.object({
    name: z.string(),
    role: z.string(),
    goal: z.string(),
    model: z.string(),
    tools: z.array(z.string()),
    guardrails: z.array(z.string()),
    color: z.string(),
  })).min(2).max(6),
  workflow: z.object({
    name: z.string(),
    trigger: z.enum(["manual", "schedule", "webhook"]),
    steps: z.array(z.object({
      id: z.string(),
      name: z.string(),
      description: z.string(),
      agentIndex: z.number().int().min(0),
      needs: z.array(z.string()),
      approval: z.enum(["none", "before_write", "always"]),
      output: z.string(),
    })).min(2).max(10),
  }),
  acceptanceTests: z.array(z.string()).min(3),
  estimatedRun: z.object({ latency: z.string(), cost: z.string(), notes: z.string() }),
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
    defaultApproval: "Require approval before external writes",
    userStory: (objective) => `As a business operator, I want OmniAgent to ${objective.charAt(0).toLowerCase()}${objective.slice(1)}, while never taking a consequential action without a human reviewer.`,
    questions: [
      { id: "success", question: "What measurable result would make this workflow successful?", why: "This becomes the acceptance test.", defaultAnswer: "metric" },
      { id: "source", question: "Which system is the source of truth?", why: "Agents need a clear evidence boundary.", defaultAnswer: "systems" },
      { id: "approval", question: "Which actions must pause for review?", why: "This determines the autonomy policy.", defaultAnswer: "approval" },
      { id: "exception", question: "What must the workflow never do?", why: "Explicit non-goals prevent unsafe scope growth.", defaultAnswer: "exception" },
    ],
    exception: "Never send, delete, purchase, or publish without approval",
    scope: ["Collect and validate the required context", "Prepare a traceable recommendation", "Execute only approved actions"],
    nonGoals: ["Unreviewed external writes", "Decisions outside the approved outcome"],
    leastPrivilege: "Use least-privilege tool access",
    auditTrail: "Preserve a run audit trail",
    approvalMetric: "100% of consequential actions follow the approval policy",
    agents: [
      { role: "Conductor", goal: "Frame the outcome, delegate the work, and enforce the approved brief.", guardrails: ["Never widen scope silently"] },
      { role: "Context researcher", goal: "Gather current evidence from approved sources and cite every material claim.", guardrails: ["Read only", "Cite sources"] },
      { role: "Action operator", goal: "Prepare the result and carry out only explicitly approved external actions.", guardrails: [] },
    ],
    steps: [
      { id: "intake", name: "Frame the outcome", description: "Normalize the request, validate scope, and surface missing decisions.", agentIndex: 0, needs: [], approval: "none", output: "Validated work order" },
      { id: "research", name: "Gather evidence", description: "Read approved systems and build a cited context pack.", agentIndex: 1, needs: ["intake"], approval: "none", output: "Evidence pack" },
      { id: "prepare", name: "Prepare the action", description: "Create the requested result and a reversible action proposal.", agentIndex: 2, needs: ["research"], approval: "before_write", output: "Reviewable proposal" },
      { id: "execute", name: "Execute or hand off", description: "After approval, perform the action and record the outcome.", agentIndex: 2, needs: ["prepare"], approval: "always", output: "Audited result" },
    ],
    acceptanceTests: ["All required evidence is present and attributed", "No external write occurs without approval", "A failed tool call produces a resumable run", "The final result matches the approved success measure"],
    estimatedRun: { latency: "2–8 minutes", cost: "Depends on selected model route and context size", notes: "A sandbox run will produce a measured estimate before live deployment." },
  },
  "zh-CN": {
    title: "目标运营工作流",
    audience: "业务运营人员",
    metric: "将人工处理时间至少缩短 60%",
    review: "人工审核员",
    unknown: "部署前确认实际数据来源",
    defaultSystems: "已批准的业务数据源",
    defaultTrigger: "手动触发，或待确认的业务事件",
    defaultApproval: "外部写入前必须获得批准",
    userStory: (objective) => `作为业务运营人员，我希望 OmniAgent 能够${objective}，并且任何重大操作都必须先由人工审核员批准。`,
    questions: [
      { id: "success", question: "什么可衡量的结果代表此工作流成功？", why: "此答案将成为验收标准。", defaultAnswer: "metric" },
      { id: "source", question: "哪个系统是权威数据源？", why: "代理需要明确的证据边界。", defaultAnswer: "systems" },
      { id: "approval", question: "哪些操作必须暂停并等待审核？", why: "此答案决定自主执行策略。", defaultAnswer: "approval" },
      { id: "exception", question: "工作流绝不能做什么？", why: "明确的非目标可防止范围被不安全地扩大。", defaultAnswer: "exception" },
    ],
    exception: "未经批准，绝不发送、删除、购买或发布",
    scope: ["收集并验证所需上下文", "准备可追溯的建议", "仅执行已批准的操作"],
    nonGoals: ["未经审核的外部写入", "超出已批准目标的决策"],
    leastPrivilege: "仅授予工具完成任务所需的最低权限",
    auditTrail: "保留完整的运行审计记录",
    approvalMetric: "100% 的重大操作均遵循审批策略",
    agents: [
      { role: "协调主管", goal: "明确目标、分派工作并执行已批准的简报。", guardrails: ["不得静默扩大范围"] },
      { role: "上下文研究员", goal: "从已批准的数据源收集最新证据，并为重要结论提供出处。", guardrails: ["只读", "标注来源"] },
      { role: "操作执行员", goal: "准备结果，并且只执行明确批准的外部操作。", guardrails: [] },
    ],
    steps: [
      { id: "intake", name: "明确目标", description: "规范请求、验证范围并指出缺失的决策。", agentIndex: 0, needs: [], approval: "none", output: "已验证的工作单" },
      { id: "research", name: "收集证据", description: "读取已批准的系统并建立带出处的上下文包。", agentIndex: 1, needs: ["intake"], approval: "none", output: "证据包" },
      { id: "prepare", name: "准备操作", description: "创建所需结果和可撤销的操作建议。", agentIndex: 2, needs: ["research"], approval: "before_write", output: "待审核建议" },
      { id: "execute", name: "执行或交接", description: "批准后执行操作并记录结果。", agentIndex: 2, needs: ["prepare"], approval: "always", output: "已审计结果" },
    ],
    acceptanceTests: ["所有必需证据均已提供并标注来源", "未经批准不会发生外部写入", "工具调用失败后仍可恢复运行", "最终结果符合已批准的成功标准"],
    estimatedRun: { latency: "2–8 分钟", cost: "取决于所选模型路由和上下文大小", notes: "沙盒运行会在正式上线前给出实测估算。" },
  },
  "zh-TW": {
    title: "成果營運工作流程",
    audience: "業務營運人員",
    metric: "將人工處理時間至少縮短 60%",
    review: "人工審核者",
    unknown: "部署前確認實際資料來源",
    defaultSystems: "已核准的業務資料來源",
    defaultTrigger: "手動觸發，或待確認的業務事件",
    defaultApproval: "外部寫入前必須取得核准",
    userStory: (objective) => `身為業務營運人員，我希望 OmniAgent 能夠${objective}，且任何重大操作都必須先由人工審核者核准。`,
    questions: [
      { id: "success", question: "什麼可衡量的結果代表此工作流程成功？", why: "此答案將成為驗收標準。", defaultAnswer: "metric" },
      { id: "source", question: "哪個系統是權威資料來源？", why: "代理需要明確的證據邊界。", defaultAnswer: "systems" },
      { id: "approval", question: "哪些操作必須暫停並等待審核？", why: "此答案決定自主執行策略。", defaultAnswer: "approval" },
      { id: "exception", question: "工作流程絕不能做什麼？", why: "明確的非目標可防止範圍被不安全地擴大。", defaultAnswer: "exception" },
    ],
    exception: "未經核准，絕不傳送、刪除、購買或發布",
    scope: ["收集並驗證所需脈絡", "準備可追溯的建議", "僅執行已核准的操作"],
    nonGoals: ["未經審核的外部寫入", "超出已核准成果的決策"],
    leastPrivilege: "僅授予工具完成任務所需的最低權限",
    auditTrail: "保留完整的執行稽核紀錄",
    approvalMetric: "100% 的重大操作皆遵循核准政策",
    agents: [
      { role: "協調主管", goal: "釐清成果、分派工作並執行已核准的簡報。", guardrails: ["不得默默擴大範圍"] },
      { role: "脈絡研究員", goal: "從已核准的來源收集最新證據，並為重要結論標註出處。", guardrails: ["唯讀", "標註來源"] },
      { role: "操作執行員", goal: "準備成果，且僅執行明確核准的外部操作。", guardrails: [] },
    ],
    steps: [
      { id: "intake", name: "釐清成果", description: "整理請求、驗證範圍並指出缺少的決策。", agentIndex: 0, needs: [], approval: "none", output: "已驗證的工作單" },
      { id: "research", name: "收集證據", description: "讀取已核准的系統並建立附來源的脈絡包。", agentIndex: 1, needs: ["intake"], approval: "none", output: "證據包" },
      { id: "prepare", name: "準備操作", description: "建立所需成果和可復原的操作提案。", agentIndex: 2, needs: ["research"], approval: "before_write", output: "待審核提案" },
      { id: "execute", name: "執行或交接", description: "核准後執行操作並記錄結果。", agentIndex: 2, needs: ["prepare"], approval: "always", output: "已稽核成果" },
    ],
    acceptanceTests: ["所有必要證據皆已提供並標註來源", "未經核准不會發生外部寫入", "工具呼叫失敗後仍可恢復執行", "最終成果符合已核准的成功標準"],
    estimatedRun: { latency: "2–8 分鐘", cost: "取決於所選模型路由和脈絡大小", notes: "沙盒執行會在正式上線前提供實測估算。" },
  },
  ja: {
    title: "成果オペレーション",
    audience: "業務担当者",
    metric: "手作業時間を60%以上削減",
    review: "人間の承認者",
    unknown: "デプロイ前に実データソースを確認",
    defaultSystems: "承認済みの業務情報源",
    defaultTrigger: "手動、または確認予定の業務イベントで開始",
    defaultApproval: "外部への書き込み前に承認を必須とする",
    userStory: (objective) => `業務担当者として、OmniAgent に「${objective}」を実行してもらい、重大な操作は必ず人間の承認者による事前承認を受けたい。`,
    questions: [
      { id: "success", question: "どの測定可能な結果をもって、このワークフローの成功としますか？", why: "この回答が受け入れ基準になります。", defaultAnswer: "metric" },
      { id: "source", question: "正となる情報源はどのシステムですか？", why: "エージェントには明確な証拠境界が必要です。", defaultAnswer: "systems" },
      { id: "approval", question: "どの操作を停止してレビューに回す必要がありますか？", why: "この回答で自律実行ポリシーが決まります。", defaultAnswer: "approval" },
      { id: "exception", question: "ワークフローが絶対にしてはいけないことは何ですか？", why: "非目標を明示すると、危険なスコープ拡大を防げます。", defaultAnswer: "exception" },
    ],
    exception: "承認なしに送信、削除、購入、公開を行わない",
    scope: ["必要なコンテキストを収集して検証する", "追跡可能な提案を作成する", "承認された操作だけを実行する"],
    nonGoals: ["未レビューの外部書き込み", "承認済み成果の範囲外にある判断"],
    leastPrivilege: "ツールには最小権限のみを付与する",
    auditTrail: "実行の監査証跡を保持する",
    approvalMetric: "重大な操作の100%が承認ポリシーに従う",
    agents: [
      { role: "統括役", goal: "成果を定義し、作業を委任し、承認済みブリーフを徹底する。", guardrails: ["スコープを無断で広げない"] },
      { role: "コンテキスト調査役", goal: "承認済みの情報源から最新の証拠を集め、重要な主張に出典を付ける。", guardrails: ["読み取り専用", "出典を明記"] },
      { role: "操作実行役", goal: "成果を準備し、明示的に承認された外部操作だけを実行する。", guardrails: [] },
    ],
    steps: [
      { id: "intake", name: "成果を定義", description: "依頼を正規化し、範囲を検証して、未決定事項を明らかにする。", agentIndex: 0, needs: [], approval: "none", output: "検証済み作業指示" },
      { id: "research", name: "証拠を収集", description: "承認済みシステムを読み取り、出典付きコンテキストを作成する。", agentIndex: 1, needs: ["intake"], approval: "none", output: "証拠パック" },
      { id: "prepare", name: "操作を準備", description: "求められた成果と取り消し可能な操作案を作成する。", agentIndex: 2, needs: ["research"], approval: "before_write", output: "レビュー可能な提案" },
      { id: "execute", name: "実行または引き継ぎ", description: "承認後に操作を実行し、その結果を記録する。", agentIndex: 2, needs: ["prepare"], approval: "always", output: "監査済み成果" },
    ],
    acceptanceTests: ["必要な証拠がすべて揃い、出典が付いている", "承認なしに外部書き込みが行われない", "ツール呼び出しに失敗しても実行を再開できる", "最終成果が承認済み成功基準を満たす"],
    estimatedRun: { latency: "2〜8分", cost: "選択したモデルルートとコンテキスト量によって変動", notes: "本番デプロイ前のサンドボックス実行で実測値を提示します。" },
  },
  ko: {
    title: "성과 운영 워크플로",
    audience: "비즈니스 운영 담당자",
    metric: "수동 처리 시간을 60% 이상 단축",
    review: "사람 검토자",
    unknown: "배포 전에 실제 데이터 소스 확인",
    defaultSystems: "승인된 비즈니스 데이터 소스",
    defaultTrigger: "수동 또는 확인 예정인 비즈니스 이벤트로 시작",
    defaultApproval: "외부 쓰기 전에 승인을 필수로 요구",
    userStory: (objective) => `비즈니스 운영 담당자로서 OmniAgent가 '${objective}'을(를) 수행하되, 중요한 작업은 항상 사람 검토자의 사전 승인을 받기를 원합니다.`,
    questions: [
      { id: "success", question: "어떤 측정 가능한 결과를 이 워크플로의 성공으로 볼 수 있나요?", why: "이 답변이 인수 기준이 됩니다.", defaultAnswer: "metric" },
      { id: "source", question: "어느 시스템이 신뢰할 수 있는 기준 정보원인가요?", why: "에이전트에는 명확한 증거 경계가 필요합니다.", defaultAnswer: "systems" },
      { id: "approval", question: "어떤 작업을 중단하고 검토받아야 하나요?", why: "이 답변이 자율 실행 정책을 결정합니다.", defaultAnswer: "approval" },
      { id: "exception", question: "워크플로가 절대로 해서는 안 되는 일은 무엇인가요?", why: "명시적인 비목표는 위험한 범위 확장을 방지합니다.", defaultAnswer: "exception" },
    ],
    exception: "승인 없이 전송, 삭제, 구매 또는 게시하지 않기",
    scope: ["필요한 맥락을 수집하고 검증", "추적 가능한 권고안 준비", "승인된 작업만 실행"],
    nonGoals: ["검토되지 않은 외부 쓰기", "승인된 성과 범위를 벗어난 의사결정"],
    leastPrivilege: "도구에는 최소 권한만 부여",
    auditTrail: "실행 감사 기록 보존",
    approvalMetric: "중요한 작업의 100%가 승인 정책을 준수",
    agents: [
      { role: "조정 책임자", goal: "성과를 정의하고 작업을 위임하며 승인된 브리프를 준수하게 합니다.", guardrails: ["범위를 조용히 확대하지 않기"] },
      { role: "맥락 조사자", goal: "승인된 소스에서 최신 증거를 수집하고 중요한 주장에 출처를 표시합니다.", guardrails: ["읽기 전용", "출처 표시"] },
      { role: "작업 실행자", goal: "결과를 준비하고 명시적으로 승인된 외부 작업만 수행합니다.", guardrails: [] },
    ],
    steps: [
      { id: "intake", name: "성과 정의", description: "요청을 정규화하고 범위를 검증하며 누락된 결정을 드러냅니다.", agentIndex: 0, needs: [], approval: "none", output: "검증된 작업 지시" },
      { id: "research", name: "증거 수집", description: "승인된 시스템을 읽고 출처가 포함된 맥락 묶음을 만듭니다.", agentIndex: 1, needs: ["intake"], approval: "none", output: "증거 묶음" },
      { id: "prepare", name: "작업 준비", description: "요청된 결과와 되돌릴 수 있는 작업 제안을 만듭니다.", agentIndex: 2, needs: ["research"], approval: "before_write", output: "검토 가능한 제안" },
      { id: "execute", name: "실행 또는 인계", description: "승인 후 작업을 수행하고 결과를 기록합니다.", agentIndex: 2, needs: ["prepare"], approval: "always", output: "감사된 결과" },
    ],
    acceptanceTests: ["필요한 증거가 모두 있고 출처가 표시됨", "승인 없이 외부 쓰기가 발생하지 않음", "도구 호출 실패 후에도 실행을 재개할 수 있음", "최종 결과가 승인된 성공 기준을 충족함"],
    estimatedRun: { latency: "2~8분", cost: "선택한 모델 경로와 맥락 크기에 따라 달라짐", notes: "실제 배포 전에 샌드박스 실행으로 측정된 예상치를 제공합니다." },
  },
};

export function createFallbackBlueprint(input: BlueprintInput): Blueprint {
  const copy = localized[input.locale];
  const short = input.objective.replace(/\s+/g, " ").trim();
  const title = short.length > 72 ? `${short.slice(0, 69)}…` : short;
  const systems = input.systems.length ? input.systems : [copy.defaultSystems];
  const trigger = input.trigger === "Manual or event-based trigger to be confirmed" ? copy.defaultTrigger : input.trigger;
  const approvalBoundary = input.approvalBoundary === "Require approval before external writes" ? copy.defaultApproval : input.approvalBoundary;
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
      { name: "Rune", role: operator.role, goal: operator.goal, model: "code-default", tools: ["draft_output", "propose_action"], guardrails: [...operator.guardrails, approvalBoundary], color: "#FF8767" },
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
    system: `You are OmniAgent's product architect. Turn an unfinished business outcome into a conservative, testable agent operation. Ask only consequential questions. Keep assumptions explicit. Require human approval for external writes. Return JSON only, in locale ${input.locale}. Do not reveal private reasoning.`,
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
