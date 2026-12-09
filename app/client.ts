import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { Address } from "viem";
import { encryptWallet, parseWallet, unlockWallet } from "./browser-wallet.ts";
import type { EncryptedWallet } from "./browser-wallet.ts";
import { redeemTypedData, ticketDomain, transferTypedData } from "./ticket-authorization.ts";
import { profiles, recipientAddress, ticketIdToHex } from "./ticket-data.ts";
import type { ConflictAttempt, OperationRequest, Outcome, Profile, RpcInfo, SourceComparison, TicketConfig, TicketState } from "./ticket-data.ts";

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
let lastRecord: string | undefined;
type SavedTicket = { label: string; ticketId: string };
let savedTickets: SavedTicket[] = [];
const authKey = "bilety.lastAuth.v1";
const jsonText = (value: unknown) => JSON.stringify(value, (_key, item) => typeof item === "bigint" ? item.toString() : item, 2);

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
  for (const select of [issueRecipient, transferRecipient, element<HTMLSelectElement>("conflict-a"), element<HTMLSelectElement>("conflict-b")]) {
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
    for (const text of [event.operation, event.ticketId, accountLabel(event.from), event.to ? accountLabel(event.to) : "—", event.id]) {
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
  element("outcome-message").textContent = outcome.via ? `${outcome.message} Wysłano przez: ${outcome.via}.` : outcome.message;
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
  if (operation.operation === "ISSUE" && outcome.result === "SUCCESS" && id) addSavedTicket(id);
  void refreshRpc();
}

function showAuthorization(record: unknown, input: NonNullable<typeof lastAuthorization>) {
  lastAuthorization = input;
  lastRecord = jsonText(record);
  element("auth-json").textContent = lastRecord;
  replayButton.disabled = false;
  element<HTMLButtonElement>("auth-download").disabled = false;
  try { sessionStorage.setItem(authKey, JSON.stringify({ input, record: lastRecord })); } catch { /* pamięć sesji niedostępna */ }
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
  let typedData: ReturnType<typeof transferTypedData> | ReturnType<typeof redeemTypedData> | undefined;
  if (operation === "TRANSFER") {
    if (!transferRecipient.value) {
      showOutcome({ result: "REJECTED", message: "Wybierz nowego właściciela biletu." });
      return;
    }
    const recipient = recipientAddress(transferRecipient.value);
    if (!unsigned) typedData = transferTypedData(domain, id, recipient, nonce);
    const signature = typedData ? await account!.signTypedData(transferTypedData(domain, id, recipient, nonce)) : "0x";
    input = { operation, ...base, recipient, signature };
  } else {
    typedData = redeemTypedData(domain, id, nonce);
    const signature = await account!.signTypedData(redeemTypedData(domain, id, nonce));
    input = { operation, ...base, signature };
  }
  if (typedData && account) showAuthorization({ signer: account.address, request: input, typedData }, input);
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
element("auth-download").addEventListener("click", () => {
  if (!lastRecord) return;
  const url = URL.createObjectURL(new Blob([lastRecord], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "autoryzacja.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// ---- Lista wystawionych biletów (A1, A2, ...) - tylko podręczny widok w przeglądarce, stan jest w blockchainie ----
const savedKey = () => `bilety.tickets.v1.${config.contract}`;

function persistSaved() {
  try { localStorage.setItem(savedKey(), JSON.stringify(savedTickets)); } catch { /* brak pamięci lokalnej */ }
}

function loadSaved() {
  try {
    const value = JSON.parse(localStorage.getItem(savedKey()) ?? "[]");
    savedTickets = Array.isArray(value)
      ? value.filter((item): item is SavedTicket => typeof item?.label === "string" && typeof item?.ticketId === "string")
      : [];
  } catch {
    savedTickets = [];
  }
  renderSaved();
}

function addSavedTicket(ticketId: string) {
  if (savedTickets.some((item) => item.ticketId === ticketId)) return;
  const input = element<HTMLInputElement>("issue-label");
  let label = input.value.trim();
  if (!label) {
    let number = savedTickets.length + 1;
    while (savedTickets.some((item) => item.label === `A${number}`)) number++;
    label = `A${number}`;
  }
  input.value = "";
  savedTickets.push({ label, ticketId });
  persistSaved();
  renderSaved();
}

function renderSaved() {
  element("saved").hidden = savedTickets.length === 0;
  element<HTMLTableSectionElement>("saved-body").replaceChildren(...savedTickets.map(({ label, ticketId }) => {
    const row = document.createElement("tr");
    row.insertCell().textContent = label;
    const code = document.createElement("code");
    code.textContent = ticketId;
    row.insertCell().append(code);
    const actions = document.createElement("div");
    actions.className = "saved-actions";
    for (const [text, handler] of [
      ["Otwórz", () => { ticketInput.value = ticketId; void run(() => lookup(ticketId, true)); }],
      ["Kopiuj UUID", () => { void navigator.clipboard?.writeText(ticketId).then(
        () => showOutcome({ result: "SUCCESS", message: `Skopiowano UUID biletu ${label}.` }),
        () => showOutcome({ result: "FAILED", message: "Przeglądarka nie pozwoliła skopiować. Zaznacz UUID ręcznie." })); }],
    ] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "text-button";
      button.textContent = text;
      button.addEventListener("click", handler);
      actions.append(button);
    }
    row.insertCell().append(actions);
    return row;
  }));
}
element("saved-clear").addEventListener("click", () => { savedTickets = []; persistSaved(); renderSaved(); });

// ---- Punkty RPC ----
async function refreshRpc() {
  try {
    const response = await fetch("/api/rpc");
    if (!response.ok) return;
    const info = await response.json() as RpcInfo;
    element("rpc-panel").hidden = info.endpoints.length === 0;
    element("rpc-list").replaceChildren(...info.endpoints.map((endpoint) => {
      const item = document.createElement("li");
      const label = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = endpoint.name;
      const state = document.createElement("span");
      state.className = "state";
      state.dataset.enabled = String(endpoint.enabled);
      state.textContent = endpoint.enabled ? " aktywny" : " wyłączony";
      label.append(name, state);
      if (endpoint.lastError) {
        const note = document.createElement("small");
        note.textContent = `Ostatni błąd: ${endpoint.lastError}`;
        label.append(note);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = endpoint.enabled ? "Wyłącz" : "Włącz";
      button.addEventListener("click", () => void toggleRpc(endpoint.name, !endpoint.enabled));
      item.append(label, button);
      return item;
    }));
  } catch { /* panel zostaje bez zmian */ }
}

async function toggleRpc(name: string, enabled: boolean) {
  const response = await fetch("/api/rpc/toggle", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, enabled }),
  });
  if (!response.ok) showOutcome(await response.json() as Outcome);
  await refreshRpc();
}

// ---- Porównanie źródeł ----
element("compare").addEventListener("click", () => void run(async () => {
  const ticket = currentTicket;
  if (!ticket) return;
  const panel = element("sources");
  panel.hidden = false;
  panel.dataset.agree = "";
  panel.textContent = "Odczytuję stan z każdego punktu RPC osobno…";
  const response = await fetch(`/api/tickets/${ticket.ticketId}/sources`);
  if (!response.ok) { panel.textContent = (await response.json() as Outcome).message; return; }
  const result = await response.json() as SourceComparison;
  panel.dataset.agree = String(result.agree);
  const summary = document.createElement("p");
  summary.textContent = result.message;
  const list = document.createElement("ul");
  for (const reading of result.readings) {
    const item = document.createElement("li");
    item.textContent = reading.ok
      ? `${reading.source}: ${accountLabel(reading.owner!)} · ${reading.status} · nonce ${reading.nonce} · blok ${reading.blockHash?.slice(0, 14)}…`
      : `${reading.source}: błąd (${reading.error})`;
    list.append(item);
  }
  panel.replaceChildren(summary, list);
}));

// ---- Finalizacja (T14) ----
let finalityTimer: number | undefined;
const finalityButton = element<HTMLButtonElement>("finality");

function stopFinality() {
  if (finalityTimer !== undefined) clearTimeout(finalityTimer);
  finalityTimer = undefined;
  finalityButton.textContent = "Sprawdź finalizację";
}

function renderComparison(result: SourceComparison, note = "") {
  const panel = element("sources");
  panel.hidden = false;
  panel.dataset.agree = String(result.agree && result.settled !== false);
  const summary = document.createElement("p");
  summary.textContent = result.message + note;
  const list = document.createElement("ul");
  for (const reading of result.readings) {
    const item = document.createElement("li");
    item.textContent = reading.ok
      ? `${reading.source}: ${accountLabel(reading.owner!)} · ${reading.status} · nonce ${reading.nonce} · blok ${result.block} · hash ${reading.blockHash}`
      : `${reading.source}: błąd (${reading.error})`;
    list.append(item);
  }
  panel.replaceChildren(summary, list);
}

async function checkFinality(ticketId: string) {
  const response = await fetch(`/api/tickets/${ticketId}/sources?tag=finalized`);
  if (!response.ok) { stopFinality(); element("sources").hidden = false; element("sources").textContent = (await response.json() as Outcome).message; return; }
  const result = await response.json() as SourceComparison;
  const waiting = result.agree && result.settled === false;
  renderComparison(result, waiting ? " Sprawdzam ponownie co 20 s…" : "");
  if (waiting && finalityTimer !== undefined) {
    finalityTimer = window.setTimeout(() => void checkFinality(ticketId), 20_000);
  } else {
    stopFinality();
  }
}

finalityButton.addEventListener("click", () => {
  if (finalityTimer !== undefined) { stopFinality(); return; }
  const ticket = currentTicket;
  if (!ticket) return;
  element("sources").hidden = false;
  element("sources").textContent = "Odczytuję stan na bloku finalized z każdego punktu RPC…";
  finalityTimer = window.setTimeout(() => undefined, 0);
  finalityButton.textContent = "Zatrzymaj sprawdzanie";
  void checkFinality(ticket.ticketId);
});

// ---- Konflikt (T13) ----
type ConflictInput = Extract<OperationRequest, { operation: "TRANSFER" }>;
let conflictInputs: ConflictInput[] = [];
const conflictSend = element<HTMLButtonElement>("conflict-send");

element("conflict-prepare").addEventListener("click", () => void run(async () => {
  const ticket = currentTicket;
  const account = activeAccount;
  const [a, b] = [element<HTMLSelectElement>("conflict-a").value, element<HTMLSelectElement>("conflict-b").value];
  if (!ticket || !config) return;
  if (!account) { showOutcome({ result: "REJECTED", message: "Odblokuj klucz właściciela biletu." }); return; }
  if (!a || !b || a === b) { showOutcome({ result: "REJECTED", message: "Wybierz dwóch różnych nowych właścicieli." }); return; }
  const domain = ticketDomain(config.chainId, config.contract);
  const id = ticketIdToHex(ticket.ticketId);
  conflictInputs = [];
  for (const recipient of [recipientAddress(a), recipientAddress(b)]) {
    const signature = await account.signTypedData(transferTypedData(domain, id, recipient, BigInt(ticket.nonce)));
    conflictInputs.push({ operation: "TRANSFER", ticketId: ticket.ticketId, recipient, nonce: ticket.nonce, signature });
  }
  const pre = element("conflict-json");
  pre.hidden = false;
  pre.textContent = jsonText({ signer: account.address, operacja1: conflictInputs[0], operacja2: conflictInputs[1] });
  conflictSend.disabled = false;
  showOutcome({ result: "SUCCESS", message: "Obie autoryzacje są gotowe i żadna nie została jeszcze wysłana." });
}));

const attemptText = (attempt: ConflictAttempt) => {
  const who = accountLabel(attempt.recipient);
  const verdict = attempt.status === "success" ? "SUCCESS: ta operacja weszła do stanu"
    : attempt.status === "reverted" ? "REJECTED: kontrakt ją odrzucił (nonce już użyty)"
    : attempt.status === "pending" ? "PENDING: czeka na blok"
    : `FAILED: nie wysłano (${attempt.error ?? "błąd"})`;
  return `Operacja ${attempt.slot} → ${who}, przez ${attempt.via}${attempt.blockNumber ? `, blok ${attempt.blockNumber}` : ""}: ${verdict}`;
};

conflictSend.addEventListener("click", () => void run(async () => {
  if (conflictInputs.length !== 2) return;
  const panel = element("conflict-result");
  panel.hidden = false;
  panel.dataset.agree = "";
  panel.textContent = "Wysyłam obie operacje jednocześnie i czekam na bloki…";
  const response = await fetch("/api/conflict", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operations: conflictInputs }),
  });
  if (!response.ok) { panel.textContent = (await response.json() as Outcome).message; return; }
  const { ticketId, attempts } = await response.json() as { ticketId: string; attempts: ConflictAttempt[] };
  const render = () => {
    const winners = attempts.filter((attempt) => attempt.status === "success").length;
    const summary = document.createElement("p");
    summary.textContent = attempts.some((attempt) => attempt.status === "pending")
      ? "Czekam na potwierdzenie obu transakcji…"
      : winners === 1 ? "Dokładnie jedna operacja weszła do stanu, druga została odrzucona przez kontrakt." : `Wynik wymaga uwagi: skutecznych operacji: ${winners}.`;
    const list = document.createElement("ul");
    for (const attempt of attempts) {
      const item = document.createElement("li");
      item.textContent = attemptText(attempt);
      if (attempt.transactionHash) {
        item.append(" ");
        const link = document.createElement(config.explorer ? "a" : "code");
        link.textContent = attempt.transactionHash;
        if (link instanceof HTMLAnchorElement) { link.href = `${config.explorer}/tx/${attempt.transactionHash}`; link.target = "_blank"; link.rel = "noopener noreferrer"; }
        item.append(link);
      }
      list.append(item);
    }
    panel.dataset.agree = String(winners === 1 && !attempts.some((attempt) => attempt.status === "pending"));
    panel.replaceChildren(summary, list);
  };
  render();
  for (const attempt of attempts) {
    if (attempt.status !== "pending" || !attempt.transactionHash) continue;
    const outcome = await waitForTransaction(attempt.transactionHash);
    attempt.status = outcome.result === "SUCCESS" ? "success" : "reverted";
    render();
  }
  conflictSend.disabled = true;
  conflictInputs = [];
  await lookup(ticketId, false);
}));

// ---- Gdzie leży klucz ----
element("show-key").addEventListener("click", () => {
  const pre = element("key-storage");
  const name = activeProfile();
  const raw = localStorage.getItem(storageKey(name));
  pre.hidden = false;
  pre.textContent = raw
    ? `localStorage["${storageKey(name)}"]:\n${jsonText(JSON.parse(raw))}\n\nTo tylko zaszyfrowany klucz (ciphertext). Jawny klucz prywatny istnieje wyłącznie w pamięci tej karty po odblokowaniu.`
    : `Profil ${name} nie ma jeszcze klucza w tej przeglądarce.`;
});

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
  element("conflict-tools").hidden = !config.conflicts;
  const link = element("contract-link");
  if (config.explorer) {
    const anchor = document.createElement("a");
    anchor.href = `${config.explorer}/address/${config.contract}`;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.textContent = config.contract;
    link.replaceChildren(anchor);
  } else {
    link.textContent = config.contract;
  }
  loadSaved();
  await refreshRpc();
  setInterval(() => void refreshRpc(), 15_000);
});
try {
  const remembered = JSON.parse(sessionStorage.getItem(authKey) ?? "null");
  if (remembered?.input && typeof remembered.record === "string") {
    lastAuthorization = remembered.input;
    lastRecord = remembered.record;
    element("auth-json").textContent = remembered.record;
    replayButton.disabled = false;
    element<HTMLButtonElement>("auth-download").disabled = false;
  }
} catch { /* brak zapamiętanej autoryzacji */ }
