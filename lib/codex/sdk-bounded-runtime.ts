import { Codex, type ThreadEvent, type ThreadOptions } from "@openai/codex-sdk";

import { CODEX_RUNTIME_VERSION } from "./runtime-version";
import {
  secureCodexConfig,
  type CodexConfigObject,
} from "./process-policy";
import {
  RuntimeEventEmitter,
  omniItemFromUnknown,
  type OmniBoundedJobRequest,
  type OmniBoundedJobResult,
  type OmniBoundedJobRuntime,
  type OmniInput,
  type OmniItem,
  type OmniRuntimeEvent,
  type OmniRuntimeEventPayload,
  type OmniThreadOptions,
  type OmniTokenUsage,
} from "./runtime";

export interface CodexSdkThreadLike {
  readonly id: string | null;
  runStreamed(
    input: OmniInput,
    options?: { outputSchema?: unknown; signal?: AbortSignal },
  ): Promise<{ events: AsyncIterable<ThreadEvent> }>;
}

export interface CodexSdkClientLike {
  startThread(options?: ThreadOptions): CodexSdkThreadLike;
  resumeThread(id: string, options?: ThreadOptions): CodexSdkThreadLike;
}

export interface CodexSdkBoundedRuntimeOptions {
  /** Test seam. Supplying this prevents construction of the real SDK client. */
  client?: CodexSdkClientLike;
  codexPathOverride?: string;
  baseUrl?: string;
  apiKey?: string;
  config?: CodexConfigObject;
  configOverrides?: string[];
  env?: Record<string, string>;
}

export class CodexBoundedJobError extends Error {
  constructor(
    message: string,
    readonly events: OmniRuntimeEvent[],
  ) {
    super(message);
    this.name = "CodexBoundedJobError";
  }
}

/**
 * Adapter for finite automation/CI jobs. The upstream SDK starts a fresh
 * `codex exec` process for each turn; interactive approvals and durable live
 * clients belong on CodexAppServerClient instead.
 */
export class CodexSdkBoundedRuntime
  extends RuntimeEventEmitter
  implements OmniBoundedJobRuntime
{
  readonly kind = "codex-sdk" as const;

  private readonly client: CodexSdkClientLike;
  private turnCounter = 0;
  private announcedRuntime = false;

  constructor(options: CodexSdkBoundedRuntimeOptions = {}) {
    super();
    this.client =
      options.client ??
      new Codex({
        ...(options.codexPathOverride ? { codexPathOverride: options.codexPathOverride } : {}),
        ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
        ...(options.apiKey ? { apiKey: options.apiKey } : {}),
        config: secureCodexConfig(options.config),
        ...(options.configOverrides ? { configOverrides: options.configOverrides } : {}),
        ...(options.env ? { env: options.env } : {}),
      });
  }

  async runJob(request: OmniBoundedJobRequest): Promise<OmniBoundedJobResult> {
    assertSdkCompatibleThreadOptions(request.thread);
    this.turnCounter += 1;
    const turnId = `sdk-turn-${String(this.turnCounter).padStart(4, "0")}`;
    const events: OmniRuntimeEvent[] = [];
    const sdkThreadOptions = toSdkThreadOptions(request.thread);
    const thread = request.threadId
      ? this.client.resumeThread(request.threadId, sdkThreadOptions)
      : this.client.startThread(sdkThreadOptions);

    let threadId = request.threadId ?? thread.id;
    let finalResponse = "";
    let usage: OmniTokenUsage | null = null;
    const items: OmniItem[] = [];
    let terminalError: string | null = null;
    let completed = false;

    const emit = (payload: OmniRuntimeEventPayload) => {
      const event = {
        ...payload,
        sequence: this.nextSequence(),
        runtime: this.kind,
      } as OmniRuntimeEvent;
      events.push(event);
      this.publish(event);
      request.onEvent?.(event);
    };

    if (!this.announcedRuntime) {
      this.announcedRuntime = true;
      emit({ type: "runtime.started", codexVersion: CODEX_RUNTIME_VERSION });
    }

    try {
      const streamed = await thread.runStreamed(request.input, {
        ...(request.outputSchema ? { outputSchema: request.outputSchema } : {}),
        ...(request.signal ? { signal: request.signal } : {}),
      });

      for await (const sdkEvent of streamed.events) {
        switch (sdkEvent.type) {
          case "thread.started":
            threadId = sdkEvent.thread_id;
            emit({ type: "thread.started", threadId });
            break;
          case "turn.started":
            emit({
              type: "turn.started",
              threadId: threadId ?? "pending-thread",
              turnId,
            });
            break;
          case "item.started":
          case "item.updated":
          case "item.completed": {
            const item = omniItemFromUnknown(sdkEvent.item);
            if (sdkEvent.type === "item.completed") {
              items.push(item);
              if (item.kind === "agent-message" && item.text) finalResponse = item.text;
            }
            emit({
              type: sdkEvent.type,
              ...(threadId ? { threadId } : {}),
              turnId,
              item,
            });
            break;
          }
          case "turn.completed":
            completed = true;
            usage = sdkUsage(sdkEvent.usage);
            emit({
              type: "usage.updated",
              threadId: threadId ?? "pending-thread",
              turnId,
              usage,
            });
            emit({
              type: "turn.completed",
              threadId: threadId ?? "pending-thread",
              turnId,
              status: "completed",
            });
            break;
          case "turn.failed":
            terminalError = sdkEvent.error.message;
            emit({
              type: "runtime.error",
              code: "CODEX_TURN_FAILED",
              message: terminalError,
              recoverable: false,
              ...(threadId ? { threadId } : {}),
              turnId,
            });
            emit({
              type: "turn.completed",
              threadId: threadId ?? "pending-thread",
              turnId,
              status: "failed",
              error: terminalError,
            });
            break;
          case "error":
            terminalError = sdkEvent.message;
            emit({
              type: "runtime.error",
              code: "CODEX_STREAM_ERROR",
              message: terminalError,
              recoverable: false,
              ...(threadId ? { threadId } : {}),
              turnId,
            });
            break;
        }
      }
    } catch (error) {
      if (request.signal?.aborted) {
        emit({
          type: "turn.completed",
          threadId: threadId ?? "pending-thread",
          turnId,
          status: "interrupted",
        });
      } else {
        const message = error instanceof Error ? error.message : "Codex SDK job failed";
        emit({
          type: "runtime.error",
          code: "CODEX_SDK_ERROR",
          message,
          recoverable: false,
          ...(threadId ? { threadId } : {}),
          turnId,
        });
      }
      throw error;
    }

    if (terminalError) throw new CodexBoundedJobError(terminalError, events);
    if (!completed) {
      throw new CodexBoundedJobError(
        "Codex SDK event stream ended without a terminal turn event",
        events,
      );
    }

    return {
      threadId,
      turnId,
      finalResponse,
      items,
      usage,
      events,
    };
  }
}

function toSdkThreadOptions(options: OmniThreadOptions | undefined): ThreadOptions | undefined {
  if (!options) return undefined;
  return {
    ...(options.model ? { model: options.model } : {}),
    ...(options.sandboxMode ? { sandboxMode: options.sandboxMode } : {}),
    ...(options.cwd ? { workingDirectory: options.cwd } : {}),
    ...(options.skipGitRepoCheck !== undefined
      ? { skipGitRepoCheck: options.skipGitRepoCheck }
      : {}),
    ...(options.reasoningEffort ? { modelReasoningEffort: options.reasoningEffort } : {}),
    ...(options.networkAccessEnabled !== undefined
      ? { networkAccessEnabled: options.networkAccessEnabled }
      : {}),
    ...(options.webSearchMode ? { webSearchMode: options.webSearchMode } : {}),
    ...(options.approvalPolicy ? { approvalPolicy: options.approvalPolicy } : {}),
    ...(options.additionalDirectories
      ? { additionalDirectories: options.additionalDirectories }
      : {}),
  };
}

function assertSdkCompatibleThreadOptions(options: OmniThreadOptions | undefined): void {
  if (!options) return;
  const unsupported = [
    options.personality !== undefined ? "personality" : null,
    options.baseInstructions !== undefined ? "baseInstructions" : null,
    options.developerInstructions !== undefined ? "developerInstructions" : null,
    options.ephemeral !== undefined ? "ephemeral" : null,
    options.serviceName !== undefined ? "serviceName" : null,
  ].filter((key): key is string => key !== null);
  if (unsupported.length > 0) {
    throw new Error(
      `Codex SDK bounded jobs do not support these thread options: ${unsupported.join(", ")}. Use the app-server runtime for interactive threads.`,
    );
  }
}

function sdkUsage(usage: {
  input_tokens: number;
  cached_input_tokens: number;
  cache_write_input_tokens: number;
  output_tokens: number;
  reasoning_output_tokens: number;
}): OmniTokenUsage {
  return {
    inputTokens: usage.input_tokens,
    cachedInputTokens: usage.cached_input_tokens,
    cacheWriteInputTokens: usage.cache_write_input_tokens,
    outputTokens: usage.output_tokens,
    reasoningOutputTokens: usage.reasoning_output_tokens,
    totalTokens: usage.input_tokens + usage.output_tokens,
  };
}
