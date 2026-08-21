export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export type OmniRuntimeKind = "mock" | "codex-sdk" | "codex-app-server";
export type OmniSandboxMode = "read-only" | "workspace-write" | "danger-full-access";
export type OmniApprovalPolicy = "never" | "on-request" | "on-failure" | "untrusted";
export type OmniReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
export type OmniWebSearchMode = "disabled" | "cached" | "live";
export type OmniTurnStatus = "in-progress" | "completed" | "interrupted" | "failed";
export type OmniPersonality = "none" | "friendly" | "pragmatic";
export type OmniReasoningSummary = "auto" | "concise" | "detailed" | "none";

export type OmniInput =
  | string
  | Array<
      | { type: "text"; text: string }
      | { type: "local_image"; path: string }
    >;

export interface OmniThreadOptions {
  model?: string;
  cwd?: string;
  sandboxMode?: OmniSandboxMode;
  approvalPolicy?: OmniApprovalPolicy;
  reasoningEffort?: OmniReasoningEffort;
  networkAccessEnabled?: boolean;
  webSearchMode?: OmniWebSearchMode;
  skipGitRepoCheck?: boolean;
  additionalDirectories?: string[];
  personality?: OmniPersonality;
  baseInstructions?: string;
  developerInstructions?: string;
  ephemeral?: boolean;
  serviceName?: string;
}

export type OmniSandboxPolicy =
  | {
      mode: "read-only";
      readableRoots?: string[];
    }
  | {
      mode: "workspace-write";
      writableRoots?: string[];
      networkAccess?: boolean;
      readableRoots?: string[];
    }
  | {
      mode: "danger-full-access";
    };

export interface OmniStartTurnRequest {
  threadId: string;
  input: OmniInput;
  cwd?: string;
  approvalPolicy?: OmniApprovalPolicy;
  sandboxPolicy?: OmniSandboxPolicy;
  model?: string;
  reasoningEffort?: OmniReasoningEffort;
  summary?: OmniReasoningSummary;
  personality?: OmniPersonality;
  outputSchema?: JsonObject;
}

export interface OmniThreadRef {
  id: string;
  status?: "not-loaded" | "idle" | "system-error" | "active";
}

export interface OmniTurnRef {
  id: string;
  threadId: string;
  status: OmniTurnStatus;
}

export interface OmniItem {
  id: string;
  kind: string;
  status?: string;
  text?: string;
  details: JsonObject;
}

export interface OmniTokenUsage {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
  modelContextWindow?: number;
}

interface OmniRuntimeEventBase {
  /** Monotonically increasing within one runtime instance. */
  sequence: number;
  runtime: OmniRuntimeKind;
}

export type OmniRuntimeEvent =
  | (OmniRuntimeEventBase & {
      type: "runtime.started";
      codexVersion: string;
    })
  | (OmniRuntimeEventBase & {
      type: "thread.started";
      threadId: string;
    })
  | (OmniRuntimeEventBase & {
      type: "turn.started";
      threadId: string;
      turnId: string;
    })
  | (OmniRuntimeEventBase & {
      type: "message.delta";
      threadId: string;
      turnId: string;
      itemId: string;
      delta: string;
    })
  | (OmniRuntimeEventBase & {
      type: "item.started" | "item.updated" | "item.completed";
      threadId?: string;
      turnId?: string;
      item: OmniItem;
    })
  | (OmniRuntimeEventBase & {
      type: "approval.requested";
      requestId: string | number;
      approvalKind: "command" | "file-change" | "permissions" | "legacy-command" | "legacy-file-change";
      threadId?: string;
      turnId?: string;
      itemId?: string;
      reason?: string;
      details: JsonObject;
    })
  | (OmniRuntimeEventBase & {
      type: "approval.resolved";
      requestId: string | number;
      threadId?: string;
    })
  | (OmniRuntimeEventBase & {
      type: "interaction.requested";
      requestId: string | number;
      interactionKind: "user-input" | "mcp-elicitation" | "tool-call" | "auth-refresh" | "attestation";
      threadId?: string;
      turnId?: string;
      details: JsonObject;
    })
  | (OmniRuntimeEventBase & {
      type: "interaction.resolved";
      requestId: string | number;
      threadId?: string;
    })
  | (OmniRuntimeEventBase & {
      type: "usage.updated";
      threadId: string;
      turnId?: string;
      usage: OmniTokenUsage;
    })
  | (OmniRuntimeEventBase & {
      type: "turn.completed";
      threadId: string;
      turnId: string;
      status: Exclude<OmniTurnStatus, "in-progress">;
      error?: string;
    })
  | (OmniRuntimeEventBase & {
      type: "runtime.error";
      code: string;
      message: string;
      recoverable: boolean;
      threadId?: string;
      turnId?: string;
    })
  | (OmniRuntimeEventBase & {
      type: "runtime.exited";
      code: number | null;
      signal: string | null;
    });

export type OmniRuntimeEventPayload = OmniRuntimeEvent extends infer Event
  ? Event extends OmniRuntimeEvent
    ? Omit<Event, "sequence" | "runtime">
    : never
  : never;

export type OmniRuntimeEventListener = (event: OmniRuntimeEvent) => void;

export interface OmniRuntimeEventSource {
  subscribe(listener: OmniRuntimeEventListener): () => void;
}

export interface OmniAgentRuntime extends OmniRuntimeEventSource {
  readonly kind: "mock" | "codex-app-server";
  initialize(): Promise<void>;
  startThread(options?: OmniThreadOptions): Promise<OmniThreadRef>;
  startTurn(request: OmniStartTurnRequest): Promise<OmniTurnRef>;
  interruptTurn(threadId: string, turnId: string): Promise<void>;
  close(): Promise<void>;
}

export interface OmniBoundedJobRequest {
  input: OmniInput;
  threadId?: string;
  thread?: OmniThreadOptions;
  outputSchema?: JsonObject;
  signal?: AbortSignal;
  onEvent?: OmniRuntimeEventListener;
}

export interface OmniBoundedJobResult {
  threadId: string | null;
  turnId: string;
  finalResponse: string;
  items: OmniItem[];
  usage: OmniTokenUsage | null;
  events: OmniRuntimeEvent[];
}

export interface OmniBoundedJobRuntime {
  readonly kind: "codex-sdk";
  runJob(request: OmniBoundedJobRequest): Promise<OmniBoundedJobResult>;
}

export abstract class RuntimeEventEmitter implements OmniRuntimeEventSource {
  private readonly listeners = new Set<OmniRuntimeEventListener>();
  private eventSequence = 0;

  subscribe(listener: OmniRuntimeEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  protected nextSequence(): number {
    this.eventSequence += 1;
    return this.eventSequence;
  }

  protected publish(event: OmniRuntimeEvent): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        // A consumer callback must not corrupt the runtime transport.
      }
    }
  }
}

export function jsonObjectFromUnknown(value: unknown): JsonObject {
  const normalized = jsonValueFromUnknown(value);
  return normalized && typeof normalized === "object" && !Array.isArray(normalized)
    ? normalized
    : {};
}

export function jsonValueFromUnknown(value: unknown): JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map(jsonValueFromUnknown);
  if (typeof value === "object") {
    const result: JsonObject = {};
    for (const [key, child] of Object.entries(value)) {
      if (child !== undefined && typeof child !== "function" && typeof child !== "symbol") {
        result[key] = jsonValueFromUnknown(child);
      }
    }
    return result;
  }
  return null;
}

export function omniItemFromUnknown(value: unknown, fallbackId = "unknown-item"): OmniItem {
  const details = jsonObjectFromUnknown(value);
  const id = typeof details.id === "string" ? details.id : fallbackId;
  const sourceKind =
    typeof details.type === "string"
      ? details.type
      : typeof details.kind === "string"
        ? details.kind
        : "unknown";
  const kind = sourceKind
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();
  const status = typeof details.status === "string" ? details.status : undefined;
  const text =
    typeof details.text === "string"
      ? details.text
      : typeof details.message === "string"
        ? details.message
        : undefined;
  return {
    id,
    kind,
    ...(status ? { status } : {}),
    ...(text ? { text } : {}),
    details,
  };
}

export function normalizeInputText(input: OmniInput): string {
  if (typeof input === "string") return input;
  return input
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("\n\n");
}
