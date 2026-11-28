import { getAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { probeTypedData } from "./probe-data.ts";

const button = document.querySelector<HTMLButtonElement>("#sign")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const contract = getAddress(document.querySelector<HTMLElement>("#contract")!.textContent.trim());

button.addEventListener("click", async () => {
  button.disabled = true;
  status.textContent = "Podpisuję lokalnie…";

  try {
    const account = privateKeyToAccount(generatePrivateKey());
    const signer = account.address;
    const signature = await account.signTypedData(probeTypedData(sepolia.id, contract, signer));
    const result = await fetch("/authorization", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signer, signature }),
    });
    if (!result.ok) throw new Error(await result.text());

    status.textContent = `Podpis zweryfikowany i zapisany. Konto ${signer}`;
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Próba podpisu nie powiodła się.";
    button.disabled = false;
  }
});
