import { describe, expect, it } from "vitest";

import { secureCodexConfig } from "@/lib/codex";

describe("secureCodexConfig", () => {
  it("preserves unrelated configuration while preventing credential inheritance", () => {
    expect(secureCodexConfig({
      model: "gpt-test",
      shell_environment_policy: {
        inherit: "all",
        ignore_default_excludes: true,
        include_only: ["UNSAFE_OVERRIDE"],
        set: { CODEX_API_KEY: "must-not-leak" },
        use_profile: true,
      },
    })).toEqual({
      model: "gpt-test",
      shell_environment_policy: {
        inherit: "core",
        ignore_default_excludes: false,
        include_only: ["UNSAFE_OVERRIDE"],
        set: {},
        use_profile: false,
      },
    });
  });
});
