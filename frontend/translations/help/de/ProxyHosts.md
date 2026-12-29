## Was ist ein Proxy-Host?

Ein Proxy-Host ist die Eingangstür eines Webdienstes. Besucher öffnen Ihre Domain in NPMpro, und NPMpro leitet die Anfrage an den dahinterliegenden Dienst weiter. Er kann auch TLS (HTTPS) für Dienste ergänzen, die selbst keines haben. Proxy-Hosts sind die häufigste Verwendung von NPMpro.

Verwenden Sie **Klonen** im Menü des Hosts, um einen Host in ein neues Fenster zum Hinzufügen zu kopieren. Die Kopie beginnt ohne die Domainnamen, weil eine Domain nur zu einem aktivierten Host gehören kann.

### Details

- **Domains**: die Namen, die Besucher verwenden. Erforderlich. Für ein neues Zertifikat brauchen Wildcards (`*.example.com`) die DNS Challenge. Das Feld schlägt die Domains deiner DNS-Zugangsdaten und die bereits verwendeten Namen vor. Jeder andere Name kann weiterhin getippt werden.
- **Beschreibung**: optional, eine Zeile (bis zu 255 Zeichen), die sagt, wofür der Host da ist. Sie erscheint in der Liste unter den Domains und die Suche findet sie.
- **Schema**: wie NPMpro mit dem Dienst spricht: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (Dateien oder PHP aus einem Ordner ausliefern) oder `empty` (kein Upstream). Standard `http://`. Eine Änderung des Schemas schaltet Optionen aus, die nicht dazu passen.
- **Forward Hostname / IP / Pfad**: die Adresse des Dienstes. Sie können einen Unterpfad angeben, zum Beispiel `127.0.0.1/path`. Bei `path` geben Sie stattdessen einen Ordner an. Binden Sie Ihre Dateien unter `/var/www` ein; nur Administratoren können einen Ordner außerhalb davon verwenden. Ein Name, der mit `cu_` beginnt, verweist auf Ihren eigenen nginx-Upstream-Block (siehe Load balancing im Wiki).
- **Ziel-Port**: optional. Bei `path` ist es die PHP-Version.
- **Gruppe**: ein freies Label, das lange Listen übersichtlich hält.
- **Tags**: bis zu 10 Labels, zum Beispiel "Production" oder "Heimlabor". Tag eingeben und Enter drücken; die Tags, die schon an einem Host stehen, werden vorgeschlagen. Ein Klick auf einen Tag in der Liste zeigt nur Hosts mit diesem Tag.
- **Optionen** (alle standardmäßig aus):
  - **noindex-Header senden und einige Bot-User-Agents blockieren**: bittet Suchmaschinen, die Seite nicht zu indexieren, und blockiert einige Crawler.
  - **Crowdsec Appsec deaktivieren**: schaltet CrowdSec AppSec nur für diesen Host ab. Wirkt nur, wenn AppSec eingerichtet ist.
  - **Bot-Erkennung deaktivieren**: schaltet nur die Bot-Erkennung von CrowdSec ab, für Hosts, mit denen sich Apps verbinden. Die anderen AppSec-Prüfungen bleiben an. Dafür braucht CrowdSec eine kleine Regel; fehlt sie, ist der Schalter für Administratoren ausgegraut, mit einem Link zu den Schritten. Jeder benutzerdefinierte Pfad hat seinen eigenen Schalter.
  - **Request Buffering deaktivieren**: für http- und https-Upstreams. Lassen Sie das Buffering an, außer Sie laden große Dateien über eine schnelle, stabile Verbindung hoch. Wenn Sie das Request Buffering ausschalten, wird auch AppSec ausgeschaltet.
  - **Komprimierung durch Upstream aktivieren**: lässt den Dienst seine Antworten selbst komprimieren. Lassen Sie es aus, außer der Dienst braucht es. Nicht für `path` und `empty`.
  - **fancyindex aktivieren**: zeigt eine Dateiliste, wenn ein Ordner keine Indexdatei hat. Nur für `path`.
- **Response Buffering**: wie die Antworten des Dienstes beim Client ankommen, für http- und https-Upstreams. **An (automatisch)** (Standard) passt für die meisten Dienste. **Nur RAM** schreibt Antworten nie auf die Festplatte. **Aus** reicht sie weiter, sobald sie ankommen, für Live-Streams und Server-Sent Events. Bei **(automatisch)** kann der Dienst es für eine Antwort mit dem Header `X-Accel-Buffering` umschalten; **(erzwungen)** ignoriert diesen Header. Jede eigene Location hat ihre eigene Auswahl.
- **X-Frame-Options**: `SAMEORIGIN` (Standard), `DENY`, `none` (entfernt den Header) oder `upstream` (behält, was der Dienst sendet).
- **Auth Request**: setzt eine Anmeldung oder Bot-Prüfung vor den Host (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Standard `none`. **Auth-Request-Upstream** ist optional; leer verwendet den Standard aus Einstellungen, Forward-Authentifizierung.
- **Globale Zugriffslisten**: **Öffentlich** (Standard, keine Anmeldung) oder **Benutzerdefiniert**, eine oder mehrere Zugriffslisten.

Websockets sind immer aktiv.

### DNS

- **Auf dem Tab Details**: eine **DNS**-Zeile fasst die Namen zusammen: wie viele diese Instanz erreichen, woandershin zeigen oder keine Adresse haben und wie viele noch nicht geprüft sind. **DNS-Tab öffnen** springt zum Tab.
- **Tab DNS**: eine Zeile pro Domainname mit seinem Status (ein Symbol und ein Wort) und, falls der Host einen hat, dem Eintrag, den NPMpro dafür führt. Ein neuer Host muss zuerst gespeichert werden, bevor seine Namen geprüft werden können.
- **Erneut prüfen**: liest das DNS der Namen noch einmal und zeigt, wann zuletzt geprüft wurde. Die Prüfung liest nur; sie ändert nichts.
- **Eintrag anlegen**: Benutzer, die DNS-Einträge verwalten dürfen, können einen Namen anhaken. Speichern legt dann seinen Eintrag beim DNS-Anbieter an, und die Zeile sagt, was angelegt wird. Kann NPMpro nicht bestätigen, dass dieser Server antwortet, bestätigen Sie, dass die Ports 80 und 443 ihn erreichen.
- **Zeilenmenü** (die drei Punkte): **Aktuell halten** (öffnet das Fenster des Dynamic-DNS-Eintrags für den Namen), **Übernehmen und aktualisieren**, **Nicht anfassen** und **Beim Anbieter erneut löschen**, soweit sie für den Eintrag des Namens gelten.
- **Namen, die dieser Host nicht mehr hat**: Einträge von Namen, die aus dem Host entfernt wurden, mit denselben Aktionen.

NPMpro prüft die Namen des Hosts nach einem Speichern im Hintergrund, wenn der Host neu ist, sich seine Namen geändert haben oder sich seine DNS-Einträge geändert haben (bei einem Namen ein Haken gesetzt oder entfernt, oder ein Name umgewandelt); die Liste und dieser Tab zeigen das Ergebnis, sobald es vorliegt. Jedes andere Speichern prüft nicht erneut.

Ein Name, den eine Wildcard abdeckt (zum Beispiel `*.example.com`), kann die Wildcard nutzen oder einen eigenen Eintrag bekommen. Wählen Sie in einem neuen Host **Wildcard verwenden** (die Vorgabe: nichts wird angelegt) oder **Eigener Eintrag**. In einem gespeicherten Host legt **In eigenen Eintrag umwandeln** beim Speichern den eigenen Eintrag des Namens an; die Wildcard bleibt bestehen. **In Wildcard umwandeln** löscht beim Speichern den eigenen Eintrag, den NPMpro angelegt hat, sodass die Wildcard wieder antwortet; ein übernommener Eintrag wird nie gelöscht und hat daher kein In Wildcard umwandeln. Hält ein Name bereits einen anderen Eintrag, übernimmt **In eigenen Eintrag umwandeln** ihn im selben Speichern und schreibt die Adresse dieses Servers. Hält der Name mehrere Werte oder einen CNAME, entfernen Sie diese zuerst beim Anbieter. **Rückgängig** nimmt eine Umwandlung vor dem Speichern zurück.

Beim Anbieter ändert sich nichts, solange kein Name angehakt ist.

### Benutzerdefinierte Pfade

Eine Location leitet einen Pfad des Hosts (zum Beispiel `/api/`) an einen anderen Dienst weiter. Jede hat **Aktiviert**, einen Pfad mit optionalem Match-Typ (`=`, `~`, `~*`, `^~` oder `@`), ein eigenes Schema, einen eigenen Host, Port, eigene Optionen, einen eigenen Auth Request und eigene Zugriffslisten. Ihre Zugriffsliste kann **Global** sein, dann gelten die Listen des Hosts. Sie erbt den Auth Request des Hosts nicht. Hängen Sie an einen Pfad einen Schrägstrich an, außer Sie wollen Präfix-Matching. Administratoren können mit dem Zahnrad-Button eine eigene nginx-Konfiguration pro Location hinzufügen.

### Load Balancing

**Server hinzufügen** unter der Weiterleitungszeile schickt einen Host (oder eine benutzerdefinierte Location) an mehr als einen Server. Die Auswahl **Methode** erscheint ab zwei Servern:

- **Round Robin**: die Server kommen reihum dran (Standard).
- **Wenigste Verbindungen**: die nächste Anfrage geht an den Server mit den wenigsten offenen Verbindungen. Gut für lange Anfragen und Websockets.
- **IP-Hash**: dieselbe Client-Adresse landet immer beim selben Server. Gut für Apps, die Sitzungen auf einem Server halten.
- **Hash**: dasselbe, aber über die Client-Adresse, die Anfrage-URI oder den Hostnamen.
- **Zufällig (zwei Auswahlen)**: wählt zwei Server zufällig und nimmt den mit weniger Verbindungen.

Jeder Server hat die Optionen **Gewicht** (ein größeres Gewicht erhält mehr Anfragen), **Max. Fehlversuche** und **Fail-Timeout**, **Backup** (erhält nur Anfragen, wenn die anderen Server nicht verfügbar sind) und **Down** (erhält keine Anfragen). Backup wird bei IP-Hash, Hash und Zufällig abgelehnt.

Server werden nach fehlgeschlagenen Anfragen (max. Fehlversuche innerhalb des Fail-Timeouts) aus der Verteilung genommen und kehren nach dem Fail-Timeout zurück. NPMpro sendet keine Health-Checks.

Jeder Server verwendet das Schema und den Pfad des Hosts. Weitere Server sind beim Schema `path` oder `empty` nicht möglich, ebenso nicht bei einem Forward-Host mit `cu_` oder Variable (`$`). Solange das Request Buffering aus ist (**Request Buffering deaktivieren**), kann ein Anfragekörper nicht an einem anderen Server wiederholt werden. Ein eigener `cu_`-Upstream bleibt für fortgeschrittene Setups möglich (siehe Load balancing im Wiki).

### TLS

- **TLS-Zertifikate**: Keines, Neues Zertifikat anfordern oder ein vorhandenes. Die Optionen darunter brauchen ein Zertifikat.
- **mTLS-Zertifikat**: eine Zertifizierungsstelle für Clientzertifikate. **mTLS optional machen** lässt Besucher ohne Zertifikat herein. **Auth Request bei mTLS überspringen** lässt Besucher mit einem gültigen Zertifikat den Auth Request überspringen.
- **Erzwinge HTTPS** leitet HTTP auf HTTPS um. **HTTP/3-Unterstützung** erlaubt HTTP/3 (QUIC).
- **HSTS aktiviert (2 Jahre)**: braucht Erzwinge HTTPS. **HSTS für Subdomains + Preload** braucht HSTS.
- Für ein neues Zertifikat: **Schlüssel wiederverwenden (nicht empfohlen)** und **Nutze DNS Challenge**, mit Anbieter, Zugangsdaten und Wartezeit für die Propagierung in Sekunden.

### Seiten

**Wartungsmodus** zeigt jedem Besucher dieses Hosts die Wartungsseite (503), außer den Prüfungen von Let's Encrypt; schalten Sie ihn aus, um die Website zurückzubringen. **Seite nicht gefunden** (404), **Upstream-Fehler** (502, 503, 504) und **Wartung** (503) bestimmen, was Besucher sehen: **Globale Einstellung** (die Seite aus Einstellungen, Landing Pages), die NPMpro-Version dieser Seite (**404-Fehlerseite**, **Seite „Website nicht erreichbar“**, **Wartungsseite**), eine **Benutzerdefinierte Seite** nur für diesen Host (eine HTML-Datei einfügen oder hochladen) oder die eigene Antwort der Website. „Der eigene Fehler des Upstreams“ lässt die JSON-Fehler einer API unverändert. Ein 401 oder 403 vom Upstream selbst wird immer durchgereicht.

### Erweitert

Eigene nginx-Konfiguration für den ganzen Host (Server-Block) und für die Haupt-Location `location /`. Nur Administratoren können sie ändern.

### Ratenbegrenzung

Auf dem Tab **Erweitert**. Die Karte **Ratenbegrenzung** startet geschlossen und zeigt eine Zusammenfassung: **Aus** oder **Ein** mit Rate und Burst, dem Status und **Testlauf**. Der Schalter in ihrem Titel schaltet das Limit ein (jede Client-IP bekommt ein eigenes Limit, und Anfragen darüber erhalten einen Fehler) und öffnet die Karte. Das Limit ist aus, bis Sie es einschalten.

- **Voreinstellung**: Streng, Normal, Großzügig oder API setzen Rate, Burst und Behandlung überschüssiger Anfragen. Ändern Sie einen Wert von Hand, wechselt die Voreinstellung zu Benutzerdefiniert.
- **Rate**: wie viele Anfragen pro Sekunde oder pro Minute ein Client senden darf.
- **Burst**: zusätzliche Anfragen über der Rate, die ein Client auf einmal senden darf (0 bis 10000). Anfragen über den Burst hinaus werden abgewiesen.
- **Voreinstellung**, **Rate** und **Burst** stehen zuerst. **Weitere Optionen** enthält den Rest und zeigt auf seiner Zeile, was darin steht; es öffnet sich von selbst, wenn einer seiner Werte nicht dem Standard entspricht (die Voreinstellung **API** setzt **Verzögerung nach**) und wenn ein Speichern wegen eines dieser Werte abgelehnt wird.
- **Überschüssige Anfragen**: was mit Anfragen im Burst geschieht. **Sofort bedienen** bedient sie sofort. **Alle verzögern** bremst jede Anfrage über der Rate auf die Rate. **Verzögerung nach** bedient die ersten N Anfragen über der Rate sofort und bremst die späteren; N ist die Verzögerungszahl, von 1 bis zum Burst minus 1.
- **Status**: abgewiesene Anfragen erhalten 429 Too Many Requests oder 503 Service Unavailable. Bei 503 sehen Besucher die Upstream-Fehlerseite des Hosts, wenn eine gesetzt ist.
- **Ausnahmen**: IP-Adressen oder CIDR-Bereiche (eine pro Zeile, höchstens 100), die nie begrenzt werden.
- **Auch private Adressen begrenzen**: standardmäßig aus, private und lokale Adressen werden also nie begrenzt, wie bei den Länderregeln.
- **Nur zählen und protokollieren** (Testlauf): zählt und protokolliert, weist aber nichts ab, sodass Sie ein Limit zuerst ausprobieren können. Zeilen aus dem Testlauf führen nie zu einer CrowdSec-Sperre.

Hinter einem weiteren Proxy zuerst **Vertrauenswürdige Proxy-IPs** setzen (Einstellungen, Netzwerk). Sonst teilen alle Besucher die Adresse des Proxys und ein Limit trifft alle.

Jeder eigene Pfad hat eine Auswahl **Limit**: **Limit des Hosts**, **Eigenes Limit** (eigene Rate, eigener Burst und der Rest) oder **Kein Limit**. Schalten Sie zuerst das Limit des Hosts ein, um das Limit eines Pfads zu setzen. Bei **Eigenes Limit** steht **Überschüssige Anfragen** unter **Weitere Optionen**.

CrowdSec kann Clients sperren, die ein Limit immer wieder erreichen (Szenario nginx-req-limit-exceeded): Fügen Sie das nginx-Fehlerprotokoll zur Acquisition hinzu. Mehr im Wiki: Rate limiting und CrowdSec.
