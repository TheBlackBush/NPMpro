## Czym jest host 404?

Host 404 to po prostu konfiguracja hosta, która wyświetla stronę 404.

Może to być przydatne, gdy twoja domena jest indeksowana w wyszukiwarkach i chcesz zapewnić ładniejszą stronę błędu lub konkretnie poinformować roboty indeksujące, że strony domeny już nie istnieją.

Kolejną zaletą posiadania tego hosta jest możliwość śledzenia logów dla odwiedzin oraz przeglądania źródeł ruchu (referrerów).

Opcjonalny **Opis** (jedna linia) mówi, do czego służy host; widać go na liście pod nazwami domen. **Tagi** (do 10) opisują host; kliknij jeden z nich na liście, aby filtrować według niego.

**Strona** (404) wybiera, co widzą odwiedzający: **Ustawienie globalne** (strona 404 z Ustawienia, Strony docelowe), **Strona błędu 404** albo **Własna strona** tylko dla tego hosta (wklej lub prześlij jeden plik HTML).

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

### Limit żądań

Na karcie **Zaawansowane**. Panel **Limit żądań** startuje zwinięty i pokazuje podsumowanie: **Wyłączone** albo **Włączone** z tempem i burstem, statusem oraz **próba**. Przełącznik w jego tytule włącza limit (każdy adres IP klienta dostaje własny limit, a żądania ponad niego dostają błąd) i rozwija panel. Jest wyłączony, dopóki go nie włączysz.

- **Tempo** i **Burst**: ile żądań na sekundę lub na minutę może wysłać klient i ile dodatkowych naraz. **Ustawienie** wypełnia typowe wartości.
- **Nadmiarowe żądania**: **Obsłuż od razu**, **Opóźnij wszystkie** (spowalnia każde żądanie ponad tempo do tempa) lub **Opóźnienie po** (pierwsze N żądań ponad tempo jest obsługiwane od razu, kolejne są spowalniane; N to liczba opóźnienia, od 1 do burst minus 1). Żądania ponad burst są odrzucane.
- **Status**: odrzucone żądania dostają 429 Too Many Requests lub 503 Service Unavailable.
- **Wyjątki** nigdy nie są ograniczane; adresy prywatne tylko po zaznaczeniu **Ograniczaj także adresy prywatne**.
- **Tylko zliczaj i zapisuj** zlicza i zapisuje, ale niczego nie odrzuca i nigdy nie prowadzi do blokady CrowdSec.

**Nadmiarowe żądania**, **Status**, **Tylko zliczaj i zapisuj**, **Wyjątki** i **Ograniczaj także adresy prywatne** są w **Więcej opcji**.

Za innym proxy najpierw ustaw **Zaufane adresy IP proxy** (Ustawienia, Sieć), inaczej wszyscy odwiedzający dzielą adres proxy. Więcej w wiki: Rate limiting i CrowdSec.
