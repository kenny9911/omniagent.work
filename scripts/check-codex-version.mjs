#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const snapshotPath = join(
  repositoryRoot,
  "docs/architecture/codex-app-server-schema.snapshot.json",
);
const writeSchema = process.argv.includes("--write-schema");
const printSchema = process.argv.includes("--print-schema");
const knownArguments = new Set(["--write-schema", "--print-schema"]);
const unknownArguments = process.argv.slice(2).filter((argument) => !knownArguments.has(argument));

if (unknownArguments.length > 0) {
  fail(`Unknown argument(s): ${unknownArguments.join(", ")}`);
}
if (writeSchema && printSchema) fail("Choose only one of --write-schema or --print-schema");

const criticalSchemaFiles = [
  "ClientNotification.json",
  "ClientRequest.json",
  "ServerNotification.json",
  "ServerRequest.json",
  "v1/InitializeParams.json",
  "v1/InitializeResponse.json",
  "v2/ThreadStartParams.json",
  "v2/ThreadStartResponse.json",
  "v2/TurnInterruptParams.json",
  "v2/TurnInterruptResponse.json",
  "v2/TurnStartParams.json",
  "v2/TurnStartResponse.json",
];

await main();

async function main() {
  const packageJson = await readJson(join(repositoryRoot, "package.json"));
  const packageLock = await readJson(join(repositoryRoot, "package-lock.json"));
  const runtimeSource = await readFile(
    join(repositoryRoot, "lib/codex/runtime-version.ts"),
    "utf8",
  );
  const versionMatch = runtimeSource.match(
    /CODEX_RUNTIME_VERSION\s*=\s*["']([^"']+)["']/,
  );
  assert(versionMatch, "Could not read CODEX_RUNTIME_VERSION from lib/codex/runtime-version.ts");
  const expectedVersion = versionMatch[1];

  const dependencyVersions = {
    "package.json @openai/codex": packageJson.dependencies?.["@openai/codex"],
    "package.json @openai/codex-sdk": packageJson.dependencies?.["@openai/codex-sdk"],
    "package-lock root @openai/codex":
      packageLock.packages?.[""]?.dependencies?.["@openai/codex"],
    "package-lock root @openai/codex-sdk":
      packageLock.packages?.[""]?.dependencies?.["@openai/codex-sdk"],
    "package-lock installed @openai/codex":
      packageLock.packages?.["node_modules/@openai/codex"]?.version,
    "package-lock installed @openai/codex-sdk":
      packageLock.packages?.["node_modules/@openai/codex-sdk"]?.version,
  };

  for (const [location, version] of Object.entries(dependencyVersions)) {
    assert(
      version === expectedVersion,
      `${location} is ${String(version)}, expected exact version ${expectedVersion}`,
    );
  }

  const cliManifest = await readJson(
    join(repositoryRoot, "node_modules/@openai/codex/package.json"),
  );
  const sdkManifest = await readJson(
    join(repositoryRoot, "node_modules/@openai/codex-sdk/package.json"),
  );
  assert(
    cliManifest.version === expectedVersion,
    `installed @openai/codex is ${String(cliManifest.version)}, expected ${expectedVersion}; run npm ci`,
  );
  assert(
    sdkManifest.version === expectedVersion,
    `installed @openai/codex-sdk is ${String(sdkManifest.version)}, expected ${expectedVersion}; run npm ci`,
  );
  assert(
    sdkManifest.dependencies?.["@openai/codex"] === expectedVersion,
    `@openai/codex-sdk expects CLI ${String(sdkManifest.dependencies?.["@openai/codex"])}, not ${expectedVersion}`,
  );

  const codexBin = join(repositoryRoot, "node_modules/@openai/codex/bin/codex.js");
  const versionOutput = execFileSync(process.execPath, [codexBin, "--version"], {
    cwd: repositoryRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const cliVersionMatch = versionOutput.match(/(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/);
  assert(cliVersionMatch, `Could not parse Codex CLI version from: ${versionOutput}`);
  assert(
    cliVersionMatch[1] === expectedVersion,
    `Codex executable reports ${cliVersionMatch[1]}, expected ${expectedVersion}`,
  );

  const generatedSnapshot = await generateSchemaSnapshot(codexBin, expectedVersion);
  if (printSchema) {
    console.log(JSON.stringify(generatedSnapshot, null, 2));
    return;
  }
  if (writeSchema) {
    await mkdir(dirname(snapshotPath), { recursive: true });
    await writeFile(snapshotPath, `${JSON.stringify(generatedSnapshot, null, 2)}\n`, "utf8");
    console.log(`Wrote ${relative(repositoryRoot, snapshotPath)} for Codex ${expectedVersion}`);
    return;
  }

  const committedSnapshot = await readJson(snapshotPath);
  assert(
    JSON.stringify(committedSnapshot) === JSON.stringify(generatedSnapshot),
    [
      `Codex app-server schema drifted from ${relative(repositoryRoot, snapshotPath)}.`,
      "Do not refresh the snapshot blindly.",
      "Review generated TypeScript/JSON schemas, update lib/codex and its contract tests,",
      "then run: npm run codex:schema:snapshot",
    ].join(" "),
  );

  console.log(
    `Codex ${expectedVersion}: dependency pins, executable, SDK pairing, and ${generatedSnapshot.fileCount}-file app-server schema snapshot match.`,
  );
}

async function generateSchemaSnapshot(codexBin, codexVersion) {
  const temporaryRoot = await mkdtemp(join(tmpdir(), "omniagent-codex-schema-"));
  const outputDirectory = join(temporaryRoot, "schema");
  try {
    execFileSync(
      process.execPath,
      [codexBin, "app-server", "generate-json-schema", "--out", outputDirectory],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const files = await listFiles(outputDirectory);
    assert(files.length > 0, "Codex app-server generated no JSON schema files");

    const aggregate = createHash("sha256");
    const hashes = new Map();
    for (const file of files) {
      const path = relative(outputDirectory, file).split("\\").join("/");
      const contents = await readFile(file);
      const hash = createHash("sha256").update(contents).digest("hex");
      hashes.set(path, hash);
      aggregate.update(path);
      aggregate.update("\0");
      aggregate.update(contents);
      aggregate.update("\0");
    }

    const criticalFiles = {};
    for (const path of criticalSchemaFiles) {
      const hash = hashes.get(path);
      assert(hash, `Pinned Codex schema did not generate expected file ${path}`);
      criticalFiles[path] = hash;
    }

    return {
      snapshotFormat: 1,
      codexVersion,
      generator: "codex app-server generate-json-schema",
      fileCount: files.length,
      aggregateSha256: aggregate.digest("hex"),
      criticalFiles,
    };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function listFiles(root) {
  const result = [];
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) result.push(...(await listFiles(path)));
    else if (entry.isFile()) result.push(path);
  }
  return result;
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    fail(`Could not read ${relative(repositoryRoot, path)}: ${errorMessage(error)}`);
  }
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function fail(message) {
  throw new Error(message);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}
