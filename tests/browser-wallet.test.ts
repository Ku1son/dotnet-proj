import assert from "node:assert/strict";
import { it } from "node:test";
import { recoverTypedDataAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { encryptWallet, parseWallet, unlockWallet } from "../app/browser-wallet.ts";
import { redeemTypedData, ticketDomain } from "../app/ticket-authorization.ts";

it("eksportuje zaszyfrowany klucz i odtwarza ten sam adres oraz podpis po imporcie", async () => {
  const privateKey = generatePrivateKey();
  const password = "przykladowe-haslo-testowe";
  const original = privateKeyToAccount(privateKey);
  const encrypted = await encryptWallet(privateKey, password);
  const file = JSON.stringify(encrypted);
  assert.equal(file.includes(privateKey.slice(2)), false);
  assert.equal(file.includes(password), false);

  const imported = parseWallet(file);
  const unlocked = await unlockWallet(imported, password);
  const message = redeemTypedData(ticketDomain(31337, original.address), "0xa1a1a1a1a1a141a181a1a1a1a1a1a1a1", 0n);
  const signature = await unlocked.signTypedData(message);
  assert.equal(await recoverTypedDataAddress({ ...message, signature }), original.address);
  await assert.rejects(unlockWallet(imported, "nieprawidlowe-haslo"), /Nieprawidłowe hasło/);

  const ciphertext = imported.ciphertext;
  const changed = parseWallet(JSON.stringify({ ...imported, ciphertext: `0x${ciphertext[2] === "0" ? "1" : "0"}${ciphertext.slice(3)}` }));
  await assert.rejects(unlockWallet(changed, password), /uszkodzony plik/);
  assert.throws(() => parseWallet(JSON.stringify({ ...imported, iv: "0x" })), /Nieprawidłowy plik/);
});
