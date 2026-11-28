import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("SepoliaProbeModule", (module) => {
  const probe = module.contract("SepoliaProbe");
  return { probe };
});
