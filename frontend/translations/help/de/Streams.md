## Was ist ein Stream?

Ein Stream ist eine relativ neue Funktion von Nginx, die dazu dient, TCP/UDP-Datenverkehr
direkt an einen anderen Computer im Netzwerk weiterzuleiten.

Wenn Sie Spielserver, FTP- oder SSH-Server betreiben, kann dies sehr nützlich sein.

**Tags** (bis zu 10) kennzeichnen den Host; ein Klick auf einen Tag in der Liste filtert danach.

### Load Balancing

**Server hinzufügen** unter der Weiterleitungszeile schickt einen Stream an mehr als einen Server. Die Auswahl **Methode** erscheint ab zwei Servern:

- **Round Robin**: die Server kommen reihum dran (Standard).
- **Wenigste Verbindungen**: die nächste Verbindung geht an den Server mit den wenigsten offenen Verbindungen. Gut für langlebige Verbindungen.
- **Hash**: dieselbe Client-Adresse landet immer beim selben Server.
- **Zufällig (zwei Auswahlen)**: wählt zwei Server zufällig und nimmt den mit weniger Verbindungen.

Jeder Server hat die Optionen **Gewicht** (ein größeres Gewicht erhält mehr Verbindungen), **Max. Fehlversuche** und **Fail-Timeout**, **Backup** (erhält nur Verbindungen, wenn die anderen Server nicht verfügbar sind) und **Down** (erhält keine Verbindungen). Backup wird bei Hash und Zufällig abgelehnt. Jeder Server braucht einen Port, auch der Weiterleitungsport (ein `unix:`-Socket hat keinen).

Server werden nach fehlgeschlagenen Anfragen (max. Fehlversuche innerhalb des Fail-Timeouts) aus der Verteilung genommen und kehren nach dem Fail-Timeout zurück. NPMpro sendet keine Health-Checks.

TCP und UDP funktionieren gleich; UDP verteilt pro Client-Sitzung von Datagrammen. TLS zum Upstream und das Proxy-Protokoll gelten für jeden Server gleich. Weitere Server sind bei einem Stream auf `$server_port` nicht möglich, ebenso nicht, wenn der Forward-Host ein `cu_`-Name ist oder eine Variable (`$`) enthält; beim Wechsel des Forward-Ports auf `$server_port` werden sie mit einem Hinweis entfernt. Ein eigener `cu_`-Upstream bleibt für fortgeschrittene Setups möglich (siehe Load balancing im Wiki).

### Verbindungslimit

Auf dem Tab Erweitert startet die Karte **Verbindungslimit** geschlossen mit einer Zusammenfassung (**Aus** oder **Ein** mit den Verbindungen und **Testlauf**); der Schalter in ihrem Titel schaltet das Limit ein und öffnet sie, um zu begrenzen, wie viele Verbindungen eine Client-IP gleichzeitig zum Stream offen halten kann. Verbindungen über **Max. Verbindungen pro Client-IP** werden geschlossen. TCP-Verbindungen und UDP-Sitzungen werden getrennt gezählt. Ein Stream sieht die Adresse des Clients, der sich mit ihm verbindet, nie `X-Forwarded-For`: Hinter einem TCP-Proxy oder Load Balancer teilen sich alle Clients eine Adresse und ein Limit. **Nur zählen und protokollieren** protokolliert, was abgelehnt würde, und blockiert niemanden. Kein CrowdSec-Szenario liest diese Zeilen. Mehr im Wiki: Rate limiting (Streams).
