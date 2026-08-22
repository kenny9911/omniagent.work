import type { LookupAddress } from "node:dns";
import { describe, expect, it, vi } from "vitest";

import {
  isBlockedProviderAddress,
  resolvePinnedProviderTarget,
  validateProviderBaseUrl,
  type ProviderAddressResolver,
} from "../lib/llm/pinned-http";

function lookupPinned(target: Awaited<ReturnType<typeof resolvePinnedProviderTarget>>) {
  return new Promise<{ address: string; family: number | undefined }>((resolve, reject) => {
    target.lookup("attacker-controlled.example", {}, (error, address, family) => {
      if (error) reject(error);
      else resolve({ address: address as string, family });
    });
  });
}

describe("pinned provider HTTP targets", () => {
  it("pins the checked address and never performs a second DNS lookup", async () => {
    let resolution = 0;
    const rebindingResolver = vi.fn(async (): Promise<LookupAddress[]> => {
      resolution += 1;
      return resolution === 1
        ? [{ address: "8.8.8.8", family: 4 }]
        : [{ address: "127.0.0.1", family: 4 }];
    });

    const target = await resolvePinnedProviderTarget("https://rebind.example/v1/responses", rebindingResolver);
    expect(await lookupPinned(target)).toEqual({ address: "8.8.8.8", family: 4 });
    expect(await lookupPinned(target)).toEqual({ address: "8.8.8.8", family: 4 });
    expect(rebindingResolver).toHaveBeenCalledOnce();
  });

  it("rejects a mixed public and private DNS answer instead of selecting the public address", async () => {
    const resolver: ProviderAddressResolver = async () => [
      { address: "8.8.8.8", family: 4 },
      { address: "10.0.0.8", family: 4 },
    ];
    await expect(resolvePinnedProviderTarget("https://mixed.example/v1", resolver))
      .rejects.toThrow("private network or reserved");
  });

  it("rejects private, link-local, documentation, benchmark, multicast, and mapped addresses", () => {
    for (const address of [
      "0.0.0.1",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.31.255.255",
      "192.0.2.1",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.1",
      "203.0.113.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::ffff:127.0.0.1",
      "64:ff9b::7f00:1",
      "fc00::1",
      "fe80::1",
      "ff02::1",
      "2001:100::1",
      "2001:db8::1",
      "2002:7f00:1::",
      "3fff::1",
    ]) {
      expect(isBlockedProviderAddress(address), address).toBe(true);
    }
    expect(isBlockedProviderAddress("8.8.8.8")).toBe(false);
    expect(isBlockedProviderAddress("2606:4700:4700::1111")).toBe(false);
  });

  it("rejects every private-only resolution and malformed resolver family", async () => {
    await expect(resolvePinnedProviderTarget("https://private.example/v1", async () => [
      { address: "127.0.0.1", family: 4 },
      { address: "::1", family: 6 },
    ])).rejects.toThrow("private network or reserved");
    await expect(resolvePinnedProviderTarget("https://broken.example/v1", async () => [
      { address: "8.8.8.8", family: 6 },
    ])).rejects.toThrow("invalid DNS address");
  });

  it("does not resolve literal public addresses and pins them directly", async () => {
    const resolver = vi.fn<ProviderAddressResolver>();
    const target = await resolvePinnedProviderTarget("https://8.8.8.8/v1", resolver);
    expect(await lookupPinned(target)).toEqual({ address: "8.8.8.8", family: 4 });
    expect(resolver).not.toHaveBeenCalled();
  });

  it("blocks userinfo, queries, fragments, reserved hostnames, and private literals", () => {
    for (const endpoint of [
      "https://user:secret@models.example/v1",
      "https://models.example/v1?key=secret",
      "https://models.example/v1#fragment",
      "https://service.local/v1",
      "https://metadata.home.arpa/v1",
      "https://127.0.0.1/v1",
      "https://[::ffff:127.0.0.1]/v1",
    ]) {
      expect(() => validateProviderBaseUrl(endpoint), endpoint).toThrow();
    }
  });
});
