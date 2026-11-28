import { parseAbi } from "viem";
import type { Address, Hex } from "viem";

export const probeAbi = parseAbi([
  "function confirmed(address signer) view returns (bool)",
  "function confirm(address signer, bytes signature)",
  "event Confirmed(address indexed signer)",
]);

export type Authorization = { signer: Address; signature: Hex };

export function probeTypedData(chainId: number, contract: Address, signer: Address) {
  return {
    domain: { name: "SepoliaProbe", version: "1", chainId, verifyingContract: contract },
    types: { Stage1Check: [{ name: "signer", type: "address" }] },
    primaryType: "Stage1Check",
    message: { signer },
  } as const;
}
