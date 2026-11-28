import { readFile } from "node:fs/promises";
import { localLocationFile, publicRpc, readTicket, rejectionCode } from "../app/ticket-chain.ts";
import type { ChainLocation } from "../app/ticket-chain.ts";
import { InvalidInput, ticketIdToHex } from "../app/ticket-data.ts";

try {
  const ticketId = process.argv[2];
  ticketIdToHex(ticketId);
  const location: ChainLocation = JSON.parse(await readFile(localLocationFile, "utf8"));
  const client = publicRpc(location.rpcUrl);
  const state = await readTicket(client, location.contract, BigInt(location.deploymentBlock), ticketId);
  console.log(JSON.stringify(state, null, 2));
} catch (error) {
  const message = error instanceof InvalidInput ? `${error.message} Użycie: npm run ticket:read -- UUID`
    : rejectionCode(error) === "TicketNotFound" ? "Nie znaleziono biletu na lokalnym blockchainie."
    : "Nie udało się odczytać biletu. Upewnij się, że działa npm start.";
  console.error(message);
  process.exitCode = 1;
}
