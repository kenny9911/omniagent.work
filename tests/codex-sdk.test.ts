import type { ThreadEvent } from "@openai/codex-sdk";
import { describe, expect, it, vi } from "vitest";

import {
  CodexSdkBoundedRuntime,
  type CodexSdkClientLike,
  type CodexSdkThreadLike,
} from "@/lib/codex";

describe("CodexSdkBoundedRuntime", () => {
  it("maps the exact SDK stream into stable Omni events and results", async () => {
    const sdkEvents: ThreadEvent[] = [
      { type: "thread.started", thread_id: "sdk-thread-42" },
      { type: "turn.started" },
      {
        type: "item.started",
        item: { id: "message-1", type: "agent_message", text: "" },
      },
      {
        type: "item.completed",
        item: { id: "message-1", type: "agent_message", text: "Finished" },
      },
      {
        type: "turn.completed",
        usage: {
          input_tokens: 10,
          cached_input_tokens: 2,
          cache_write_input_tokens: 1,
          output_tokens: 4,
          reasoning_output_tokens: 3,
        },
      },
    ];
    const runStreamed = vi.fn(async () => ({ events: fromArray(sdkEvents) }));
    const sdkThread: CodexSdkThreadLike = { id: null, runStreamed };
    const startThread = vi.fn(() => sdkThread);
    const client: CodexSdkClientLike = {
      startThread,
      resumeThread: vi.fn(() => sdkThread),
    };
    const runtime = new CodexSdkBoundedRuntime({ client });

    const result = await runtime.runJob({
      input: [{ type: "text", text: "Do the bounded job" }],
      thread: {
        model: "gpt-test",
        cwd: "/workspace",
        sandboxMode: "workspace-write",
        approvalPolicy: "never",
        reasoningEffort: "high",
        networkAccessEnabled: false,
        webSearchMode: "disabled",
      },
      outputSchema: {
        type: "object",
        properties: { answer: { type: "string" } },
      },
    });

    expect(startThread).toHaveBeenCalledWith({
      model: "gpt-test",
      workingDirectory: "/workspace",
      sandboxMode: "workspace-write",
      approvalPolicy: "never",
      modelReasoningEffort: "high",
      networkAccessEnabled: false,
      webSearchMode: "disabled",
    });
    expect(runStreamed).toHaveBeenCalledWith(
      [{ type: "text", text: "Do the bounded job" }],
      expect.objectContaining({ outputSchema: expect.any(Object) }),
    );
    expect(result).toMatchObject({
      threadId: "sdk-thread-42",
      turnId: "sdk-turn-0001",
      finalResponse: "Finished",
      usage: {
        inputTokens: 10,
        cachedInputTokens: 2,
        outputTokens: 4,
        totalTokens: 14,
      },
    });
    expect(result.items[0]).toMatchObject({
      id: "message-1",
      kind: "agent-message",
      text: "Finished",
    });
    expect(result.events.map((event) => event.type)).toEqual([
      "runtime.started",
      "thread.started",
      "turn.started",
      "item.started",
      "item.completed",
      "usage.updated",
      "turn.completed",
    ]);
  });

  it("fails clearly instead of silently dropping app-server-only options", async () => {
    const client: CodexSdkClientLike = {
      startThread: vi.fn(),
      resumeThread: vi.fn(),
    };
    const runtime = new CodexSdkBoundedRuntime({ client });
    await expect(
      runtime.runJob({ input: "test", thread: { personality: "friendly" } }),
    ).rejects.toThrow("Use the app-server runtime");
    expect(client.startThread).not.toHaveBeenCalled();
  });
});

async function* fromArray(events: ThreadEvent[]) {
  yield* events;
}
