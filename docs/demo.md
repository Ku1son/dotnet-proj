# Scenariusz prezentacji (T1–T14)

## Przed zajęciami
1. `npm ci`, plik `.env` z kluczami Alchemy i Infura.
2. `npm run sepolia:check` musi pokazać OK dla obu RPC oraz saldo większe od 0 dla `issuer` i `relayer2`.
3. `npm run sepolia:deploy` (nowy kontrakt = czysty stan), potem `npm run start:sepolia` i <http://127.0.0.1:4180/>.
4. Utwórz klucze Alice, Bob, Charlie (każdy profil: wybierz, wpisz hasło, „Utwórz klucz”).
5. Odblokowanie profilu: wybierz go z listy, wpisz hasło, „Odblokuj klucz”.
6. Bilety wystawiaj w kolejności testów. Etykiety A1…A5 nadają się same. Zapisz w notatniku, który UUID to które A.
7. Sepolia zapisuje blok co ok. 12 s. Po każdym kliknięciu poczekaj na SUCCESS lub REJECTED.

## Testy
- **T1, T2 (A1):** wystaw bilet dla Alice. Powinno być SUCCESS, właściciel Alice, ACTIVE. „Odczytaj stan”.
- **T3:** Alice przekazuje A1 do Boba. SUCCESS, właściciel Bob, ACTIVE.
- **T4:** Charlie przekazuje A1 do Charliego. REJECTED, nadal Bob i ACTIVE.
- **T5:** Bob „Wykorzystaj bilet”. SUCCESS, Bob, REDEEMED.
- **T6:** Bob ponownie wykorzystuje, potem przekazuje do Charliego. Obie operacje REJECTED, nadal Bob i REDEEMED.
- **T7 (A2):** wystaw A2 dla Alice. Pokaż klucz (panel „Klucz i podpis”, DevTools, Local Storage, `bilety.wallet.v1.Alice`) i powiedz, że podpis weryfikuje kontrakt. „Wyślij transfer bez podpisu”: REJECTED. Charlie próbuje przekazać A2 do Boba: REJECTED. Alice przekazuje A2 do Boba: SUCCESS. Nie odświeżaj strony.
- **T8:** „Ponów ostatnią autoryzację”. REJECTED, nadal Bob.
- **T9 (A3):** wystaw A3 dla Alice, Alice do Boba, Bob do Charliego, Charlie wykonuje REDEEM. Tabela historii ma cztery wiersze (ISSUE, TRANSFER, TRANSFER, REDEEM) z UUID, „Od”, „Do” i identyfikatorem operacji. Stan końcowy: Charlie, REDEEMED.
- **T10:** zapisz stan A3, zatrzymaj serwer (Ctrl+C), uruchom `npm run ticket:read -- UUID_A3 --sepolia`. Pokaż, że wynik to Charlie i REDEEMED. Opcjonalnie `npm run ticket:compare -- UUID_A3`. Uruchom serwer ponownie.
- **T11 (A4):** wystaw A4 dla Alice, Alice do Boba. „Porównaj źródła (RPC)” albo `npm run ticket:compare -- UUID_A4`: oba źródła pokazują Bob i ACTIVE na tym samym bloku.
- **T12:** w panelu „Punkty RPC” wyłącz Alchemy. Bob przekazuje A4 do Charliego. W wyniku: SUCCESS i „Wysłano przez: Infura”. Potwierdź stan przez `ticket:compare` albo Etherscan. Włącz Alchemy z powrotem.
- **T13 (A5):** wystaw A5 dla Alice i otwórz go. Odblokuj Alice. Rozwiń „Konflikt”, wybierz Bob (operacja 1) i Charlie (operacja 2), kliknij „Przygotuj obie autoryzacje”, potem „Wyślij obie jednocześnie”. Wynik: jedna operacja SUCCESS, druga REJECTED. Właściciel to Bob albo Charlie, ustalony przez kontrakt, bez udziału administratora.
- **T14:** na tym samym A5 kliknij „Sprawdź finalizację” (albo `npm run ticket:finality -- UUID_A5 --wait`). Aplikacja odpytuje co 20 s, aż stan na bloku finalized będzie taki sam jak najnowszy (ok. 13 minut). Wynik: oba źródła pokazują tego samego właściciela i ten sam numer oraz hash bloku finalized. Czas finalizacji zaplanuj z zapasem: najlepiej zrób T13 jako pierwszy po T1–T12, a T14 sprawdź po kilkunastu minutach.

## Na wszelki wypadek
- Jeśli jedna z operacji zostanie PENDING, interfejs sam odpyta o status. Poczekaj na wynik.
- Gdy Alchemy zwraca błąd, aplikacja przełączy się na Infurę. Błąd w panelu „Punkty RPC” to nie awaria.
- Po awarii przeglądarki klucze wracają przyciskiem „Importuj” (plik z „Eksportuj”).
