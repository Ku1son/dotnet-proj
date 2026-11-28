import type { Address, Hex } from "viem";

export function ticketDomain(chainId: number, contract: Address) {
  return { name: "Tickets", version: "1", chainId, verifyingContract: contract } as const;
}

type TicketDomain = ReturnType<typeof ticketDomain>;

export function transferTypedData(domain: TicketDomain, ticketId: Hex, recipient: Address, nonce: bigint) {
  return {
    domain,
    types: { Transfer: [
      { name: "ticketId", type: "bytes16" },
      { name: "recipient", type: "address" },
      { name: "nonce", type: "uint256" },
    ] },
    primaryType: "Transfer",
    message: { ticketId, recipient, nonce },
  } as const;
}

export function redeemTypedData(domain: TicketDomain, ticketId: Hex, nonce: bigint) {
  return {
    domain,
    types: { Redeem: [
      { name: "ticketId", type: "bytes16" },
      { name: "nonce", type: "uint256" },
    ] },
    primaryType: "Redeem",
    message: { ticketId, nonce },
  } as const;
}
