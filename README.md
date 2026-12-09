# System biletów elektronicznych

Projekt akademicki, w którym Alice, Bob i Charlie mogą otrzymywać, przekazywać i wykorzystywać cyfrowe bilety. Każdy bilet ma unikalny UUID, właściciela i status `ACTIVE` lub `REDEEMED`. Wykorzystany bilet zachowuje właściciela i nie można go ponownie przekazać ani wykorzystać.

Celem jest zaliczenie wymagań R1–R14 i demonstracja testów T1–T14 w ścieżce B na publicznej sieci testowej Ethereum Sepolia. Projekt zakłada budżet 0 zł, testowe ETH z faucetu i darmowe plany Alchemy oraz Infura.

## Architektura

- **Kontrakt Solidity** przechowuje stan biletów, weryfikuje autoryzację operacji i zapisuje zdarzenia. Hardhat i Ignition posłużą do testów oraz wdrożenia.
- **Lokalna aplikacja webowa** pokazuje stan i historię biletu oraz wynik operacji. Interfejs w HTML, CSS i TypeScripcie jest pakowany przez esbuild. Użytkownicy podpisują operacje własnymi kluczami lokalnie w przeglądarce, bez rozszerzeń.
- **Serwer Node.js z Express i viem** udostępnia stronę oraz obsługuje odczyty i transakcje na lokalnej sieci Hardhat. Próby na publicznej Sepolii użyją dwóch niezależnych RPC.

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

## Lokalna aplikacja

Na Node.js 24 uruchom `npm ci`, a następnie `npm start`. Otwórz <http://127.0.0.1:4180/>. Serwer uruchamia czystą sieć Hardhat i wdraża na niej kontrakt. Bilety istnieją do zatrzymania procesu. Lokalna aplikacja działa bez kluczy RPC i rozszerzeń.

Wybierz kolejno profile Alice, Bob i Charlie i utwórz dla każdego klucz z hasłem. Przeglądarka zapisuje zaszyfrowane klucze lokalnie. Aby przenieść profil na inny komputer, użyj **Eksportuj**, a następnie wybierz ten sam profil, wpisz hasło i użyj **Importuj**. Zmiana profilu blokuje poprzedni klucz. Przy transferze i wykorzystaniu serwer otrzymuje dane operacji i podpis.

Po wystawieniu biletu skopiuj UUID. Zamknij kartę aplikacji i w osobnym terminalu uruchom `npm run ticket:read -- UUID`. Pozostaw uruchomione `npm start` jako proces lokalnego węzła. Skrypt odczyta właściciela, status i historię bezpośrednio przez HTTP JSON-RPC.

## Sepolia (ścieżka B)

Aplikacja ma dwa tryby: lokalny (`npm start`, sieć Hardhat w procesie) i publiczny (`npm run start:sepolia`, kontrakt na Ethereum Sepolia). W trybie publicznym serwer nie przechowuje stanu biletów. Jest tylko przekaźnikiem transakcji, a właściciela i status czyta zawsze z blockchaina. Do odczytów i wysyłki używa dwóch punktów RPC (Alchemy, potem Infura), więc gdy pierwszy nie działa, przechodzi na drugi.

Przygotowanie (jednorazowo):

1. `npm ci`, a w `.env` ustaw `ALCHEMY_API_KEY` i `INFURA_API_KEY` (patrz `.env.example`).
2. `npm run sepolia:accounts` tworzy w `.tickets-sepolia/` (poza Git) klucze dwóch kont wysyłających transakcje: `issuer` (wystawca i konto wysyłające) oraz `relayer2` (do testu konfliktów) i wypisuje ich adresy.
3. Zasil oba adresy testowym ETH z kranu (np. <https://sepolia-faucet.pk910.de/>).
4. `npm run sepolia:check` sprawdza oba RPC, sieć 11155111 i salda.
5. `npm run sepolia:deploy` wdraża kontrakt `Tickets` i zapisuje adres w `.tickets-sepolia/deployment.json`. Każde nowe wdrożenie to czysty stan. Do prezentacji wdróż nowy kontrakt przed zajęciami.

Uruchomienie: `npm run start:sepolia`, a potem <http://127.0.0.1:4180/>. Sepolia zapisuje blok co ok. 12 s. Jeśli transakcja nie zmieści się w 90 s, interfejs pokazuje PENDING i sam sprawdza jej status, aż pojawi się SUCCESS lub REJECTED.

Niezależny odczyt bez serwera: `npm run ticket:read -- UUID --sepolia` (domyślnie przez Infurę; `--rpc alchemy` wybiera drugiego dostawcę). Adres kontraktu można też podać zmiennymi `TICKETS_CONTRACT` i `TICKETS_DEPLOYMENT_BLOCK`, wtedy odczyt nie wymaga kluczy kont.

### Wyłącznik RPC, lista biletów i porównanie źródeł

- **Punkty RPC** (panel po lewej, tylko w trybie `start:sepolia`): przycisk „Wyłącz” przy Alchemy zatrzymuje ruch aplikacji przez ten punkt, a zapytania i wysyłka idą przez Infurę. Wynik operacji pokazuje, przez który punkt wysłano transakcję („Wysłano przez: …”). To scenariusz testu T12. Adresy z kluczami API nie trafiają do przeglądarki, widać tylko nazwy.
- **Wystawione bilety**: każdy wystawiony bilet dostaje etykietę A1, A2, … (albo własną, wpisaną w polu „Etykieta”). Lista jest tylko podręcznym widokiem w przeglądarce i jest przypisana do adresu kontraktu, więc po nowym wdrożeniu zaczyna się od pustej. Przyciski „Otwórz” i „Kopiuj UUID” ułatwiają demonstrację.
- **Autoryzacja (T7, T8)**: po podpisaniu transferu lub wykorzystania w sekcji „Próby autoryzacji” widać dokładną treść operacji (adres podpisującego, dane żądania, dane typowane EIP-712 i podpis) z przyciskiem pobrania JSON. „Ponów ostatnią autoryzację” wysyła dokładnie te same dane bez nowego podpisu. Panel „Klucz i podpis” pokazuje, że klucz leży w `localStorage` przeglądarki w postaci zaszyfrowanej, i gdzie kontrakt sprawdza podpis.
- **Porównanie źródeł (T11)**: przycisk „Porównaj źródła (RPC)” albo `npm run ticket:compare -- UUID` odczytuje bilet osobno z Alchemy i Infury na tym samym bloku i porównuje właściciela, status, nonce oraz hash bloku. Skrypt kończy się kodem 0 przy zgodności i 1 przy różnicy lub tylko jednym działającym źródle.

### Konflikt (T13) i finalizacja (T14)

- W panelu biletu rozwiń „Konflikt: dwie operacje z tego samego stanu”. Aplikacja najpierw podpisuje dwa transfery tego samego biletu na ten sam nonce, a potem wysyła je równolegle: pierwszy kontem `issuer` przez RPC 1, drugi kontem `relayer2` przez RPC 2. Kontrakt przyjmie dokładnie jeden, a drugi zostanie odrzucony (`InvalidNonce`). Kolejność ustala sieć. Konto `relayer2` musi mieć testowe ETH.
- „Sprawdź finalizację” albo `npm run ticket:finality -- UUID [--wait]` czyta stan biletu na bloku `finalized` z Alchemy i Infury osobno, pokazuje numer i hash tego bloku i czeka, aż stan sfinalizowany zrówna się z najnowszym.
- Historia biletu pokazuje UUID w każdym wierszu.

Dokumentacja: [architektura i podział odpowiedzialności](docs/architektura.md), [scenariusz prezentacji T1–T14](docs/demo.md).
