## Was ist ein 404-Host?

Ein 404-Host ist ein Host-Setup, das eine 404-Seite anzeigt.

Dies kann nützlich sein, wenn Ihre Domain in Suchmaschinen gelistet ist und Sie
eine ansprechendere Fehlerseite bereitstellen oder den Suchindexern ausdrücklich mitteilen möchten, dass
die Domain-Seiten nicht mehr existieren.

Ein weiterer Vorteil dieses Hosts besteht darin, dass Sie die Protokolle für Zugriffe darauf verfolgen und
die Verweise anzeigen können.

Eine optionale **Beschreibung** (eine Zeile) sagt, wofür der Host da ist; sie erscheint in der Liste unter den Domains. **Tags** (bis zu 10) kennzeichnen den Host; ein Klick auf einen Tag in der Liste filtert danach.

**Seite** (404) bestimmt, was Besucher sehen: **Globale Einstellung** (die 404-Seite aus Einstellungen, Landing Pages), die **404-Fehlerseite** oder eine **Benutzerdefinierte Seite** nur für diesen Host (eine HTML-Datei einfügen oder hochladen).

### DNS

- **Auf dem Tab Details**: eine **DNS**-Zeile fasst die Namen zusammen: wie viele diese Instanz erreichen, woandershin zeigen oder keine Adresse haben und wie viele noch nicht geprüft sind. **DNS-Tab öffnen** springt zum Tab.
- **Tab DNS**: eine Zeile pro Domainname mit seinem Status (ein Symbol und ein Wort) und, falls der Host einen hat, dem Eintrag, den NPMpro dafür führt. Ein neuer Host muss zuerst gespeichert werden, bevor seine Namen geprüft werden können.
- **Erneut prüfen**: liest das DNS der Namen noch einmal und zeigt, wann zuletzt geprüft wurde. Die Prüfung liest nur; sie ändert nichts.
- **Eintrag anlegen**: Benutzer, die DNS-Einträge verwalten dürfen, können einen Namen anhaken. Speichern legt dann seinen Eintrag beim DNS-Anbieter an, und die Zeile sagt, was angelegt wird. Kann NPMpro nicht bestätigen, dass dieser Server antwortet, bestätigen Sie, dass die Ports 80 und 443 ihn erreichen.
- **Zeilenmenü** (die drei Punkte): **Übernehmen und aktualisieren**, **Nicht anfassen** und **Beim Anbieter erneut löschen**, soweit sie für den Eintrag des Namens gelten.
- **Namen, die dieser Host nicht mehr hat**: Einträge von Namen, die aus dem Host entfernt wurden, mit denselben Aktionen.

Beim Anbieter ändert sich nichts, solange kein Name angehakt ist.
