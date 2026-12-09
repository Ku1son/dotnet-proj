import { readFile } from "node:fs/promises";
import { failoverRpc, localLocationFile, publicRpc, readTicket, rejectionCode } from "../app/ticket-chain.ts";
import type { ChainLocation } from "../app/ticket-chain.ts";
import { InvalidInput, ticketIdToHex } from "../app/ticket-data.ts";
import { readDeployment, sepoliaChainId, ticketRpcs } from "./sepolia-config.ts";

/**
 * Niezależny odczyt biletu prosto z blockchaina, bez serwera i bez bazy aplikacji.
 *   npm run ticket:read -- UUID                  (lokalny węzeł uruchomiony przez npm start)
 *   npm run ticket:read -- UUID --sepolia        (Sepolia, domyślnie przez Infurę)
 *   npm run ticket:read -- UUID --sepolia --rpc alchemy
 */
try {
  const args = process.argv.slice(2);
  const ticketId = args.find((arg) => !arg.startsWith("--"));
  ticketIdToHex(ticketId);
  let state;
  if (args.includes("--sepolia")) {
    const deployment = readDeployment();
    if (!deployment) throw new InvalidInput("Brak wdrożonego kontraktu (npm run sepolia:deploy albo zmienne TICKETS_CONTRACT).");
    const rpcs = ticketRpcs();
    const wanted = args[args.indexOf("--rpc") + 1]?.toLowerCase() ?? "infura";
    const rpc = args.includes("--rpc") ? rpcs.find(({ name }) => name.toLowerCase() === wanted) : rpcs.find(({ name }) => name === "Infura") ?? rpcs.at(-1);
    if (!rpc) throw new InvalidInput(`Nie ma punktu RPC „${wanted}”. Dostępne: ${rpcs.map(({ name }) => name).join(", ")}.`);
    const client = failoverRpc([rpc.url]);
    state = await readTicket(client, deployment.contract, BigInt(deployment.deploymentBlock), ticketId!);
    console.error(`Źródło: ${rpc.name}, kontrakt ${deployment.contract}`);
    if (deployment.chainId === sepoliaChainId) {
      console.error(`Etherscan: https://sepolia.etherscan.io/address/${deployment.contract}`);
    }
  } else {
    const location: ChainLocation = JSON.parse(await readFile(localLocationFile, "utf8"));
    const client = publicRpc(location.rpcUrl);
    state = await readTicket(client, location.contract, BigInt(location.deploymentBlock), ticketId!);
  }
  console.log(JSON.stringify(state, null, 2));
} catch (error) {
  const message = error instanceof InvalidInput ? `${error.message} Użycie: npm run ticket:read -- UUID [--sepolia] [--rpc alchemy|infura]`
    : rejectionCode(error) === "TicketNotFound" ? "Nie znaleziono biletu w tym kontrakcie."
    : error instanceof Error && /Uzupełnij ALCHEMY/.test(error.message) ? error.message
    : "Nie udało się odczytać biletu. Lokalnie upewnij się, że działa npm start, a na Sepolii - że klucze RPC są w .env.";
  console.error(message);
  process.exitCode = 1;
}
