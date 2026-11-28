import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("TicketsModule", (module) => {
  const tickets = module.contract("Tickets");
  return { tickets };
});
