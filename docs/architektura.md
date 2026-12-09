# Architektura i podział odpowiedzialności (ścieżka B, Ethereum Sepolia)

Wymagania projektu każą wskazać, które wymagania realizuje nasz kod, a które zapewnia publiczna sieć. Poniższa tabela jest tą odpowiedzią.

## Co robi kto

| Obszar | Nasz kod | Zapewnia Sepolia (blockchain) |
|---|---|---|
| Stan aktywów | Kontrakt `Tickets.sol`: reguły ISSUE, TRANSFER, REDEEM, statusy, wyjątki. | Trwałe przechowanie stanu kontraktu, wspólny dla wszystkich węzłów sieci. |
| Własność i autoryzacja | Podpis EIP-712 i jego weryfikacja w kontrakcie (`_authorize`, `ECDSA.tryRecover`). Klucz użytkownika tylko w przeglądarce (PBKDF2 + AES-GCM). | Nic. Sieć nie wie, kto jest „Alice”. |
| Ochrona przed powtórzeniem | Nonce przy każdym bilecie w kontrakcie, podpis obejmuje UUID, odbiorcę, nonce, sieć i adres kontraktu. | Kolejność transakcji w blokach. |
| Historia | Zdarzenie `TicketOperation` w kontrakcie, odczyt w porcjach bloków (`ticket-chain.ts`). | Trwałe i niezmienialne logi transakcji. |
| Niezależna weryfikacja | `ticket:read`, `ticket:compare` czytają bezpośrednio z RPC, bez serwera i bez bazy. | Publicznie dostępny, wspólny stan, Etherscan. |
| Replikacja (R11) | Odczyt tego samego stanu z dwóch RPC na tym samym bloku (`compare.ts`). Serwer nie ma własnej bazy stanu. | Tysiące niezależnych węzłów utrzymuje kopię stanu. |
| Awaria punktu RPC (R12) | Pula RPC z przełączaniem (`rpc-pool.ts`), wyłącznik w interfejsie. | Ten sam stan dostępny przez innego dostawcę. |
| Konflikty (R13) | Operacje podpisane na ten sam nonce, wysyłane równolegle dwoma kontami przez dwa RPC. Kontrakt odrzuca drugą (`InvalidNonce`). | Kolejność transakcji w bloku ustala konsensus sieci. Automatycznie, bez udziału człowieka. |
| Zbieżność i finalność (R14) | Odczyt stanu i hasha bloku `finalized` z dwóch źródeł (`ticket:finality`). | Konsensus i finalność Ethereum (po ok. 13 minutach blok jest nieodwracalny). |

Serwer Node.js jest tylko przekaźnikiem transakcji (relayerem). Płaci gas, ale nie decyduje o własności: bez podpisu właściciela kontrakt odrzuci każdą operację, także wysłaną przez administratora.

## Mapowanie wymagań

| Wymaganie | Mechanizm | Jak pokazać |
|---|---|---|
| R1, R2 | `issue`, `getTicket` | T1, T2 w interfejsie |
| R3, R4 | `transfer` + podpis właściciela | T3, T4 |
| R5, R6 | `redeem`, status REDEEMED blokuje dalsze operacje | T5, T6 |
| R7 | EIP-712, klucz w przeglądarce | T7, panel „Klucz i podpis” |
| R8 | nonce | T8, „Ponów ostatnią autoryzację” |
| R9 | zdarzenia `TicketOperation` (typ, UUID, od, do, id operacji = hash:logIndex) | T9, tabela historii |
| R10 | `npm run ticket:read -- UUID --sepolia` przez Infurę | T10 |
| R11 | `ticket:compare`, przycisk „Porównaj źródła” | T11 |
| R12 | pula RPC, wyłącznik | T12 |
| R13 | panel „Konflikt”, nonce w kontrakcie | T13 |
| R14 | „Sprawdź finalizację”, `ticket:finality` | T14 |

## Ograniczenia, o których warto powiedzieć
- Konto `issuer` jedyne wystawia bilety (wymóg kontraktu). Klucze `issuer` i `relayer2` leżą na komputerze demonstracyjnym w `.tickets-sepolia/` i służą tylko do opłat za gas. Nie dają władzy nad cudzymi biletami.
- Wyłącznik RPC w interfejsie symuluje awarię po stronie aplikacji. Awarię można też wywołać błędnym kluczem w `.env` i restartem serwera.
- W T13 przegrana transakcja jest zapisana w bloku jako odrzucona (revert) i zużywa gas, ale nie zmienia stanu biletu.
