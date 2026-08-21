import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { describe, expect, it, vi } from "vitest";

import {
  CodexAppServerClient,
  type AppServerProcessLaunch,
  type JsonObject,
  type OmniRuntimeEvent,
} from "@/lib/codex";

class FakeAppServerProcess extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly messages: JsonObject[] = [];
  killed = false;
  private inputBuffer = "";

  constructor(readonly onMessage?: (message: JsonObject) => void) {
    super();
    this.stdin.on("data", (chunk) => {
      this.inputBuffer += String(chunk);
      let newline = this.inputBuffer.indexOf("\n");
      while (newline >= 0) {
        const line = this.inputBuffer.slice(0, newline);
        this.inputBuffer = this.inputBuffer.slice(newline + 1);
        if (line) {
          const message = JSON.parse(line) as JsonObject;
          this.messages.push(message);
          this.onMessage?.(message);
        }
        newline = this.inputBuffer.indexOf("\n");
      }
    });
  }

  send(message: JsonObject, splitAt?: number): void {
    const line = `${JSON.stringify(message)}\n`;
    if (splitAt && splitAt > 0 && splitAt < line.length) {
      this.stdout.write(line.slice(0, splitAt));
      this.stdout.write(line.slice(splitAt));
    } else {
      this.stdout.write(line);
    }
  }

  sendTogether(...messages: JsonObject[]): void {
    this.stdout.write(messages.map((message) => JSON.stringify(message)).join("\r\n") + "\r\n");
  }

  kill(signal: NodeJS.Signals = "SIGTERM"): boolean {
    if (this.killed) return false;
    this.killed = true;
    queueMicrotask(() => this.emit("exit", null, signal));
    return true;
  }

  asChildProcess(): ChildProcessWithoutNullStreams {
    return this as unknown as ChildProcessWithoutNullStreams;
  }
}

describe("CodexAppServerClient", () => {
  it("launches app-server with the supported gateway and shell-environment policy", async () => {
    const fake = new FakeAppServerProcess((message) => {
      if (message.method === "initialize") fake.send({ id: message.id ?? null, result: {} });
    });
    let launch: AppServerProcessLaunch | undefined;
    const client = new CodexAppServerClient({
      baseUrl: "http://gateway.internal/api/internal/llm/v1",
      apiKey: "run-scoped-token",
      env: { NODE_ENV: "test", PATH: "/usr/bin", HOME: "/runtime/run-1" },
      processFactory: (value) => {
        launch = value;
        return fake.asChildProcess();
      },
    });

    await client.initialize();

    expect(launch).toBeDefined();
    expect(launch?.args).toEqual([
      expect.stringMatching(/@openai\/codex\/bin\/codex\.js$/),
      "app-server",
      "--stdio",
      "--strict-config",
      "--config",
      'shell_environment_policy.inherit="core"',
      "--config",
      "shell_environment_policy.ignore_default_excludes=false",
      "--config",
      "shell_environment_policy.set={}",
      "--config",
      "shell_environment_policy.use_profile=false",
      "--config",
      'openai_base_url="http://gateway.internal/api/internal/llm/v1"',
    ]);
    expect(launch?.env).toEqual({
      NODE_ENV: "test",
      PATH: "/usr/bin",
      HOME: "/runtime/run-1",
      CODEX_API_KEY: "run-scoped-token",
    });
    expect(launch?.env).not.toHaveProperty("OPENAI_API_KEY");
    await client.close();
  });

  it("is lazy, performs the handshake, correlates out-of-order responses, and buffers JSONL", async () => {
    const fake = new FakeAppServerProcess((message) => {
      if (message.method === "initialize") {
        fake.send(
          { id: message.id ?? null, result: { userAgent: "codex-test" } },
          9,
        );
      }
    });
    const factory = vi.fn(() => fake.asChildProcess());
    const client = new CodexAppServerClient({ processFactory: factory });
    const observed: OmniRuntimeEvent[] = [];
    client.subscribe((event) => observed.push(event));

    expect(factory).not.toHaveBeenCalled();
    await client.initialize();
    expect(factory).toHaveBeenCalledOnce();
    expect(fake.messages[0]).toEqual({
      method: "initialize",
      id: 1,
      params: {
        clientInfo: {
          name: "omniagent_work",
          title: "OmniAgent.Work",
          version: "0.1.0",
        },
        capabilities: { experimentalApi: false, requestAttestation: false },
      },
    });
    expect(fake.messages[1]).toEqual({ method: "initialized" });
    expect(fake.messages[0]).not.toHaveProperty("jsonrpc");

    const first = client.startThread({ model: "first" });
    const second = client.startThread({ model: "second" });
    await vi.waitFor(() => expect(fake.messages).toHaveLength(4));
    const firstRequest = fake.messages[2];
    const secondRequest = fake.messages[3];
    fake.send({ id: secondRequest.id ?? null, result: { thread: { id: "thread-2" } } });
    fake.send({ id: firstRequest.id ?? null, result: { thread: { id: "thread-1" } } });
    await expect(first).resolves.toEqual({ id: "thread-1" });
    await expect(second).resolves.toEqual({ id: "thread-2" });

    fake.sendTogether(
      { method: "thread/started", params: { thread: { id: "thread-1" } } },
      {
        method: "turn/started",
        params: { threadId: "thread-1", turn: { id: "turn-1", status: "inProgress" } },
      },
      {
        method: "item/agentMessage/delta",
        params: { threadId: "thread-1", turnId: "turn-1", itemId: "item-1", delta: "Hi" },
      },
    );
    expect(observed.map((event) => event.type)).toEqual([
      "runtime.started",
      "thread.started",
      "turn.started",
      "message.delta",
    ]);
  });

  it("sends start-turn and interrupt requests and normalizes lifecycle, item, and usage events", async () => {
    const fake = new FakeAppServerProcess((message) => {
      if (message.method === "initialize") {
        fake.send({ id: message.id ?? null, result: {} });
      } else if (message.method === "thread/start") {
        fake.send({ id: message.id ?? null, result: { thread: { id: "thread-1", status: "idle" } } });
      } else if (message.method === "turn/start") {
        fake.send({
          id: message.id ?? null,
          result: { turn: { id: "turn-1", status: "inProgress", items: [] } },
        });
      } else if (message.method === "turn/interrupt") {
        fake.send({ id: message.id ?? null, result: {} });
      }
    });
    const client = new CodexAppServerClient({ processFactory: () => fake.asChildProcess() });
    const observed: OmniRuntimeEvent[] = [];
    client.subscribe((event) => observed.push(event));
    await client.initialize();

    const thread = await client.startThread({
      cwd: "/workspace",
      sandboxMode: "workspace-write",
      approvalPolicy: "never",
    });
    const turn = await client.startTurn({
      threadId: thread.id,
      input: "Run the tests",
      model: "gpt-test",
      reasoningEffort: "medium",
      sandboxPolicy: {
        mode: "workspace-write",
        writableRoots: ["/workspace"],
        networkAccess: false,
      },
    });
    await client.interruptTurn(thread.id, turn.id);

    expect(fake.messages.find((message) => message.method === "thread/start")).toMatchObject({
      params: {
        cwd: "/workspace",
        sandbox: "workspace-write",
        approvalPolicy: "never",
      },
    });
    expect(fake.messages.find((message) => message.method === "turn/start")).toMatchObject({
      params: {
        threadId: "thread-1",
        input: [{ type: "text", text: "Run the tests", text_elements: [] }],
        model: "gpt-test",
        effort: "medium",
        sandboxPolicy: {
          type: "workspaceWrite",
          writableRoots: ["/workspace"],
          networkAccess: false,
          excludeTmpdirEnvVar: false,
          excludeSlashTmp: false,
        },
      },
    });
    expect(fake.messages.find((message) => message.method === "turn/interrupt")).toMatchObject({
      params: { threadId: "thread-1", turnId: "turn-1" },
    });

    fake.sendTogether(
      {
        method: "item/completed",
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          item: { id: "cmd-1", type: "commandExecution", status: "completed" },
        },
      },
      {
        method: "thread/tokenUsage/updated",
        params: {
          threadId: "thread-1",
          turnId: "turn-1",
          tokenUsage: {
            total: { inputTokens: 12, cachedInputTokens: 2, outputTokens: 5, totalTokens: 17 },
            modelContextWindow: 200000,
          },
        },
      },
      {
        method: "turn/completed",
        params: { threadId: "thread-1", turn: { id: "turn-1", status: "interrupted" } },
      },
    );
    expect(observed.find((event) => event.type === "item.completed")).toMatchObject({
      item: { id: "cmd-1", kind: "command-execution", status: "completed" },
    });
    expect(observed.find((event) => event.type === "usage.updated")).toMatchObject({
      usage: { inputTokens: 12, cachedInputTokens: 2, outputTokens: 5, totalTokens: 17 },
    });
    expect(observed.at(-1)).toMatchObject({
      type: "turn.completed",
      status: "interrupted",
    });
  });

  it("surfaces known approvals but fails closed on unknown server requests", async () => {
    const fake = new FakeAppServerProcess((message) => {
      if (message.method === "initialize") fake.send({ id: message.id ?? null, result: {} });
    });
    const client = new CodexAppServerClient({ processFactory: () => fake.asChildProcess() });
    const observed: OmniRuntimeEvent[] = [];
    client.subscribe((event) => observed.push(event));
    await client.initialize();

    fake.send({
      id: "approval-1",
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "thread-1",
        turnId: "turn-1",
        itemId: "cmd-1",
        reason: "Needs network access",
      },
    });
    expect(observed.at(-1)).toMatchObject({
      type: "approval.requested",
      requestId: "approval-1",
      approvalKind: "command",
    });
    expect(fake.messages.some((message) => message.id === "approval-1")).toBe(false);

    await client.respondToServerRequest("approval-1", { decision: "decline" });
    expect(fake.messages.at(-1)).toEqual({
      id: "approval-1",
      result: { decision: "decline" },
    });
    fake.send({
      method: "serverRequest/resolved",
      params: { requestId: "approval-1", threadId: "thread-1" },
    });
    expect(observed.at(-1)).toMatchObject({
      type: "approval.resolved",
      requestId: "approval-1",
    });

    fake.send({ id: 999, method: "future/unsafeAction", params: { grantEverything: true } });
    await vi.waitFor(() =>
      expect(fake.messages.find((message) => message.id === 999)).toEqual({
        id: 999,
        error: {
          code: -32601,
          message: "Method not supported by OmniAgent.Work: future/unsafeAction",
        },
      }),
    );
    expect(observed.at(-1)).toMatchObject({
      type: "runtime.error",
      code: "UNSUPPORTED_SERVER_REQUEST",
      recoverable: false,
    });
  });
});
