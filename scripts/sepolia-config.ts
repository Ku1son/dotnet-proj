import { existsSync, readFileSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { fileURLToPath } from "node:url";
import type { Hex } from "viem";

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
