## Czym jest strumień?

Stosunkowo nowa funkcja dla Nginx, strumień służy do przekazywania ruchu TCP/UDP bezpośrednio na inny komputer/serwer w sieci.

Jeśli prowadzisz serwery gier, FTP lub SSH, może się to okazać przydatne

**Tagi** (do 10) opisują host; kliknij jeden z nich na liście, aby filtrować według niego.

### Równoważenie obciążenia

**Dodaj serwer** pod wierszem przekazywania wysyła stream do więcej niż jednego serwera. Lista **Metoda** pojawia się od dwóch serwerów:

- **Round robin**: serwery obsługują połączenia po kolei (domyślnie).
- **Najmniej połączeń**: następne połączenie trafia do serwera z najmniejszą liczbą otwartych połączeń. Dobre dla długotrwałych połączeń.
- **Hasz**: ten sam adres klienta zawsze trafia do tego samego serwera.
- **Losowo (dwa wybory)**: losuje dwa serwery i używa tego z mniejszą liczbą połączeń.

Każdy serwer ma opcje **Waga** (większa waga dostaje więcej połączeń), **Maks. błędów** i **Limit czasu awarii**, **Zapasowy** (otrzymuje połączenia tylko wtedy, gdy pozostałe serwery są niedostępne) oraz **Wyłączony** (nie otrzymuje połączeń). Serwer zapasowy jest odrzucany przy haszu i losowaniu. Każdy serwer wymaga portu, także port przekierowania (gniazdo `unix:` nie ma portu).

Serwery są wyłączane z obsługi po nieudanych żądaniach (maks. błędów w limicie czasu awarii) i wracają po upływie limitu czasu awarii. NPMpro nie wysyła kontroli stanu.

TCP i UDP działają tak samo; UDP równoważy według sesji klienta złożonej z datagramów. TLS do upstreamu i protokół proxy obowiązują każdy serwer jednakowo. Dodatkowe serwery nie są możliwe dla streamu na `$server_port` ani gdy host przekazywania jest nazwą `cu_` lub zawiera zmienną (`$`); przełączenie portu przekazywania na `$server_port` usuwa je z komunikatem. Własny upstream `cu_` nadal jest możliwy w zaawansowanych konfiguracjach (zobacz Load balancing w wiki).

### Limit połączeń

Na karcie Zaawansowane panel **Limit połączeń** startuje zwinięty z podsumowaniem (**Wyłączone** albo **Włączone** z liczbą połączeń i **próba**); przełącznik w jego tytule włącza limit i rozwija panel, aby ograniczyć, ile połączeń jedno IP klienta może jednocześnie utrzymywać ze strumieniem. Połączenia ponad **Maks. połączeń na IP klienta** są zamykane. Połączenia TCP i sesje UDP są liczone osobno. Strumień widzi adres klienta, który się z nim łączy, nigdy `X-Forwarded-For`: za proxy TCP lub load balancerem wszyscy klienci dzielą jeden adres i jeden limit. **Tylko zliczaj i zapisuj w dzienniku** zapisuje to, co zostałoby odrzucone, i nikogo nie blokuje. Żaden scenariusz CrowdSec nie czyta tych wierszy. Więcej w wiki: Host options.
