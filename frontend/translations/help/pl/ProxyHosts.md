## Czym jest Proxy Host?

Proxy Host to drzwi wejściowe usługi webowej. Odwiedzający otwierają Twoją domenę w NPMpro, a NPMpro przekazuje żądanie do usługi za nią. Może też dodać TLS (HTTPS) dla usług, które nie mają własnego. Proxy Hosty to najczęstsze zastosowanie NPMpro.

Użyj **Klonuj** w menu hosta, aby skopiować host do nowego okna dodawania. Kopia zaczyna bez nazw domen, ponieważ domena może należeć tylko do jednego włączonego hosta.

### Szczegóły

- **Nazwy domen**: nazwy, których używają odwiedzający. Wymagane. Dla nowego certyfikatu symbole wieloznaczne (`*.example.com`) wymagają wyzwania DNS. Pole podpowiada domeny Twoich danych uwierzytelniających DNS i nazwy już używane. Nadal można wpisać dowolną inną nazwę.
- **Opis**: opcjonalna, jedna linia (do 255 znaków), która mówi, do czego służy host. Widać ją na liście pod nazwami domen, a wyszukiwarka ją znajduje.
- **Schemat**: jak NPMpro łączy się z usługą: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (serwuje pliki lub PHP z folderu) lub `empty` (bez upstreamu). Domyślnie `http://`. Zmiana schematu wyłącza opcje, które do niego nie pasują.
- **Docelowa nazwa hosta / IP / ścieżka**: adres usługi. Możesz dodać podścieżkę, na przykład `127.0.0.1/path`. Przy `path` wpisz zamiast tego folder. Zamontuj pliki w `/var/www`; tylko administratorzy mogą użyć folderu poza nim. Nazwa zaczynająca się od `cu_` wskazuje Twój własny blok upstream nginx (zobacz Load balancing w wiki).
- **Port docelowy**: opcjonalny. Przy `path` jest to wersja PHP.
- **Grupa**: dowolna etykieta, która utrzymuje porządek na długich listach.
- **Tagi**: do 10 etykiet, na przykład „Produkcja” lub „domowe laboratorium”. Wpisz tag i naciśnij Enter; podpowiadane są tagi już użyte przy dowolnym hoście. Kliknij tag na liście, aby pokazać tylko hosty z tym tagiem.
- **Opcje** (wszystkie domyślnie wyłączone):
  - **Wysyłaj nagłówek noindex i blokuj niektóre boty (user agent)**: prosi wyszukiwarki o nieindeksowanie witryny i blokuje niektóre roboty.
  - **Wyłącz CrowdSec AppSec**: wyłącza CrowdSec AppSec tylko dla tego hosta. Działa tylko wtedy, gdy AppSec jest skonfigurowany.
  - **Wyłącz wykrywanie botów**: wyłącza tylko wykrywanie botów CrowdSec, dla hostów, z którymi łączą się aplikacje. Pozostałe kontrole AppSec działają dalej. Wymaga małej reguły w CrowdSec; dopóki jej brakuje, przełącznik jest dla administratorów wyszarzony, z linkiem do kroków. Każda własna lokalizacja ma osobny przełącznik.
  - **Wyłącz buforowanie żądań**: dla upstreamów http i https. Pozostaw buforowanie włączone, chyba że wysyłasz duże pliki szybkim, stabilnym łączem. Wyłączenie buforowania żądań wyłącza też AppSec.
  - **Włącz kompresję przez upstream**: pozwala usłudze samej kompresować swoje odpowiedzi. Pozostaw wyłączone, chyba że usługa tego potrzebuje. Nie dla `path` i `empty`.
  - **Włącz fancyindex**: pokazuje listę plików, gdy folder nie ma pliku indeksu. Tylko dla `path`.
- **Buforowanie odpowiedzi**: jak odpowiedzi usługi docierają do klienta, dla upstreamów http i https. **Włączone (auto)** (domyślnie) pasuje do większości usług. **Tylko RAM** nigdy nie zapisuje odpowiedzi na dysku. **Wyłączone** przekazuje je w miarę nadchodzenia, dla strumieni na żywo i server-sent events. Przy **(auto)** usługa może to przełączyć dla jednej odpowiedzi nagłówkiem `X-Accel-Buffering`; **(wymuszone)** ignoruje ten nagłówek. Każda własna location ma swój wybór.
- **X-Frame-Options**: `SAMEORIGIN` (domyślnie), `DENY`, `none` (usuwa nagłówek) lub `upstream` (zachowuje to, co wysyła usługa).
- **Auth Request**: ustawia logowanie lub kontrolę botów przed hostem (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Domyślnie `none`. **Upstream Auth Request** jest opcjonalny; puste używa wartości domyślnej z Ustawienia, Uwierzytelnianie przekazywane.
- **Globalne listy dostępu**: **Publicznie dostępne** (domyślnie, bez logowania) lub **Własna**, jedna lub więcej list dostępu.

Websockety są zawsze włączone.

### DNS

- **Na karcie Szczegóły**: wiersz **DNS** podsumowuje nazwy: ile trafia do tej instancji, wskazuje gdzie indziej lub nie ma adresu oraz ile jeszcze nie sprawdzono. **Otwórz kartę DNS** przechodzi do tej karty.
- **Karta DNS**: jeden wiersz na nazwę domeny z jej stanem (ikona i słowo) oraz, jeśli host ma taki rekord, rekordem, który NPMpro dla niej utrzymuje. Nowy host trzeba najpierw zapisać, zanim jego nazwy będzie można sprawdzić.
- **Sprawdź ponownie**: ponownie odczytuje DNS nazw i pokazuje, kiedy ostatnio je sprawdzono. Sprawdzanie tylko odczytuje; niczego nie zmienia.
- **Utwórz rekord**: użytkownicy, którzy mogą zarządzać rekordami DNS, mogą zaznaczyć nazwę. Zapis tworzy wtedy jej rekord u dostawcy DNS, a wiersz podaje, co zostanie utworzone. Jeśli NPMpro nie może potwierdzić, że ten serwer odpowiada, Ty potwierdzasz, że porty 80 i 443 do niego docierają.
- **Menu wiersza** (trzy kropki): **Utrzymuj aktualność** (otwiera okno rekordu dynamicznego DNS dla nazwy), **Przejmij i aktualizuj**, **Zostaw bez zmian** i **Usuń ponownie u dostawcy**, zależnie od tego, co dotyczy rekordu nazwy.
- **Nazwy, których ten host już nie ma**: rekordy nazw usuniętych z hosta, z tymi samymi akcjami.

NPMpro sprawdza nazwy hosta w tle po zapisie, gdy host jest nowy, jego nazwy się zmieniły lub zmieniły się jego rekordy DNS (nazwa zaznaczona, odznaczona lub przekształcona); lista i ta karta pokazują wynik, gdy jest gotowy. Każdy inny zapis nie sprawdza ponownie.

Nazwa objęta symbolem wieloznacznym (na przykład `*.example.com`) może z niego korzystać albo dostać własny rekord. W nowym hoście wybierz **Użyj symbolu wieloznacznego** (domyślnie: nic nie jest tworzone) lub **Własny rekord**. W zapisanym hoście **Zamień na własny rekord** tworzy przy zapisie własny rekord nazwy; symbol wieloznaczny pozostaje. **Zamień na symbol wieloznaczny** usuwa przy zapisie własny rekord utworzony przez NPMpro, więc symbol wieloznaczny znów odpowiada; przejęty rekord nigdy nie jest usuwany, więc nie ma dla niego Zamień na symbol wieloznaczny. Gdy nazwa ma już inny rekord, **Zamień na własny rekord** przejmuje go w tym samym zapisie i wpisuje adres tego serwera. Gdy nazwa ma kilka wartości lub CNAME, najpierw usuń je u dostawcy. **Cofnij** wycofuje zamianę przed zapisem.

U dostawcy nic się nie zmienia, dopóki nie zaznaczysz żadnej nazwy.

### Własne ustawienia lokalizacji

Lokalizacja kieruje jedną ścieżkę hosta (na przykład `/api/`) do innej usługi. Każda ma **Włączono**, ścieżkę z opcjonalnym typem dopasowania (`=`, `~`, `~*`, `^~` lub `@`), własny schemat, host, port, opcje, Auth Request i listy dostępu. Jej lista dostępu może być **Globalna**, co używa list hosta. Nie dziedziczy Auth Request hosta. Dodaj ukośnik na końcu ścieżki, chyba że chcesz dopasowania prefiksu. Administratorzy mogą dodać własną konfigurację nginx dla każdej lokalizacji przyciskiem z kołem zębatym.

### Równoważenie obciążenia

**Dodaj serwer** pod wierszem przekazywania wysyła host (lub własną lokalizację) do więcej niż jednego serwera. Lista **Metoda** pojawia się od dwóch serwerów:

- **Round robin**: serwery obsługują żądania po kolei (domyślnie).
- **Najmniej połączeń**: następne żądanie trafia do serwera z najmniejszą liczbą otwartych połączeń. Dobre dla długich żądań i websocketów.
- **Hasz IP**: ten sam adres klienta zawsze trafia do tego samego serwera. Dobre dla aplikacji, które trzymają sesje na jednym serwerze.
- **Hasz**: to samo, ale według adresu klienta, URI żądania lub nazwy hosta.
- **Losowo (dwa wybory)**: losuje dwa serwery i używa tego z mniejszą liczbą połączeń.

Każdy serwer ma opcje **Waga** (większa waga dostaje więcej żądań), **Maks. błędów** i **Limit czasu awarii**, **Zapasowy** (otrzymuje żądania tylko wtedy, gdy pozostałe serwery są niedostępne) oraz **Wyłączony** (nie otrzymuje żądań). Serwer zapasowy jest odrzucany przy haszu IP, haszu i losowaniu.

Serwery są wyłączane z obsługi po nieudanych żądaniach (maks. błędów w limicie czasu awarii) i wracają po upływie limitu czasu awarii. NPMpro nie wysyła kontroli stanu.

Każdy serwer używa schematu i ścieżki hosta. Dodatkowe serwery nie są możliwe przy schemacie `path` lub `empty` ani dla hosta przekazywania zaczynającego się od `cu_` lub zawierającego zmienną (`$`). Dopóki buforowanie żądań jest wyłączone (**Wyłącz buforowanie żądań**), treść żądania nie może być ponowiona na innym serwerze. Własny upstream `cu_` nadal jest możliwy w zaawansowanych konfiguracjach (zobacz Load balancing w wiki).

### TLS

- **Certyfikat TLS**: Brak, Poproś o nowy certyfikat lub istniejący. Poniższe opcje wymagają certyfikatu.
- **Certyfikat mTLS**: urząd certyfikacji klientów. **mTLS opcjonalne** wpuszcza odwiedzających bez certyfikatu. **mTLS pomija Auth Request** pozwala odwiedzającym z ważnym certyfikatem pominąć Auth Request.
- **Wymuś HTTPS** przekierowuje HTTP na HTTPS. **Obsługa HTTP/3** włącza HTTP/3 (QUIC).
- **HSTS włączone (2 lata)**: wymaga Wymuś HTTPS. **HSTS dla subdomen + preload** wymaga HSTS.
- Dla nowego certyfikatu: **Użyj ponownie klucza (niezalecane)** i **Użyj wyzwania DNS**, z dostawcą, poświadczeniem i sekundami propagacji.

### Strony

**Tryb konserwacji** pokazuje stronę konserwacji (503) każdemu odwiedzającemu ten host, z wyjątkiem sprawdzeń Let's Encrypt; wyłącz go, aby przywrócić witrynę. **Nie znaleziono strony** (404), **Błąd upstreamu** (502, 503, 504) i **Konserwacja** (503) wybierają, co widzą odwiedzający: **Ustawienie globalne** (strona z Ustawienia, Strony docelowe), wersja NPMpro tej strony (**Strona błędu 404**, **Strona „Witryna niedostępna”**, **Strona konserwacji**), **Własna strona** tylko dla tego hosta (wklej lub prześlij jeden plik HTML) albo własna odpowiedź witryny. „Własny błąd upstreamu” pozostawia błędy JSON API bez zmian. Odpowiedź 401 lub 403 od samego upstreamu zawsze przechodzi.

### Zaawansowane

Własna konfiguracja nginx dla całego hosta (blok server) i dla głównej lokalizacji `location /`. Tylko administratorzy mogą ją zmieniać.

### Limit żądań

Na karcie **Zaawansowane**. Panel **Limit żądań** startuje zwinięty i pokazuje podsumowanie: **Wyłączone** albo **Włączone** z tempem i burstem, statusem oraz **próba**. Przełącznik w jego tytule włącza limit (każdy adres IP klienta dostaje własny limit, a żądania ponad niego dostają błąd) i rozwija panel. Limit jest wyłączony, dopóki go nie włączysz.

- **Ustawienie**: Ścisłe, Normalne, Łagodne lub API wypełniają tempo, burst i obsługę nadmiarowych żądań. Ręczna zmiana wartości przełącza ustawienie na Własne.
- **Tempo**: ile żądań na sekundę lub na minutę może wysłać klient.
- **Burst**: dodatkowe żądania ponad tempo, które klient może wysłać naraz (od 0 do 10000). Żądania ponad burst są odrzucane.
- **Ustawienie**, **Tempo** i **Burst** są na początku. **Więcej opcji** zawiera resztę i pokazuje w swoim wierszu, co zawiera; otwiera się samo, gdy któraś z jego wartości nie ma wartości domyślnej (ustawienie **API** ustawia **Opóźnienie po**) oraz gdy zapis zostaje odrzucony z powodu jednej z nich.
- **Nadmiarowe żądania**: co dzieje się z żądaniami w obrębie burstu. **Obsłuż od razu** obsługuje je natychmiast. **Opóźnij wszystkie** spowalnia każde żądanie ponad tempo do tempa. **Opóźnienie po** obsługuje od razu pierwsze N żądań ponad tempo i spowalnia kolejne; N to liczba opóźnienia, od 1 do burst minus 1.
- **Status**: odrzucone żądania dostają 429 Too Many Requests lub 503 Service Unavailable. Przy 503 odwiedzający widzą stronę błędu upstreamu hosta, jeśli jest ustawiona.
- **Wyjątki**: adresy IP lub zakresy CIDR (jeden w wierszu, najwyżej 100), które nigdy nie są ograniczane.
- **Ograniczaj także adresy prywatne**: domyślnie wyłączone, więc adresy prywatne i lokalne nigdy nie są ograniczane, tak jak w regułach krajów.
- **Tylko zliczaj i zapisuj** (próba): zlicza i zapisuje, ale niczego nie odrzuca, więc możesz najpierw wypróbować limit. Wiersze z próby nigdy nie prowadzą do blokady CrowdSec.

Za innym proxy najpierw ustaw **Zaufane adresy IP proxy** (Ustawienia, Sieć). W przeciwnym razie wszyscy odwiedzający dzielą adres proxy i jeden limit dotyka wszystkich.

Każda własna lokalizacja ma wybór **Limit**: **Limit hosta**, **Własny limit** (własne tempo, burst i reszta) lub **Brak limitu**. Najpierw włącz limit hosta, aby ustawić limit lokalizacji. W **Własny limit** pozycja **Nadmiarowe żądania** jest w **Więcej opcji**.

CrowdSec może blokować klientów, którzy wciąż osiągają limit (scenariusz nginx-req-limit-exceeded): dodaj dziennik błędów nginx do jego acquisition. Więcej w wiki: Rate limiting i CrowdSec.
