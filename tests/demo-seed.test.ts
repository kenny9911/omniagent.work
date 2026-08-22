import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { closeDatabaseForTests } from "@/lib/db/database";
import { DEMO_IDS, seedDemoData } from "@/lib/db/seed";
import type { TenantContext } from "@/lib/db/repositories";
import { decideApproval, getRun } from "@/lib/services/runs";

const context: TenantContext = {
  organizationId: DEMO_IDS.organization,
  actorId: DEMO_IDS.user,
  role: "owner",
};

let temporaryDirectory = "";
let previousDatabasePath: string | undefined;

beforeEach(() => {
  closeDatabaseForTests();
  temporaryDirectory = mkdtempSync(join(tmpdir(), "omniagent-demo-seed-test-"));
  previousDatabasePath = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = join(temporaryDirectory, "demo.sqlite");
});

afterEach(() => {
  closeDatabaseForTests();
  if (previousDatabasePath === undefined) delete process.env.DATABASE_PATH;
  else process.env.DATABASE_PATH = previousDatabasePath;
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe("demo seed artifact review", () => {
  it("keeps the fixture truthful and can append the acceptance event", async () => {
    await seedDemoData();

    const waiting = getRun(context, DEMO_IDS.run);
    expect(waiting).toMatchObject({
      status: "waiting_approval",
      executionPhase: "artifact_review",
      runtimeKind: "mock",
      result: { finalResponse: expect.stringContaining("Prepared response artifact") },
    });
    expect(waiting.events).toHaveLength(5);
    expect(waiting.approvals[0]).toMatchObject({
      kind: "artifact_review",
      title: "Accept the prepared artifact",
    });

    const accepted = decideApproval(context, waiting.approvals[0].id, {
      decision: "approved",
      note: "Accepted demo artifact",
    });

    expect(accepted).toMatchObject({ status: "completed", executionPhase: "artifact_accepted" });
    expect(accepted.events).toHaveLength(6);
    expect(accepted.events.at(-1)).toMatchObject({
      sequence: 6,
      payload: { decisionScope: "prepared_artifact", externalActionPerformed: false },
    });
  });
});
