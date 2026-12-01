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

U dostawcy nic się nie zmienia, dopóki nie zaznaczysz żadnej nazwy.
