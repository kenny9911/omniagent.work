import { CODEX_RUNTIME_VERSION } from "./runtime-version";
import {
  RuntimeEventEmitter,
  type OmniAgentRuntime,
  type OmniItem,
  type OmniRuntimeEvent,
  type OmniRuntimeEventPayload,
  type OmniStartTurnRequest,
  type OmniThreadRef,
  type OmniTokenUsage,
  type OmniTurnRef,
} from "./runtime";

export interface MockMessageDelta {
  itemId?: string;
  text: string;
}

export interface MockTurnScript {
  /** Override the deterministic generated id for this scripted turn. */
  turnId?: string;
  messageDeltas?: MockMessageDelta[];
  items?: OmniItem[];
  usage?: OmniTokenUsage;
  status?: "completed" | "failed";
  error?: string;
  /** Leave the turn active until interruptTurn is called. */
  autoComplete?: boolean;
}

export interface MockRuntimeOptions {
  turns?: MockTurnScript[];
}

interface ActiveMockTurn {
  threadId: string;
  turnId: string;
}

/**
 * A deterministic in-memory runtime for UI, orchestration, and contract tests.
 * It has no timers, random ids, filesystem access, or Codex subprocesses.
 */
export class MockRuntime extends RuntimeEventEmitter implements OmniAgentRuntime {
  readonly kind = "mock" as const;
  readonly history: OmniRuntimeEvent[] = [];

  private readonly scripts: MockTurnScript[];
  private readonly threads = new Set<string>();
  private readonly activeTurns = new Map<string, ActiveMockTurn>();
  private threadCounter = 0;
  private turnCounter = 0;
  private initialized = false;
  private closed = false;

  constructor(options: MockRuntimeOptions = {}) {
    super();
    this.scripts = [...(options.turns ?? [])];
  }

  async initialize(): Promise<void> {
    this.assertOpen();
    if (this.initialized) return;
    this.initialized = true;
    this.emitEvent({
      type: "runtime.started",
      codexVersion: CODEX_RUNTIME_VERSION,
    });
  }

  async startThread(): Promise<OmniThreadRef> {
    this.assertReady();
    this.threadCounter += 1;
    const id = `mock-thread-${String(this.threadCounter).padStart(4, "0")}`;
    this.threads.add(id);
    this.emitEvent({ type: "thread.started", threadId: id });
    return { id, status: "idle" };
  }

  async startTurn(request: OmniStartTurnRequest): Promise<OmniTurnRef> {
    this.assertReady();
    if (!this.threads.has(request.threadId)) {
      throw new Error(`Unknown mock thread: ${request.threadId}`);
    }
    if (this.activeTurns.has(request.threadId)) {
      throw new Error(`Mock thread already has an active turn: ${request.threadId}`);
    }

    this.turnCounter += 1;
    const script = this.scripts.shift() ?? {};
    const turnId = script.turnId ?? `mock-turn-${String(this.turnCounter).padStart(4, "0")}`;
    this.activeTurns.set(request.threadId, { threadId: request.threadId, turnId });
    this.emitEvent({ type: "turn.started", threadId: request.threadId, turnId });

    for (const [index, delta] of (script.messageDeltas ?? []).entries()) {
      this.emitEvent({
        type: "message.delta",
        threadId: request.threadId,
        turnId,
        itemId: delta.itemId ?? `mock-message-${String(index + 1).padStart(4, "0")}`,
        delta: delta.text,
      });
    }

    for (const item of script.items ?? []) {
      this.emitEvent({
        type: "item.started",
        threadId: request.threadId,
        turnId,
        item: structuredClone(item),
      });
      this.emitEvent({
        type: "item.completed",
        threadId: request.threadId,
        turnId,
        item: structuredClone(item),
      });
    }

    if (script.usage) {
      this.emitEvent({
        type: "usage.updated",
        threadId: request.threadId,
        turnId,
        usage: { ...script.usage },
      });
    }

    if (script.autoComplete !== false) {
      const status = script.status ?? "completed";
      if (status === "failed") {
        this.emitEvent({
          type: "runtime.error",
          code: "MOCK_TURN_FAILED",
          message: script.error ?? "The scripted mock turn failed",
          recoverable: false,
          threadId: request.threadId,
          turnId,
        });
      }
      this.emitEvent({
        type: "turn.completed",
        threadId: request.threadId,
        turnId,
        status,
        ...(script.error ? { error: script.error } : {}),
      });
      this.activeTurns.delete(request.threadId);
    }

    return { id: turnId, threadId: request.threadId, status: "in-progress" };
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    this.assertReady();
    const active = this.activeTurns.get(threadId);
    if (!active || active.turnId !== turnId) {
      throw new Error(`Unknown active mock turn: ${threadId}/${turnId}`);
    }
    this.activeTurns.delete(threadId);
    this.emitEvent({ type: "turn.completed", threadId, turnId, status: "interrupted" });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.activeTurns.clear();
    this.emitEvent({ type: "runtime.exited", code: 0, signal: null });
  }

  private emitEvent(event: OmniRuntimeEventPayload): void {
    const complete = {
      ...event,
      sequence: this.nextSequence(),
      runtime: this.kind,
    } as OmniRuntimeEvent;
    this.history.push(complete);
    this.publish(complete);
  }

  private assertReady(): void {
    this.assertOpen();
    if (!this.initialized) {
      throw new Error("Mock runtime must be initialized before use");
    }
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("Mock runtime is closed");
  }
}
