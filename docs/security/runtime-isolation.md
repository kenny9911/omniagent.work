# Runtime isolation boundary

The included worker is suitable for mock mode, local development, and integration testing. A Codex filesystem sandbox controls writes and network access, but it is not a tenant isolation boundary: a process on a shared host can still have read access to the host's database and other run workspaces.

Production refuses every non-mock runtime unless `RUN_ISOLATION_VERIFIED=true`. Set that attestation only when an external runner provides all of these controls:

- one disposable container or microVM per run;
- exactly one tenant-scoped workspace mounted into that runner;
- no SQLite database, provider credential store, sibling workspace, host home, or Docker socket mounted into it;
- an isolated `HOME`, `CODEX_HOME`, and temporary directory;
- network denied by default, with only the internal LLM gateway reachable when execution needs model access;
- a short-lived gateway token bound to the run's current worker lease.

Do not use the attestation to enable a shared-host worker. Keep `AGENT_RUNTIME=mock` until the deployment supplies the isolation boundary above.
