import { getAddress, isAddress, zeroAddress } from "viem";
import type { Address, Hex } from "viem";

export const profiles = ["Alice", "Bob", "Charlie"] as const;
export type Profile = typeof profiles[number];
export type Operation = "ISSUE" | "TRANSFER" | "REDEEM";

export type OperationRequest =
  | { operation: "ISSUE"; recipient: Address }
  | { operation: "TRANSFER"; ticketId: string; recipient: Address; nonce: string; signature: Hex }
  | { operation: "REDEEM"; ticketId: string; nonce: string; signature: Hex };

export type TicketConfig = {
  chainId: number;
  contract: Address;
  /** Nazwa sieci pokazywana w interfejsie, np. "Ethereum Sepolia". */
  network: string;
  /** Adres bazowy eksploratora (bez końcowego ukośnika), jeśli sieć go ma. */
  explorer?: string;
  /** Czy serwer potrafi wysłać dwie konkurencyjne operacje przez dwa niezależne RPC (test T13). */
  conflicts?: boolean;
};
export type TicketState = {
  ticketId: string;
  owner: Address;
  status: "ACTIVE" | "REDEEMED";
  nonce: string;
  history: {
    id: string;
    ticketId: string;
    operation: Operation;
    from: Address;
    to: Address | null;
    nonce: string;
    transactionHash: Hex;
  }[];
};

export type Outcome = {
  result: "SUCCESS" | "REJECTED" | "FAILED" | "PENDING";
  message: string;
  ticketId?: string;
  transactionHash?: Hex;
  /** Nazwa punktu RPC, przez który wysłano transakcję (tylko tryb publiczny). */
  via?: string;
};

export type RpcInfo = {
  endpoints: { name: string; enabled: boolean; lastError?: string }[];
  lastSendVia?: string;
};

export type SourceReading = {
  source: string;
  ok: boolean;
  blockHash?: Hex;
  owner?: Address;
  status?: "ACTIVE" | "REDEEMED";
  nonce?: string;
  error?: string;
};

export type SourceComparison = {
  agree: boolean;
  /** Ile źródeł odpowiedziało poprawnie. */
  sources: number;
  /** Numer bloku, na którym porównano stan. */
  block?: string;
  readings: SourceReading[];
  message: string;
  /** Którego bloku dotyczy porównanie: najnowszego czy sfinalizowanego. */
  tag?: "latest" | "finalized";
  /** Tylko dla "finalized": czy stan na bloku finalized jest już taki sam jak w najnowszym bloku. */
  settled?: boolean;
  /** Tylko dla "finalized": stan w najnowszym bloku, do porównania. */
  latest?: { owner: Address; status: "ACTIVE" | "REDEEMED"; nonce: string };
};

export class InvalidInput extends Error {}

export function ticketIdToHex(ticketId: unknown): Hex {
  if (typeof ticketId !== "string"
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ticketId)) {
    throw new InvalidInput("Podaj poprawny UUID biletu.");
  }
  return `0x${ticketId.replaceAll("-", "").toLowerCase()}`;
}

export function recipientAddress(value: unknown): Address {
  if (typeof value !== "string" || !isAddress(value) || getAddress(value) === zeroAddress) {
    throw new InvalidInput("Wybierz poprawny adres odbiorcy.");
  }
  return getAddress(value);
}

export type ConflictOperation = { ticketId: Hex; recipient: Address; nonce: bigint; signature: Hex };

export type ConflictAttempt = {
  /** 1 = pierwsza operacja (konto wystawcy, RPC nr 1), 2 = druga (drugie konto, RPC nr 2). */
  slot: 1 | 2;
  via: string;
  recipient: Address;
  status: "success" | "reverted" | "pending" | "not-sent";
  transactionHash?: Hex;
  blockNumber?: string;
  error?: string;
};
