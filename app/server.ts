import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import express from "express";
import type { ErrorRequestHandler, Response } from "express";
import { maxUint256 } from "viem";
import type { Hex } from "viem";
import { readTicket, rejectionCode } from "./ticket-chain.ts";
import type { ChainAdapter } from "./chain-adapter.ts";
import { compareSources } from "./compare.ts";
import { InvalidInput, recipientAddress, ticketIdToHex } from "./ticket-data.ts";
import type { ConflictOperation, Outcome, RpcInfo } from "./ticket-data.ts";

const host = "127.0.0.1";
const port = 4180;
const sepoliaMode = process.argv.includes("--sepolia") || process.env.NETWORK === "sepolia";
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

function receiptOutcome(status: "success" | "reverted", transactionHash: Hex): Outcome {
  return status === "success"
    ? { result: "SUCCESS", message: "Operacja została zapisana w bloku.", transactionHash }
    : { result: "REJECTED", message: "Kontrakt odrzucił transakcję.", transactionHash };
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

const [page, css, browserBundle] = await Promise.all([
  readFile(new URL("index.html", import.meta.url)),
  readFile(new URL("style.css", import.meta.url)),
  build({ entryPoints: [fileURLToPath(new URL("client.ts", import.meta.url))], platform: "browser", bundle: true, format: "esm", write: false }),
]);

const chain: ChainAdapter = sepoliaMode
  ? await (await import("./sepolia-chain.ts")).createSepoliaAdapter()
  : await (await import("./local-chain.ts")).createLocalAdapter(host);
const { client, config } = chain;

try {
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
      response.json(await readTicket(client, config.contract, chain.startBlock, request.params.ticketId));
    } catch (error) {
      fail(response, error);
    }
  });
  // Odczyt tego samego biletu osobno z każdego punktu RPC, na tym samym bloku (niezależne źródła).
  app.get("/api/tickets/:ticketId/sources", async (request, response) => {
    try {
      ticketIdToHex(request.params.ticketId);
      const tag = request.query.tag === "finalized" ? "finalized" : "latest";
      response.json(await compareSources(chain.sources(), config.contract, request.params.ticketId, tag));
    } catch (error) {
      fail(response, error);
    }
  });
  // Test konfliktu (T13): dwie konkurencyjne operacje, każda innym kontem i innym RPC, wysłane równolegle.
  app.post("/api/conflict", express.json({ limit: "4kb" }), async (request, response) => {
    try {
      if (request.get("Origin") !== origin) {
        response.status(403).json({ result: "REJECTED", message: "Wyślij operację z lokalnej strony aplikacji." } satisfies Outcome);
        return;
      }
      if (!chain.conflict) throw new InvalidInput("Ten tryb nie obsługuje testu konfliktu. Uruchom npm run start:sepolia z dwoma RPC i kontem relayer2.");
      const list = (request.body as { operations?: unknown } | undefined)?.operations;
      if (!Array.isArray(list) || list.length !== 2) throw new InvalidInput("Podaj dokładnie dwie operacje.");
      const operations = list.map((item): ConflictOperation => {
        const input = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        if (input.operation !== "TRANSFER") throw new InvalidInput("Konflikt dotyczy dwóch transferów.");
        const [nonce, signature] = authorization(input);
        return { ticketId: ticketIdToHex(input.ticketId), recipient: recipientAddress(input.recipient), nonce, signature };
      }) as [ConflictOperation, ConflictOperation];
      const attempts = await chain.conflict(operations);
      response.json({ ticketId: String((list[0] as { ticketId: unknown }).ticketId).toLowerCase(), attempts });
    } catch (error) {
      fail(response, error);
    }
  });
  // Stan puli RPC (same nazwy, bez adresów z kluczami) i wyłącznik pojedynczego punktu.
  app.get("/api/rpc", (_request, response) => {
    response.json((chain.rpc?.status() ?? { endpoints: [] }) satisfies RpcInfo);
  });
  app.post("/api/rpc/toggle", express.json({ limit: "1kb" }), (request, response) => {
    const { name, enabled } = (request.body ?? {}) as { name?: unknown; enabled?: unknown };
    if (request.get("Origin") !== origin || !chain.rpc || typeof name !== "string" || typeof enabled !== "boolean"
      || !chain.rpc.setEnabled(name, enabled)) {
      response.status(422).json({ result: "REJECTED", message: "Nie można zmienić tego punktu RPC." } satisfies Outcome);
      return;
    }
    response.json(chain.rpc.status() satisfies RpcInfo);
  });
  // Status transakcji po jej hashu - frontend odpytuje go, gdy operacja odpowiedziała PENDING.
  app.get("/api/transactions/:hash", async (request, response) => {
    const hash = request.params.hash;
    if (!/^0x[0-9a-f]{64}$/i.test(hash)) {
      response.status(400).json({ result: "REJECTED", message: "Nieprawidłowy hash transakcji." } satisfies Outcome);
      return;
    }
    try {
      const receipt = await client.getTransactionReceipt({ hash: hash as Hex });
      response.json(receiptOutcome(receipt.status, hash as Hex));
    } catch (error) {
      const known = error instanceof Error && error.name === "TransactionReceiptNotFoundError";
      response.json({
        result: "PENDING", transactionHash: hash as Hex,
        message: known ? "Transakcja czeka na zapis w bloku." : "Nie udało się teraz sprawdzić transakcji. Próbuję dalej.",
      } satisfies Outcome);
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
      let transactionHash: Hex;
      switch (input.operation) {
        case "ISSUE": {
          const recipient = recipientAddress(input.recipient);
          ticketId = randomUUID();
          transactionHash = await chain.issue(ticketIdToHex(ticketId), recipient);
          break;
        }
        case "TRANSFER":
        case "REDEEM": {
          const id = ticketIdToHex(input.ticketId);
          ticketId = String(input.ticketId).toLowerCase();
          const [nonce, signature] = authorization(input);
          transactionHash = input.operation === "TRANSFER"
            ? await chain.transfer(id, recipientAddress(input.recipient), nonce, signature)
            : await chain.redeem(id, nonce, signature);
          break;
        }
        default:
          throw new InvalidInput("Nieznany typ operacji.");
      }

      const via = chain.rpc?.lastSendVia();
      // Transakcja jest już wysłana. Jeśli nie widać jej w bloku w rozsądnym czasie, nie wiemy jeszcze,
      // czy się powiodła, więc odpowiadamy PENDING zamiast FAILED i oddajemy hash do dalszego sprawdzania.
      try {
        const receipt = await client.waitForTransactionReceipt({ hash: transactionHash, timeout: chain.waitMs, pollingInterval: 2_000 });
        response.status(receipt.status === "success" ? 200 : 422).json({ ...receiptOutcome(receipt.status, transactionHash), ticketId, via });
      } catch {
        response.status(202).json({
          result: "PENDING", ticketId, transactionHash, via,
          message: "Transakcja została wysłana i czeka na zapis w bloku.",
        } satisfies Outcome);
      }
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
  server.on("close", () => void chain.close());
  console.log(`Aplikacja biletów (${config.network}): ${origin}/`);
} catch (error) {
  await chain.close();
  throw error;
}
