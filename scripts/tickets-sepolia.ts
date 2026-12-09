import { mkdirSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, fallback, formatEther, getAddress, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ticketsAbi } from "../app/ticket-chain.ts";
import {
  accountNames, ensureAccountKey, readAccountKey, readDeployment, sepoliaChainId, ticketRpcs, ticketsDeploymentFile, ticketsDir,
  usesCustomRpcs,
} from "./sepolia-config.ts";
import type { TicketsDeployment } from "./sepolia-config.ts";

const explorer = "https://sepolia.etherscan.io";

function addresses() {
  return accountNames.map((name) => {
    const key = readAccountKey(name);
    return { name, address: key ? privateKeyToAccount(key).address : undefined };
  });
}

/** Tworzy (albo tylko pokazuje) klucze dwóch kont wysyłających transakcje: issuer (wystawca i relayer 1) oraz relayer2 (do testu konfliktów). */
function accounts() {
  for (const name of accountNames) ensureAccountKey(name);
  console.log("Konta wysyłające transakcje (klucze leżą w .tickets-sepolia/, poza Git):");
  for (const { name, address } of addresses()) console.log(`  ${name.padEnd(9)} ${address}`);
  console.log("\nZasil oba adresy testowym ETH z kranu, np. https://sepolia-faucet.pk910.de/ i sprawdź: npm run sepolia:check");
  console.log("Klucze użytkowników Alice, Bob i Charlie powstają w przeglądarce i nie mają tu żadnego znaczenia.");
}

async function check(requireFunds: boolean) {
  const rpcs = ticketRpcs();
  const accountList = addresses();
  if (accountList.some(({ address }) => !address)) throw new Error("Najpierw uruchom npm run sepolia:accounts.");
  const deployment = readDeployment();
  let problems = 0;

  for (const { name, url } of rpcs) {
    const client = createPublicClient({ transport: http(url, { timeout: 10_000, retryCount: 0 }) });
    try {
      const [chainId, finalized] = await Promise.all([client.getChainId(), client.getBlock({ blockTag: "finalized" }).catch(() => undefined)]);
      if (!usesCustomRpcs() && chainId !== sepoliaChainId) throw new Error(`zła sieć: ${chainId}`);
      console.log(`${name}: OK, sieć ${chainId}, blok finalized ${finalized?.number ?? "brak"}`);
      for (const { name: accountName, address } of accountList) {
        const balance = await client.getBalance({ address: address! });
        console.log(`  ${accountName.padEnd(9)} ${address}  ${formatEther(balance)} ETH`);
        if (balance === 0n && (requireFunds || accountName === "issuer")) problems++;
      }
      if (deployment) {
        const code = await client.getCode({ address: deployment.contract });
        const issuer = code && code !== "0x"
          ? await client.readContract({ address: deployment.contract, abi: ticketsAbi, functionName: "issuer" }) : undefined;
        console.log(`  kontrakt ${deployment.contract}: ${issuer ? `jest, wystawca ${issuer}` : "BRAK KODU (wdróż ponownie)"}`);
        if (!issuer) problems++;
      }
    } catch (error) {
      problems++;
      console.log(`${name}: BŁĄD (${error instanceof Error ? error.message.split("\n")[0] : "nieznany"})`);
    }
  }
  if (!deployment) console.log("Kontrakt: jeszcze nie wdrożony (npm run sepolia:deploy).");
  if (problems) throw new Error(`Znaleziono problemów: ${problems}. Zasil konta z kranu albo popraw klucze RPC.`);
  console.log("\nŚrodowisko gotowe.");
}

async function deploy() {
  const rpcs = ticketRpcs();
  const key = readAccountKey("issuer");
  if (!key) throw new Error("Najpierw uruchom npm run sepolia:accounts.");
  const account = privateKeyToAccount(key);
  const urls = rpcs.map(({ url }) => url);
  const transports = urls.map((url) => http(url, { timeout: 20_000, retryCount: 0 }));
  const transport = transports.length === 1 ? transports[0] : fallback(transports, { retryCount: 0 });
  const client = createPublicClient({ transport });
  const chainId = await client.getChainId();
  if (!usesCustomRpcs() && chainId !== sepoliaChainId) throw new Error(`RPC wskazuje sieć ${chainId}, a nie Sepolię.`);
  if (await client.getBalance({ address: account.address }) === 0n) {
    throw new Error(`Konto wystawcy ${account.address} nie ma ETH. Zasil je z kranu i spróbuj ponownie.`);
  }

  const { artifacts } = await import("hardhat");
  const artifact = await artifacts.readArtifact("Tickets");
  const chain = defineChain({ id: chainId, name: "Sepolia", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: urls } } });
  const wallet = createWalletClient({ account, chain, transport });

  console.log("Wdrażam kontrakt Tickets…");
  const hash = await wallet.deployContract({ abi: ticketsAbi, bytecode: artifact.bytecode });
  console.log(`Transakcja: ${chainId === sepoliaChainId ? `${explorer}/tx/` : ""}${hash}\nCzekam na blok…`);
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000, pollingInterval: 3_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("Wdrożenie nie powiodło się.");

  const deployment: TicketsDeployment = {
    contract: getAddress(receipt.contractAddress), chainId, deploymentBlock: String(receipt.blockNumber), deployer: account.address,
  };
  mkdirSync(ticketsDir, { recursive: true });
  writeFileSync(ticketsDeploymentFile, `${JSON.stringify({ ...deployment, deployedAt: new Date().toISOString() }, null, 2)}\n`);
  console.log(`\nKontrakt: ${deployment.contract}\nBlok wdrożenia: ${deployment.deploymentBlock}`);
  if (chainId === sepoliaChainId) console.log(`Etherscan: ${explorer}/address/${deployment.contract}`);
  console.log("Zapisano .tickets-sepolia/deployment.json. Uruchom aplikację: npm run start:sepolia");
}

const [command, ...flags] = process.argv.slice(2);
try {
  if (command === "accounts") accounts();
  else if (command === "check") await check(flags.includes("--funded"));
  else if (command === "deploy") await deploy();
  else throw new Error("Użycie: accounts | check [--funded] | deploy");
} catch (error) {
  console.error(error instanceof Error ? error.message : "Polecenie nie powiodło się.");
  process.exitCode = 1;
}
