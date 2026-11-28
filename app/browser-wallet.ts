import { bytesToHex, getAddress, hexToBytes, isAddress } from "viem";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

export type EncryptedWallet = { version: 1; address: Address; salt: Hex; iv: Hex; ciphertext: Hex };
const encoder = new TextEncoder();

async function encryptionKey(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600_000 },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
}

export async function encryptWallet(privateKey: Hex, password: string): Promise<EncryptedWallet> {
  if (password.length < 8) throw new Error("Hasło musi mieć co najmniej 8 znaków.");
  const address = privateKeyToAccount(privateKey).address;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await encryptionKey(password, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, Uint8Array.from(hexToBytes(privateKey)));
  return { version: 1, address, salt: bytesToHex(salt), iv: bytesToHex(iv), ciphertext: bytesToHex(new Uint8Array(ciphertext)) };
}

export function parseWallet(text: string): EncryptedWallet {
  try {
    if (text.length > 2048) throw new Error();
    const { version, address, salt, iv, ciphertext } = JSON.parse(text);
    if (version !== 1 || typeof address !== "string" || !isAddress(address)
      || typeof salt !== "string" || !/^0x[0-9a-f]{32}$/i.test(salt)
      || typeof iv !== "string" || !/^0x[0-9a-f]{24}$/i.test(iv)
      || typeof ciphertext !== "string" || !/^0x[0-9a-f]{96}$/i.test(ciphertext)) throw new Error();
    return { version, address: getAddress(address), salt: salt as Hex, iv: iv as Hex, ciphertext: ciphertext as Hex };
  } catch {
    throw new Error("Nieprawidłowy plik zaszyfrowanego klucza.");
  }
}

export async function unlockWallet(wallet: EncryptedWallet, password: string) {
  try {
    const key = await encryptionKey(password, Uint8Array.from(hexToBytes(wallet.salt)));
    const raw = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: Uint8Array.from(hexToBytes(wallet.iv)) }, key, Uint8Array.from(hexToBytes(wallet.ciphertext)),
    );
    const bytes = new Uint8Array(raw);
    try {
      const account = privateKeyToAccount(bytesToHex(bytes));
      if (account.address !== wallet.address) throw new Error();
      return account;
    } finally {
      bytes.fill(0);
    }
  } catch {
    throw new Error("Nieprawidłowe hasło lub uszkodzony plik klucza.");
  }
}
