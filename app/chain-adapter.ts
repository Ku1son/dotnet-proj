import type { Account, Address, Chain, Hex, Transport, WalletClient } from "viem";
import { ticketsAbi } from "./ticket-chain.ts";
import type { RpcClient } from "./ticket-chain.ts";
import type { RpcPool } from "./rpc-pool.ts";
import type { ConflictAttempt, ConflictOperation, TicketConfig } from "./ticket-data.ts";

/**
 * Wspólny interfejs warstwy łańcucha. Serwer HTTP nie wie, czy pod spodem jest lokalna sieć Hardhat,
 * czy Ethereum Sepolia - zna tylko te operacje.
 */
export type ChainAdapter = {
  config: TicketConfig;
  /** Blok wdrożenia kontraktu - od niego czytamy historię. */
  startBlock: bigint;
  client: RpcClient;
  /** Jak długo czekamy na potwierdzenie transakcji, zanim odpowiemy statusem PENDING. */
  waitMs: number;
  /** Pula punktów RPC z wyłącznikiem (tylko tryb publiczny). */
  rpc?: RpcPool;
  /** Punkty RPC do niezależnego porównania stanu; każdy czytany osobno. */
  sources(): { name: string; url: string }[];
  /**
   * Wysyła dwie konkurencyjne operacje równolegle, każdą innym kontem i innym punktem RPC, bez symulacji
   * (obie mają trafić do sieci). Które wejdzie do stanu, rozstrzyga kontrakt, czyli kolejność w blokach.
   */
  conflict?(operations: [ConflictOperation, ConflictOperation]): Promise<ConflictAttempt[]>;
  issue(ticketId: Hex, recipient: Address): Promise<Hex>;
  transfer(ticketId: Hex, recipient: Address, nonce: bigint, signature: Hex): Promise<Hex>;
  redeem(ticketId: Hex, nonce: bigint, signature: Hex): Promise<Hex>;
  close(): Promise<void>;
};

type Parts = Pick<ChainAdapter, "config" | "startBlock" | "client" | "waitMs" | "sources"> & {
  rpc?: RpcPool;
  conflict?: ChainAdapter["conflict"];
  wallet: WalletClient<Transport, Chain, Account>;
  contract: Address;
  close: () => Promise<void>;
};

/**
 * Symulacja przed wysłaniem odsiewa operacje, które kontrakt i tak by odrzucił (bez opłaty za gaz),
 * a kolejka wysyłek pilnuje, by jedno konto nie wysłało dwóch transakcji z tym samym nonce konta.
 */
export function createAdapter(parts: Parts): ChainAdapter {
  const { wallet, client, contract } = parts;
  const params = { address: contract, abi: ticketsAbi, account: wallet.account } as const;
  let queue: Promise<unknown> = Promise.resolve();
  const serialized = <T>(job: () => Promise<T>): Promise<T> => {
    const result = queue.then(job);
    queue = result.catch(() => undefined);
    return result;
  };

  return {
    config: parts.config,
    startBlock: parts.startBlock,
    client,
    waitMs: parts.waitMs,
    sources: parts.sources,
    ...(parts.rpc ? { rpc: parts.rpc } : {}),
    ...(parts.conflict ? { conflict: parts.conflict } : {}),
    close: parts.close,
    issue: (ticketId, recipient) => serialized(async () => {
      const { request } = await client.simulateContract({ ...params, functionName: "issue", args: [ticketId, recipient] });
      return wallet.writeContract(request);
    }),
    transfer: (ticketId, recipient, nonce, signature) => serialized(async () => {
      const { request } = await client.simulateContract({ ...params, functionName: "transfer", args: [ticketId, recipient, nonce, signature] });
      return wallet.writeContract(request);
    }),
    redeem: (ticketId, nonce, signature) => serialized(async () => {
      const { request } = await client.simulateContract({ ...params, functionName: "redeem", args: [ticketId, nonce, signature] });
      return wallet.writeContract(request);
    }),
  };
}
