import { describe, expect, it } from "vitest";

import { createCodexRuntime, MockRuntime } from "@/lib/codex";

describe("MockRuntime", () => {
  it("produces deterministic ids, ordered events, and an interruptible turn", async () => {
    const runtime = new MockRuntime({
      turns: [
        {
          autoComplete: false,
          messageDeltas: [{ text: "Planning" }],
          items: [
            {
              id: "mock-plan",
              kind: "plan",
              status: "in-progress",
              text: "Build it",
              details: { type: "plan", text: "Build it" },
            },
          ],
        },
      ],
    });
    const observed: string[] = [];
    runtime.subscribe((event) => observed.push(event.type));

    await expect(runtime.startThread()).rejects.toThrow("initialized");
    await runtime.initialize();
    const thread = await runtime.startThread();
    const turn = await runtime.startTurn({ threadId: thread.id, input: "Build a workflow" });

    expect(thread).toEqual({ id: "mock-thread-0001", status: "idle" });
    expect(turn).toEqual({
      id: "mock-turn-0001",
      threadId: "mock-thread-0001",
      status: "in-progress",
    });
    expect(runtime.history.map((event) => event.sequence)).toEqual([1, 2, 3, 4, 5, 6]);

    await runtime.interruptTurn(thread.id, turn.id);
    expect(runtime.history.at(-1)).toMatchObject({
      type: "turn.completed",
      status: "interrupted",
      threadId: thread.id,
      turnId: turn.id,
    });
    expect(observed).toEqual([
      "runtime.started",
      "thread.started",
      "turn.started",
      "message.delta",
      "item.started",
      "item.completed",
      "turn.completed",
    ]);
  });

  it("requires explicit runtime selection", () => {
    const runtime = createCodexRuntime({ kind: "mock" });
    expect(runtime).toBeInstanceOf(MockRuntime);
    expect(runtime.kind).toBe("mock");
  });
});
