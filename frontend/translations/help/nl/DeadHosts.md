## Wat is een 404 Host?

Een 404 Host is gewoon een host setup die een 404 pagina toont.

Dit kan handig zijn wanneer uw domein in zoekmachines wordt vermeld en u een mooiere foutpagina wilt aanbieden of specifiek om de zoekindexers te informeren dat de domeinpagina's niet meer bestaan.

Een ander voordeel van het hebben van deze host is het volgen van de logboeken voor treffers en het bekijken van de verwijzers.

Een optionele **Beschrijving** (één regel) zegt waar de host voor dient; ze staat in de lijst onder de domeinnamen. **Tags** (maximaal 10) labelen de host; klik op een tag in de lijst om erop te filteren.

**Pagina** (404) kiest wat bezoekers zien: **Globale instelling** (de 404-pagina van Instellingen, Landingspagina's), de **404-foutpagina** of een **Aangepaste pagina** alleen voor deze host (plak of upload één HTML-bestand).

### DNS

- **Op het tabblad Details**: een **DNS**-regel vat de namen samen: hoeveel er deze instantie bereiken, elders naartoe wijzen of geen adres hebben, en hoeveel nog niet gecontroleerd zijn. **DNS-tab openen** gaat naar het tabblad.
- **Tabblad DNS**: één rij per domeinnaam met de status (een pictogram en een woord) en, als de host er een heeft, het record dat NPMpro ervoor bijhoudt. Een nieuwe host moet eerst worden opgeslagen voordat zijn namen gecontroleerd kunnen worden.
- **Opnieuw controleren**: leest de DNS van de namen opnieuw en toont wanneer ze voor het laatst zijn gecontroleerd. De controle leest alleen; ze wijzigt niets.
- **Record aanmaken**: gebruikers die DNS-records mogen beheren, kunnen een naam aanvinken. Opslaan maakt dan zijn record aan bij de DNS-provider, en de rij zegt wat er wordt aangemaakt. Kan NPMpro niet bevestigen dat deze server antwoordt, dan bevestig je zelf dat poort 80 en 443 hem bereiken.
- **Rijmenu** (de drie puntjes): **Overnemen en bijwerken**, **Met rust laten** en **Opnieuw bij de provider verwijderen**, voor zover ze gelden voor het record van de naam.
- **Namen die deze host niet meer heeft**: records van namen die uit de host zijn gehaald, met dezelfde acties.

NPMpro controleert de namen van de host op de achtergrond na een opslag wanneer de host nieuw is, de namen zijn gewijzigd of de DNS-records zijn gewijzigd (een naam aangevinkt, uitgevinkt of omgezet); de lijst en dit tabblad tonen het resultaat zodra het klaar is. Elke andere opslag controleert niet opnieuw.

Een naam die door een wildcard (bijvoorbeeld `*.example.com`) wordt gedekt, kan de wildcard gebruiken of een eigen record krijgen. Kies in een nieuwe host **Wildcard gebruiken** (de standaard: er wordt niets aangemaakt) of **Eigen record**. In een opgeslagen host maakt **Omzetten naar eigen record** bij het opslaan het eigen record van de naam aan; de wildcard blijft bestaan. **Omzetten naar wildcard** verwijdert bij het opslaan het eigen record dat NPMpro heeft aangemaakt, zodat de wildcard weer antwoordt; een overgenomen record wordt nooit verwijderd en heeft dus geen Omzetten naar wildcard. Als een naam al een ander record heeft, neemt **Omzetten naar eigen record** het in dezelfde opslag over en schrijft het het adres van deze server. Heeft de naam meerdere waarden of een CNAME, verwijder die dan eerst bij de provider. **Ongedaan maken** draait een omzetting terug vóór het opslaan.

Er verandert niets bij de provider zolang geen naam is aangevinkt.

### Limiet

Op het tabblad **Geavanceerd**. De kaart **Limiet** start gesloten en toont een samenvatting: **Uit**, of **Aan** met de snelheid en burst, de status en **proefrun**. De schakelaar in de titel zet de limiet aan (elk client-IP krijgt een eigen limiet, en verzoeken daarboven krijgen een fout) en opent de kaart. Staat uit tot u het aanzet.

- **Snelheid** en **Burst**: hoeveel verzoeken per seconde of per minuut één client mag sturen en hoeveel extra verzoeken in één keer. **Voorinstelling** vult gangbare waarden in.
- **Overtollige verzoeken**: **Direct afhandelen**, **Alles vertragen** (remt elk verzoek boven de snelheid af tot de snelheid) of **Vertraging na** (de eerste N verzoeken boven de snelheid worden meteen afgehandeld en de latere vertraagd; N is het vertragingsgetal, van 1 tot de burst min 1). Verzoeken voorbij de burst worden geweigerd.
- **Status**: geweigerde verzoeken krijgen 429 Too Many Requests of 503 Service Unavailable.
- **Uitzonderingen** worden nooit beperkt; privéadressen alleen als u **Ook privéadressen beperken** aanvinkt.
- **Alleen tellen en loggen** telt en logt maar weigert niets, en leidt nooit tot een CrowdSec-ban.

**Overtollige verzoeken**, **Status**, **Alleen tellen en loggen**, **Uitzonderingen** en **Ook privéadressen beperken** staan onder **Meer opties**.

Stel achter een andere proxy eerst **Vertrouwde proxy-IP's** in (Instellingen, Netwerk), anders delen alle bezoekers het adres van de proxy. Meer in de wiki: Rate limiting en CrowdSec.
