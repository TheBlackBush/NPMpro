## Wat is een Stream?

Als relatief nieuwe functie voor Nginx, dient een Stream om TCP/UDP-verkeer rechtstreeks door te sturen naar een andere computer op het netwerk.

Dit kan van pas komen als u gameservers, FTP- of SSH-servers gebruikt.

**Tags** (maximaal 10) labelen de host; klik op een tag in de lijst om erop te filteren.

### Load balancing

**Server toevoegen** onder de doorstuurregel stuurt een stream naar meer dan één server. De keuzelijst **Methode** verschijnt vanaf twee servers:

- **Round robin**: de servers komen om de beurt aan bod (standaard).
- **Minste verbindingen**: de volgende verbinding gaat naar de server met de minste open verbindingen. Goed voor langdurige verbindingen.
- **Hash**: hetzelfde clientadres komt altijd bij dezelfde server uit.
- **Willekeurig (twee keuzes)**: kiest twee servers willekeurig en gebruikt die met minder verbindingen.

Elke server heeft de opties **Gewicht** (een groter gewicht krijgt meer verbindingen), **Max. fouten** en **Time-out bij falen**, **Reserve** (krijgt alleen verbindingen als de andere servers niet beschikbaar zijn) en **Uit** (krijgt geen verbindingen). Reserve wordt geweigerd bij hash en willekeurig. Elke server heeft een poort nodig, ook de doorstuurpoort (een `unix:`-socket heeft er geen).

Servers worden uit de rotatie gehaald na mislukte verzoeken (max. fouten binnen de time-out bij falen) en komen na die time-out terug. NPMpro stuurt geen gezondheidscontroles.

TCP en UDP werken hetzelfde; UDP verdeelt per clientsessie van datagrammen. TLS naar de upstream en het proxyprotocol gelden voor elke server op dezelfde manier. Extra servers zijn niet mogelijk bij een stream op `$server_port`, en niet als de doorstuurhost een `cu_`-naam is of een variabele (`$`) bevat; de doorstuurpoort omzetten naar `$server_port` verwijdert ze met een melding. Een eigen `cu_`-upstream blijft mogelijk voor geavanceerde opstellingen (zie Load balancing in de wiki).

### Verbindingslimiet

Op het tabblad Geavanceerd start de kaart **Verbindingslimiet** gesloten met een samenvatting (**Uit**, of **Aan** met de verbindingen en **proefrun**); de schakelaar in de titel zet de limiet aan en opent de kaart, om te beperken hoeveel verbindingen één client-IP tegelijk open kan houden naar de stream. Verbindingen boven **Max. verbindingen per client-IP** worden gesloten. TCP-verbindingen en UDP-sessies worden apart geteld. Een stream ziet het adres van de client die ermee verbindt, nooit `X-Forwarded-For`: achter een TCP-proxy of load balancer delen alle clients één adres en één limiet. **Alleen tellen en loggen** logt wat geweigerd zou worden en blokkeert niemand. Geen CrowdSec-scenario leest deze regels. Meer in de wiki: Rate limiting (Streams).
