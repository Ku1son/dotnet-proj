import { custom, http, keccak256 } from "viem";
import type { Hex, Transport } from "viem";
import type { RpcInfo } from "./ticket-data.ts";

export type PoolEndpoint = { name: string; url: string };

/** Błędy, które są odpowiedzią sieci, a nie awarią dostawcy: drugi dostawca odpowiedziałby tak samo. */
const definitive = /execution reverted|revert|nonce too low|nonce too high|insufficient funds|replacement transaction underpriced|intrinsic gas too low/i;

function errorText(error: unknown): string {
  const parts: string[] = [];
  for (let current: unknown = error, depth = 0; current && depth < 8; depth++) {
    if (current instanceof Error) {
      parts.push(current.message);
      const { details, shortMessage } = current as { details?: unknown; shortMessage?: unknown };
      if (typeof details === "string") parts.push(details);
      if (typeof shortMessage === "string") parts.push(shortMessage);
    }
    current = (current as { cause?: unknown } | null)?.cause;
  }
  return parts.join(" | ");
}

export type RpcPool = {
  transport: Transport;
  status(): RpcInfo;
  /** Włącza albo wyłącza punkt RPC dla ruchu aplikacji. Zwraca false, gdy nazwa jest nieznana. */
  setEnabled(name: string, enabled: boolean): boolean;
  lastSendVia(): string | undefined;
};

/**
 * Kilka punktów RPC jako jeden transport. Zapytanie idzie do pierwszego włączonego punktu;
 * gdy ten nie odpowiada (timeout, błąd HTTP, limit zapytań), próbujemy następnego.
 * Odpowiedzi sieci typu „execution reverted” nie przechodzą dalej, bo każdy dostawca zwróciłby to samo.
 * Adresy URL (zawierają klucze API) nie opuszczają tego modułu; na zewnątrz widać tylko nazwy.
 */
export function createRpcPool(endpoints: readonly PoolEndpoint[], timeoutMs = 15_000): RpcPool {
  const entries = endpoints.map((endpoint) => ({
    name: endpoint.name,
    enabled: true,
    lastError: undefined as string | undefined,
    send: http(endpoint.url, { timeout: timeoutMs, retryCount: 0 })({ retryCount: 0 }).request as
      (args: { method: string; params?: unknown }) => Promise<unknown>,
  }));
  let lastSendVia: string | undefined;

  async function request({ method, params }: { method: string; params?: unknown }) {
    let lastError: unknown;
    let failedBefore = false;
    for (const entry of entries) {
      if (!entry.enabled) continue;
      try {
        const result = await entry.send({ method, params });
        entry.lastError = undefined;
        if (method === "eth_sendRawTransaction") lastSendVia = entry.name;
        return result;
      } catch (error) {
        const text = errorText(error);
        // Pierwszy dostawca mógł przyjąć transakcję i nie zdążyć odpowiedzieć. Drugi powie „already known”,
        // a hash transakcji jest wtedy jednoznacznie wyznaczony przez jej podpisane bajty.
        if (method === "eth_sendRawTransaction" && failedBefore && /already known|known transaction/i.test(text)) {
          lastSendVia = entry.name;
          return keccak256((params as [Hex])[0]);
        }
        if (definitive.test(text)) {
          entry.lastError = undefined;
          if (method === "eth_sendRawTransaction") lastSendVia = entry.name;
          throw error;
        }
        entry.lastError = text.split("|")[0].trim().slice(0, 160) || "Błąd połączenia.";
        lastError = error;
        failedBefore = true;
      }
    }
    throw lastError ?? new Error("Wszystkie punkty RPC są wyłączone.");
  }

  return {
    transport: custom({ request } as { request: Parameters<typeof custom>[0]["request"] }, { retryCount: 0 }),
    status: () => ({
      endpoints: entries.map(({ name, enabled, lastError }) => ({ name, enabled, ...(lastError ? { lastError } : {}) })),
      ...(lastSendVia ? { lastSendVia } : {}),
    }),
    setEnabled(name, enabled) {
      const entry = entries.find((candidate) => candidate.name === name);
      if (entry) entry.enabled = enabled;
      return Boolean(entry);
    },
    lastSendVia: () => lastSendVia,
  };
}
