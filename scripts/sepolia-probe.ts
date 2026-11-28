import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import {
  createPublicClient, encodeFunctionData, formatEther, getAddress, http, isAddress, keccak256,
  parseEventLogs, recoverTypedDataAddress,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import type { Address, Hex, TransactionSerialized } from "viem";
import { probeAbi, probeTypedData } from "./probe-data.ts";
import type { Authorization } from "./probe-data.ts";
import { probeDir, probeKeyFile, readProbeDeployerKey, sepoliaRpcUrls } from "./sepolia-config.ts";

const deployment = new URL("../ignition/deployments/sepolia-probe/deployed_addresses.json", import.meta.url);
const signatureFile = new URL("authorization.json", probeDir);
const transactionFile = new URL("transaction.hex", probeDir);
const explorer = "https://sepolia.etherscan.io";

function deployer() {
  const key = readProbeDeployerKey();
  if (!key) throw new Error("Najpierw uruchom npm run stage1:account.");
  return privateKeyToAccount(key);
}

function initAccount() {
  if (!existsSync(probeKeyFile)) {
    mkdirSync(probeDir, { recursive: true });
    writeFileSync(probeKeyFile, `${generatePrivateKey()}\n`, { flag: "wx", mode: 0o600 });
  }
  console.log(`Publiczny adres konta próbnego: ${deployer().address}`);
}

function rpcClients() {
  if (!process.env.ALCHEMY_API_KEY?.trim() || !process.env.INFURA_API_KEY?.trim()) {
    throw new Error("Uzupełnij ALCHEMY_API_KEY i INFURA_API_KEY w lokalnym pliku .env.");
  }
  const urls = sepoliaRpcUrls();
  return [urls.Alchemy, urls.Infura].map((url) => createPublicClient({
    chain: sepolia,
    transport: http(url, { timeout: 10_000, retryCount: 0 }),
  }));
}

function deployedAddress(): Address {
  if (!existsSync(deployment)) throw new Error("Najpierw uruchom npm run stage1:deploy.");
  const address = JSON.parse(readFileSync(deployment, "utf8"))["SepoliaProbeModule#SepoliaProbe"];
  if (typeof address !== "string" || !isAddress(address)) {
    throw new Error("W pliku wdrożenia brakuje poprawnego adresu SepoliaProbe.");
  }
  return getAddress(address);
}

async function readAuthorization(address: Address, data: unknown): Promise<Authorization> {
  if (!data || typeof data !== "object" || !("signer" in data) || !("signature" in data)) {
    throw new Error("Brakuje adresu podpisującego lub podpisu.");
  }
  const { signer, signature } = data;
  if (typeof signer !== "string" || !isAddress(signer) || typeof signature !== "string"
    || !/^0x[0-9a-f]{130}$/i.test(signature)) {
    throw new Error("Niepoprawny format adresu lub podpisu.");
  }
  const recovered = await recoverTypedDataAddress({
    ...probeTypedData(sepolia.id, address, getAddress(signer)), signature: signature as Hex,
  });
  if (getAddress(recovered) !== getAddress(signer)) throw new Error("Podpis pochodzi z innego konta.");
  return { signer: getAddress(signer), signature: signature as Hex };
}

async function check(requireFunds: boolean) {
  const [alchemy, infura] = rpcClients();
  const address = deployer().address;
  const names = ["Alchemy", "Infura"];
  const results = await Promise.allSettled([alchemy, infura].map(async (client) => {
    const [chainId, block, balance] = await Promise.all([
      client.getChainId(), client.getBlock({ blockTag: "finalized" }), client.getBalance({ address }),
    ]);
    if (chainId !== sepolia.id || block.number === null || !block.hash) {
      throw new Error("Niepoprawny chain ID albo brak bloku finalized.");
    }
    return { block, balance };
  }));
  let failed = false;
  for (const [index, result] of results.entries()) {
    if (result.status === "rejected") {
      console.error(`${names[index]}: błąd odczytu (${safeError(result.reason)}).`);
      failed = true;
      continue;
    }
    const { block, balance } = result.value;
    console.log(`${names[index]}: Sepolia, finalized ${block.number} ${block.hash}, saldo ${formatEther(balance)} ETH`);
    if (requireFunds && balance === 0n) failed = true;
  }
  if (failed) throw new Error("Sprawdź oba RPC i saldo konta próbnego przed wdrożeniem.");
}

async function walletPage() {
  const address = deployedAddress();
  const page = readFileSync(new URL("probe-wallet.html", import.meta.url), "utf8").replace("{{contract}}", address);
  const bundle = await build({
    entryPoints: [fileURLToPath(new URL("probe-wallet.ts", import.meta.url))],
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
  });
  const origin = "http://127.0.0.1:4178";
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    try {
      const url = new URL(request.url ?? "/", origin);
      if (request.method === "GET" && url.pathname === "/") {
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end(page);
        return;
      }
      if (request.method === "GET" && url.pathname === "/probe-wallet.js") {
        response.setHeader("Content-Type", "text/javascript; charset=utf-8");
        response.end(bundle.outputFiles[0].contents);
        return;
      }
      if (request.method === "POST" && url.pathname === "/authorization") {
        if (request.headers.origin !== origin) {
          response.writeHead(403).end();
          return;
        }
        let body = "";
        for await (const chunk of request.setEncoding("utf8")) {
          body += chunk;
          if (body.length > 1024) throw new Error("Za duże żądanie.");
        }
        const authorization = await readAuthorization(address, JSON.parse(body));
        mkdirSync(probeDir, { recursive: true });
        writeFileSync(signatureFile, JSON.stringify(authorization), { mode: 0o600 });
        console.log(`Zweryfikowano podpis konta próbnego: ${authorization.signer}`);
        response.writeHead(204).end();
        return;
      }
      response.writeHead(404).end();
    } catch (error) {
      response.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      response.end(safeError(error));
    }
  });
  server.listen(4178, "127.0.0.1", () => console.log(`Strona próby podpisu: ${origin}/`));
}

function savedTransaction(): TransactionSerialized {
  const value = readFileSync(transactionFile, "utf8").trim();
  if (!/^0x(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("Niepoprawny zapis transakcji.");
  return value as TransactionSerialized;
}

async function prepareConfirmation(infura: ReturnType<typeof rpcClients>[number]) {
  if (!existsSync(signatureFile)) throw new Error("Najpierw podpisz operację w npm run stage1:wallet.");

  const address = deployedAddress();
  const { signer, signature } = await readAuthorization(address, JSON.parse(readFileSync(signatureFile, "utf8")));
  const account = deployer();
  await infura.simulateContract({ address, abi: probeAbi, functionName: "confirm", args: [signer, signature], account });
  const data = encodeFunctionData({ abi: probeAbi, functionName: "confirm", args: [signer, signature] });
  const request = await infura.prepareTransactionRequest({ account, to: address, data, type: "eip1559" });
  const signed = await account.signTransaction(request);
  writeFileSync(transactionFile, `${signed}\n`, { flag: "wx", mode: 0o600 });
  return signed;
}

async function submit() {
  const [, infura] = rpcClients();
  if (await infura.getChainId() !== sepolia.id) throw new Error("Infura nie wskazuje Sepolii.");
  const signed = existsSync(transactionFile) ? savedTransaction() : await prepareConfirmation(infura);
  const hash = keccak256(signed);
  console.log(`Transakcja próby: ${explorer}/tx/${hash}`);
  try {
    const sent = await infura.sendRawTransaction({ serializedTransaction: signed });
    if (sent !== hash) throw new Error("Infura zwróciła hash inny od hasha podpisanej transakcji.");
  } catch (error) {
    const existing = await infura.getTransaction({ hash }).catch(() => undefined);
    if (!existing) throw error;
    console.log("Infura potwierdza wcześniejsze przyjęcie tej samej transakcji.");
  }
}

async function verify() {
  if (!existsSync(transactionFile)) throw new Error("Najpierw wyślij transakcję przez npm run stage1:submit.");
  const hash = keccak256(savedTransaction());
  const address = deployedAddress();
  const clients = rpcClients();
  const chainIds = await Promise.all(clients.map((client) => client.getChainId()));
  if (chainIds.some((id) => id !== sepolia.id)) throw new Error("Oba RPC muszą wskazywać Sepolię.");

  const [receipt, otherReceipt] = await Promise.all(clients.map((client) => client.waitForTransactionReceipt({
    hash, timeout: 120_000, pollingInterval: 4_000, checkReplacement: false,
  })));
  if (receipt.status !== "success" || otherReceipt.status !== "success"
    || receipt.blockHash !== otherReceipt.blockHash || receipt.blockNumber !== otherReceipt.blockNumber) {
    throw new Error("Oba RPC muszą potwierdzić udaną transakcję w tym samym bloku.");
  }
  const events = parseEventLogs({ abi: probeAbi, eventName: "Confirmed", logs: receipt.logs })
    .filter((event) => getAddress(event.address) === address);
  if (events.length !== 1) throw new Error("Brak pojedynczego zdarzenia Confirmed z kontraktu próbnego.");
  const { signer } = events[0].args;
  const deadline = Date.now() + 25 * 60_000;

  console.log(`Transakcja wykonana w bloku ${receipt.blockNumber}. Oczekiwanie na finalizację obu RPC.`);
  while (Date.now() < deadline) {
    const finalized = await Promise.all(clients.map((client) => client.getBlock({ blockTag: "finalized" })));
    const [first, second] = finalized;
    if (first.number === null || second.number === null) throw new Error("RPC zwróciło blok bez wysokości.");
    const blockNumber = first.number < second.number ? first.number : second.number;
    if (blockNumber < receipt.blockNumber) {
      await delay(15_000);
      continue;
    }

    const evidence = await Promise.all(clients.map(async (client) => {
      const [block, inclusion, confirmed] = await Promise.all([
        client.getBlock({ blockNumber }), client.getBlock({ blockNumber: receipt.blockNumber }),
        client.readContract({ address, abi: probeAbi, functionName: "confirmed", args: [signer], blockNumber }),
      ]);
      return { hash: block.hash, inclusion: inclusion.hash, confirmed };
    }));
    if (!evidence[0].hash || evidence[0].hash !== evidence[1].hash
      || evidence.some((item) => item.inclusion !== receipt.blockHash || !item.confirmed)) {
      throw new Error("Brak zgodnego kanonicznego bloku lub potwierdzenia podpisu z obu RPC.");
    }
    console.log(`Alchemy i Infura: confirmed(${signer}) = true`);
    console.log(`Wspólny sfinalizowany blok: ${blockNumber} ${evidence[0].hash}`);
    console.log(`Kontrakt: ${explorer}/address/${address}\nTransakcja: ${explorer}/tx/${hash}`);
    return;
  }
  throw new Error("Minął czas oczekiwania na finalizację. Uruchom stage1:verify ponownie.");
}

function safeError(error: unknown) {
  let message = error instanceof Error
    ? ("shortMessage" in error && typeof error.shortMessage === "string" ? error.shortMessage : error.message)
    : "Nieznany błąd";
  for (const value of [process.env.ALCHEMY_API_KEY, process.env.INFURA_API_KEY, ...Object.values(sepoliaRpcUrls())]) {
    if (value?.trim()) message = message.replaceAll(value.trim(), "[ukryto]");
  }
  return message;
}

const commands = {
  account: initAccount,
  check: () => check(process.argv.includes("--funded")),
  wallet: walletPage,
  submit,
  verify,
};
const command = process.argv[2];
try {
  if (!Object.hasOwn(commands, command)) throw new Error("Wybierz account, check, wallet, submit lub verify.");
  await commands[command as keyof typeof commands]();
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
}
