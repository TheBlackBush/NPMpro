## Dynamiczny DNS

Jak NPMpro utrzymuje rekordy z karty Dynamiczny DNS (Certyfikaty) skierowane na swój publiczny adres. Nic nie jest sprawdzane, dopóki nie włączysz rekordu.

Zmienna ustawiona w kontenerze ma pierwszeństwo przed interfejsem i blokuje pole (pole pokazuje znaczek kłódki, na przykład „Ustawione przez DDNS_PERIOD”). Wszystko, czego nie ustawiono w kontenerze, zmieniaj w interfejsie.

- **Sprawdzaj co**: jak często rekordy są sprawdzane, od `1m` do `24h` (na przykład `5m` lub `1h30m`). Domyślnie: `5m`. Zmienna: `DDNS_PERIOD`. Zmiana restartuje zegar.
- **Czas odstępu**: najkrótszy czas między dwoma zapisami jednego rekordu, w tym samym formacie. Domyślnie: `5m`. Zmienna: `DDNS_COOLDOWN`.
- **Usługi adresu IPv4** i **Usługi adresu IPv6**: od 2 do 10 adresów URL `https://`, które odpowiadają publicznym adresem. Nowy adres jest zapisywany tylko wtedy, gdy potwierdzi go druga usługa; niezmieniony adres jest przyjmowany od jednej. Usługi IPv6 są odpytywane tylko wtedy, gdy włączony rekord potrzebuje IPv6. Zmienne: `DDNS_IPV4_SERVICES`, `DDNS_IPV6_SERVICES` (oddzielone spacjami). Usługa na tym hoście, pod adresem link-local (np. metadane chmury) albo pod adresem multicast lub zarezerwowanym jest odrzucana; adresy prywatnej sieci LAN są dozwolone.
- **Serwery DNS do sprawdzania**: używane tylko do odpytania nazwy rekordu przed zapytaniem dostawcy (split horizon); usługi adresu i dostawcy zawsze używają resolwerów kontenera. Puste oznacza także tutaj resolwery kontenera. Adres IPv4 lub adres IPv6 w nawiasach kwadratowych, z opcjonalnym portem. Zmienna: `DDNS_RESOLVER` (oddzielone spacjami).

Rekordy dodaje się na karcie Dynamiczny DNS, używając danych uwierzytelniających DNS dostawcy, który potrafi aktualizować rekordy.

Zapisany rekord jest aktualizowany od razu w tle: pokazuje Aktualizowanie, a potem wynik. Podczas przywracania lub przenoszenia bazy danych albo dopóki adres publiczny jest nieznany, aktualizacja czeka na następny cykl.

Usunięcie rekordu wyświetla pytanie **Usuń też u dostawcy**. Pole jest zaznaczone, gdy rekord utworzył NPMpro, a odznaczone, gdy rekord już istniał lub NPMpro nie może tego ustalić (starsze rekordy). Jest wyłączone, z podaniem powodu, dla dostawców bez wywołania usuwania (na przykład DuckDNS, Namecheap lub własny HTTP) i dla rekordów aliasów. Usuwać mogą tylko Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC i Porkbun. Usuwany jest tylko adres, który zapisał NPMpro i który nadal tam jest; rekord z inną wartością zostaje u dostawcy. Jeśli usuwanie się nie powiedzie, rekord pozostaje wyłączony, z opcjami **Spróbuj ponownie** lub **Usuń tylko wiersz w NPMpro**.
