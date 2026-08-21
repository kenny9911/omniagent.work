import { RunWorker } from "@/lib/services/run-worker";

const once = process.argv.includes("--once");
const controller = new AbortController();
const worker = new RunWorker();

function shutdown(signal: string) {
  if (!controller.signal.aborted) {
    process.stdout.write(`[omniagent-worker] received ${signal}; finishing the active claim\n`);
    controller.abort(new Error(`Worker received ${signal}`));
  }
}

async function main() {
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));

  try {
    process.stdout.write(`[omniagent-worker] ${worker.workerId} ready\n`);
    if (once) {
      const processed = await worker.runOnce(controller.signal);
      process.stdout.write(`[omniagent-worker] ${processed ? "processed one run" : "queue is empty"}\n`);
    } else {
      await worker.run(controller.signal);
    }
  } catch (error) {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    process.stderr.write(`[omniagent-worker] fatal: ${message}\n`);
    process.exitCode = 1;
  }
}

void main();
