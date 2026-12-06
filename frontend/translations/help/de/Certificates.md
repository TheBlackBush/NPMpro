## Hilfe zu Zertifikaten

### HTTP-Zertifikat

Ein HTTP-validiertes Zertifikat bedeutet, dass Certbot-Server
versuchen, Ihre Domains über HTTP (nicht HTTPS!) zu erreichen, und wenn dies erfolgreich ist,
stellen sie Ihr Zertifikat aus.

Für diese Methode müssen Sie einen _Proxy-Host_ für Ihre Domain(s) erstellen, der
über HTTP zugänglich ist und auf diese Nginx-Installation verweist. Nachdem ein Zertifikat
ausgestellt wurde, können Sie den _Proxy-Host_ so ändern, dass dieses Zertifikat auch für HTTPS-Verbindungen
verwendet wird. Der _Proxy-Host_ muss jedoch weiterhin für den HTTP-Zugriff konfiguriert sein,
 damit das Zertifikat erneuert werden kann.

Dieser Prozess unterstützt keine Wildcard-Domains.

### DNS-Zertifikat

Für ein DNS-validiertes Zertifikat müssen Sie ein DNS-Provider-Plugin verwenden. Dieser DNS-
Provider wird verwendet, um temporäre Einträge auf Ihrer Domain zu erstellen. Anschließend fragt Certbot
diese Einträge ab, um sicherzustellen, dass Sie der Eigentümer sind. Bei Erfolg wird
Ihr Zertifikat ausgestellt.

Sie müssen vor der Beantragung dieser Art von Zertifikat keinen _Proxy-Host_ erstellen.
Sie müssen Ihren _Proxy-Host_ auch nicht für den HTTP-Zugriff konfigurieren.

Dieser Prozess unterstützt Wildcard-Domains.

#### Gespeicherte DNS-Zugangsdaten

Die Zugangsdaten für Ihren DNS-Provider werden getrennt vom Zertifikat gespeichert, im
Tab _DNS-Zugangsdaten_ der Zertifikate-Seite. Ein Zertifikat wählt dann nur einen der
gespeicherten Zugangsdaten aus, sodass mehrere Zertifikate sie gemeinsam nutzen können.

Geheimnisse werden verschlüsselt gespeichert und nie wieder angezeigt. Wenn Sie Zugangsdaten bearbeiten,
lassen Sie ein Geheimnis leer, um den gespeicherten Wert zu behalten. Der Schlüssel für die Verschlüsselung ist die Datei
`/data/npmpro/secret.key` (oder die Variable `SECRET_KEY`). Sichern Sie sie zusammen mit der Datenbank, sonst
können die gespeicherten Zugangsdaten nach einer Wiederherstellung nicht gelesen werden.

Provider ohne Formular verwenden das INI-Textfeld, in das Sie den Inhalt der
Zugangsdaten-Datei für diesen Provider einfügen.

**Testen** im Fenster der Zugangsdaten prüft den Schlüssel vor dem Speichern, bei neuen wie bei gespeicherten Zugangsdaten. Es wird nur beim Anbieter gelesen; vor dem Speichern wird nichts abgelegt, und der Hinweis "Getestet ..., noch nicht gespeichert" erscheint bei neuen oder geänderten Zugangsdaten, während gespeicherte, unveränderte Zugangsdaten nur die Testzeit zeigen. Anbieter ohne Lesezugriff lassen sich nicht testen.

#### Domains

Zugangsdaten führen die Domains (DNS-Zonen) auf, die sie verwalten, zum Beispiel `example.com`. Der Tab **Domains** der Seite Zertifikate listet die Domains aller Ihrer Zugangsdaten auf.

Das Feld **Domains** schlägt die Domains deiner DNS-Zugangsdaten und die Namen vor, die Hosts und Zertifikate schon verwenden (die Namen eines Streams stammen aus seinem Zertifikat). Jeder andere Name lässt sich weiterhin eintippen: `<Name> hinzufügen` steht an erster Stelle, und Enter fügt den getippten Namen hinzu.

Bei der DNS-Challenge schlägt das Fenster die DNS-Zugangsdaten vor, deren Domains alle Namen abdecken, und nennt den Grund. Du kannst sie jederzeit ändern, und von dir selbst gewählte Zugangsdaten bleiben erhalten.

**Domains laden** im Feld **Domains** des Fensters der Zugangsdaten listet die Domains des Anbieters mit einem Aufruf auf. Haken Sie die an, die diese Zugangsdaten verwalten; das Eintippen eines Namens funktioniert weiterhin. Eine Domain, die zu anderen Zugangsdaten gehört, lässt sich nicht auswählen, und es werden höchstens 100 Domains gleichzeitig angezeigt (tippen Sie einen Teil des Namens, um die übrigen zu finden). Text, den Sie zum Suchen eingeben, ist nur ein Filter: Drücken Sie die Eingabetaste, um ihn als Namen hinzuzufügen. Ein Speichern fügt höchstens 100 neue Domains hinzu; speichern Sie und fügen Sie dann die übrigen hinzu (die Domains, die die Zugangsdaten schon haben, zählen nicht).

**Domains hinzufügen** im Tab **Domains** fragt, zu welchen Zugangsdaten die Domains gehören, und öffnet deren Fenster; ein eigenes Fenster dafür gibt es nicht mehr.

### Benutzerdefiniertes Zertifikat

Verwenden Sie diese Option, um Ihr eigenes TLS-Zertifikat hochzuladen, das Ihnen von Ihrer eigenen
Zertifizierungsstelle bereitgestellt wurde.

### Zertifizierungsstelle

Ein bei einem ACME-Server angefordertes Zertifikat wird von der CA ausgestellt, die in seinem Fenster gewählt ist: der CA der Instanz (mit „Standard“ markiert) oder einer weiteren CA, die ein Administrator in den Einstellungen unter Zertifikate & TLS bei **Weitere CAs** hinzugefügt hat. Die Liste zeigt die CA jedes Zertifikats in der Spalte **CA**. **Neu ausstellen** im Menü des Zertifikats fordert es unter demselben Namen bei einer anderen CA erneut an; schlägt das fehl, bleibt das aktuelle Zertifikat erhalten. **Bearbeiten** bei einem ACME-Zertifikat ändert seine Domainnamen: Das Zertifikat wird unter demselben Eintrag neu angefordert, das Fenster warnt vor Namen, die Hosts noch verwenden, und ein Fehler ändert nichts.
