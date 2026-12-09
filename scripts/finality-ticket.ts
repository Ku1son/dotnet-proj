import { setTimeout as delay } from "node:timers/promises";
import { compareSources } from "../app/compare.ts";
import { InvalidInput, ticketIdToHex } from "../app/ticket-data.ts";
import { readDeployment, sepoliaChainId, ticketRpcs } from "./sepolia-config.ts";

/**
 * Stan biletu na bloku "finalized" odczytany osobno z każdego punktu RPC, z numerem i hashem tego bloku.
 *   npm run ticket:finality -- UUID           (jedno sprawdzenie)
 *   npm run ticket:finality -- UUID --wait    (powtarza co 20 s, aż stan będzie sfinalizowany)
 * Kod wyjścia 0 = źródła zgodne i stan sfinalizowany.
 */
try {
  const args = process.argv.slice(2);
  const ticketId = args.find((arg) => !arg.startsWith("--"));
  ticketIdToHex(ticketId);
  const deployment = readDeployment();
  if (!deployment) throw new InvalidInput("Brak wdrożonego kontraktu (npm run sepolia:deploy).");
  const rpcs = ticketRpcs();
  for (;;) {
    const result = await compareSources(rpcs, deployment.contract, ticketId!, "finalized");
    console.log(`\n[${new Date().toLocaleTimeString("pl-PL")}] blok finalized ${result.block ?? "?"}`);
    for (const reading of result.readings) {
      console.log(reading.ok
        ? `  ${reading.source.padEnd(8)} owner=${reading.owner} status=${reading.status} nonce=${reading.nonce} hash bloku=${reading.blockHash}`
        : `  ${reading.source.padEnd(8)} BŁĄD: ${reading.error}`);
    }
    if (result.latest) console.log(`  najnowszy stan: owner=${result.latest.owner} status=${result.latest.status} nonce=${result.latest.nonce}`);
    console.log(result.message);
    if (result.agree && result.settled) {
      if (deployment.chainId === sepoliaChainId) console.log(`Etherscan: https://sepolia.etherscan.io/address/${deployment.contract}`);
      break;
    }
    if (!args.includes("--wait") || !result.agree && result.sources < 2) { process.exitCode = 1; break; }
    await delay(20_000);
  }
} catch (error) {
  console.error(error instanceof InvalidInput ? `${error.message} Użycie: npm run ticket:finality -- UUID [--wait]`
    : error instanceof Error && /Uzupełnij ALCHEMY/.test(error.message) ? error.message : "Nie udało się sprawdzić finalizacji.");
  process.exitCode = 1;
}
