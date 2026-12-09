import { mkdir, writeFile } from "node:fs/promises";
import { artifacts, network } from "hardhat";
import { createWalletClient, getAddress, http } from "viem";
import { hardhat } from "viem/chains";
import { createAdapter } from "./chain-adapter.ts";
import type { ChainAdapter } from "./chain-adapter.ts";
import { localLocationFile, publicRpc, ticketsAbi } from "./ticket-chain.ts";
import type { ChainLocation } from "./ticket-chain.ts";

/** Tryb lokalny: czysta sieć Hardhat w tym procesie i świeżo wdrożony kontrakt. Stan znika po zatrzymaniu procesu. */
export async function createLocalAdapter(host: string): Promise<ChainAdapter> {
  const artifact = await artifacts.readArtifact("Tickets");
  const rpcServer = await network.createServer("default", host);
  const { port: rpcPort } = await rpcServer.listen();
  try {
    const rpcUrl = `http://${host}:${rpcPort}`;
    const client = publicRpc(rpcUrl);
    const transport = http(rpcUrl);
    const [issuer] = await createWalletClient({ transport }).getAddresses();
    const wallet = createWalletClient({ account: issuer, chain: hardhat, transport });
    const hash = await wallet.deployContract({ abi: ticketsAbi, bytecode: artifact.bytecode });
    const deployed = await client.waitForTransactionReceipt({ hash, timeout: 15_000 });
    if (deployed.status !== "success" || !deployed.contractAddress) throw new Error("Wdrożenie lokalne nie powiodło się.");
    const contract = getAddress(deployed.contractAddress);
    const config = { chainId: await client.getChainId(), contract, network: "Sieć lokalna Hardhat" };

    await mkdir(new URL("../cache/", import.meta.url), { recursive: true });
    await writeFile(localLocationFile, JSON.stringify({ ...config, rpcUrl, deploymentBlock: String(deployed.blockNumber) } satisfies ChainLocation));
    console.log(`Lokalny JSON-RPC: ${rpcUrl}\nKontrakt: ${contract}`);
    return createAdapter({
      config, startBlock: deployed.blockNumber, client, wallet, contract, waitMs: 15_000,
      sources: () => [{ name: "Węzeł lokalny", url: rpcUrl }],
      close: () => rpcServer.close(),
    });
  } catch (error) {
    await rpcServer.close();
    throw error;
  }
}
