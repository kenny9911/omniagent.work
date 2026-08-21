import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createRequire } from "node:module";
import { StringDecoder } from "node:string_decoder";

import { CODEX_RUNTIME_VERSION } from "./runtime-version";
import { codexAppServerArguments } from "./process-policy";
import {
  RuntimeEventEmitter,
  jsonObjectFromUnknown,
  jsonValueFromUnknown,
  omniItemFromUnknown,
  type JsonObject,
  type JsonValue,
  type OmniAgentRuntime,
  type OmniApprovalPolicy,
  type OmniInput,
  type OmniRuntimeEvent,
  type OmniRuntimeEventPayload,
  type OmniSandboxPolicy,
  type OmniStartTurnRequest,
  type OmniThreadOptions,
  type OmniThreadRef,
  type OmniTokenUsage,
  type OmniTurnRef,
  type OmniTurnStatus,
} from "./runtime";

export type AppServerRequestId = string | number;
export interface AppServerProcessLaunch {
  command: string;
  args: string[];
  cwd?: string;
  env: NodeJS.ProcessEnv;
}

export type AppServerProcessFactory = (
  launch: AppServerProcessLaunch,
) => ChildProcessWithoutNullStreams;

export interface AppServerClientInfo {
  name: string;
  title: string | null;
  version: string;
}

export interface CodexAppServerClientOptions {
  clientInfo?: Partial<AppServerClientInfo>;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** OpenAI-compatible endpoint, passed through Codex's supported config key. */
  baseUrl?: string;
  /** Run-scoped credential, exposed to Codex as CODEX_API_KEY only. */
  apiKey?: string;
  command?: string;
  commandArgs?: string[];
  requestTimeoutMs?: number;
  /** Test seam. The factory is called only by initialize(). */
  processFactory?: AppServerProcessFactory;
}

interface PendingRequest {
  method: string;
  resolve(value: JsonValue): void;
  reject(error: Error): void;
  timeout: ReturnType<typeof setTimeout> | null;
}

type ApprovalKind = Extract<
  OmniRuntimeEvent,
  { type: "approval.requested" }
>["approvalKind"];
type InteractionKind = Extract<
  OmniRuntimeEvent,
  { type: "interaction.requested" }
>["interactionKind"];

interface PendingServerRequest {
  id: AppServerRequestId;
  method: string;
  category: "approval" | "interaction";
  kind: ApprovalKind | InteractionKind;
  responded: boolean;
}

interface RpcErrorShape {
  code: number;
  message: string;
  data?: JsonValue;
}

const APPROVAL_REQUESTS: Readonly<Record<string, ApprovalKind>> = Object.freeze({
  "item/commandExecution/requestApproval": "command",
  "item/fileChange/requestApproval": "file-change",
  "item/permissions/requestApproval": "permissions",
  execCommandApproval: "legacy-command",
  applyPatchApproval: "legacy-file-change",
});

const INTERACTION_REQUESTS: Readonly<Record<string, InteractionKind>> = Object.freeze({
  "item/tool/requestUserInput": "user-input",
  "mcpServer/elicitation/request": "mcp-elicitation",
  "item/tool/call": "tool-call",
  "account/chatgptAuthTokens/refresh": "auth-refresh",
  "attestation/generate": "attestation",
});

const moduleRequire = createRequire(import.meta.url);

export class AppServerRpcError extends Error {
  constructor(
    readonly method: string,
    readonly code: number,
    message: string,
    readonly data?: JsonValue,
  ) {
    super(`${method} failed (${code}): ${message}`);
    this.name = "AppServerRpcError";
  }
}

export class AppServerProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppServerProtocolError";
  }
}

/**
 * Stateful Codex client over the stable app-server stdio JSONL transport.
 * Construction is side-effect free; initialize() is the only operation that
 * may spawn Codex.
 */
export class CodexAppServerClient
  extends RuntimeEventEmitter
  implements OmniAgentRuntime
{
  readonly kind = "codex-app-server" as const;

  private readonly options: CodexAppServerClientOptions;
  private readonly clientInfo: AppServerClientInfo;
  private readonly requestTimeoutMs: number;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly serverRequests = new Map<string, PendingServerRequest>();
  private readonly decoder = new StringDecoder("utf8");
  private process: ChildProcessWithoutNullStreams | null = null;
  private state: "idle" | "initializing" | "ready" | "failed" | "closed" = "idle";
  private initialization: Promise<void> | null = null;
  private nextRequestId = 1;
  private stdoutBuffer = "";
  private stderrTail = "";
  private exitPublished = false;

  constructor(options: CodexAppServerClientOptions = {}) {
    super();
    this.options = options;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.clientInfo = {
      name: options.clientInfo?.name ?? "omniagent_work",
      title: options.clientInfo?.title ?? "OmniAgent.Work",
      version: options.clientInfo?.version ?? "0.1.0",
    };
  }

  initialize(): Promise<void> {
    if (this.state === "ready") return Promise.resolve();
    if (this.initialization) return this.initialization;
    if (this.state === "closed") return Promise.reject(new Error("Codex app-server client is closed"));
    if (this.state === "failed") return Promise.reject(new Error("Codex app-server client has failed"));

    this.state = "initializing";
    this.initialization = this.initializeOnce();
    return this.initialization;
  }

  async startThread(options: OmniThreadOptions = {}): Promise<OmniThreadRef> {
    this.assertReady();
    const result = objectResult(await this.request("thread/start", threadStartParams(options)));
    const thread = objectField(result, "thread", "thread/start response");
    const id = stringField(thread, "id", "thread/start response.thread");
    const status = normalizeThreadStatusValue(thread.status);
    return {
      id,
      ...(status ? { status } : {}),
    };
  }

  async startTurn(request: OmniStartTurnRequest): Promise<OmniTurnRef> {
    this.assertReady();
    const result = objectResult(
      await this.request("turn/start", {
        threadId: request.threadId,
        input: appServerInput(request.input),
        ...(request.cwd ? { cwd: request.cwd } : {}),
        ...(request.approvalPolicy
          ? { approvalPolicy: appServerApprovalPolicy(request.approvalPolicy) }
          : {}),
        ...(request.sandboxPolicy
          ? { sandboxPolicy: appServerSandboxPolicy(request.sandboxPolicy) }
          : {}),
        ...(request.model ? { model: request.model } : {}),
        ...(request.reasoningEffort ? { effort: request.reasoningEffort } : {}),
        ...(request.summary ? { summary: request.summary } : {}),
        ...(request.personality ? { personality: request.personality } : {}),
        ...(request.outputSchema ? { outputSchema: request.outputSchema } : {}),
      }),
    );
    const turn = objectField(result, "turn", "turn/start response");
    const id = stringField(turn, "id", "turn/start response.turn");
    const status = normalizeTurnStatus(optionalString(turn.status) ?? "inProgress");
    return { id, threadId: request.threadId, status };
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    this.assertReady();
    await this.request("turn/interrupt", { threadId, turnId });
  }

  /** Respond to a known approval, input, elicitation, or tool request. */
  async respondToServerRequest(requestId: AppServerRequestId, result: JsonValue): Promise<void> {
    this.assertReady();
    const key = rpcIdKey(requestId);
    const request = this.serverRequests.get(key);
    if (!request) throw new Error(`Unknown app-server request id: ${String(requestId)}`);
    if (request.responded) throw new Error(`App-server request already answered: ${String(requestId)}`);
    request.responded = true;
    try {
      await this.writeMessage({ id: requestId, result });
    } catch (error) {
      request.responded = false;
      throw error;
    }
  }

  /** Explicitly deny a known server request without inventing an approval result. */
  async rejectServerRequest(
    requestId: AppServerRequestId,
    message = "Request denied by OmniAgent.Work",
  ): Promise<void> {
    this.assertReady();
    const key = rpcIdKey(requestId);
    const request = this.serverRequests.get(key);
    if (!request) throw new Error(`Unknown app-server request id: ${String(requestId)}`);
    if (request.responded) throw new Error(`App-server request already answered: ${String(requestId)}`);
    request.responded = true;
    try {
      await this.writeMessage({ id: requestId, error: { code: -32000, message } });
    } catch (error) {
      request.responded = false;
      throw error;
    }
  }

  async close(): Promise<void> {
    if (this.state === "closed") return;
    this.state = "closed";
    this.initialization = null;
    this.rejectPending(new Error("Codex app-server client closed"));
    this.serverRequests.clear();
    const child = this.process;
    this.process = null;
    if (!child) {
      this.publishExit(0, null);
      return;
    }
    try {
      child.stdin.end();
    } catch {
      // The process may already have closed its transport.
    }
    try {
      child.kill("SIGTERM");
    } catch {
      this.publishExit(null, "SIGTERM");
    }
  }

  private async initializeOnce(): Promise<void> {
    try {
      this.process = this.spawnProcess();
      this.attachProcess(this.process);
      await this.request("initialize", {
        clientInfo: { ...this.clientInfo },
        capabilities: {
          experimentalApi: false,
          requestAttestation: false,
        },
      });
      await this.writeMessage({ method: "initialized" });
      this.state = "ready";
      this.emitEvent({ type: "runtime.started", codexVersion: CODEX_RUNTIME_VERSION });
    } catch (error) {
      if (this.state !== "closed") this.state = "failed";
      this.rejectPending(error instanceof Error ? error : new Error("App-server initialization failed"));
      try {
        this.process?.kill("SIGTERM");
      } catch {
        // Nothing else can be done if spawning or transport setup failed.
      }
      throw error;
    }
  }

  private spawnProcess(): ChildProcessWithoutNullStreams {
    const defaultArgs = codexAppServerArguments(this.options.baseUrl);
    const command = this.options.command ?? process.execPath;
    const appServerArgs = this.options.commandArgs ?? defaultArgs;
    const args = this.options.command
      ? appServerArgs
      : [moduleRequire.resolve("@openai/codex/bin/codex.js"), ...appServerArgs];
    const env: NodeJS.ProcessEnv = {
      ...(this.options.env ?? process.env),
      ...(this.options.apiKey ? { CODEX_API_KEY: this.options.apiKey } : {}),
    };
    const launch: AppServerProcessLaunch = {
      command,
      args,
      ...(this.options.cwd ? { cwd: this.options.cwd } : {}),
      env,
    };
    if (this.options.processFactory) return this.options.processFactory(launch);
    return spawn(launch.command, launch.args, {
      cwd: launch.cwd,
      env: launch.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  private attachProcess(child: ChildProcessWithoutNullStreams): void {
    child.stdout.on("data", this.onStdoutData);
    child.stdout.once("end", this.onStdoutEnd);
    child.stderr.on("data", this.onStderrData);
    child.once("error", this.onProcessError);
    child.once("exit", this.onProcessExit);
  }

  private readonly onStdoutData = (chunk: Buffer | string): void => {
    if (this.state === "closed" || this.state === "failed") return;
    this.stdoutBuffer +=
      typeof chunk === "string" ? chunk : this.decoder.write(Buffer.from(chunk));
    this.consumeLines(false);
  };

  private readonly onStdoutEnd = (): void => {
    this.stdoutBuffer += this.decoder.end();
    this.consumeLines(true);
  };

  private consumeLines(flush: boolean): void {
    let newline = this.stdoutBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.stdoutBuffer.slice(0, newline).replace(/\r$/, "");
      this.stdoutBuffer = this.stdoutBuffer.slice(newline + 1);
      if (line.trim()) this.handleLine(line);
      newline = this.stdoutBuffer.indexOf("\n");
    }
    if (flush && this.stdoutBuffer.trim()) {
      const line = this.stdoutBuffer.replace(/\r$/, "");
      this.stdoutBuffer = "";
      this.handleLine(line);
    }
  }

  private handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      this.failProtocol(`App-server emitted invalid JSONL: ${line.slice(0, 200)}`);
      return;
    }
    if (!isObject(parsed)) {
      this.failProtocol("App-server message must be a JSON object");
      return;
    }

    const method = optionalString(parsed.method);
    const id = isRpcId(parsed.id) ? parsed.id : null;
    if (method && id !== null) {
      this.handleServerRequest(id, method, parsed.params);
      return;
    }
    if (method) {
      this.handleNotification(method, parsed.params);
      return;
    }
    if (id !== null) {
      this.handleResponse(id, parsed);
      return;
    }
    this.failProtocol("App-server message has neither a method nor a valid id");
  }

  private handleResponse(id: AppServerRequestId, message: Record<string, unknown>): void {
    const key = rpcIdKey(id);
    const pending = this.pending.get(key);
    if (!pending) {
      this.failProtocol(`App-server responded with unknown request id: ${String(id)}`);
      return;
    }
    this.pending.delete(key);
    if (pending.timeout) clearTimeout(pending.timeout);
    if (isObject(message.error)) {
      const error = rpcError(message.error);
      pending.reject(new AppServerRpcError(pending.method, error.code, error.message, error.data));
      return;
    }
    if (!("result" in message)) {
      pending.reject(new AppServerProtocolError(`${pending.method} response has no result or error`));
      return;
    }
    pending.resolve(jsonValueFromUnknown(message.result));
  }

  private handleServerRequest(id: AppServerRequestId, method: string, params: unknown): void {
    const key = rpcIdKey(id);
    if (this.serverRequests.has(key)) {
      this.denyUnknownServerRequest(id, method, "Duplicate server request id");
      return;
    }

    const details = jsonObjectFromUnknown(params);
    const approvalKind = APPROVAL_REQUESTS[method];
    if (approvalKind) {
      this.serverRequests.set(key, {
        id,
        method,
        category: "approval",
        kind: approvalKind,
        responded: false,
      });
      this.emitEvent({
        type: "approval.requested",
        requestId: id,
        approvalKind,
        ...(optionalString(details.threadId) ? { threadId: String(details.threadId) } : {}),
        ...(optionalString(details.turnId) ? { turnId: String(details.turnId) } : {}),
        ...(optionalString(details.itemId) ? { itemId: String(details.itemId) } : {}),
        ...(optionalString(details.reason) ? { reason: String(details.reason) } : {}),
        details,
      });
      return;
    }

    const interactionKind = INTERACTION_REQUESTS[method];
    if (interactionKind) {
      this.serverRequests.set(key, {
        id,
        method,
        category: "interaction",
        kind: interactionKind,
        responded: false,
      });
      this.emitEvent({
        type: "interaction.requested",
        requestId: id,
        interactionKind,
        ...(optionalString(details.threadId) ? { threadId: String(details.threadId) } : {}),
        ...(optionalString(details.turnId) ? { turnId: String(details.turnId) } : {}),
        details,
      });
      return;
    }

    this.denyUnknownServerRequest(id, method, "Unsupported server-initiated request");
  }

  private denyUnknownServerRequest(
    id: AppServerRequestId,
    method: string,
    reason: string,
  ): void {
    this.emitEvent({
      type: "runtime.error",
      code: "UNSUPPORTED_SERVER_REQUEST",
      message: `${reason}: ${method}`,
      recoverable: false,
    });
    void this.writeMessage({
      id,
      error: {
        code: -32601,
        message: `Method not supported by OmniAgent.Work: ${method}`,
      },
    }).catch((error) => this.failTransport(error));
  }

  private handleNotification(method: string, paramsValue: unknown): void {
    const params = jsonObjectFromUnknown(paramsValue);
    switch (method) {
      case "thread/started": {
        const thread = isObject(params.thread) ? params.thread : params;
        const threadId = optionalString(thread.id) ?? optionalString(params.threadId);
        if (threadId) this.emitEvent({ type: "thread.started", threadId });
        break;
      }
      case "turn/started": {
        const turn = isObject(params.turn) ? params.turn : params;
        const threadId = optionalString(params.threadId) ?? optionalString(turn.threadId);
        const turnId = optionalString(turn.id) ?? optionalString(params.turnId);
        if (threadId && turnId) this.emitEvent({ type: "turn.started", threadId, turnId });
        break;
      }
      case "item/started":
      case "item/updated":
      case "item/completed": {
        if (!isObject(params.item)) break;
        this.emitEvent({
          type:
            method === "item/started"
              ? "item.started"
              : method === "item/updated"
                ? "item.updated"
                : "item.completed",
          ...(optionalString(params.threadId) ? { threadId: String(params.threadId) } : {}),
          ...(optionalString(params.turnId) ? { turnId: String(params.turnId) } : {}),
          item: omniItemFromUnknown(params.item),
        });
        break;
      }
      case "item/agentMessage/delta": {
        const threadId = optionalString(params.threadId);
        const turnId = optionalString(params.turnId);
        const itemId = optionalString(params.itemId);
        const delta = optionalString(params.delta);
        if (threadId && turnId && itemId && delta !== undefined) {
          this.emitEvent({ type: "message.delta", threadId, turnId, itemId, delta });
        }
        break;
      }
      case "thread/tokenUsage/updated": {
        const threadId = optionalString(params.threadId);
        const turnId = optionalString(params.turnId);
        const tokenUsage = isObject(params.tokenUsage) ? params.tokenUsage : params;
        if (threadId) {
          this.emitEvent({
            type: "usage.updated",
            threadId,
            ...(turnId ? { turnId } : {}),
            usage: appServerUsage(tokenUsage),
          });
        }
        break;
      }
      case "turn/completed": {
        const turn = isObject(params.turn) ? params.turn : params;
        const threadId = optionalString(params.threadId) ?? optionalString(turn.threadId);
        const turnId = optionalString(turn.id) ?? optionalString(params.turnId);
        if (!threadId || !turnId) break;
        const status = normalizeTurnStatus(optionalString(turn.status) ?? "completed");
        const error = isObject(turn.error)
          ? optionalString(turn.error.message)
          : optionalString(turn.error);
        this.emitEvent({
          type: "turn.completed",
          threadId,
          turnId,
          status: status === "in-progress" ? "failed" : status,
          ...(error ? { error } : {}),
        });
        break;
      }
      case "serverRequest/resolved": {
        const requestId = isRpcId(params.requestId) ? params.requestId : null;
        if (requestId === null) break;
        const request = this.serverRequests.get(rpcIdKey(requestId));
        if (!request) break;
        this.serverRequests.delete(rpcIdKey(requestId));
        const threadId = optionalString(params.threadId);
        this.emitEvent(
          request.category === "approval"
            ? {
                type: "approval.resolved",
                requestId,
                ...(threadId ? { threadId } : {}),
              }
            : {
                type: "interaction.resolved",
                requestId,
                ...(threadId ? { threadId } : {}),
              },
        );
        break;
      }
      case "error": {
        const error = isObject(params.error) ? params.error : params;
        const message = optionalString(error.message) ?? "Codex app-server error";
        this.emitEvent({
          type: "runtime.error",
          code: optionalString(error.code) ?? "CODEX_APP_SERVER_ERROR",
          message,
          recoverable: params.willRetry === true,
          ...(optionalString(params.threadId) ? { threadId: String(params.threadId) } : {}),
          ...(optionalString(params.turnId) ? { turnId: String(params.turnId) } : {}),
        });
        break;
      }
      default:
        // Unknown notifications are forward-compatible telemetry. Unknown
        // server requests, unlike notifications, are rejected above.
        break;
    }
  }

  private request(method: string, params: JsonObject): Promise<JsonValue> {
    const child = this.process;
    if (!child) return Promise.reject(new Error("Codex app-server process is not running"));
    const id = this.nextRequestId;
    this.nextRequestId += 1;
    const key = rpcIdKey(id);
    return new Promise<JsonValue>((resolve, reject) => {
      const timeout =
        this.requestTimeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(key);
              reject(new Error(`Codex app-server request timed out: ${method}`));
            }, this.requestTimeoutMs)
          : null;
      timeout?.unref?.();
      this.pending.set(key, { method, resolve, reject, timeout });
      void this.writeMessage({ method, id, params }).catch((error) => {
        const pending = this.pending.get(key);
        if (!pending) return;
        this.pending.delete(key);
        if (pending.timeout) clearTimeout(pending.timeout);
        pending.reject(error instanceof Error ? error : new Error("Failed to write app-server request"));
      });
    });
  }

  private writeMessage(message: JsonObject): Promise<void> {
    const child = this.process;
    if (!child) return Promise.reject(new Error("Codex app-server process is not running"));
    const line = `${JSON.stringify(message)}\n`;
    return new Promise<void>((resolve, reject) => {
      try {
        child.stdin.write(line, "utf8", (error: Error | null | undefined) => {
          if (error) reject(error);
          else resolve();
        });
      } catch (error) {
        reject(error instanceof Error ? error : new Error("Failed to write to Codex app-server"));
      }
    });
  }

  private readonly onStderrData = (chunk: Buffer | string): void => {
    this.stderrTail = `${this.stderrTail}${String(chunk)}`.slice(-8_192);
  };

  private readonly onProcessError = (error: Error): void => {
    this.failTransport(error);
  };

  private readonly onProcessExit = (code: number | null, signal: NodeJS.Signals | null): void => {
    const wasClosed = this.state === "closed";
    if (!wasClosed) this.state = code === 0 ? "closed" : "failed";
    const detail = this.stderrTail.trim();
    const error = new Error(
      `Codex app-server exited with ${signal ? `signal ${signal}` : `code ${String(code)}`}${detail ? `: ${detail}` : ""}`,
    );
    this.rejectPending(error);
    this.serverRequests.clear();
    this.process = null;
    this.publishExit(code, signal);
  };

  private failTransport(error: unknown): void {
    const message = error instanceof Error ? error.message : "Codex app-server transport failed";
    this.emitEvent({
      type: "runtime.error",
      code: "APP_SERVER_TRANSPORT_ERROR",
      message,
      recoverable: false,
    });
    this.rejectPending(error instanceof Error ? error : new Error(message));
    if (this.state !== "closed") this.state = "failed";
    try {
      this.process?.kill("SIGTERM");
    } catch {
      // Process may already be gone.
    }
  }

  private failProtocol(message: string): void {
    const error = new AppServerProtocolError(message);
    this.emitEvent({
      type: "runtime.error",
      code: "APP_SERVER_PROTOCOL_ERROR",
      message,
      recoverable: false,
    });
    this.rejectPending(error);
    if (this.state !== "closed") this.state = "failed";
    try {
      this.process?.kill("SIGTERM");
    } catch {
      // Process may already be gone.
    }
  }

  private rejectPending(error: Error): void {
    for (const request of this.pending.values()) {
      if (request.timeout) clearTimeout(request.timeout);
      request.reject(error);
    }
    this.pending.clear();
  }

  private emitEvent(payload: OmniRuntimeEventPayload): void {
    this.publish({
      ...payload,
      sequence: this.nextSequence(),
      runtime: this.kind,
    } as OmniRuntimeEvent);
  }

  private publishExit(code: number | null, signal: string | null): void {
    if (this.exitPublished) return;
    this.exitPublished = true;
    this.emitEvent({ type: "runtime.exited", code, signal });
  }

  private assertReady(): void {
    if (this.state !== "ready") {
      throw new Error("Codex app-server client must be initialized before use");
    }
  }
}

function threadStartParams(options: OmniThreadOptions): JsonObject {
  const unsupported = [
    options.reasoningEffort !== undefined ? "reasoningEffort" : null,
    options.networkAccessEnabled !== undefined ? "networkAccessEnabled" : null,
    options.webSearchMode !== undefined ? "webSearchMode" : null,
    options.skipGitRepoCheck !== undefined ? "skipGitRepoCheck" : null,
    options.additionalDirectories !== undefined ? "additionalDirectories" : null,
  ].filter((key): key is string => key !== null);
  if (unsupported.length > 0) {
    throw new AppServerProtocolError(
      `Codex app-server thread/start does not support these options: ${unsupported.join(", ")}`,
    );
  }
  return {
    ...(options.model ? { model: options.model } : {}),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    ...(options.approvalPolicy
      ? { approvalPolicy: appServerApprovalPolicy(options.approvalPolicy) }
      : {}),
    ...(options.sandboxMode ? { sandbox: options.sandboxMode } : {}),
    ...(options.baseInstructions ? { baseInstructions: options.baseInstructions } : {}),
    ...(options.developerInstructions
      ? { developerInstructions: options.developerInstructions }
      : {}),
    ...(options.personality ? { personality: options.personality } : {}),
    ...(options.ephemeral !== undefined ? { ephemeral: options.ephemeral } : {}),
    ...(options.serviceName ? { serviceName: options.serviceName } : {}),
  };
}

function appServerInput(input: OmniInput): JsonValue[] {
  if (typeof input === "string") {
    return [{ type: "text", text: input, text_elements: [] }];
  }
  const result: JsonValue[] = [];
  for (const part of input) {
    result.push(
      part.type === "text"
        ? { type: "text", text: part.text, text_elements: [] }
        : { type: "localImage", path: part.path },
    );
  }
  return result;
}

function appServerSandboxPolicy(policy: OmniSandboxPolicy): JsonObject {
  switch (policy.mode) {
    case "read-only": {
      assertNoCustomReadableRoots(policy.readableRoots);
      return { type: "readOnly", networkAccess: false };
    }
    case "workspace-write":
      assertNoCustomReadableRoots(policy.readableRoots);
      return {
        type: "workspaceWrite",
        writableRoots: policy.writableRoots ?? [],
        networkAccess: policy.networkAccess ?? false,
        excludeTmpdirEnvVar: false,
        excludeSlashTmp: false,
      };
    case "danger-full-access":
      return { type: "dangerFullAccess" };
  }
}

function assertNoCustomReadableRoots(readableRoots: string[] | undefined): void {
  if (readableRoots && readableRoots.length > 0) {
    throw new AppServerProtocolError(
      "Codex app-server 0.149.0 does not support custom readable roots on stable sandboxPolicy",
    );
  }
}

function appServerApprovalPolicy(
  policy: OmniApprovalPolicy,
): Exclude<OmniApprovalPolicy, "on-failure"> {
  if (policy === "on-failure") {
    throw new AppServerProtocolError(
      'Codex app-server 0.149.0 does not support approvalPolicy "on-failure"',
    );
  }
  return policy;
}

function appServerUsage(value: Record<string, unknown>): OmniTokenUsage {
  const total = isObject(value.total) ? value.total : value;
  return {
    inputTokens: numberField(total.inputTokens),
    cachedInputTokens: numberField(total.cachedInputTokens),
    cacheWriteInputTokens: numberField(total.cacheWriteInputTokens),
    outputTokens: numberField(total.outputTokens),
    reasoningOutputTokens: numberField(total.reasoningOutputTokens),
    totalTokens: numberField(total.totalTokens),
    ...(typeof value.modelContextWindow === "number"
      ? { modelContextWindow: value.modelContextWindow }
      : {}),
  };
}

function normalizeThreadStatus(
  status: string,
): NonNullable<OmniThreadRef["status"]> {
  switch (status) {
    case "notLoaded":
    case "not-loaded":
      return "not-loaded";
    case "systemError":
    case "system-error":
      return "system-error";
    case "active":
      return "active";
    default:
      return "idle";
  }
}

function normalizeThreadStatusValue(
  status: JsonValue | undefined,
): NonNullable<OmniThreadRef["status"]> | undefined {
  if (typeof status === "string") return normalizeThreadStatus(status);
  if (status && typeof status === "object" && !Array.isArray(status)) {
    const type = optionalString(status.type);
    return type ? normalizeThreadStatus(type) : undefined;
  }
  return undefined;
}

function normalizeTurnStatus(status: string): OmniTurnStatus {
  switch (status) {
    case "inProgress":
    case "in-progress":
      return "in-progress";
    case "interrupted":
      return "interrupted";
    case "failed":
      return "failed";
    default:
      return "completed";
  }
}

function rpcError(value: Record<string, unknown>): RpcErrorShape {
  return {
    code: typeof value.code === "number" ? value.code : -32603,
    message: typeof value.message === "string" ? value.message : "Unknown app-server error",
    ...(value.data !== undefined ? { data: jsonValueFromUnknown(value.data) } : {}),
  };
}

function objectResult(value: JsonValue): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppServerProtocolError("App-server response result must be an object");
  }
  return value;
}

function objectField(value: JsonObject, key: string, context: string): JsonObject {
  const child = value[key];
  if (!child || typeof child !== "object" || Array.isArray(child)) {
    throw new AppServerProtocolError(`${context}.${key} must be an object`);
  }
  return child;
}

function stringField(value: JsonObject, key: string, context: string): string {
  const child = value[key];
  if (typeof child !== "string" || !child) {
    throw new AppServerProtocolError(`${context}.${key} must be a non-empty string`);
  }
  return child;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberField(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRpcId(value: unknown): value is AppServerRequestId {
  return typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

function rpcIdKey(id: AppServerRequestId): string {
  return `${typeof id}:${String(id)}`;
}
