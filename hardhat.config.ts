import { createRequire } from "node:module";
import toolboxViem from "@nomicfoundation/hardhat-toolbox-viem";
import { defineConfig } from "hardhat/config";
import { sepolia } from "viem/chains";
import { readProbeDeployerKey, sepoliaRpcUrls } from "./scripts/sepolia-config.ts";

const require = createRequire(import.meta.url);
const deployerKey = readProbeDeployerKey();

export default defineConfig({
  plugins: [toolboxViem],
  paths: { tests: { nodejs: "./tests" } },
  solidity: {
    version: "0.8.39",
    path: require.resolve("solc/soljson.js"),
    settings: { evmVersion: "prague", optimizer: { enabled: true, runs: 200 } },
  },
  networks: {
    sepolia: {
      type: "http",
      chainType: "l1",
      chainId: sepolia.id,
      url: sepoliaRpcUrls().Alchemy,
      accounts: deployerKey ? [deployerKey] : [],
    },
  },
});
