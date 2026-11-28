import { BaseError, ContractFunctionRevertedError, createPublicClient, http, parseAbi, zeroAddress } from "viem";
import type { Address } from "viem";
import type { Operation, TicketConfig, TicketState } from "./ticket-data.ts";
import { ticketIdToHex } from "./ticket-data.ts";

export const ticketsAbi = parseAbi([
  "function issue(bytes16 ticketId, address recipient)",
  "function getTicket(bytes16 ticketId) view returns (address owner, uint8 status, uint256 nonce)",
  "function transfer(bytes16 ticketId, address recipient, uint256 nonce, bytes signature)",
  "function redeem(bytes16 ticketId, uint256 nonce, bytes signature)",
  "event TicketOperation(bytes16 indexed ticketId, uint8 operation, address from, address to, uint256 nonce)",
  "error UnauthorizedIssuer()",
  "error InvalidTicketId()",
  "error TicketAlreadyExists(bytes16 ticketId)",
  "error TicketNotFound(bytes16 ticketId)",
  "error TicketAlreadyRedeemed(bytes16 ticketId)",
  "error InvalidRecipient()",
  "error InvalidNonce(uint256 expected, uint256 provided)",
  "error InvalidAuthorization()",
]);

export type ChainLocation = TicketConfig & { rpcUrl: string; deploymentBlock: string };
export const localLocationFile = new URL("../cache/tickets-local.json", import.meta.url);
const operations: readonly Operation[] = ["ISSUE", "TRANSFER", "REDEEM"];
const statuses = ["ACTIVE", "REDEEMED"] as const;

export function publicRpc(rpcUrl: string) {
  return createPublicClient({ transport: http(rpcUrl, { timeout: 5_000, retryCount: 0 }) });
}

export async function readTicket(client: ReturnType<typeof publicRpc>, contract: Address, startBlock: bigint,
  ticketId: string): Promise<TicketState> {
  const id = ticketIdToHex(ticketId);
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  const [owner, status, nonce] = await client.readContract({
    address: contract, abi: ticketsAbi, functionName: "getTicket", args: [id], blockNumber,
  });
  const events = await client.getContractEvents({
    address: contract, abi: ticketsAbi, eventName: "TicketOperation", args: { ticketId: id },
    fromBlock: startBlock, toBlock: blockNumber, strict: true,
  });
  return {
    ticketId: ticketId.toLowerCase(), owner, status: statuses[status], nonce: nonce.toString(),
    history: events.map(({ args, transactionHash, logIndex }) => ({
      id: `${transactionHash}:${logIndex}`, operation: operations[args.operation], from: args.from,
      to: args.to === zeroAddress ? null : args.to, nonce: args.nonce.toString(), transactionHash,
    })).sort((a, b) => a.nonce.length - b.nonce.length || a.nonce.localeCompare(b.nonce)),
  };
}

export function rejectionCode(error: unknown) {
  if (!(error instanceof BaseError)) return undefined;
  const reverted = error.walk((cause) => cause instanceof ContractFunctionRevertedError);
  return reverted instanceof ContractFunctionRevertedError ? reverted.data?.errorName : undefined;
}
