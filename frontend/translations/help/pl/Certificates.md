## Pomoc dotycząca certyfikatów

### Certyfikat HTTP

Certyfikat weryfikowany przez HTTP oznacza, że serwery Certbot będą próbowały połączyć się z twoimi domenami przez HTTP (nie HTTPS!) i jeśli się to powiedzie, wydadzą twój certyfikat.

W przypadku tej metody musisz mieć utworzony Host proxy dla swoich domen, który jest dostępny przez HTTP i wskazuje na tę instalację Nginx. 
Po otrzymaniu certyfikatu możesz zmodyfikować Host proxy, aby używał również tego certyfikatu do połączeń HTTPS. Jednak Host proxy nadal będzie musiał być skonfigurowany do dostępu przez HTTP, aby certyfikat mógł być odnawiany.

Ten proces nie obsługuje domen wieloznacznych (wildcard).

### Certyfikat DNS

Certyfikat weryfikowany przez DNS wymaga użycia wtyczki dostawcy DNS. Ten dostawca DNS zostanie użyty do utworzenia tymczasowych rekordów w twojej domenie, a następnie Certbot sprawdzi te rekordy, aby upewnić się, że jesteś właścicielem i jeśli się powiedzie, wydadzą twój certyfikat.

Nie musisz mieć utworzonego Hosta proxy przed wystąpieniem o ten typ certyfikatu. Nie musisz również mieć skonfigurowanego Hosta proxy do dostępu przez HTTP.

Ten proces obsługuje domeny wieloznaczne (wildcard).

#### Zapisane dane uwierzytelniające DNS

Dane uwierzytelniające dostawcy DNS są zapisywane oddzielnie od certyfikatu, na karcie
_Dane uwierzytelniające DNS_ na stronie Certyfikaty. Certyfikat wybiera potem tylko jeden z
zapisanych zestawów danych, dzięki czemu kilka certyfikatów może z nich korzystać wspólnie.

Sekrety są przechowywane w postaci zaszyfrowanej i nigdy nie są ponownie wyświetlane. Podczas edycji danych uwierzytelniających
pozostaw sekret pusty, aby zachować zapisaną wartość. Klucz używany do szyfrowania to plik
`/data/npmpro/secret.key` (lub zmienna `SECRET_KEY`). Twórz jego kopię zapasową razem z bazą danych, w przeciwnym razie
po przywróceniu zapisanych danych uwierzytelniających nie będzie można odczytać.

Dostawcy bez formularza używają pola tekstowego INI, do którego wklejasz zawartość
pliku z danymi uwierzytelniającymi tego dostawcy.

**Testuj** w oknie danych uwierzytelniających sprawdza klucz przed zapisem, zarówno dla nowych, jak i zapisanych danych. Odczytuje tylko dane od dostawcy; nic nie jest zapisywane przed naciśnięciem Zapisz, a uwaga "Przetestowano ..., jeszcze nie zapisano" pojawia się dla nowych lub zmienionych danych, natomiast niezmienione zapisane dane pokazują tylko czas testu. Dostawców bez wywołania odczytu nie da się przetestować.

#### Domeny

Dane uwierzytelniające zawierają listę domen (stref DNS), którymi zarządzają, na przykład `example.com`. Karta **Domeny** na stronie Certyfikaty pokazuje domeny wszystkich Twoich danych uwierzytelniających.

Pole **Nazwy domen** podpowiada domeny Twoich danych uwierzytelniających DNS oraz nazwy, których hosty i certyfikaty już używają (nazwy strumienia pochodzą z jego certyfikatu). Nadal można wpisać dowolną inną nazwę: `Dodaj <nazwa>` jest pierwsze, a Enter dodaje wpisany tekst.

Przy weryfikacji DNS okno podpowiada dane uwierzytelniające DNS, których domeny obejmują wszystkie nazwy, i podaje powód. Można je zmienić w dowolnej chwili, a wybrane przez Ciebie dane zostają zachowane.

**Wczytaj domeny** w polu **Domeny** okna danych uwierzytelniających wyświetla domeny dostawcy jednym wywołaniem. Zaznacz te, którymi zarządzają te dane; wpisywanie nazwy nadal działa. Domeny należącej do innych danych uwierzytelniających nie można wybrać, a naraz wyświetlanych jest najwyżej 100 domen (wpisz część nazwy, aby znaleźć pozostałe). Tekst wpisany do wyszukiwania jest tylko filtrem: naciśnij Enter, aby dodać go jako nazwę. Jeden zapis dodaje najwyżej 100 nowych domen; zapisz, a potem dodaj pozostałe (domeny, które te dane już mają, się nie liczą).

**Dodaj domeny** na karcie **Domeny** pyta, do których danych uwierzytelniających trafią domeny, i otwiera okno tych danych; osobnego okna już nie ma.

### Własny certyfikat

Użyj tej opcji, aby przesłać własny certyfikat TLS, dostarczony przez twój własny urząd certyfikacji.

### Urząd certyfikacji

Certyfikat zamówiony na serwerze ACME wystawia urząd wybrany w jego oknie: urząd instancji (oznaczony jako „domyślny”) albo inny urząd dodany przez administratora w Ustawieniach, Certyfikaty i TLS, w sekcji **Inne urzędy CA**. Lista pokazuje urząd każdego certyfikatu w kolumnie **CA**. **Wystaw ponownie** w menu certyfikatu zamawia go ponownie w innym urzędzie pod tą samą nazwą; jeśli się nie uda, obecny certyfikat zostaje. **Edytuj** przy certyfikacie ACME zmienia jego nazwy domen: certyfikat jest zamawiany ponownie w tym samym wpisie, okno ostrzega o nazwach, których hosty nadal używają, a błąd niczego nie zmienia.
