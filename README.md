# System biletów elektronicznych

Projekt akademicki, w którym Alice, Bob i Charlie mogą otrzymywać, przekazywać i wykorzystywać cyfrowe bilety. Każdy bilet ma unikalny UUID, właściciela i status `ACTIVE` lub `REDEEMED`. Wykorzystany bilet zachowuje właściciela i nie można go ponownie przekazać ani wykorzystać.

Celem jest zaliczenie wymagań R1–R14 i demonstracja testów T1–T14 w ścieżce B na publicznej sieci testowej Ethereum Sepolia. Projekt zakłada budżet 0 zł, testowe ETH z faucetu i darmowe plany Alchemy oraz Infura.

## Architektura

- **Kontrakt Solidity** przechowuje stan biletów, weryfikuje autoryzację operacji i zapisuje zdarzenia. Hardhat i Ignition posłużą do testów oraz wdrożenia.
- **Lokalna aplikacja webowa** pokaże stan i historię biletu oraz wynik każdej operacji. Interfejs powstanie w HTML, CSS i TypeScripcie z Vite. Użytkownicy podpiszą operacje własnymi kluczami lokalnie w przeglądarce, bez rozszerzeń.
- **Serwer Node.js z Express i viem** udostępni stronę oraz obsłuży odczyty i wysyłkę transakcji przez dwa niezależne RPC. Źródłem stanu pozostaje kontrakt na Sepolii.

## Struktura repozytorium

| Katalog | Przeznaczenie |
| --- | --- |
| `contracts/` | Kontrakty Solidity |
| `app/` | Interfejs webowy i serwer |
| `tests/` | Testy automatyczne i integracyjne |
| `docs/` | Instrukcja uruchomienia i scenariusz demonstracji |

## Plan prac

0. Przygotować szkielet repozytorium.
1. Sprawdzić faucet, oba RPC, podpis w przeglądarce i próbne wdrożenie na Sepolii.
2. Zaimplementować kontrakt i przetestować reguły biletów, autoryzację, replay oraz historię.
3. Zbudować aplikację webową i dodać niezależny odczyt stanu.
4. Sprawdzić przełączenie RPC, konkurencyjne transfery i finalność.
5. Przejść T1–T14 na czystym kontrakcie i spisać instrukcję prezentacji.

## Kontrakt biletów i testy lokalne

Uruchom `npm ci`, a następnie `npm test` na Node.js 24. Testy uruchamiają symulowaną sieć Hardhat i nie wymagają pliku `.env`, kluczy RPC ani rozszerzeń przeglądarki.

Identyfikator biletu to 16 bajtów UUID. `getTicket` zwraca właściciela, status i bieżący nonce. Konto wdrażające kontrakt jest wystawcą. Właściciel autoryzuje transfer lub wykorzystanie podpisem EIP-712, który może przekazać do sieci osobne konto. Wystawienie ustawia nonce na 0, a każdy skuteczny transfer i każde wykorzystanie zwiększa go o 1, a parę UUID i numeru operacji można odczytać ze zdarzenia `TicketOperation`.

Instrukcja uruchomienia kontraktu próbnego i weryfikacji podpisu znajduje się w [próbie na Sepolii](docs/proba-sepolia.md).
