## Czym jest Redirection Host?

Redirection Host kieruje odwiedzających jednej domeny pod inny adres. Użyj go, gdy witryna zmienia domenę, a stare linki mają nadal działać, lub aby przekierować `www` na główną nazwę.

Użyj **Klonuj** w menu hosta, aby skopiować host do nowego okna dodawania. Kopia zaczyna bez nazw domen, ponieważ domena może należeć tylko do jednego włączonego hosta.

### Szczegóły

- **Nazwy domen**: nazwy, które są przekierowywane. Wymagane. Symbole wieloznaczne są dozwolone dla nowego certyfikatu tylko z wyzwaniem DNS. Pole podpowiada domeny Twoich danych uwierzytelniających DNS i nazwy już używane. Nadal można wpisać dowolną inną nazwę.
- **Opis**: opcjonalna, jedna linia (do 255 znaków), która mówi, do czego służy host. Widać ją na liście pod nazwami domen, a wyszukiwarka ją znajduje.
- **Schemat**: schemat celu. "zachowaj (jak w żądaniu)" jest wartością domyślną i zachowuje `http` lub `https` z wizyty. Albo wybierz `http` lub `https`.
- **Domena docelowa**: domena, do której kierowani są odwiedzający, na przykład `example.com`. Wymagana.
- **Kod HTTP**: kod odpowiedzi. Domyślnie 301 Moved permanently. Inne opcje: 302 Moved temporarily, 303 See other, 307 Temporary redirect i 308 Permanent redirect. Użyj 301 lub 308, gdy przeniesienie jest na stałe; przeglądarki i wyszukiwarki je zapamiętują.
- **Grupa**: dowolna etykieta, która utrzymuje porządek na długich listach. Wybierz używaną lub wpisz nową nazwę.
- **Tagi**: do 10 etykiet, na przykład „Produkcja” lub „domowe laboratorium”. Wpisz tag i naciśnij Enter; podpowiadane są tagi już użyte przy dowolnym hoście. Kliknij tag na liście, aby pokazać tylko hosty z tym tagiem.
- **Zachowaj ścieżkę** (domyślnie wyłączone): dodaje do celu oryginalną ścieżkę i zapytanie. Po włączeniu `old.example/a?b=1` trafia na `new.example/a?b=1`. Bez tego każdy odwiedzający ląduje na początku celu.

### DNS

- **Na karcie Szczegóły**: wiersz **DNS** podsumowuje nazwy: ile trafia do tej instancji, wskazuje gdzie indziej lub nie ma adresu oraz ile jeszcze nie sprawdzono. **Otwórz kartę DNS** przechodzi do tej karty.
- **Karta DNS**: jeden wiersz na nazwę domeny z jej stanem (ikona i słowo) oraz, jeśli host ma taki rekord, rekordem, który NPMpro dla niej utrzymuje. Nowy host trzeba najpierw zapisać, zanim jego nazwy będzie można sprawdzić.
- **Sprawdź ponownie**: ponownie odczytuje DNS nazw i pokazuje, kiedy ostatnio je sprawdzono. Sprawdzanie tylko odczytuje; niczego nie zmienia.
- **Utwórz rekord**: użytkownicy, którzy mogą zarządzać rekordami DNS, mogą zaznaczyć nazwę. Zapis tworzy wtedy jej rekord u dostawcy DNS, a wiersz podaje, co zostanie utworzone. Jeśli NPMpro nie może potwierdzić, że ten serwer odpowiada, Ty potwierdzasz, że porty 80 i 443 do niego docierają.
- **Menu wiersza** (trzy kropki): **Przejmij i aktualizuj**, **Zostaw bez zmian** i **Usuń ponownie u dostawcy**, zależnie od tego, co dotyczy rekordu nazwy.
- **Nazwy, których ten host już nie ma**: rekordy nazw usuniętych z hosta, z tymi samymi akcjami.

NPMpro sprawdza nazwy hosta w tle po zapisie, gdy host jest nowy, jego nazwy się zmieniły lub zmieniły się jego rekordy DNS (nazwa zaznaczona, odznaczona lub przekształcona); lista i ta karta pokazują wynik, gdy jest gotowy. Każdy inny zapis nie sprawdza ponownie.

Nazwa objęta symbolem wieloznacznym (na przykład `*.example.com`) może z niego korzystać albo dostać własny rekord. W nowym hoście wybierz **Użyj symbolu wieloznacznego** (domyślnie: nic nie jest tworzone) lub **Własny rekord**. W zapisanym hoście **Zamień na własny rekord** tworzy przy zapisie własny rekord nazwy; symbol wieloznaczny pozostaje. **Zamień na symbol wieloznaczny** usuwa przy zapisie własny rekord utworzony przez NPMpro, więc symbol wieloznaczny znów odpowiada; przejęty rekord nigdy nie jest usuwany, więc nie ma dla niego Zamień na symbol wieloznaczny. Gdy nazwa ma już inny rekord, **Zamień na własny rekord** przejmuje go w tym samym zapisie i wpisuje adres tego serwera. Gdy nazwa ma kilka wartości lub CNAME, najpierw usuń je u dostawcy. **Cofnij** wycofuje zamianę przed zapisem.

U dostawcy nic się nie zmienia, dopóki nie zaznaczysz żadnej nazwy.

### TLS

- **Certyfikat TLS**: Brak, Poproś o nowy certyfikat lub istniejący. Poniższe opcje wymagają certyfikatu.
- **Certyfikat mTLS**: urząd certyfikacji klientów. **mTLS opcjonalne** wpuszcza odwiedzających bez certyfikatu klienta.
- **Wymuś HTTPS**: najpierw przekierowuje HTTP na HTTPS.
- **Obsługa HTTP/3**: włącza HTTP/3 (QUIC).
- **HSTS włączone (2 lata)**: wymaga Wymuś HTTPS. **HSTS dla subdomen + preload** wymaga HSTS.
- Dla nowego certyfikatu: **Użyj ponownie klucza (niezalecane)** i **Użyj wyzwania DNS**, z dostawcą, poświadczeniem i sekundami propagacji.

Wszystkie opcje TLS są domyślnie wyłączone.

### Zaawansowane

Własna konfiguracja nginx dodawana wewnątrz bloku server hosta. Tylko administratorzy mogą ją zmieniać; inni użytkownicy widzą ją tylko do odczytu.

### Limit żądań

Na karcie **Zaawansowane**. Panel **Limit żądań** startuje zwinięty i pokazuje podsumowanie: **Wyłączone** albo **Włączone** z tempem i burstem, statusem oraz **próba**. Przełącznik w jego tytule włącza limit (każdy adres IP klienta dostaje własny limit, a żądania ponad niego dostają błąd) i rozwija panel. Jest wyłączony, dopóki go nie włączysz.

- **Tempo** i **Burst**: ile żądań na sekundę lub na minutę może wysłać klient i ile dodatkowych naraz. **Ustawienie** wypełnia typowe wartości.
- **Nadmiarowe żądania**: **Obsłuż od razu**, **Opóźnij wszystkie** (spowalnia każde żądanie ponad tempo do tempa) lub **Opóźnienie po** (pierwsze N żądań ponad tempo jest obsługiwane od razu, kolejne są spowalniane; N to liczba opóźnienia, od 1 do burst minus 1). Żądania ponad burst są odrzucane.
- **Status**: odrzucone żądania dostają 429 Too Many Requests lub 503 Service Unavailable.
- **Wyjątki** nigdy nie są ograniczane; adresy prywatne tylko po zaznaczeniu **Ograniczaj także adresy prywatne**.
- **Tylko zliczaj i zapisuj** zlicza i zapisuje, ale niczego nie odrzuca i nigdy nie prowadzi do blokady CrowdSec.

**Nadmiarowe żądania**, **Status**, **Tylko zliczaj i zapisuj**, **Wyjątki** i **Ograniczaj także adresy prywatne** są w **Więcej opcji**.

Za innym proxy najpierw ustaw **Zaufane adresy IP proxy** (Ustawienia, Sieć), inaczej wszyscy odwiedzający dzielą adres proxy. Więcej w wiki: Rate limiting i CrowdSec.
