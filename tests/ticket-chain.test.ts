import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readTicket } from "../app/ticket-chain.ts";
import type { RpcClient } from "../app/ticket-chain.ts";

const contract = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const ticketId = "11111111-2222-3333-4444-555555555555";
const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as const;

/** Atrapa RPC, który - jak darmowy plan Alchemy - odrzuca eth_getLogs dla zakresu większego niż `maxRange` bloków. */
function fakeClient(maxRange: bigint, eventBlocks: number[]) {
  const ranges: [bigint, bigint][] = [];
  const client = {
    getBlockNumber: async () => 95n,
    readContract: async () => ["0x70997970C51812dc3A010C7d01b50e0d17dc79C8", 0, 1n],
    getContractEvents: async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => {
      ranges.push([fromBlock, toBlock]);
      if (toBlock - fromBlock + 1n > maxRange) throw new Error("Under the Free tier plan, eth_getLogs requests are limited to a 10 block range");
      return eventBlocks.filter((b) => BigInt(b) >= fromBlock && BigInt(b) <= toBlock).map((b) => ({
        args: { operation: b === 3 ? 0 : 1, from: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", nonce: BigInt(b === 3 ? 0 : 1) },
        transactionHash: hash(b), logIndex: 0,
      }));
    },
  };
  return { client: client as unknown as RpcClient, ranges };
}

describe("odczyt historii biletu", () => {
  it("zmniejsza porcję bloków, gdy dostawca RPC ogranicza zakres eth_getLogs, i nie gubi zdarzeń", async () => {
    const { client, ranges } = fakeClient(10n, [3, 42, 90]);
    const state = await readTicket(client, contract, 0n, ticketId);
    assert.deepEqual(state.history.map(({ operation }) => operation), ["ISSUE", "TRANSFER", "TRANSFER"]);
    assert.deepEqual(state.history.map(({ id }) => id), [`${hash(3)}:0`, `${hash(42)}:0`, `${hash(90)}:0`]);
    assert.equal(ranges.at(-1)?.[1], 95n);
    const successful = ranges.filter(([from, to]) => to - from + 1n <= 10n);
    assert.equal(successful[0][0], 0n);
    for (let i = 1; i < successful.length; i++) assert.equal(successful[i][0], successful[i - 1][1] + 1n);
  });

  it("czyta całość jednym zapytaniem, gdy dostawca nie ma limitu", async () => {
    const { client, ranges } = fakeClient(1_000_000n, [3, 42]);
    const state = await readTicket(client, contract, 0n, ticketId);
    assert.equal(state.history.length, 2);
    assert.equal(ranges.length, 1);
  });
});
