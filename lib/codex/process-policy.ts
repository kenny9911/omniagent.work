export type CodexConfigValue =
  | string
  | number
  | boolean
  | CodexConfigValue[]
  | CodexConfigObject;

export type CodexConfigObject = { [key: string]: CodexConfigValue };

/**
 * Configuration that is mandatory whenever OmniAgent.Work launches Codex.
 *
 * A run-scoped gateway token has to be present in the Codex process, but it
 * must not be inherited by model-initiated shell commands. These values are
 * intentionally applied after caller configuration so they cannot be
 * weakened accidentally.
 */
export function secureCodexConfig(config: CodexConfigObject = {}): CodexConfigObject {
  const shellPolicy = isConfigObject(config.shell_environment_policy)
    ? config.shell_environment_policy
    : {};
  return {
    ...config,
    shell_environment_policy: {
      ...shellPolicy,
      inherit: "core",
      ignore_default_excludes: false,
      set: {},
      use_profile: false,
    },
  };
}

/** Build the pinned app-server invocation without exposing upstream flags elsewhere. */
export function codexAppServerArguments(baseUrl?: string): string[] {
  const argumentsList = [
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
  ];
  if (baseUrl) {
    argumentsList.push("--config", `openai_base_url=${JSON.stringify(baseUrl)}`);
  }
  return argumentsList;
}

function isConfigObject(value: CodexConfigValue | undefined): value is CodexConfigObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
