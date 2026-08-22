# Production deployment for omniagent.work

This repository is ready to run as a single-host production pilot. Cloudflare is the public edge; a Linux container host is the web and Codex execution origin.

## Topology

```text
Browser -> Cloudflare DNS/TLS/WAF -> OmniAgent web/control plane -> LLM provider
                                      |-> persistent SQLite volume
                                      |-> authenticated run queue
                                           -> internal-only non-root worker
                                                |-> run-scoped workspace
                                                |-> run-scoped Codex home
                                                -> authenticated Omni LLM gateway
```

Do not deploy Codex app-server to an edge function and do not publish its stdio or experimental WebSocket transport. It needs a local process, a writable run-scoped filesystem, and OS-level isolation. The web process is the only published service in `compose.yaml`; the worker reaches the LLM gateway over an internal-only Compose network and has no direct internet route.

## 1. Prepare the origin

Use a current Linux host with Docker Engine and Compose, persistent encrypted storage, outbound HTTPS for the web control plane, and an HTTPS reverse proxy or load balancer. Clone the repository on the host, copy `.env.example` to `.env`, and set at least:

```dotenv
APP_URL=https://omniagent.work
SESSION_SECRET=<32-or-more-random-bytes>
ENCRYPTION_KEY=<64-lowercase-hex-characters>
LLM_GATEWAY_TOKEN_SECRET=<a-separate-32-or-more-byte-secret>
LLM_GATEWAY_BASE_URL=http://omniagent:3000/api/internal/llm/v1
OMNIAGENT_DEMO_MODE=false
AGENT_RUNTIME=mock
RUN_ISOLATION_VERIFIED=false
```

Keep `AGENT_RUNTIME=mock` in the included Compose topology. Its long-lived worker mounts the OmniAgent database, so it intentionally does not satisfy the production non-mock guard. Real production Codex execution requires a one-run container or microVM with one tenant-scoped workspace, no OmniAgent database mount, controlled egress, and an independently verified launcher; only that launcher may set `RUN_ISOLATION_VERIFIED=true`. Never commit `.env`.

Start both services:

```bash
docker compose up --build -d
docker compose ps
```

Verify `https://<origin-host>/api/health`, sign-up, project generation, one mock run, prepared-artifact acceptance, and event streaming before changing DNS. Confirm that acceptance closes the run without invoking or authorizing an external system change. The worker image build itself runs `npm run codex:version-check` and `npm run codex:canary`; do not deploy an image whose build bypasses those checks.

## 2. Connect Cloudflare

In Cloudflare DNS, add either an `A`/`AAAA` record for `@` pointing to the origin address or a `CNAME` pointing to the hostname supplied by the origin provider. Enable Proxy status for web traffic. Cloudflare documents both the [record creation flow](https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/) and why [proxied records](https://developers.cloudflare.com/dns/proxy-status/) route HTTP/S through its protection layer.

Optional canonical redirect setup:

| Type | Name | Target | Proxy |
| --- | --- | --- | --- |
| `A`, `AAAA`, or `CNAME` | `@` | production origin | Proxied |
| `CNAME` | `www` | `omniagent.work` | Proxied |

Install a valid certificate on the origin and set Cloudflare SSL/TLS mode to **Full (strict)**. Cloudflare's [Full (strict) requirements](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/) require an unexpired certificate matching the origin hostname. Redirect `www.omniagent.work` to the apex after both names resolve.

Do not create a “Cache Everything” rule for authenticated pages or APIs. Explicitly bypass cache for `/api/*`, `/*/auth*`, and `/*/app*`; hashed `/_next/static/*` assets may be cached. Keep SSE responses unbuffered. Add rate limits to authentication, blueprint generation, run creation, and internal gateway routes; restrict the origin to Cloudflare traffic or use Authenticated Origin Pulls when the hosting setup supports it.

## 3. Production checks

- Confirm `OMNIAGENT_DEMO_MODE=false` and that `/api/health` reports healthy without returning secrets.
- Confirm provider credentials are encrypted at rest and never rendered back to the browser.
- Run a cross-tenant authorization test and verify every membership, invitation, provider, project, run, approval, and audit query is organization-scoped.
- Exercise worker termination during a run and verify lease expiry, retry, ordered events, and stale-worker protection.
- Confirm the read-only filesystems, dropped capabilities, process/CPU/memory limits, three separate volumes, and internal-only worker network remain present in the rendered Compose configuration.
- Add disk quotas and host-level seccomp/AppArmor/SELinux policy. For untrusted live work, use a disposable container or microVM per run.
- Back up SQLite with its online backup API (or a coordinated checkpoint and stopped writer), not by copying a live database file, and test restoration before accepting production data.
- Keep the previous immutable worker image available during Codex upgrades and follow `docs/architecture/codex-runtime.md`.

## Scaling boundary

SQLite and the local queue provide transactional durability for a single application host. They are not a horizontal multi-host topology. Before adding web or worker replicas, migrate metadata and leases to a shared transactional database, put artifacts in tenant-scoped object storage, and use an external durable queue. Connector-specific side effects are not implemented and remain fail-closed. Adding one requires idempotency keys, reconciliation, a separate action-scoped approval, and an executor that acts only on that narrowly authorized decision.

The current queue worker starts app-server for one claimed run and closes it afterward. It does not keep app-server alive across claims, guarantee thread affinity, export and delete artifacts, enforce disk quotas, or securely erase per-run state. Those capabilities, plus controlled live-tool egress and a credentialed staging model-turn canary, remain prerequisites for production non-mock execution.

## Domain cutover status

The repository cannot safely choose an origin address on its own. Do not point `omniagent.work` at a placeholder. Cut over DNS only after a Linux execution host has been selected, its public origin value is known, and the complete production checks above pass.
