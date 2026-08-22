# OmniAgent.Work

OmniAgent.Work turns a business goal into a reviewable product brief, agent team, governed workflow, and observable run. The application combines a multilingual Next.js control plane with an isolated Codex execution layer.

## What is included

- English, Simplified Chinese, Traditional Chinese, Japanese, and Korean marketing and application experiences.
- Intent capture, clarification, product brief, user stories, requirements, workflow planning, agent generation, testing, deployment policy, and project workbench.
- Tenant-scoped accounts, organizations, invitations, role-based membership, sessions, provider settings, encrypted credentials, and audit events.
- An OpenAI Responses-compatible LLM gateway for OpenAI, Anthropic, Google, OpenRouter, and validated custom endpoints.
- A durable run queue, retrying worker, live event stream, prepared-artifact review gates, mock runtime, bounded Codex SDK adapter, and production-shaped Codex app-server adapter.
- A pinned Codex compatibility boundary, schema drift guard, real app-server handshake canary, contract tests, grouped dependency updates, and rollback runbook.
- A production web image and a separate non-root worker image with distinct database, workspace, and run-state volumes.

## Start locally

Requirements: Node.js 22 and npm.

```bash
npm ci
cp .env.example .env
npm run db:seed
npm run dev
```

In a second terminal, start the durable worker:

```bash
npm run worker
```

Open `http://localhost:3000`. The default `AGENT_RUNTIME=mock` exercises the real queue, event stream, and artifact-review path without spending provider tokens. Accepting that artifact records sign-off and closes the run; it does not execute or authorize an external action. Set an explicit Codex runtime only on a trusted execution host.

To run the production topology locally:

```bash
docker compose up --build
```

## Architecture

The public application is the control plane: identity, organizations, settings, projects, workflows, artifact reviews, audit events, and manual run queuing. Schedule and webhook selections are stored as planning metadata only in this release. Codex executes only on a trusted worker with a scoped workspace.

Cloudflare fronts `omniagent.work` for DNS, TLS, CDN/WAF, and origin routing. It is not the Codex execution environment. App-server requires a local process, bidirectional stdio, filesystem access, and an OS sandbox, so it runs inside a dedicated container or microVM behind the authenticated control plane.

Read [Codex runtime architecture and upgrade runbook](docs/architecture/codex-runtime.md) for the ownership boundary, deployment topology, isolation requirements, schema guard, canary plan, and rollback procedure. Read [production deployment](docs/deployment.md) before connecting `omniagent.work` to an origin.

## Codex integration

This repository pins `@openai/codex` and `@openai/codex-sdk` together at `0.149.0`. All upstream SDK and app-server details are contained in `lib/codex/**`.

Choose a runtime explicitly:

```ts
import { createCodexRuntime } from "@/lib/codex";

const developmentRuntime = createCodexRuntime({ kind: "mock" });
const boundedJobRuntime = createCodexRuntime({ kind: "codex-sdk" });
const interactiveRuntime = createCodexRuntime({ kind: "codex-app-server" });
```

- `mock` is deterministic and starts no process.
- `codex-sdk` is for finite automation jobs.
- `codex-app-server` is for interactive threads, approvals, interrupts, and streamed events. Construction is side-effect free; call `initialize()` on the execution host.

The current queue worker starts and closes an app-server process for each claimed run. Durable cross-claim app-server sessions require worker affinity and an explicit resume design; they are not implied by selecting this adapter.

Application code should consume `OmniRuntimeEvent` and related stable interfaces instead of importing OpenAI SDK types or app-server payloads.

Official references:

- [Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform)
- [Codex SDK](https://developers.openai.com/codex/codex-sdk)
- [Codex app-server](https://developers.openai.com/codex/app-server)
- [Codex sandboxing](https://developers.openai.com/codex/sandboxing)

## Codex version and protocol checks

```bash
npm run codex:version-check
npm run codex:canary
```

The version check verifies exact dependency and lockfile pins, installed package pairing, the bundled executable version, and a deterministic fingerprint of all generated app-server JSON schemas. The canary launches the real pinned binary with an isolated temporary home and performs a credential-free initialize handshake.

When upgrading Codex, inspect generated schemas and contract-test changes before running:

```bash
npm run codex:schema:snapshot
```

Never refresh the snapshot solely to bypass CI. Follow the full upgrade and rollback runbook linked above.

## Development commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Next.js development server |
| `npm run typecheck` | Run strict TypeScript checks |
| `npm run lint` | Run ESLint with zero warnings allowed |
| `npm test` | Run Vitest contract and application tests |
| `npm run build` | Create the production Next.js build |
| `npm run check` | Run the Codex drift guard and all application checks |
| `npm run db:seed` | Seed local application data |
| `npm run worker` | Poll and execute queued runs continuously |
| `npm run worker:once` | Claim at most one run, then exit |
| `npm run codex:version-check` | Verify the complete pinned Codex package/schema surface |
| `npm run codex:canary` | Handshake with the real local Codex app-server binary |

## Deployment rule

Use separate immutable images for the web/control plane and execution worker. The worker build retains the platform-specific `@openai/codex` native optional dependency and runs both Codex verification commands in the final image. Never expose app-server directly to the public internet or share writable workspaces between tenants.

The included Compose topology is a hardened single-host pilot and keeps its worker on an internal-only network. Its long-lived worker mounts the application database, so production non-mock execution remains fail-closed. Set `RUN_ISOLATION_VERIFIED=true` only in a one-run container or microVM topology with one tenant-scoped workspace and no OmniAgent database mount.

The included SQLite deployment is intentionally single-host. Before horizontal scaling, replace it with a transactional shared database and external queue, and export run artifacts to tenant-scoped object storage. The current review decision accepts or rejects only the prepared artifact and then closes the run. It neither authorizes nor executes a connector side effect. External mutations remain fail-closed until a connector supplies an idempotent executor, reconciliation, and a separate action-scoped approval contract.
