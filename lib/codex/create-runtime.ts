import {
  CodexAppServerClient,
  type CodexAppServerClientOptions,
} from "./app-server-client";
import { MockRuntime, type MockRuntimeOptions } from "./mock-runtime";
import {
  CodexSdkBoundedRuntime,
  type CodexSdkBoundedRuntimeOptions,
} from "./sdk-bounded-runtime";

export type CodexRuntimeSelection =
  | { kind: "mock"; options?: MockRuntimeOptions }
  | { kind: "codex-sdk"; options?: CodexSdkBoundedRuntimeOptions }
  | { kind: "codex-app-server"; options?: CodexAppServerClientOptions };

export function createCodexRuntime(selection: {
  kind: "mock";
  options?: MockRuntimeOptions;
}): MockRuntime;
export function createCodexRuntime(selection: {
  kind: "codex-sdk";
  options?: CodexSdkBoundedRuntimeOptions;
}): CodexSdkBoundedRuntime;
export function createCodexRuntime(selection: {
  kind: "codex-app-server";
  options?: CodexAppServerClientOptions;
}): CodexAppServerClient;
/** No implicit default: app-server can only be selected deliberately. */
export function createCodexRuntime(selection: CodexRuntimeSelection) {
  switch (selection.kind) {
    case "mock":
      return new MockRuntime(selection.options);
    case "codex-sdk":
      return new CodexSdkBoundedRuntime(selection.options);
    case "codex-app-server":
      return new CodexAppServerClient(selection.options);
  }
}
