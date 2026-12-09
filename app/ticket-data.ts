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
};
export type TicketState = {
  ticketId: string;
  owner: Address;
  status: "ACTIVE" | "REDEEMED";
  nonce: string;
  history: {
    id: string;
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
