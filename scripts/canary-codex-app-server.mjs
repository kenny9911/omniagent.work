#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const codexBin = join(repositoryRoot, "node_modules/@openai/codex/bin/codex.js");
const temporaryHome = await mkdtemp(join(tmpdir(), "omniagent-codex-canary-"));
const codexHome = join(temporaryHome, ".codex");
await mkdir(codexHome, { recursive: true });

let child;
try {
  child = spawn(
    process.execPath,
    [codexBin, "app-server", "--stdio", "--strict-config"],
    {
      cwd: repositoryRoot,
      env: isolatedEnvironment(temporaryHome, codexHome),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );

  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = `${stderr}${String(chunk)}`.slice(-8_192);
  });

  const exit = new Promise((resolveExit) => {
    child.once("exit", (code, signal) => resolveExit({ code, signal }));
  });
  const handshake = new Promise((resolveHandshake, rejectHandshake) => {
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const timeout = setTimeout(() => {
      lines.close();
      rejectHandshake(new Error(`Timed out waiting for initialize response: ${stderr.trim()}`));
    }, 10_000);
    timeout.unref();

    child.once("error", (error) => {
      clearTimeout(timeout);
      lines.close();
      rejectHandshake(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      lines.close();
      rejectHandshake(
        new Error(
          `App-server exited before initialize completed (${signal ?? `code ${String(code)}`}): ${stderr.trim()}`,
        ),
      );
    });
    lines.on("line", (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        clearTimeout(timeout);
        lines.close();
        rejectHandshake(new Error(`App-server emitted invalid JSONL: ${line.slice(0, 200)}`));
        return;
      }
      if (message?.id !== 1) return;
      clearTimeout(timeout);
      if (message.error) {
        lines.close();
        rejectHandshake(
          new Error(`Initialize failed: ${JSON.stringify(message.error)} ${stderr.trim()}`),
        );
        return;
      }
      if (!("result" in message)) {
        lines.close();
        rejectHandshake(new Error("Initialize response had neither result nor error"));
        return;
      }
      lines.close();
      resolveHandshake();
    });
  });

  child.stdin.write(
    `${JSON.stringify({
      method: "initialize",
      id: 1,
      params: {
        clientInfo: {
          name: "omniagent_work_canary",
          title: "OmniAgent.Work Codex Canary",
          version: "0.1.0",
        },
        capabilities: { experimentalApi: false, requestAttestation: false },
      },
    })}\n`,
  );
  await handshake;
  child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
  console.log("Codex app-server stdio initialize/initialized canary passed.");

  child.stdin.end();
  child.kill("SIGTERM");
  await Promise.race([
    exit,
    new Promise((resolveTimeout) => {
      const timeout = setTimeout(() => {
        child.kill("SIGKILL");
        resolveTimeout();
      }, 2_000);
      timeout.unref();
    }),
  ]);
} finally {
  if (child && !child.killed) child.kill("SIGKILL");
  await rm(temporaryHome, { recursive: true, force: true });
}

function isolatedEnvironment(home, runtimeHome) {
  const allowed = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "TEMP", "TMP"];
  const env = {};
  for (const key of allowed) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return {
    ...env,
    HOME: home,
    CODEX_HOME: runtimeHome,
    TERM: "dumb",
    NO_COLOR: "1",
  };
}
