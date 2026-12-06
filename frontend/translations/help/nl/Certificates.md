## Certificaten - Hulp

### HTTP-certificaat

Een HTTP-gevalideerd certificaat betekent dat Certbot-servers zullen proberen uw domeinen te bereiken via HTTP (niet HTTPS!) en als dit lukt, geven ze uw certificaat af.

Voor deze methode moet u een _Proxy Host_ laten maken voor uw domein(en) die toegankelijk is met HTTP en die naar deze Nginx-installatie verwijst. Nadat een certificaat is gegeven, kunt u de _Proxy Host_ wijzigen om dit certificaat ook voor HTTPS-verbindingen te gebruiken. De _Proxy Host_ moet echter nog steeds worden geconfigureerd voor HTTP-toegang voordat het certificaat kan worden verlengd.

Dit proces ondersteunt _niet_ jokertekendomeinen.

### DNS-certificaat

Een DNS gevalideerd certificaat vereist dat u een DNS-provider plugin gebruikt. Deze DNS-provider wordt gebruikt om tijdelijke records op uw domein aan te maken en vervolgens zal Certbot die records opvragen om er zeker van te zijn dat u de eigenaar bent en als dit lukt, zullen zij uw certificaat afgeven.

U heeft geen _Proxy Host_ nodig voordat u dit type certificaat aanvraagt. U hoeft uw _Proxy Host_ ook niet te laten configureren voor HTTP-toegang.

Dit proces ondersteunt _wel_ wildcard-domeinen.

#### Opgeslagen DNS-inloggegevens

De inloggegevens voor uw DNS-provider worden los van het certificaat opgeslagen, op het
tabblad _DNS-inloggegevens_ van de pagina Certificaten. Een certificaat kiest daarna alleen een van de
opgeslagen inloggegevens, zodat meerdere certificaten ze kunnen delen.

Geheimen worden versleuteld opgeslagen en nooit meer getoond. Laat bij het bewerken van inloggegevens
een geheim leeg om de opgeslagen waarde te behouden. De sleutel voor de versleuteling is het bestand
`/data/npmpro/secret.key` (of de variabele `SECRET_KEY`). Maak hiervan samen met de database een back-up, anders
kunnen de opgeslagen inloggegevens na een herstel niet worden gelezen.

Providers zonder formulier gebruiken het INI-tekstvak, waarin u de inhoud van het
inloggegevensbestand voor die provider plakt.

**Testen** in het venster van de inloggegevens controleert de sleutel vóór het opslaan, voor nieuwe en voor opgeslagen inloggegevens. Er wordt alleen bij de provider gelezen; er wordt niets opgeslagen voordat u op Opslaan drukt, en de melding "Getest ..., nog niet opgeslagen" verschijnt bij nieuwe of gewijzigde inloggegevens, terwijl onveranderde opgeslagen inloggegevens alleen de testtijd tonen. Providers zonder leesaanroep kunnen niet worden getest.

#### Domeinen

Inloggegevens bevatten een lijst van de domeinen (DNS-zones) die ze beheren, zoals `example.com`. Het tabblad **Domeinen** van de pagina Certificaten toont de domeinen van al uw inloggegevens.

Het veld **Domeinnamen** stelt de domeinen van je DNS-inloggegevens voor en de namen die hosts en certificaten al gebruiken (de namen van een stream komen uit het certificaat). Elke andere naam kun je nog steeds typen: `<naam> toevoegen` staat bovenaan en Enter voegt toe wat je typte.

Bij de DNS-challenge stelt het venster de DNS-inloggegevens voor waarvan de domeinen alle namen dekken en legt uit waarom. Je kunt ze op elk moment wijzigen, en inloggegevens die je zelf koos blijven behouden.

**Domeinen laden** in het veld **Domeinen** van het venster van de inloggegevens toont de domeinen van de provider met één aanroep. Vink de domeinen aan die deze inloggegevens beheren; een naam typen werkt nog steeds. Een domein van andere inloggegevens kan niet worden gekozen, en er worden maximaal 100 domeinen tegelijk getoond (typ een deel van de naam om de rest te vinden). Tekst die u typt om te zoeken is alleen een filter: druk op Enter om hem als naam toe te voegen. Eén keer opslaan voegt maximaal 100 nieuwe domeinen toe; sla op en voeg daarna de rest toe (de domeinen die de inloggegevens al hebben tellen niet mee).

**Domeinen toevoegen** op het tabblad **Domeinen** vraagt aan welke inloggegevens de domeinen worden toegevoegd en opent het venster van die inloggegevens; er is geen apart venster meer.

### Aangepast certificaat

Gebruik deze optie om uw eigen TLS-certificaat te uploaden, zoals verstrekt door uw eigen Certificaatautoriteit.

### Certificeringsinstantie

Een certificaat dat bij een ACME-server is aangevraagd, wordt uitgegeven door de CA die in het venster is gekozen: de CA van de instantie (gemarkeerd als "standaard") of een andere CA die een beheerder heeft toegevoegd bij Instellingen, Certificaten en TLS, onder **Andere CA's**. De lijst toont de CA van elk certificaat in de kolom **CA**. **Opnieuw uitgeven** in het menu van het certificaat vraagt het onder dezelfde naam opnieuw aan bij een andere CA; mislukt dat, dan blijft het huidige certificaat behouden. **Bewerken** bij een ACME-certificaat wijzigt de domeinnamen: het certificaat wordt opnieuw aangevraagd onder hetzelfde item, het venster waarschuwt voor namen die hosts nog gebruiken, en bij een fout verandert er niets.
