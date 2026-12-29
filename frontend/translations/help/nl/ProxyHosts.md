## Wat is een Proxy Host?

Een Proxy Host is de voordeur van een webdienst. Bezoekers openen uw domein in NPMpro, en NPMpro stuurt het verzoek door naar de dienst erachter. Hij kan ook TLS (HTTPS) toevoegen voor diensten die zelf geen TLS hebben. Proxy Hosts zijn de meest voorkomende toepassing van NPMpro.

Gebruik **Dupliceren** in het menu van de host om een host naar een nieuw venster Toevoegen te kopiëren. De kopie begint zonder de domeinnamen, omdat een domein maar bij één ingeschakelde host kan horen.

### Details

- **Domeinnamen**: de namen die bezoekers gebruiken. Verplicht. Voor een nieuw certificaat hebben wildcards (`*.example.com`) de DNS-challenge nodig. Het veld stelt de domeinen van je DNS-inloggegevens en de al gebruikte namen voor. Elke andere naam kun je nog steeds typen.
- **Beschrijving**: optioneel, één regel (maximaal 255 tekens) die zegt waar de host voor dient. Ze staat in de lijst onder de domeinnamen en de zoekfunctie vindt haar.
- **Schema**: hoe NPMpro met de dienst praat: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (bestanden of PHP uit een map aanbieden) of `empty` (geen upstream). Standaard `http://`. Een wijziging van het schema schakelt opties uit die er niet bij passen.
- **Hostname / IP / Path Doorsturen**: het adres van de dienst. U kunt een subpad toevoegen, bijvoorbeeld `127.0.0.1/path`. Bij `path` voert u in plaats daarvan een map in. Koppel uw bestanden onder `/var/www`; alleen beheerders kunnen een map daarbuiten gebruiken. Een naam die met `cu_` begint, verwijst naar uw eigen nginx-upstreamblok (zie Load balancing in de wiki).
- **Poort doorsturen**: optioneel. Bij `path` is het de PHP-versie.
- **Groep**: een vrij label dat lange lijsten overzichtelijk houdt.
- **Tags**: tot 10 labels, bijvoorbeeld "Productie" of "thuislab". Typ een tag en druk op Enter; de tags die al op een host zijn gebruikt, worden voorgesteld. Klik op een tag in de lijst om alleen hosts met die tag te tonen.
- **Opties** (allemaal standaard uit):
  - **Noindex-header versturen en sommige bot user agents blokkeren**: vraagt zoekmachines de site niet te indexeren en blokkeert enkele crawlers.
  - **Crowdsec Appsec uitschakelen**: schakelt CrowdSec AppSec alleen voor deze host uit. Werkt alleen als AppSec is ingesteld.
  - **Botdetectie uitschakelen**: schakelt alleen de botdetectie van CrowdSec uit, voor hosts waarmee apps verbinden. De andere AppSec-controles blijven aan. Hiervoor is een kleine regel in CrowdSec nodig; zolang die ontbreekt, is de schakelaar voor beheerders grijs, met een link naar de stappen. Elke aangepaste locatie heeft een eigen schakelaar.
  - **Request Buffering uitschakelen**: voor http- en https-upstreams. Laat buffering aan, tenzij u grote bestanden uploadt over een snelle, stabiele verbinding. Als u request buffering uitschakelt, gaat ook AppSec uit.
  - **Upstream-compressie inschakelen**: laat de dienst zijn eigen antwoorden comprimeren. Laat het uit tenzij de dienst het nodig heeft. Niet voor `path` en `empty`.
  - **Fancyindex inschakelen**: toont een bestandslijst als een map geen indexbestand heeft. Alleen voor `path`.
- **Response Buffering**: hoe de antwoorden van de dienst bij de client aankomen, voor http- en https-upstreams. **Aan (automatisch)** (standaard) past bij de meeste diensten. **Alleen RAM** schrijft antwoorden nooit naar schijf. **Uit** geeft ze door zodra ze binnenkomen, voor live streams en server-sent events. Bij **(automatisch)** kan de dienst het voor één antwoord omschakelen met de header `X-Accel-Buffering`; **(geforceerd)** negeert die header. Elke eigen location heeft een eigen keuze.
- **X-Frame-Options**: `SAMEORIGIN` (standaard), `DENY`, `none` (verwijdert de header) of `upstream` (behoudt wat de dienst stuurt).
- **Auth-verzoeken**: zet een login of botcontrole voor de host (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Standaard `none`. **Upstream Auth-verzoeken** is optioneel; leeg gebruikt de standaard uit Instellingen, Forward-authenticatie.
- **Globale toegangslijst**: **Publiekelijk toegankelijk** (standaard, geen login) of **Aangepast**, een of meer toegangslijsten.

Websockets staan altijd aan.

### DNS

- **Op het tabblad Details**: een **DNS**-regel vat de namen samen: hoeveel er deze instantie bereiken, elders naartoe wijzen of geen adres hebben, en hoeveel nog niet gecontroleerd zijn. **DNS-tab openen** gaat naar het tabblad.
- **Tabblad DNS**: één rij per domeinnaam met de status (een pictogram en een woord) en, als de host er een heeft, het record dat NPMpro ervoor bijhoudt. Een nieuwe host moet eerst worden opgeslagen voordat zijn namen gecontroleerd kunnen worden.
- **Opnieuw controleren**: leest de DNS van de namen opnieuw en toont wanneer ze voor het laatst zijn gecontroleerd. De controle leest alleen; ze wijzigt niets.
- **Record aanmaken**: gebruikers die DNS-records mogen beheren, kunnen een naam aanvinken. Opslaan maakt dan zijn record aan bij de DNS-provider, en de rij zegt wat er wordt aangemaakt. Kan NPMpro niet bevestigen dat deze server antwoordt, dan bevestig je zelf dat poort 80 en 443 hem bereiken.
- **Rijmenu** (de drie puntjes): **Up-to-date houden** (opent het venster van het Dynamic DNS-record voor de naam), **Overnemen en bijwerken**, **Met rust laten** en **Opnieuw bij de provider verwijderen**, voor zover ze gelden voor het record van de naam.
- **Namen die deze host niet meer heeft**: records van namen die uit de host zijn gehaald, met dezelfde acties.

NPMpro controleert de namen van de host op de achtergrond na een opslag wanneer de host nieuw is, de namen zijn gewijzigd of de DNS-records zijn gewijzigd (een naam aangevinkt, uitgevinkt of omgezet); de lijst en dit tabblad tonen het resultaat zodra het klaar is. Elke andere opslag controleert niet opnieuw.

Een naam die door een wildcard (bijvoorbeeld `*.example.com`) wordt gedekt, kan de wildcard gebruiken of een eigen record krijgen. Kies in een nieuwe host **Wildcard gebruiken** (de standaard: er wordt niets aangemaakt) of **Eigen record**. In een opgeslagen host maakt **Omzetten naar eigen record** bij het opslaan het eigen record van de naam aan; de wildcard blijft bestaan. **Omzetten naar wildcard** verwijdert bij het opslaan het eigen record dat NPMpro heeft aangemaakt, zodat de wildcard weer antwoordt; een overgenomen record wordt nooit verwijderd en heeft dus geen Omzetten naar wildcard. Als een naam al een ander record heeft, neemt **Omzetten naar eigen record** het in dezelfde opslag over en schrijft het het adres van deze server. Heeft de naam meerdere waarden of een CNAME, verwijder die dan eerst bij de provider. **Ongedaan maken** draait een omzetting terug vóór het opslaan.

Er verandert niets bij de provider zolang geen naam is aangevinkt.

### Aangepaste locaties

Een locatie stuurt één pad van de host (bijvoorbeeld `/api/`) naar een andere dienst. Elke heeft **Ingeschakeld**, een pad met een optioneel overeenkomsttype (`=`, `~`, `~*`, `^~` of `@`), een eigen schema, host, poort, opties, Auth-verzoek en toegangslijsten. De toegangslijst kan **Globaal** zijn, dan gelden de lijsten van de host. Een locatie erft het Auth-verzoek van de host niet. Voeg een slash aan een pad toe, tenzij u prefix-overeenkomst wilt. Beheerders kunnen met de tandwielknop per locatie eigen nginx-configuratie toevoegen.

### Load balancing

**Server toevoegen** onder de doorstuurregel stuurt een host (of een eigen locatie) naar meer dan één server. De keuzelijst **Methode** verschijnt vanaf twee servers:

- **Round robin**: de servers komen om de beurt aan bod (standaard).
- **Minste verbindingen**: het volgende verzoek gaat naar de server met de minste open verbindingen. Goed voor lange verzoeken en websockets.
- **IP-hash**: hetzelfde clientadres komt altijd bij dezelfde server uit. Goed voor apps die sessies op één server bewaren.
- **Hash**: hetzelfde, maar op het clientadres, de verzoek-URI of de hostnaam.
- **Willekeurig (twee keuzes)**: kiest twee servers willekeurig en gebruikt die met minder verbindingen.

Elke server heeft de opties **Gewicht** (een groter gewicht krijgt meer verzoeken), **Max. fouten** en **Time-out bij falen**, **Reserve** (krijgt alleen verzoeken als de andere servers niet beschikbaar zijn) en **Uit** (krijgt geen verzoeken). Reserve wordt geweigerd bij IP-hash, hash en willekeurig.

Servers worden uit de rotatie gehaald na mislukte verzoeken (max. fouten binnen de time-out bij falen) en komen na die time-out terug. NPMpro stuurt geen gezondheidscontroles.

Elke server gebruikt het schema en het pad van de host. Extra servers zijn niet mogelijk bij het schema `path` of `empty`, en niet bij een doorstuurhost die met `cu_` begint of een variabele (`$`) bevat. Zolang het bufferen van verzoeken uit staat (**Request Buffering uitschakelen**), kan een verzoekbody niet op een andere server worden herhaald. Een eigen `cu_`-upstream blijft mogelijk voor geavanceerde opstellingen (zie Load balancing in de wiki).

### TLS

- **TLS-certificaat**: Geen, Een nieuw certificaat aanvragen, of een bestaand. De opties hieronder hebben een certificaat nodig.
- **mTLS-certificaat**: een certificeringsinstantie voor clientcertificaten. **mTLS optioneel maken** laat bezoekers zonder certificaat binnen. **mTLS omzeilt Auth-verzoek** laat bezoekers met een geldig certificaat het Auth-verzoek overslaan.
- **HTTPS forceren** leidt HTTP om naar HTTPS. **HTTP/3-ondersteuning** staat HTTP/3 (QUIC) toe.
- **HSTS ingeschakeld (2 jaar)**: heeft HTTPS forceren nodig. **HSTS Subdomeinen+Preload** heeft HSTS nodig.
- Voor een nieuw certificaat: **Sleutel hergebruiken (niet aanbevolen)** en **DNS-challenge gebruiken**, met provider, inloggegevens en propagatietijd in seconden.

### Pagina's

**Onderhoudsmodus** toont de onderhoudspagina (503) aan elke bezoeker van deze host, behalve aan de controles van Let's Encrypt; schakel het uit om de site terug te brengen. **Pagina niet gevonden** (404), **Upstream-fout** (502, 503, 504) en **Onderhoud** (503) kiezen wat bezoekers zien: **Globale instelling** (de pagina van Instellingen, Landingspagina's), de NPMpro-versie van die pagina (**404-foutpagina**, **Pagina ‘Site niet beschikbaar’**, **Onderhoudspagina**), een **Aangepaste pagina** alleen voor deze host (plak of upload één HTML-bestand) of het eigen antwoord van de site. ‘De eigen fout van de upstream’ laat de JSON-fouten van een API ongewijzigd. Een 401 of 403 van de upstream zelf gaat altijd door.

### Geavanceerd

Eigen nginx-configuratie voor de hele host (serverblok) en voor de hoofdlocatie `location /`. Alleen beheerders kunnen die wijzigen.

### Limiet

Op het tabblad **Geavanceerd**. De kaart **Limiet** start gesloten en toont een samenvatting: **Uit**, of **Aan** met de snelheid en burst, de status en **proefrun**. De schakelaar in de titel zet de limiet aan (elk client-IP krijgt een eigen limiet, en verzoeken daarboven krijgen een fout) en opent de kaart. De limiet staat uit tot u hem aanzet.

- **Voorinstelling**: Streng, Normaal, Ruim of API vullen snelheid, burst en de behandeling van overtollige verzoeken in. Een waarde met de hand wijzigen zet de voorinstelling op Aangepast.
- **Snelheid**: hoeveel verzoeken per seconde of per minuut één client mag sturen.
- **Burst**: extra verzoeken boven de snelheid die een client in één keer mag sturen (0 tot 10000). Verzoeken voorbij de burst worden geweigerd.
- **Voorinstelling**, **Snelheid** en **Burst** komen eerst. **Meer opties** bevat de rest en toont op zijn regel wat erin zit; het opent vanzelf wanneer een van zijn waarden niet de standaardwaarde heeft (de voorinstelling **API** stelt **Vertraging na** in) en wanneer opslaan wordt geweigerd door een van die waarden.
- **Overtollige verzoeken**: wat er gebeurt met verzoeken binnen de burst. **Direct afhandelen** handelt ze meteen af. **Alles vertragen** remt elk verzoek boven de snelheid af tot de snelheid. **Vertraging na** handelt de eerste N verzoeken boven de snelheid meteen af en remt de latere af; N is het vertragingsgetal, van 1 tot de burst min 1.
- **Status**: geweigerde verzoeken krijgen 429 Too Many Requests of 503 Service Unavailable. Bij 503 zien bezoekers de upstream-foutpagina van de host als die is ingesteld.
- **Uitzonderingen**: IP-adressen of CIDR-bereiken (één per regel, maximaal 100) die nooit worden beperkt.
- **Ook privéadressen beperken**: standaard uit, dus privé- en lokale adressen worden nooit beperkt, net als landregels.
- **Alleen tellen en loggen** (proefrun): telt en logt maar weigert niets, zodat u een limiet eerst kunt uitproberen. Regels van een proefrun leiden nooit tot een CrowdSec-ban.

Stel achter een andere proxy eerst **Vertrouwde proxy-IP's** in (Instellingen, Netwerk). Anders delen alle bezoekers het adres van de proxy en raakt één limiet iedereen.

Elke eigen locatie heeft een keuze **Limiet**: **Limiet van de host**, **Eigen limiet** (eigen snelheid, burst en de rest) of **Geen limiet**. Zet eerst de limiet van de host aan om die van een locatie in te stellen. Bij **Eigen limiet** staat **Overtollige verzoeken** onder **Meer opties**.

CrowdSec kan clients bannen die een limiet steeds raken (scenario nginx-req-limit-exceeded): voeg het nginx-foutlogboek toe aan de acquisition. Meer in de wiki: Rate limiting en CrowdSec.
