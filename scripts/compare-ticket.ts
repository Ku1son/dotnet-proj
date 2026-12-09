import { compareSources } from "../app/compare.ts";
import { InvalidInput, ticketIdToHex } from "../app/ticket-data.ts";
import { readDeployment, sepoliaChainId, ticketRpcs } from "./sepolia-config.ts";

/**
 * Porównuje stan biletu odczytany osobno z każdego punktu RPC (Alchemy i Infura) na tym samym bloku.
 *   npm run ticket:compare -- UUID
 * Kod wyjścia 0 = źródła zgodne, 1 = różnica albo za mało źródeł.
 */
try {
  const ticketId = process.argv[2];
  ticketIdToHex(ticketId);
  const deployment = readDeployment();
  if (!deployment) throw new InvalidInput("Brak wdrożonego kontraktu (npm run sepolia:deploy).");
  const result = await compareSources(ticketRpcs(), deployment.contract, ticketId);
  console.log(`Kontrakt ${deployment.contract}, blok ${result.block ?? "?"}`);
  for (const reading of result.readings) {
    console.log(reading.ok
      ? `  ${reading.source.padEnd(8)} owner=${reading.owner} status=${reading.status} nonce=${reading.nonce} blok=${reading.blockHash}`
      : `  ${reading.source.padEnd(8)} BŁĄD: ${reading.error}`);
  }
  console.log(`\n${result.agree ? "ZGODNE" : "NIEZGODNE"}: ${result.message}`);
  if (deployment.chainId === sepoliaChainId) console.log(`Etherscan: https://sepolia.etherscan.io/address/${deployment.contract}`);
  process.exitCode = result.agree ? 0 : 1;
} catch (error) {
  console.error(error instanceof InvalidInput ? `${error.message} Użycie: npm run ticket:compare -- UUID`
    : error instanceof Error && /Uzupełnij ALCHEMY/.test(error.message) ? error.message : "Nie udało się porównać źródeł.");
  process.exitCode = 1;
}
