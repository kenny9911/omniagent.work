import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Readable } from "node:stream";

const blockedAddresses = new BlockList();

for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blockedAddresses.addSubnet(network, prefix, "ipv4");
}

for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const) {
  blockedAddresses.addSubnet(network, prefix, "ipv6");
}

const RESERVED_HOST_SUFFIXES = [".localhost", ".local", ".home.arpa"] as const;

export interface PinnedProviderTarget {
  readonly url: URL;
  readonly address: string;
  readonly family: 4 | 6;
  readonly lookup: LookupFunction;
}

export type ProviderAddressResolver = (hostname: string) => Promise<readonly LookupAddress[]>;

export interface PinnedProviderRequestInit {
  method?: string;
  headers?: HeadersInit;
  body?: string | Uint8Array | null;
  signal?: AbortSignal;
}

function normalizedHostname(url: URL) {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function isReservedHostname(hostname: string) {
  return hostname === "localhost" || RESERVED_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

/**
 * Only globally routable unicast addresses may be used by model providers.
 * IPv6 is deliberately allow-listed to 2000::/3, with IANA special-purpose
 * ranges inside that block denied as well.
 */
export function isBlockedProviderAddress(address: string) {
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 4) return blockedAddresses.check(address, "ipv4");

  const firstHextet = Number.parseInt(address.split(":", 1)[0] ?? "", 16);
  if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet > 0x3fff) return true;
  return blockedAddresses.check(address, "ipv6");
}

function parseProviderUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Provider URL is invalid");
  }

  if (url.protocol !== "https:" && !(process.env.NODE_ENV !== "production" && url.protocol === "http:")) {
    throw new Error("Provider URL must use HTTPS");
  }
  if (url.username || url.password) throw new Error("Provider URL cannot contain credentials");
  if (value.includes("?") || value.includes("#")) {
    throw new Error("Provider URL cannot contain a query or fragment");
  }

  const hostname = normalizedHostname(url);
  if (!hostname || isReservedHostname(hostname)) {
    throw new Error("Provider URL cannot target a private network or reserved address");
  }
  if (isIP(hostname) && isBlockedProviderAddress(hostname)) {
    throw new Error("Provider URL cannot target a private network or reserved address");
  }
  return url;
}

export function validateProviderBaseUrl(value: string) {
  const url = parseProviderUrl(value);
  return url.toString().replace(/\/+$/, "");
}

async function systemResolver(hostname: string) {
  return lookup(hostname, { all: true, order: "verbatim" });
}

function createPinnedLookup(address: string, family: 4 | 6): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address, family }]);
      return;
    }
    callback(null, address, family);
  };
}

/**
 * Resolves once, rejects the entire DNS answer set if any address is not
 * globally routable, and returns a lookup callback that can only yield the
 * selected, already-checked address. This closes the DNS-rebinding gap
 * between validation and socket creation.
 */
export async function resolvePinnedProviderTarget(
  value: string,
  resolver: ProviderAddressResolver = systemResolver,
): Promise<PinnedProviderTarget> {
  const url = parseProviderUrl(value);
  const hostname = normalizedHostname(url);
  const literalFamily = isIP(hostname);
  const answers = literalFamily
    ? [{ address: hostname, family: literalFamily }]
    : await resolver(hostname);

  if (answers.length === 0) throw new Error("Provider URL did not resolve to an address");

  const checked = answers.map((answer) => {
    const actualFamily = isIP(answer.address);
    if ((actualFamily !== 4 && actualFamily !== 6) || answer.family !== actualFamily) {
      throw new Error("Provider URL returned an invalid DNS address");
    }
    if (isBlockedProviderAddress(answer.address)) {
      throw new Error("Provider URL cannot resolve to a private network or reserved address");
    }
    return { address: answer.address, family: actualFamily } as const;
  });

  const selected = checked[0];
  return Object.freeze({
    url,
    address: selected.address,
    family: selected.family,
    lookup: createPinnedLookup(selected.address, selected.family),
  });
}

function responseHeaders(message: IncomingMessage) {
  const headers = new Headers();
  for (let index = 0; index < message.rawHeaders.length; index += 2) {
    const name = message.rawHeaders[index];
    const value = message.rawHeaders[index + 1];
    if (name && value !== undefined) headers.append(name, value);
  }
  return headers;
}

function responseBody(message: IncomingMessage, method: string, status: number) {
  if (method === "HEAD" || status === 204 || status === 205 || status === 304) {
    message.resume();
    return null;
  }
  return Readable.toWeb(message) as ReadableStream<Uint8Array>;
}

function abortReason(signal: AbortSignal) {
  return signal.reason instanceof Error ? signal.reason : new Error("Provider request was aborted");
}

/**
 * Node HTTP(S) transport whose socket lookup is pinned to the address that was
 * validated above. A fresh, non-pooled connection prevents an existing agent
 * socket from bypassing that lookup. The original URL remains the request
 * hostname, preserving the HTTP Host header, TLS SNI, and certificate checks.
 */
export async function pinnedProviderRequest(
  value: string,
  init: PinnedProviderRequestInit = {},
  resolver: ProviderAddressResolver = systemResolver,
): Promise<Response> {
  const target = await resolvePinnedProviderTarget(value, resolver);
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (headers.has("host")) throw new Error("Provider request cannot override the Host header");

  const requestHeaders: Record<string, string> = {};
  headers.forEach((headerValue, name) => {
    requestHeaders[name] = headerValue;
  });
  requestHeaders["accept-encoding"] ??= "identity";

  return new Promise<Response>((resolve, reject) => {
    if (init.signal?.aborted) {
      reject(abortReason(init.signal));
      return;
    }

    const makeRequest = target.url.protocol === "https:" ? httpsRequest : httpRequest;
    const outgoing = makeRequest(target.url, {
      agent: false,
      family: target.family,
      headers: requestHeaders,
      lookup: target.lookup,
      method,
      signal: init.signal,
    });

    outgoing.once("error", reject);
    outgoing.once("response", (incoming) => {
      const status = incoming.statusCode ?? 502;
      if (status >= 300 && status < 400) {
        incoming.resume();
        reject(new Error("Provider redirects are not allowed"));
        return;
      }

      resolve(new Response(responseBody(incoming, method, status), {
        headers: responseHeaders(incoming),
        status,
        statusText: incoming.statusMessage,
      }));
    });

    outgoing.end(init.body ?? undefined);
  });
}
