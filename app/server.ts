import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import express from "express";
import type { ErrorRequestHandler, Response } from "express";
import { artifacts, network } from "hardhat";
import { createWalletClient, getAddress, http, maxUint256 } from "viem";
import type { Hex } from "viem";
import { hardhat } from "viem/chains";
import { localLocationFile, publicRpc, readTicket, rejectionCode, ticketsAbi } from "./ticket-chain.ts";
import type { ChainLocation } from "./ticket-chain.ts";
import { InvalidInput, recipientAddress, ticketIdToHex } from "./ticket-data.ts";
import type { Outcome, TicketConfig } from "./ticket-data.ts";

const host = "127.0.0.1";
const port = 4180;
const origin = `http://${host}:${port}`;
const rejections: Record<string, string> = {
  UnauthorizedIssuer: "Konto nie jest wystawcą biletu.",
  InvalidTicketId: "UUID nie może być zerowy.",
  TicketAlreadyExists: "Bilet z tym UUID już istnieje.",
  TicketNotFound: "Bilet o tym UUID nie istnieje.",
  TicketAlreadyRedeemed: "Bilet został już wykorzystany.",
  InvalidRecipient: "Odbiorca musi być innym kontem niż aktualny właściciel.",
  InvalidNonce: "Autoryzacja dotyczy wcześniejszego lub innego stanu biletu.",
  InvalidAuthorization: "Brak poprawnego podpisu aktualnego właściciela.",
};

function fail(response: Response, error: unknown, ticketId?: string) {
  const code = rejectionCode(error);
  if (code || error instanceof InvalidInput) {
    const message = error instanceof InvalidInput ? error.message : rejections[code!] ?? "Kontrakt odrzucił operację.";
    response.status(code === "TicketNotFound" ? 404 : 422).json({ result: "REJECTED", message, ticketId } satisfies Outcome);
    return;
  }

  console.error(error instanceof Error ? error.name : "Błąd operacji");
  response.status(503).json({ result: "FAILED", message: "Nie udało się wykonać operacji. Sprawdź stan biletu przed ponowieniem.", ticketId } satisfies Outcome);
}

function authorization(input: Record<string, unknown>) {
  const { nonce, signature } = input;
  if (typeof nonce !== "string" || !/^(0|[1-9][0-9]{0,77})$/.test(nonce) || BigInt(nonce) > maxUint256) {
    throw new InvalidInput("Nieprawidłowy nonce biletu.");
  }
  if (typeof signature !== "string" || !/^0x(?:[0-9a-f]{130})?$/i.test(signature)) {
    throw new InvalidInput("Nieprawidłowy format podpisu.");
  }
  return [BigInt(nonce), signature as Hex] as const;
}

const [page, css, browserBundle, artifact] = await Promise.all([
  readFile(new URL("index.html", import.meta.url)),
  readFile(new URL("style.css", import.meta.url)),
  build({ entryPoints: [fileURLToPath(new URL("client.ts", import.meta.url))], platform: "browser", bundle: true, format: "esm", write: false }),
  artifacts.readArtifact("Tickets"),
]);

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
  const address = getAddress(deployed.contractAddress);
  const config: TicketConfig = { chainId: await client.getChainId(), contract: address };
  const app = express();
  app.disable("x-powered-by");
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    response.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'");
    next();
  });
  app.get("/", (_request, response) => { response.type("html").send(page); });
  app.get("/style.css", (_request, response) => { response.type("css").send(css); });
  app.get("/client.js", (_request, response) => {
    response.type("js").send(Buffer.from(browserBundle.outputFiles[0].contents));
  });
  app.get("/api/config", (_request, response) => { response.json(config); });
  app.get("/api/tickets/:ticketId", async (request, response) => {
    try {
      response.json(await readTicket(client, address, deployed.blockNumber, request.params.ticketId));
    } catch (error) {
      fail(response, error);
    }
  });
  app.post("/api/operations", express.json({ limit: "2kb" }), async (request, response) => {
    let ticketId: string | undefined;
    try {
      if (request.get("Origin") !== origin) {
        response.status(403).json({ result: "REJECTED", message: "Wyślij operację z lokalnej strony aplikacji." } satisfies Outcome);
        return;
      }
      if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
        throw new InvalidInput("Brakuje danych operacji.");
      }
      const input = request.body as Record<string, unknown>;
      const params = { address, abi: ticketsAbi, account: wallet.account } as const;
      let transactionHash: Hex;
      switch (input.operation) {
        case "ISSUE": {
          const recipient = recipientAddress(input.recipient);
          ticketId = randomUUID();
          const simulation = await client.simulateContract({ ...params, functionName: "issue", args: [ticketIdToHex(ticketId), recipient] });
          transactionHash = await wallet.writeContract(simulation.request);
          break;
        }
        case "TRANSFER":
        case "REDEEM": {
          const id = ticketIdToHex(input.ticketId);
          ticketId = String(input.ticketId).toLowerCase();
          const [nonce, signature] = authorization(input);
          if (input.operation === "TRANSFER") {
            const simulation = await client.simulateContract({ ...params, functionName: "transfer", args: [id, recipientAddress(input.recipient), nonce, signature] });
            transactionHash = await wallet.writeContract(simulation.request);
          } else {
            const simulation = await client.simulateContract({ ...params, functionName: "redeem", args: [id, nonce, signature] });
            transactionHash = await wallet.writeContract(simulation.request);
          }
          break;
        }
        default:
          throw new InvalidInput("Nieznany typ operacji.");
      }

      const receipt = await client.waitForTransactionReceipt({ hash: transactionHash, timeout: 15_000 });
      response.status(receipt.status === "success" ? 200 : 422).json({
        result: receipt.status === "success" ? "SUCCESS" : "REJECTED",
        message: receipt.status === "success" ? "Operacja została zapisana w bloku." : "Kontrakt odrzucił transakcję.",
        ticketId, transactionHash,
      } satisfies Outcome);
    } catch (error) {
      fail(response, error, ticketId);
    }
  });
  const invalidJson: ErrorRequestHandler = (_error, _request, response, _next) => {
    response.status(400).json({ result: "REJECTED", message: "Nieprawidłowe dane żądania." } satisfies Outcome);
  };
  app.use(invalidJson);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve, reject) => {
    const listener = app.listen(port, host, (error?: Error) => error ? reject(error) : resolve(listener));
  });
  try {
    await mkdir(new URL("../cache/", import.meta.url), { recursive: true });
    await writeFile(localLocationFile, JSON.stringify({ ...config, rpcUrl, deploymentBlock: String(deployed.blockNumber) } satisfies ChainLocation));
  } catch (error) {
    server.close();
    throw error;
  }
  console.log(`Aplikacja biletów: ${origin}/\nLokalny JSON-RPC: ${rpcUrl}\nKontrakt: ${address}`);
} catch (error) {
  await rpcServer.close();
  throw error;
}
