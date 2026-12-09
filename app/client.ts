import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";
import { encryptWallet, parseWallet, unlockWallet } from "./browser-wallet.ts";
import type { EncryptedWallet } from "./browser-wallet.ts";
import { redeemTypedData, ticketDomain, transferTypedData } from "./ticket-authorization.ts";
import { profiles, recipientAddress, ticketIdToHex } from "./ticket-data.ts";
import type { OperationRequest, Outcome, Profile, TicketConfig, TicketState } from "./ticket-data.ts";

const element = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const profile = element<HTMLSelectElement>("profile");
const password = element<HTMLInputElement>("wallet-password");
const mainButton = element<HTMLButtonElement>("wallet-main");
const lockButton = element<HTMLButtonElement>("wallet-lock");
const exportButton = element<HTMLButtonElement>("wallet-export");
const importButton = element<HTMLButtonElement>("wallet-import");
const fileInput = element<HTMLInputElement>("wallet-file");
const issueRecipient = element<HTMLSelectElement>("issue-recipient");
const transferRecipient = element<HTMLSelectElement>("transfer-recipient");
const ticketInput = element<HTMLInputElement>("ticket-id");
const replayButton = element<HTMLButtonElement>("replay");
const accountMessage = element("account-message");
const stored = new Map<Profile, EncryptedWallet>();
let activeAccount: ReturnType<typeof privateKeyToAccount> | undefined;
let currentTicket: TicketState | undefined;
let lastAuthorization: Extract<OperationRequest, { operation: "TRANSFER" | "REDEEM" }> | undefined;
let config: TicketConfig;
let busy = false;

const activeProfile = () => profile.value as Profile;
const storageKey = (name: Profile) => `bilety.wallet.v1.${name}`;

function saveWallet(name: Profile, wallet: EncryptedWallet) {
  localStorage.setItem(storageKey(name), JSON.stringify(wallet));
  stored.set(name, wallet);
}

function refreshAccounts() {
  const wallet = stored.get(activeProfile());
  element("account-state").textContent = activeAccount ? "Klucz odblokowany" : wallet ? "Klucz zablokowany" : "Brak klucza";
  const address = element("account-address");
  address.hidden = !wallet;
  address.textContent = wallet?.address ?? "";
  mainButton.hidden = Boolean(activeAccount);
  password.hidden = Boolean(activeAccount);
  element("wallet-password-label").hidden = Boolean(activeAccount);
  mainButton.textContent = wallet ? "Odblokuj klucz" : "Utwórz klucz";
  lockButton.hidden = !activeAccount;
  exportButton.disabled = !wallet;
}

function refreshRecipients() {
  for (const select of [issueRecipient, transferRecipient]) {
    const previous = select.value;
    select.replaceChildren(new Option("Wybierz profil", ""));
    for (const [name, wallet] of stored) select.add(new Option(name, wallet.address));
    select.value = [...select.options].some((option) => option.value === previous) ? previous : "";
  }
}

async function changeWallet(action: () => Promise<void>) {
  try {
    profile.disabled = mainButton.disabled = importButton.disabled = true;
    accountMessage.textContent = "Przetwarzam klucz…";
    await action();
    password.value = "";
    accountMessage.textContent = "";
    refreshAccounts();
    refreshRecipients();
    if (currentTicket) displayTicket(currentTicket);
  } catch (error) {
    accountMessage.textContent = error instanceof Error ? error.message : "Operacja na kluczu nie powiodła się.";
  } finally {
    profile.disabled = mainButton.disabled = importButton.disabled = false;
  }
}

profile.addEventListener("change", () => {
  activeAccount = undefined;
  password.value = "";
  accountMessage.textContent = "";
  refreshAccounts();
});
mainButton.addEventListener("click", () => void changeWallet(async () => {
  const name = activeProfile();
  const existing = stored.get(name);
  if (existing) {
    activeAccount = await unlockWallet(existing, password.value);
    return;
  }
  const privateKey = generatePrivateKey();
  const wallet = await encryptWallet(privateKey, password.value);
  saveWallet(name, wallet);
  activeAccount = privateKeyToAccount(privateKey);
}));
lockButton.addEventListener("click", () => {
  activeAccount = undefined;
  refreshAccounts();
});
exportButton.addEventListener("click", () => {
  const wallet = stored.get(activeProfile());
  if (!wallet) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(wallet, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `bilety-${activeProfile().toLowerCase()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  accountMessage.textContent = "Pobrano zaszyfrowany klucz.";
});
importButton.addEventListener("click", () => {
  if (activeAccount) {
    accountMessage.textContent = "Zablokuj bieżący klucz przed importem.";
    return;
  }
  if (!password.value) {
    accountMessage.textContent = "Wpisz hasło do importowanego klucza.";
    password.focus();
    return;
  }
  fileInput.click();
});
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  fileInput.value = "";
  if (!file) return;
  void changeWallet(async () => {
    if (file.size > 2048) throw new Error("Nieprawidłowy plik zaszyfrowanego klucza.");
    const name = activeProfile();
    const wallet = parseWallet(await file.text());
    const duplicate = [...stored.entries()].some(([other, key]) => other !== name && key.address === wallet.address);
    if (duplicate) throw new Error("Ten klucz należy już do innego profilu.");
    const existing = stored.get(name);
    if (existing && existing.address !== wallet.address) throw new Error("Ten profil ma już własny klucz.");
    const account = await unlockWallet(wallet, password.value);
    saveWallet(name, wallet);
    activeAccount = account;
  });
});

function accountLabel(address: Address) {
  const match = [...stored].find(([, wallet]) => wallet.address === address);
  return match ? `${match[0]} · ${address}` : address;
}

function displayTicket(ticket?: TicketState) {
  currentTicket = ticket;
  element("ticket").hidden = element("history").hidden = !ticket;
  if (!ticket) return;

  ticketInput.value = ticket.ticketId;
  element("current-id").textContent = ticket.ticketId;
  element("ticket-owner").textContent = accountLabel(ticket.owner);
  element("ticket-nonce").textContent = ticket.nonce;
  const status = element("ticket-status");
  status.dataset.status = status.textContent = ticket.status;
  const history = element<HTMLTableSectionElement>("history-body");
  history.replaceChildren(...ticket.history.map((event) => {
    const row = document.createElement("tr");
    for (const text of [event.operation, accountLabel(event.from), event.to ? accountLabel(event.to) : "—", event.id]) {
      row.insertCell().textContent = text;
    }
    return row;
  }));
}

function showOutcome(outcome: Outcome) {
  const panel = element("outcome");
  panel.hidden = false;
  panel.dataset.result = outcome.result;
  element("outcome-result").textContent = outcome.result;
  element("outcome-message").textContent = outcome.message;
  const hash = element("outcome-hash");
  hash.hidden = !outcome.transactionHash;
  hash.replaceChildren();
  if (outcome.transactionHash) {
    if (config?.explorer) {
      const link = document.createElement("a");
      link.href = `${config.explorer}/tx/${outcome.transactionHash}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = outcome.transactionHash;
      hash.append(link);
    } else {
      hash.textContent = outcome.transactionHash;
    }
  }
}

async function run(action: () => Promise<void>) {
  if (busy) return;
  busy = true;
  try {
    await action();
  } catch (error) {
    showOutcome({ result: "FAILED", message: error instanceof Error ? error.message : "Nie udało się wykonać operacji." });
  } finally {
    busy = false;
  }
}

async function lookup(ticketId: string, report: boolean) {
  ticketId = ticketId.trim();
  try { ticketIdToHex(ticketId); } catch (error) {
    displayTicket();
    showOutcome({ result: "REJECTED", message: (error as Error).message });
    return;
  }
  const response = await fetch(`/api/tickets/${encodeURIComponent(ticketId)}`);
  if (!response.ok) {
    displayTicket();
    if (report) showOutcome(await response.json() as Outcome);
    return;
  }
  displayTicket(await response.json() as TicketState);
  if (report) showOutcome({ result: "SUCCESS", message: "Odczytano stan biletu z blockchaina." });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Odpytuje serwer o transakcję, która nie zmieściła się jeszcze w bloku (Sepolia: kilkanaście sekund na blok). */
async function waitForTransaction(hash: string): Promise<Outcome> {
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await sleep(4_000);
    try {
      const response = await fetch(`/api/transactions/${hash}`);
      const outcome: Outcome = await response.json();
      if (outcome.result !== "PENDING") return outcome;
      showOutcome(outcome);
    } catch {
      showOutcome({ result: "PENDING", message: "Brak odpowiedzi serwera. Próbuję dalej.", transactionHash: hash as Outcome["transactionHash"] });
    }
  }
  return { result: "FAILED", message: "Transakcja nie została potwierdzona w 10 minut. Sprawdź jej hash w eksploratorze.", transactionHash: hash as Outcome["transactionHash"] };
}

async function submit(operation: OperationRequest) {
  showOutcome({ result: "PENDING", message: "Wysyłam operację i czekam na zapis w bloku…" });
  const response = await fetch("/api/operations", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(operation),
  });
  let outcome: Outcome = await response.json();
  showOutcome(outcome);
  const id = outcome.ticketId ?? ("ticketId" in operation ? operation.ticketId : undefined);
  if (outcome.result === "PENDING" && outcome.transactionHash) {
    outcome = { ...await waitForTransaction(outcome.transactionHash), ticketId: id };
    showOutcome(outcome);
  }
  if (id) await lookup(id, false);
}

async function signOperation(operation: "TRANSFER" | "REDEEM", unsigned = false) {
  const ticket = currentTicket;
  const account = activeAccount;
  if (!ticket) return;
  if (!config || (!unsigned && !account)) {
    showOutcome({ result: "REJECTED", message: config ? "Odblokuj klucz wybranego profilu." : "Uruchom lokalny serwer aplikacji." });
    return;
  }

  const domain = ticketDomain(config.chainId, config.contract);
  const id = ticketIdToHex(ticket.ticketId);
  const nonce = BigInt(ticket.nonce);
  const base = { ticketId: ticket.ticketId, nonce: ticket.nonce };
  let input: NonNullable<typeof lastAuthorization>;
  if (operation === "TRANSFER") {
    if (!transferRecipient.value) {
      showOutcome({ result: "REJECTED", message: "Wybierz nowego właściciela biletu." });
      return;
    }
    const recipient = recipientAddress(transferRecipient.value);
    const signature = unsigned ? "0x" : await account!.signTypedData(transferTypedData(domain, id, recipient, nonce));
    input = { operation, ...base, recipient, signature };
  } else {
    const signature = await account!.signTypedData(redeemTypedData(domain, id, nonce));
    input = { operation, ...base, signature };
  }
  if (!unsigned) {
    lastAuthorization = input;
    replayButton.disabled = false;
  }
  await submit(input);
}

element("issue-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void run(() => submit({ operation: "ISSUE", recipient: recipientAddress(issueRecipient.value) }));
});
element("lookup-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void run(() => lookup(ticketInput.value, true));
});
element("transfer-form").addEventListener("submit", (event) => {
  event.preventDefault();
  void run(() => signOperation("TRANSFER"));
});
element("redeem").addEventListener("click", () => void run(() => signOperation("REDEEM")));
element("unsigned").addEventListener("click", () => void run(() => signOperation("TRANSFER", true)));
replayButton.addEventListener("click", () => { if (lastAuthorization) void run(() => submit(lastAuthorization!)); });

for (const name of profiles) {
  try {
    const value = localStorage.getItem(storageKey(name));
    if (value) stored.set(name, parseWallet(value));
  } catch {
    accountMessage.textContent = `Nie udało się odczytać zapisanego klucza profilu ${name}.`;
  }
}
refreshAccounts();
refreshRecipients();
void run(async () => {
  const response = await fetch("/api/config");
  if (!response.ok) throw new Error("Aplikacja nie uzyskała konfiguracji blockchaina.");
  config = await response.json() as TicketConfig;
  element("network").textContent = config.network;
});
