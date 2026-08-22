# Codex runtime architecture and upgrade runbook

Status: accepted

Pinned release: `@openai/codex@0.149.0` and `@openai/codex-sdk@0.149.0`

Omni runtime contract: v1

## Decision

OmniAgent.Work treats Codex as a versioned execution engine behind an anti-corruption layer. Product, database, API, and UI code consume the stable Omni runtime interfaces and events in `lib/codex/runtime.ts`; they do not import OpenAI SDK types or app-server wire messages.

The [official Codex app-server documentation](https://developers.openai.com/codex/app-server) defines app-server as the interface for rich clients needing authentication, conversation history, approvals, and streamed events. It recommends the [Codex SDK](https://developers.openai.com/codex/codex-sdk) for automation and CI. OmniAgent.Work follows that division:

| Need | Adapter | Lifecycle |
| --- | --- | --- |
| Deterministic development and tests | `MockRuntime` | In-process, no network or subprocess |
| Finite job or CI automation | `CodexSdkBoundedRuntime` | SDK starts a bounded `codex exec` process |
| Interactive, stateful product session | `CodexAppServerClient` | Long-lived local app-server over stdio JSONL |

The broader design follows the [Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform) model: build product-specific orchestration around the open harness without forking its internals.

## Ownership boundary

OpenAI owns:

- the Codex CLI, native executable, SDK, sandbox behavior, session format, and app-server protocol;
- app-server request, response, notification, approval, and item schemas;
- release compatibility and behavior inside the pinned Codex release.

OmniAgent.Work owns:

- authentication, tenants, billing, policy, orchestration, durable run records, and the user experience;
- the stable `Omni*` runtime types and normalized events;
- explicit runtime selection, process lifecycle, request correlation, backpressure, timeouts, and failure handling;
- artifact-review presentation and reviewer authorization; Codex never decides who may accept or reject an artifact for an Omni tenant, and that decision does not authorize external execution;
- execution-host isolation, workspace mounts, credentials, egress, quotas, observability, rollout, and rollback.

Only `lib/codex/**` may know either of these upstream surfaces:

- imports from `@openai/codex-sdk`;
- app-server method names, casing, payloads, or JSONL framing;
- the location or invocation of the `@openai/codex` executable.

Generated OpenAI types must not leak into domain records, API responses, queues, or UI props. If the upstream schema changes, adapt it once inside this directory.

The current workflow gate is an artifact-review decision, not an action authorization. The worker prepares a result and stops. Accepting the result records human sign-off and closes the run with `execution_phase=artifact_accepted`; rejection closes it with `execution_phase=artifact_rejected`. Both paths record `externalActionPerformed=false`. No connector executor is called, and this decision must never be reused as authority for an external side effect. A future connector must define a separate, action-scoped approval and idempotent execution contract.

## Runtime topology

```mermaid
flowchart LR
  Browser[Browser or enterprise client] --> Edge[Cloudflare DNS, TLS, CDN, WAF]
  Edge --> Web[Omni web and control plane]
  Web --> DB[(Durable metadata and audit DB)]
  Web --> Queue[Authenticated run queue]
  Queue --> Worker[Isolated execution worker]
  Worker --> Boundary[lib/codex anti-corruption layer]
  Boundary --> SDK[Codex SDK bounded job]
  Boundary --> AppServer[Codex app-server child process]
  AppServer --> Workspace[Scoped workspace volume]
  Boundary --> Gateway[Authenticated Omni LLM gateway]
  Gateway --> Provider[Configured model provider]
  Worker --> Artifacts[(Artifact storage)]
  Worker --> Web
```

The public edge never talks directly to app-server. The control plane schedules work and streams normalized events; the execution worker owns the local Codex process and workspace.

## The pinned anti-corruption layer

The compatibility surface is deliberately small:

- `runtime-version.ts` records the CLI, SDK, and app-server protocol release verified by this repository.
- `runtime.ts` defines provider-neutral inputs, lifecycle methods, items, usage, approvals, interactions, and events.
- `sdk-bounded-runtime.ts` maps the documented TypeScript SDK into a finite job result.
- `app-server-client.ts` owns the stdio process, initialize/initialized handshake, thread and turn calls, interrupts, JSONL buffering, request IDs, server requests, and normalization.
- `process-policy.ts` owns supported gateway configuration and the mandatory shell-environment policy that prevents run credentials from reaching model-initiated commands.
- `mock-runtime.ts` gives deterministic IDs and scripted events without launching Codex.
- `create-runtime.ts` requires an explicit `kind`; app-server is never an implicit default and construction never starts a process.

The current app-server client opts into the stable surface with `experimentalApi: false`. Unknown notifications are tolerated for forward compatibility. Unknown server-initiated requests are different: they are denied with JSON-RPC error `-32601` and surfaced as a non-recoverable runtime error. They are never auto-approved or silently ignored.

## Cloudflare edge versus execution host

For `omniagent.work`, Cloudflare is the public edge:

- domain registration and authoritative DNS;
- TLS termination, CDN, bot/DDoS controls, WAF, rate limiting, and origin routing;
- optional lightweight request validation or routing that does not need local process or filesystem access.

Codex app-server belongs on the execution host, not in an edge runtime. It needs a Node process that can spawn the pinned native CLI, bidirectional stdio, a writable `CODEX_HOME`, a checked-out workspace, OS sandbox controls, and turns that can outlive an edge request.

Do not expose app-server stdio or its experimental WebSocket transport to the internet. The official documentation describes WebSocket support as experimental and unsupported for production. Place an authenticated Omni execution API or queue in front of the worker, with tenant and run identifiers signed by the control plane.

The web `runner` target is a control-plane image and the `worker` target is the Codex execution image. A Next.js standalone image is not proof that the platform-specific optional `@openai/codex` native package was retained, so the worker build runs `npm run codex:version-check` and `npm run codex:canary` after switching to its non-root runtime user.

## Execution-container isolation

Use one disposable container or microVM per untrusted workspace/run when possible. At minimum, never share a writable workspace or `CODEX_HOME` between tenants.

Required controls:

- run as a non-root UID with no host Docker socket, device mounts, or broad host paths;
- use a read-only root filesystem and mount only a run-scoped workspace plus explicitly required cache/session paths;
- give each run its own temporary home; persist a Codex session only in an encrypted tenant-scoped volume when resume is a product requirement;
- apply CPU, memory, process-count, disk, output-size, and wall-clock limits; always retain an out-of-band kill path;
- default to no network, then grant narrow egress destinations through policy and auditable approvals;
- use seccomp/AppArmor/SELinux or a microVM boundary in addition to Codex sandbox settings;
- issue short-lived, run-scoped provider and tool credentials; never bake secrets into an image or workspace;
- redact credentials and sensitive tool output before logs, events, or artifacts leave the worker;
- destroy the workspace and temporary home after artifact export and audit finalization.

Codex sandbox and approval policy are defense-in-depth, not the tenant isolation boundary. Container/microVM policy remains authoritative if a model, tool, plugin, or future protocol feature behaves unexpectedly.

The worker gives every run a separate workspace, `HOME`, `CODEX_HOME`, and `TMPDIR`. Codex receives its short-lived gateway credential as `CODEX_API_KEY`, the gateway endpoint through `openai_base_url`, and a forced shell policy (`inherit=core`, default secret filtering enabled, no profile, and no injected variables). The included long-lived Compose worker still has a database mount and is therefore not the required boundary for untrusted non-mock runs; the production guard requires an independently reviewed one-run container or microVM topology.

## Automated drift guard

`npm run codex:version-check` is offline and requires no API key. It verifies:

1. both package dependencies are exact and equal to `CODEX_RUNTIME_VERSION`;
2. `package-lock.json`, installed package manifests, and the SDK's CLI dependency agree;
3. the bundled executable reports the expected release;
4. the pinned CLI regenerates the same complete app-server JSON schema aggregate;
5. hashes for initialization, client/server request unions, notifications, thread start, turn start, and interrupt remain unchanged.

The committed `codex-app-server-schema.snapshot.json` is a review tripwire, not a substitute for generated schemas or contract tests. A hash mismatch means review is required. Do not refresh it just to make CI green.

## Safe upgrade procedure

Upgrade the CLI and SDK as one atomic change. Do not allow a dependency bot to merge either package independently.

Dependabot is restricted to these two packages and groups them into one candidate PR. That PR is only an upgrade notification: the drift guard is expected to fail until an engineer completes the protocol review and adapter work below.

1. Read the target release notes, official SDK/app-server documentation, and the matching `openai/codex` source tag. Record removals, experimental promotions, sandbox changes, and session compatibility notes in the upgrade PR.
2. Update both packages exactly:

   ```bash
   npm install --save-exact @openai/codex@X.Y.Z @openai/codex-sdk@X.Y.Z
   ```

3. Change `CODEX_RUNTIME_VERSION` in `lib/codex/runtime-version.ts`. Do not change `OMNI_RUNTIME_API_VERSION` unless the product-facing contract intentionally breaks.
4. Generate review artifacts outside the repository:

   ```bash
   CODEX_REVIEW_DIR=$(mktemp -d)
   ./node_modules/.bin/codex app-server generate-ts --out "$CODEX_REVIEW_DIR/types"
   ./node_modules/.bin/codex app-server generate-json-schema --out "$CODEX_REVIEW_DIR/schema"
   ```

5. Review, at minimum:

   - `ClientRequest`, `ClientNotification`, `ServerRequest`, and `ServerNotification` unions;
   - initialize capabilities and handshake;
   - `ThreadStartParams`, `TurnStartParams`, `TurnInterruptParams`, and their responses;
   - `UserInput`, sandbox and approval enums, turn/item statuses, token usage, and errors;
   - every new server request. Add an explicit mapping or keep it fail-closed;
   - session persistence and downgrade compatibility.

6. Update only the Codex adapter and stable normalization where possible. Add a failing contract test for every observed wire change before fixing it.
7. Run the test suite with the injected fake process/client. It must not need credentials or launch a real model turn.
8. After review, refresh the committed schema fingerprint:

   ```bash
   npm run codex:schema:snapshot
   npm run codex:version-check
   ```

9. Run local verification:

   ```bash
   npm run codex:canary
   npm run check
   ```

10. Build a versioned worker image and verify the same two Codex commands inside that final image.

## Contract tests and canaries

The contract suite in `tests/codex-*.test.ts` covers deterministic IDs, exact SDK option mapping, stream normalization, the initialize handshake, request correlation, split and combined JSONL chunks, thread/turn/interrupt payloads, item and usage events, approval resolution, and fail-closed unknown server requests.

Canary stages:

1. `npm run codex:canary` starts the real pinned binary with an empty temporary home, no inherited API credentials, and performs only `initialize`/`initialized`. CI runs this executable/transport smoke test.
2. A staging canary uses a disposable repository and dedicated low-privilege test credential to run a read-only turn, a workspace-write turn, an interrupt, and a denied approval. This is not part of public PR CI.
3. Production rollout sends a small worker cohort to the new immutable image. Keep runtime selection and worker-image routing explicit; compare success, retries, approval latency, token accounting, process exits, and sandbox denials before increasing traffic.

## Rollback

Keep the previous worker image, lockfile, adapter, schema snapshot, and contract tests deployable until the new version has completed its observation window.

If rollback is needed:

1. stop assigning new runs to the new worker pool;
2. let safe turns finish or issue `turn/interrupt`, then terminate remaining app-server processes out of band;
3. route new work to the previous immutable image;
4. revert the package pins, lockfile, runtime constant, adapter changes, and schema snapshot as one unit;
5. do not assume a thread written by the newer Codex release can be resumed by the older release. Preserve worker affinity for compatible draining, or start a new thread from durable Omni artifacts after review;
6. retain normalized events and audit records, mark affected runs, and reconcile usage before retrying.

Database migrations must remain backward compatible across the canary window. The stable Omni event model is what makes replay and UI behavior independent from the exact Codex wire release.

## CI policy

`.github/workflows/ci.yml` installs from the lockfile, runs the drift guard and credential-free canary, validates Compose, builds and verifies the final worker image, then typechecks, lints, runs contract tests, and builds the web application. A Codex package bump that omits adapter/schema review fails before application checks.

No CI job auto-refreshes the schema snapshot, auto-accepts a new server request, or performs a model turn with production credentials.
