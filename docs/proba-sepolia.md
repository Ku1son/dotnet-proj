# Etap 1. Próba na Ethereum Sepolia

`SepoliaProbe` to kontrakt do sprawdzenia podpisu EIP-712, wdrożenia i finalności. Docelowy kontrakt biletów powstanie w etapie 2.

## Przygotowanie

1. Uruchom `npm ci` na Node.js 24 i `npm test`, aby wykonać próbę lokalną z Hardhat.
2. Jeżeli plik `.env` jeszcze nie istnieje, skopiuj do niego `.env.example`. Ustaw `ALCHEMY_API_KEY` z planu Alchemy Free oraz `INFURA_API_KEY` z planu Infura Core. Użyj kluczy z włączonym dostępem do Ethereum Sepolia (`11155111`).
3. Uruchom `npm run stage1:account`. Polecenie pokazuje adres konta wdrożeniowego i zapisuje jego klucz wyłącznie w ignorowanym przez Git katalogu `.sepolia-probe/`. Ponowne uruchomienie użyje tego samego adresu. Podaj publiczny adres w [Sepolia PoW Faucet](https://sepolia-faucet.pk910.de/) i potwierdź odbiór darmowego testowego ETH. Konto podpisujące komunikat może mieć saldo 0.

## Próba na żywo

1. Uruchom `npm run stage1:check`. Alchemy i Infura powinny zwrócić Sepolię, blok `finalized` oraz saldo konta próbnego.
2. Uruchom `npm run stage1:deploy`, aby wdrożyć kontrakt przez Alchemy. Ignition zapisze adres w `ignition/deployments/sepolia-probe/deployed_addresses.json`.
3. Uruchom `npm run stage1:wallet` i otwórz `http://127.0.0.1:4178/` w zwykłej przeglądarce. Kliknij **Utwórz konto i podpisz**. Przeglądarka utworzy jednorazowe konto i podpisze potwierdzenie EIP-712 lokalnie w pamięci. Po komunikacie **Podpis zweryfikowany i zapisany** możesz zatrzymać serwer. Serwer zapisuje publiczny adres i podpis.
4. Uruchom `npm run stage1:submit`, aby wysłać potwierdzenie przez Infurę. Jeżeli wysyłka przerwie się po lokalnym zapisaniu transakcji, to samo polecenie ponowi wysyłkę tych samych podpisanych danych.
5. Uruchom `npm run stage1:verify`. Sukces oznacza, że oba RPC odczytały udaną transakcję, jej kanoniczny blok oraz `confirmed = true` na tej samej sfinalizowanej wysokości. Skrypt poda hash tego bloku i linki do kontraktu oraz transakcji w Sepolia Etherscan. Otwórz link do transakcji i porównaj jej status oraz numer bloku. Jeśli sieć jeszcze finalizuje transakcję, można ponownie uruchomić samą weryfikację.

## Wynik próby z 28 listopada 2026

- Kontrakt `SepoliaProbe` został wdrożony przez Alchemy w bloku `12230656`. [Wdrożenie w Sepolia Etherscan](https://sepolia.etherscan.io/tx/0xcaf57609b9cca147160ea92a3455cec8eb8f5ef57c36090266048a5629645e02)
- Konto utworzone w przeglądarce podpisało potwierdzenie EIP-712. Transakcja wysłana przez Infurę zakończyła się sukcesem w bloku `12230745`. [Potwierdzenie w Sepolia Etherscan](https://sepolia.etherscan.io/tx/0x3bd011181bd80e398a9dfb7d51a7b396f57649b3672f02918472e48256a9805a)
- Symulacja ponownego użycia identycznej autoryzacji przez Alchemy i Infurę zwróciła `AlreadyConfirmed`.
- Alchemy i Infura zwróciły `confirmed = true` dla konta `0x076444600159E78248e687377F53Ee9794305e8C` na wspólnym sfinalizowanym bloku `12230759` o hashu `0xb45b5dd733d8b7a100a0907f7b9a8d00973cc67655b2cf0a338d2bda0a934d96`.

