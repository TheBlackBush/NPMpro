## Was ist ein Weiterleitungs-Host?

Ein Weiterleitungs-Host schickt Besucher einer Domain an eine andere Adresse. Verwenden Sie ihn, wenn eine Seite die Domain wechselt und alte Links weiter funktionieren sollen, oder um `www` auf den Hauptnamen umzuleiten.

Verwenden Sie **Klonen** im Menü des Hosts, um einen Host in ein neues Fenster zum Hinzufügen zu kopieren. Die Kopie beginnt ohne die Domainnamen, weil eine Domain nur zu einem aktivierten Host gehören kann.

### Details

- **Domains**: die Namen, die weitergeleitet werden. Erforderlich. Wildcards sind für ein neues Zertifikat nur mit der DNS Challenge erlaubt. Das Feld schlägt die Domains deiner DNS-Zugangsdaten und die bereits verwendeten Namen vor. Jeder andere Name kann weiterhin getippt werden.
- **Beschreibung**: optional, eine Zeile (bis zu 255 Zeichen), die sagt, wofür der Host da ist. Sie erscheint in der Liste unter den Domains und die Suche findet sie.
- **Schema**: das Schema des Ziels. „beibehalten (wie in der Anfrage)“ ist der Standard und behält `http` oder `https` des Besuchs bei. Oder wählen Sie `http` oder `https`.
- **Ziel-Domain**: die Domain, an die Besucher geschickt werden, zum Beispiel `example.com`. Erforderlich.
- **HTTP-Code**: der Antwortcode. Standard 301 Moved permanently. Weitere Auswahl: 302 Moved temporarily, 303 See other, 307 Temporary redirect und 308 Permanent redirect. Verwenden Sie 301 oder 308, wenn der Umzug dauerhaft ist; Browser und Suchmaschinen merken sie sich.
- **Gruppe**: ein freies Label, das lange Listen übersichtlich hält. Wählen Sie eine verwendete aus oder tippen Sie einen neuen Namen.
- **Tags**: bis zu 10 Labels, zum Beispiel "Production" oder "Heimlabor". Tag eingeben und Enter drücken; die Tags, die schon an einem Host stehen, werden vorgeschlagen. Ein Klick auf einen Tag in der Liste zeigt nur Hosts mit diesem Tag.
- **Pfad beibehalten** (standardmäßig aus): hängt den ursprünglichen Pfad und die Query an das Ziel an. Damit geht `old.example/a?b=1` an `new.example/a?b=1`. Ohne landet jeder Besucher am Anfang des Ziels.

### DNS

- **Auf dem Tab Details**: eine **DNS**-Zeile fasst die Namen zusammen: wie viele diese Instanz erreichen, woandershin zeigen oder keine Adresse haben und wie viele noch nicht geprüft sind. **DNS-Tab öffnen** springt zum Tab.
- **Tab DNS**: eine Zeile pro Domainname mit seinem Status (ein Symbol und ein Wort) und, falls der Host einen hat, dem Eintrag, den NPMpro dafür führt. Ein neuer Host muss zuerst gespeichert werden, bevor seine Namen geprüft werden können.
- **Erneut prüfen**: liest das DNS der Namen noch einmal und zeigt, wann zuletzt geprüft wurde. Die Prüfung liest nur; sie ändert nichts.
- **Eintrag anlegen**: Benutzer, die DNS-Einträge verwalten dürfen, können einen Namen anhaken. Speichern legt dann seinen Eintrag beim DNS-Anbieter an, und die Zeile sagt, was angelegt wird. Kann NPMpro nicht bestätigen, dass dieser Server antwortet, bestätigen Sie, dass die Ports 80 und 443 ihn erreichen.
- **Zeilenmenü** (die drei Punkte): **Übernehmen und aktualisieren**, **Nicht anfassen** und **Beim Anbieter erneut löschen**, soweit sie für den Eintrag des Namens gelten.
- **Namen, die dieser Host nicht mehr hat**: Einträge von Namen, die aus dem Host entfernt wurden, mit denselben Aktionen.

NPMpro prüft die Namen des Hosts nach einem Speichern im Hintergrund, wenn der Host neu ist, sich seine Namen geändert haben oder sich seine DNS-Einträge geändert haben (bei einem Namen ein Haken gesetzt oder entfernt, oder ein Name umgewandelt); die Liste und dieser Tab zeigen das Ergebnis, sobald es vorliegt. Jedes andere Speichern prüft nicht erneut.

Ein Name, den eine Wildcard abdeckt (zum Beispiel `*.example.com`), kann die Wildcard nutzen oder einen eigenen Eintrag bekommen. Wählen Sie in einem neuen Host **Wildcard verwenden** (die Vorgabe: nichts wird angelegt) oder **Eigener Eintrag**. In einem gespeicherten Host legt **In eigenen Eintrag umwandeln** beim Speichern den eigenen Eintrag des Namens an; die Wildcard bleibt bestehen. **In Wildcard umwandeln** löscht beim Speichern den eigenen Eintrag, den NPMpro angelegt hat, sodass die Wildcard wieder antwortet; ein übernommener Eintrag wird nie gelöscht und hat daher kein In Wildcard umwandeln. Hält ein Name bereits einen anderen Eintrag, übernimmt **In eigenen Eintrag umwandeln** ihn im selben Speichern und schreibt die Adresse dieses Servers. Hält der Name mehrere Werte oder einen CNAME, entfernen Sie diese zuerst beim Anbieter. **Rückgängig** nimmt eine Umwandlung vor dem Speichern zurück.

Beim Anbieter ändert sich nichts, solange kein Name angehakt ist.

### TLS

- **TLS-Zertifikate**: Keines, Neues Zertifikat anfordern oder ein vorhandenes. Die Optionen darunter brauchen ein Zertifikat.
- **mTLS-Zertifikat**: eine Zertifizierungsstelle für Clientzertifikate. **mTLS optional machen** lässt Besucher ohne Clientzertifikat herein.
- **Erzwinge HTTPS**: leitet HTTP zuerst auf HTTPS um.
- **HTTP/3-Unterstützung**: erlaubt HTTP/3 (QUIC).
- **HSTS aktiviert (2 Jahre)**: braucht Erzwinge HTTPS. **HSTS für Subdomains + Preload** braucht HSTS.
- Für ein neues Zertifikat: **Schlüssel wiederverwenden (nicht empfohlen)** und **Nutze DNS Challenge**, mit Anbieter, Zugangsdaten und Wartezeit für die Propagierung in Sekunden.

Alle TLS-Optionen sind standardmäßig aus.

### Erweitert

Eigene nginx-Konfiguration, die im Server-Block des Hosts eingefügt wird. Nur Administratoren können sie ändern; andere Benutzer sehen sie schreibgeschützt.

### Ratenbegrenzung

Auf dem Tab **Erweitert**. Die Karte **Ratenbegrenzung** startet geschlossen und zeigt eine Zusammenfassung: **Aus** oder **Ein** mit Rate und Burst, dem Status und **Testlauf**. Der Schalter in ihrem Titel schaltet das Limit ein (jede Client-IP bekommt ein eigenes Limit, und Anfragen darüber erhalten einen Fehler) und öffnet die Karte. Es ist aus, bis Sie es einschalten.

- **Rate** und **Burst**: wie viele Anfragen pro Sekunde oder pro Minute ein Client senden darf und wie viele zusätzliche Anfragen darüber er auf einmal senden darf. **Voreinstellung** setzt gängige Werte.
- **Überschüssige Anfragen**: **Sofort bedienen**, **Alle verzögern** (bremst jede Anfrage über der Rate auf die Rate) oder **Verzögerung nach** (die ersten N Anfragen über der Rate werden sofort bedient, die späteren gebremst; N ist die Verzögerungszahl, von 1 bis zum Burst minus 1). Anfragen über den Burst hinaus werden abgewiesen.
- **Status**: abgewiesene Anfragen erhalten 429 Too Many Requests oder 503 Service Unavailable.
- **Ausnahmen** werden nie begrenzt; private Adressen werden nur begrenzt, wenn Sie **Auch private Adressen begrenzen** ankreuzen.
- **Nur zählen und protokollieren** zählt und protokolliert, weist aber nichts ab und führt nie zu einer CrowdSec-Sperre.

**Überschüssige Anfragen**, **Status**, **Nur zählen und protokollieren**, **Ausnahmen** und **Auch private Adressen begrenzen** stehen unter **Weitere Optionen**.

Hinter einem weiteren Proxy zuerst **Vertrauenswürdige Proxy-IPs** setzen (Einstellungen, Netzwerk), sonst teilen alle Besucher die Adresse des Proxys. Mehr im Wiki: Rate limiting und CrowdSec.
