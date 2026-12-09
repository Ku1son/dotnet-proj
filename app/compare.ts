import type { Address } from "viem";
import { failoverRpc, rejectionCode, ticketsAbi } from "./ticket-chain.ts";
import { ticketIdToHex } from "./ticket-data.ts";
import type { SourceComparison, SourceReading } from "./ticket-data.ts";

const statuses = ["ACTIVE", "REDEEMED"] as const;

/** Czysta logika porównania: zgodne tylko wtedy, gdy co najmniej dwa źródła odpowiedziały i wskazują ten sam stan i ten sam blok. */
export function summarize(readings: SourceReading[], block?: bigint): SourceComparison {
  const good = readings.filter((reading) => reading.ok);
  const key = (r: SourceReading) => [r.owner, r.status, r.nonce, r.blockHash].join("|");
  const same = good.length > 0 && good.every((reading) => key(reading) === key(good[0]));
  const base = { sources: good.length, readings, ...(block === undefined ? {} : { block: block.toString() }) };
  if (good.length < 2) {
    const notFound = readings.length > 0 && readings.every((reading) => reading.error === "TicketNotFound");
    return { ...base, agree: false, message: notFound ? "Bilet nie istnieje w tym kontrakcie." : "Odpowiedziało mniej niż dwa źródła, więc nie ma z czym porównać." };
  }
  return same
    ? { ...base, agree: true, message: `Zgodne: ${good.length} niezależne źródła wskazują ten sam stan na bloku ${block}.` }
    : { ...base, agree: false, message: "RÓŻNICA: źródła wskazują różny stan." };
}

/**
 * Czyta getTicket osobno z każdego punktu RPC, na tym samym numerze bloku (najniższy z bloków `latest`,
 * żeby żaden dostawca nie musiał znać bloku, którego jeszcze nie widzi), i porównuje wyniki oraz hash bloku.
 */
export async function compareSources(
  endpoints: readonly { name: string; url: string }[], contract: Address, ticketId: string,
  tag: "latest" | "finalized" = "latest",
): Promise<SourceComparison> {
  const id = ticketIdToHex(ticketId);
  const clients = endpoints.map(({ name, url }) => ({ name, client: failoverRpc([url]) }));
  const heads = await Promise.allSettled(clients.map(async ({ client }) =>
    tag === "finalized" ? (await client.getBlock({ blockTag: "finalized" })).number : client.getBlockNumber({ cacheTime: 0 })));
  const numbers = heads.flatMap((head) => head.status === "fulfilled" && head.value !== null ? [head.value] : []);
  const block = numbers.length ? numbers.reduce((low, n) => n < low ? n : low) : undefined;

  const readings = await Promise.all(clients.map(async ({ name, client }, index): Promise<SourceReading> => {
    if (block === undefined || heads[index].status === "rejected") return { source: name, ok: false, error: "Brak połączenia z RPC." };
    try {
      const [[owner, status, nonce], header] = await Promise.all([
        client.readContract({ address: contract, abi: ticketsAbi, functionName: "getTicket", args: [id], blockNumber: block }),
        client.getBlock({ blockNumber: block }),
      ]);
      return { source: name, ok: true, owner, status: statuses[status], nonce: nonce.toString(), blockHash: header.hash ?? undefined };
    } catch (error) {
      return { source: name, ok: false, error: rejectionCode(error) ?? "Nie udało się odczytać stanu." };
    }
  }));
  const summary = { ...summarize(readings, block), tag };
  if (tag !== "finalized" || block === undefined) return summary;

  // Finalizacja: stan na sfinalizowanym bloku porównujemy z najnowszym. Dopóki się różnią, operacja
  // jest już w łańcuchu, ale sieć nie uznała jej jeszcze za nieodwracalną.
  const first = readings.findIndex((reading) => reading.ok);
  if (first < 0 || !summary.agree) return summary;
  const [owner, status, nonce] = await clients[first].client.readContract({ address: contract, abi: ticketsAbi, functionName: "getTicket", args: [id] });
  const latest = { owner, status: statuses[status], nonce: nonce.toString() };
  const final = readings[first];
  const settled = final.owner === latest.owner && final.status === latest.status && final.nonce === latest.nonce;
  return {
    ...summary, latest, settled,
    message: settled
      ? `Sfinalizowane: ${summary.sources} niezależne źródła na bloku finalized ${block} wskazują ten sam stan (właściciel ${final.owner}, ${final.status}).`
      : `Źródła są zgodne na bloku finalized ${block}, ale najnowszy stan jest inny (właściciel ${latest.owner}, ${latest.status}). Poczekaj na finalizację (na Sepolii ok. 13 minut).`,
  };
}
