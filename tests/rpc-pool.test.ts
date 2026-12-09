import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { describe, it } from "node:test";
import { createPublicClient, keccak256 } from "viem";
import { createRpcPool } from "../app/rpc-pool.ts";
import { summarize } from "../app/compare.ts";

type Handler = (method: string, params: unknown) => { result: unknown } | { error: { code: number; message: string } };

/** Udawany punkt RPC; zwraca adres i listę zapytań, które do niego dotarły. */
async function fakeRpc(handler: Handler) {
  const calls: string[] = [];
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => body += chunk);
    request.on("end", () => {
      const { id, method, params } = JSON.parse(body);
      calls.push(method);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...handler(method, params) }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const deadUrl = async () => { const dead = await fakeRpc(() => ({ result: 0 })); await dead.close(); return dead.url; };

describe("pula punktów RPC", () => {
  it("przechodzi na drugi punkt, gdy pierwszy nie odpowiada, i raportuje błąd pierwszego", async () => {
    const good = await fakeRpc((method) => ({ result: method === "eth_chainId" ? "0xaa36a7" : "0x10" }));
    try {
      const pool = createRpcPool([{ name: "A", url: await deadUrl() }, { name: "B", url: good.url }], 2_000);
      const client = createPublicClient({ transport: pool.transport });
      assert.equal(await client.getChainId(), 11155111);
      const [a, b] = pool.status().endpoints;
      assert.ok(a.lastError);
      assert.equal(b.lastError, undefined);
    } finally { await good.close(); }
  });

  it("pomija wyłączony punkt i po jego ponownym włączeniu znów go używa", async () => {
    const first = await fakeRpc(() => ({ result: "0x1" }));
    const second = await fakeRpc(() => ({ result: "0x2" }));
    try {
      const pool = createRpcPool([{ name: "A", url: first.url }, { name: "B", url: second.url }], 2_000);
      const client = createPublicClient({ transport: pool.transport });
      assert.equal(await client.getChainId(), 1);
      assert.equal(pool.setEnabled("A", false), true);
      assert.equal(await client.getChainId(), 2);
      assert.equal(first.calls.length, 1);
      assert.equal(pool.setEnabled("nieznany", false), false);
      pool.setEnabled("A", true);
      assert.equal(await client.getChainId(), 1);
      pool.setEnabled("A", false);
      pool.setEnabled("B", false);
      await assert.rejects(() => client.getChainId(), /wyłączone/);
    } finally { await first.close(); await second.close(); }
  });

  it("nie przekazuje dalej odpowiedzi sieci typu revert", async () => {
    const reverting = await fakeRpc(() => ({ error: { code: 3, message: "execution reverted" } }));
    const other = await fakeRpc(() => ({ result: "0x" }));
    try {
      const pool = createRpcPool([{ name: "A", url: reverting.url }, { name: "B", url: other.url }], 2_000);
      const client = createPublicClient({ transport: pool.transport });
      await assert.rejects(() => client.call({ to: "0x5FbDB2315678afecb367f032d93F642f64180aa3", data: "0x12345678" }));
      assert.equal(other.calls.length, 0);
    } finally { await reverting.close(); await other.close(); }
  });

  it("zapamiętuje, przez który punkt poszła transakcja, i traktuje „already known” po awarii jako przyjęcie", async () => {
    const raw = "0x02f86c0102" as const;
    const accepting = await fakeRpc((method) => method === "eth_sendRawTransaction" ? { result: keccak256(raw) } : { result: "0x1" });
    const known = await fakeRpc(() => ({ error: { code: -32000, message: "already known" } }));
    try {
      const viaSecond = createRpcPool([{ name: "A", url: await deadUrl() }, { name: "B", url: accepting.url }], 2_000);
      await (viaSecond.transport({ retryCount: 0 }).request as (a: object) => Promise<unknown>)({ method: "eth_sendRawTransaction", params: [raw] });
      assert.equal(viaSecond.lastSendVia(), "B");

      const afterFailure = createRpcPool([{ name: "A", url: await deadUrl() }, { name: "B", url: known.url }], 2_000);
      const hash = await (afterFailure.transport({ retryCount: 0 }).request as (a: object) => Promise<unknown>)({ method: "eth_sendRawTransaction", params: [raw] });
      assert.equal(hash, keccak256(raw));
      assert.equal(afterFailure.lastSendVia(), "B");
    } finally { await accepting.close(); await known.close(); }
  });
});

describe("porównanie źródeł", () => {
  const reading = (source: string, owner: string, hash = "0xabc") => ({
    source, ok: true as const, owner: owner as `0x${string}`, status: "ACTIVE" as const, nonce: "1", blockHash: hash as `0x${string}`,
  });

  it("uznaje za zgodne dwa źródła z tym samym stanem i blokiem", () => {
    const result = summarize([reading("Alchemy", "0x1"), reading("Infura", "0x1")], 7n);
    assert.equal(result.agree, true);
    assert.equal(result.block, "7");
  });
  it("wykrywa różnicę właściciela albo hasha bloku", () => {
    assert.equal(summarize([reading("Alchemy", "0x1"), reading("Infura", "0x2")], 7n).agree, false);
    assert.equal(summarize([reading("Alchemy", "0x1"), reading("Infura", "0x1", "0xdef")], 7n).agree, false);
  });
  it("nie ogłasza zgodności przy jednym działającym źródle", () => {
    const result = summarize([reading("Alchemy", "0x1"), { source: "Infura", ok: false, error: "Brak połączenia z RPC." }], 7n);
    assert.equal(result.agree, false);
    assert.equal(result.sources, 1);
  });
});
