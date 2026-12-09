import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import { getAddress, isAddress } from "viem";
import { generatePrivateKey } from "viem/accounts";
import type { Address, Hex } from "viem";

const envFile = new URL("../.env", import.meta.url);
if (existsSync(envFile)) loadEnvFile(fileURLToPath(envFile));

export const probeDir = new URL("../.sepolia-probe/", import.meta.url);
export const probeKeyFile = new URL("deployer.key", probeDir);

export function sepoliaRpcUrls() {
  return {
    Alchemy: `https://eth-sepolia.g.alchemy.com/v2/${encodeURIComponent(process.env.ALCHEMY_API_KEY?.trim() ?? "")}`,
    Infura: `https://sepolia.infura.io/v3/${encodeURIComponent(process.env.INFURA_API_KEY?.trim() ?? "")}`,
  };
}

export function readProbeDeployerKey(): Hex | undefined {
  if (!existsSync(probeKeyFile)) return undefined;

  const key = readFileSync(probeKeyFile, "utf8").trim();
  if (!/^0x[0-9a-f]{64}$/i.test(key)) {
    throw new Error("Nieprawidłowy format lokalnego klucza konta wdrożeniowego.");
  }
  return key as Hex;
}

// ---- Etap 2: kontrakt Tickets na Sepolii ----

export const ticketsDir = new URL("../.tickets-sepolia/", import.meta.url);
export const ticketsDeploymentFile = new URL("deployment.json", ticketsDir);
export const sepoliaChainId = 11155111;
export const accountNames = ["issuer", "relayer2"] as const;
export type AccountName = typeof accountNames[number];

const accountKeyFile = (name: AccountName) => new URL(`${name}.key`, ticketsDir);

export function readAccountKey(name: AccountName): Hex | undefined {
  const file = accountKeyFile(name);
  if (!existsSync(file)) return undefined;
  const key = readFileSync(file, "utf8").trim();
  if (!/^0x[0-9a-f]{64}$/i.test(key)) throw new Error(`Nieprawidłowy format klucza ${name}.key.`);
  return key as Hex;
}

/** Tworzy klucz konta wysyłającego transakcje, jeśli jeszcze nie istnieje. Klucze nigdy nie trafiają do Git. */
export function ensureAccountKey(name: AccountName): Hex {
  if (!existsSync(accountKeyFile(name))) {
    mkdirSync(ticketsDir, { recursive: true });
    writeFileSync(accountKeyFile(name), `${generatePrivateKey()}\n`, { flag: "wx", mode: 0o600 });
  }
  return readAccountKey(name)!;
}

export type RpcEndpoint = { name: string; url: string };

/**
 * Lista punktów RPC. Domyślnie Alchemy (nr 1) i Infura (nr 2) dla Sepolii.
 * TICKETS_RPC_URLS (adresy po przecinku) zastępuje listę - do prób na innym węźle.
 */
export function ticketRpcs(): RpcEndpoint[] {
  const custom = process.env.TICKETS_RPC_URLS?.split(",").map((url) => url.trim()).filter(Boolean);
  if (custom?.length) return custom.map((url, index) => ({ name: `RPC ${index + 1}`, url }));
  if (!process.env.ALCHEMY_API_KEY?.trim() || !process.env.INFURA_API_KEY?.trim()) {
    throw new Error("Uzupełnij ALCHEMY_API_KEY i INFURA_API_KEY w lokalnym pliku .env.");
  }
  const urls = sepoliaRpcUrls();
  return [{ name: "Alchemy", url: urls.Alchemy }, { name: "Infura", url: urls.Infura }];
}

export const usesCustomRpcs = () => Boolean(process.env.TICKETS_RPC_URLS?.trim());

export type TicketsDeployment = { contract: Address; chainId: number; deploymentBlock: string; deployer?: Address };

/** Adres i blok wdrożenia: z TICKETS_CONTRACT/TICKETS_DEPLOYMENT_BLOCK albo z .tickets-sepolia/deployment.json. */
export function readDeployment(): TicketsDeployment | undefined {
  const contract = process.env.TICKETS_CONTRACT?.trim();
  if (contract) {
    if (!isAddress(contract)) throw new Error("TICKETS_CONTRACT nie jest poprawnym adresem.");
    const block = process.env.TICKETS_DEPLOYMENT_BLOCK?.trim() ?? "0";
    if (!/^[0-9]+$/.test(block)) throw new Error("TICKETS_DEPLOYMENT_BLOCK musi być liczbą.");
    return { contract: getAddress(contract), chainId: Number(process.env.TICKETS_CHAIN_ID ?? sepoliaChainId), deploymentBlock: block };
  }
  if (!existsSync(ticketsDeploymentFile)) return undefined;
  const data = JSON.parse(readFileSync(ticketsDeploymentFile, "utf8"));
  if (typeof data.contract !== "string" || !isAddress(data.contract) || !/^[0-9]+$/.test(String(data.deploymentBlock))) {
    throw new Error("Plik .tickets-sepolia/deployment.json jest uszkodzony. Uruchom npm run sepolia:deploy.");
  }
  return { ...data, contract: getAddress(data.contract), deploymentBlock: String(data.deploymentBlock) };
}
