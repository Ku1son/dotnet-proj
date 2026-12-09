import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { describe, it } from "node:test";
import { encodeAbiParameters, hexToBigInt } from "viem";
import { compareSources } from "../app/compare.ts";

const contract = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const ticketId = "11111111-2222-3333-4444-555555555555";
const alice = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const bob = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const blockHash = (n: bigint) => `0x${n.toString(16).padStart(64, "0")}`;

/** Atrapa RPC: stan biletu zależy od numeru bloku, a "finalized" i "latest" ustawiamy osobno. */
async function chainNode(state: { finalized: bigint; latest: bigint; changedAt: bigint }) {
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => body += chunk);
    request.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      const ticketAt = (block: bigint) => encodeAbiParameters(
        [{ type: "address" }, { type: "uint8" }, { type: "uint256" }],
        block >= state.changedAt ? [bob, 0, 1n] : [alice, 0, 0n]);
      const resolve = (tag: string) => tag === "latest" ? state.latest : tag === "finalized" ? state.finalized : hexToBigInt(tag as `0x${string}`);
      let result: unknown;
      if (method === "eth_blockNumber") result = `0x${state.latest.toString(16)}`;
      else if (method === "eth_getBlockByNumber") {
        const number = resolve(params[0]);
        result = { number: `0x${number.toString(16)}`, hash: blockHash(number), timestamp: "0x1", parentHash: blockHash(number - 1n), transactions: [], uncles: [] };
      } else if (method === "eth_call") result = ticketAt(resolve(params[1] ?? "latest"));
      else result = null;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("finalizacja", () => {
  it("nie ogłasza stanu za sfinalizowany, dopóki blok finalized jest sprzed zmiany", async () => {
    const state = { finalized: 5n, latest: 8n, changedAt: 7n };
    const [a, b] = [await chainNode(state), await chainNode(state)];
    try {
      const result = await compareSources([{ name: "A", url: a.url }, { name: "B", url: b.url }], contract, ticketId, "finalized");
      assert.equal(result.agree, true);
      assert.equal(result.settled, false);
      assert.equal(result.block, "5");
      assert.equal(result.readings[0].owner, alice);
      assert.equal(result.latest?.owner, bob);
      assert.match(result.message, /Poczekaj na finalizację/);
    } finally { await a.close(); await b.close(); }
  });

  it("ogłasza stan za sfinalizowany, gdy blok finalized obejmuje zmianę, i zwraca hash bloku z obu źródeł", async () => {
    const state = { finalized: 9n, latest: 12n, changedAt: 7n };
    const [a, b] = [await chainNode(state), await chainNode(state)];
    try {
      const result = await compareSources([{ name: "A", url: a.url }, { name: "B", url: b.url }], contract, ticketId, "finalized");
      assert.equal(result.settled, true);
      assert.equal(result.agree, true);
      assert.deepEqual(result.readings.map(({ blockHash: hash }) => hash), [blockHash(9n), blockHash(9n)]);
      assert.equal(result.readings[0].owner, bob);
    } finally { await a.close(); await b.close(); }
  });

  it("liczy się najniższy blok finalized z obu źródeł, gdy jeden dostawca jest do tyłu", async () => {
    const ahead = await chainNode({ finalized: 9n, latest: 12n, changedAt: 7n });
    const behind = await chainNode({ finalized: 6n, latest: 12n, changedAt: 7n });
    try {
      const result = await compareSources([{ name: "A", url: ahead.url }, { name: "B", url: behind.url }], contract, ticketId, "finalized");
      assert.equal(result.block, "6");
      assert.equal(result.settled, false);
    } finally { await ahead.close(); await behind.close(); }
  });
});
