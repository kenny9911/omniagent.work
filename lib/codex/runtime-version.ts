/**
 * The Codex release this adapter was verified against.
 *
 * Keep the CLI and SDK on the same release. App-server is intentionally
 * treated as a versioned wire dependency rather than as an application type
 * dependency, so upgrading Codex only requires changes inside lib/codex.
 */
export const CODEX_RUNTIME_VERSION = "0.149.0" as const;
export const CODEX_CLI_VERSION = CODEX_RUNTIME_VERSION;
export const CODEX_SDK_VERSION = CODEX_RUNTIME_VERSION;
export const CODEX_APP_SERVER_PROTOCOL_VERSION = CODEX_RUNTIME_VERSION;

export const CODEX_PACKAGE_VERSIONS = Object.freeze({
  cli: CODEX_CLI_VERSION,
  sdk: CODEX_SDK_VERSION,
});

/** Version of OmniAgent.Work's stable, provider-neutral runtime contract. */
export const OMNI_RUNTIME_API_VERSION = 1 as const;

/** The app-server transport supported by this boundary. */
export const CODEX_APP_SERVER_TRANSPORT = "stdio-jsonl" as const;
