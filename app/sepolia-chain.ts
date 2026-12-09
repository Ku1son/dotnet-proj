import { createPublicClient, createWalletClient, defineChain, formatEther, getAddress, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createAdapter } from "./chain-adapter.ts";
import type { ChainAdapter } from "./chain-adapter.ts";
import type { ConflictAttempt } from "./ticket-data.ts";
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

  // Test konfliktu (T13): dwie "ścieżki" - konto issuer przez RPC nr 1 i konto relayer2 przez RPC nr 2.
  const relayer2Key = readAccountKey("relayer2");
  const relayer2 = relayer2Key ? privateKeyToAccount(relayer2Key) : undefined;
  let conflict: ChainAdapter["conflict"];
  if (relayer2 && rpcs.length >= 2) {
    const lanes = [{ endpoint: rpcs[0], account }, { endpoint: rpcs[1], account: relayer2 }].map(({ endpoint, account: lane }) => ({
      name: endpoint.name,
      wallet: createWalletClient({ account: lane, chain, transport: http(endpoint.url, { timeout: 15_000, retryCount: 0 }) }),
    }));
    const relayerBalance = await client.getBalance({ address: relayer2.address });
    if (relayerBalance === 0n) console.warn(`UWAGA: konto relayer2 ${relayer2.address} ma saldo 0. Zasil je, inaczej test konfliktu nie wyśle drugiej transakcji.`);
    conflict = async (operations) => {
      // Stały limit gazu pomija estimateGas, który odrzuciłby drugą operację jeszcze przed wysłaniem.
      const sent = await Promise.allSettled(operations.map((operation, index) => lanes[index].wallet.writeContract({
        address: contract, abi: ticketsAbi, functionName: "transfer",
        args: [operation.ticketId, operation.recipient, operation.nonce, operation.signature], gas: 250_000n,
      })));
      return Promise.all(sent.map(async (result, index): Promise<ConflictAttempt> => {
        const base = { slot: (index + 1) as 1 | 2, via: lanes[index].name, recipient: operations[index].recipient };
        if (result.status === "rejected") {
          const reason = result.reason instanceof Error ? result.reason.message.split("\n")[0] : "Nie wysłano transakcji.";
          // Niektóre węzły (np. lokalny Hardhat) zgłaszają revert już przy wysyłce. To nadal odrzucenie przez kontrakt.
          return { ...base, status: /revert/i.test(reason) ? "reverted" : "not-sent", error: reason };
        }
        try {
          const receipt = await client.waitForTransactionReceipt({ hash: result.value, timeout: 90_000, pollingInterval: 2_000 });
          return { ...base, transactionHash: result.value, status: receipt.status, blockNumber: receipt.blockNumber.toString() };
        } catch {
          return { ...base, transactionHash: result.value, status: "pending" };
        }
      }));
    };
  }

  return createAdapter({
    config: {
      chainId, contract, network: chainId === sepoliaChainId ? "Ethereum Sepolia" : `Sieć ${chainId}`,
      ...(chainId === sepoliaChainId ? { explorer: sepoliaExplorer } : {}),
      conflicts: Boolean(conflict),
    },
    startBlock: BigInt(deployment.deploymentBlock), client, wallet, contract, rpc: pool, sources: () => rpcs, ...(conflict ? { conflict } : {}),
    waitMs: 90_000, close: async () => undefined,
  });
}
