import { createPublicClient, createWalletClient, defineChain, formatEther, getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createAdapter } from "./chain-adapter.ts";
import type { ChainAdapter } from "./chain-adapter.ts";
import { createRpcPool } from "./rpc-pool.ts";
import { ticketsAbi } from "./ticket-chain.ts";
import { readAccountKey, readDeployment, sepoliaChainId, ticketRpcs, usesCustomRpcs } from "../scripts/sepolia-config.ts";

export const sepoliaExplorer = "https://sepolia.etherscan.io";

/**
 * Tryb publiczny: kontrakt już istnieje w sieci, a serwer jest tylko przekaźnikiem (relayerem) transakcji.
 * Własność biletów jest zapisana w blockchainie; serwer nie ma żadnej bazy ze stanem.
 */
export async function createSepoliaAdapter(): Promise<ChainAdapter> {
  const rpcs = ticketRpcs();
  const urls = rpcs.map(({ url }) => url);
  const deployment = readDeployment();
  if (!deployment) throw new Error("Brak wdrożonego kontraktu. Uruchom npm run sepolia:deploy.");
  const key = readAccountKey("issuer");
  if (!key) throw new Error("Brak klucza konta wystawcy. Uruchom npm run sepolia:accounts.");
  const account = privateKeyToAccount(key);

  const pool = createRpcPool(rpcs);
  const client = createPublicClient({ transport: pool.transport });
  const chainId = await client.getChainId();
  if (!usesCustomRpcs() && chainId !== sepoliaChainId) throw new Error(`Punkty RPC wskazują sieć ${chainId}, a nie Sepolię.`);
  if (deployment.chainId !== chainId) throw new Error(`Kontrakt został wdrożony w sieci ${deployment.chainId}, a RPC wskazuje ${chainId}.`);
  const contract = getAddress(deployment.contract);
  if (!await client.getCode({ address: contract })) throw new Error("Pod zapisanym adresem nie ma kontraktu. Wdróż go ponownie (npm run sepolia:deploy).");
  const onChainIssuer = await client.readContract({ address: contract, abi: ticketsAbi, functionName: "issuer" });
  if (onChainIssuer !== account.address) throw new Error(`Kontrakt wystawia konto ${onChainIssuer}, a klucz issuer.key to ${account.address}.`);
  const balance = await client.getBalance({ address: account.address });
  if (balance === 0n) console.warn(`UWAGA: konto wystawcy ${account.address} ma saldo 0. Zasil je z kranu Sepolii.`);

  const chain = defineChain({
    id: chainId, name: chainId === sepoliaChainId ? "Sepolia" : `Chain ${chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: urls } },
  });
  const wallet = createWalletClient({ account, chain, transport: pool.transport });
  console.log(`RPC: ${rpcs.map(({ name }) => name).join(" -> ")}\nWystawca: ${account.address} (${formatEther(balance)} ETH)\nKontrakt: ${contract}`);
  if (chainId === sepoliaChainId) console.log(`Etherscan: ${sepoliaExplorer}/address/${contract}`);

  return createAdapter({
    config: {
      chainId, contract, network: chainId === sepoliaChainId ? "Ethereum Sepolia" : `Sieć ${chainId}`,
      ...(chainId === sepoliaChainId ? { explorer: sepoliaExplorer } : {}),
    },
    startBlock: BigInt(deployment.deploymentBlock), client, wallet, contract, rpc: pool, sources: () => rpcs,
    waitMs: 90_000, close: async () => undefined,
  });
}
