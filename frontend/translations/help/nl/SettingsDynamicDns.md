## Dynamic DNS

Hoe NPMpro de records van het tabblad Dynamic DNS (Certificaten) gericht houdt op zijn openbare adres. Er wordt niets gecontroleerd totdat een record is ingeschakeld.

Een variabele die op de container is gezet gaat voor op de interface en vergrendelt het veld (het veld toont een slotbadge zoals "Ingesteld door DDNS_PERIOD"). Gebruik de interface voor alles wat niet in de container is ingesteld.

- **Controleer elke**: hoe vaak de records worden gecontroleerd, van `1m` tot `24h` (bijvoorbeeld `5m` of `1h30m`). Standaard: `5m`. Variabele: `DDNS_PERIOD`. Een wijziging herstart de timer.
- **Afkoeltijd**: de kortste tijd tussen twee schrijfacties van één record, in hetzelfde formaat. Standaard: `5m`. Variabele: `DDNS_COOLDOWN`.
- **IPv4-adresdiensten** en **IPv6-adresdiensten**: 2 tot 10 `https://`-URL's die met het openbare adres antwoorden. Een nieuw adres wordt alleen geschreven als een tweede dienst het bevestigt; een ongewijzigd adres wordt van één dienst aangenomen. De IPv6-diensten worden alleen gevraagd zolang een ingeschakeld record IPv6 nodig heeft. Variabelen: `DDNS_IPV4_SERVICES`, `DDNS_IPV6_SERVICES` (gescheiden door spaties). Een dienst op deze host, op een link-local adres (zoals cloud-metadata) of op een multicast- of gereserveerd adres wordt geweigerd; adressen in het privé-LAN zijn toegestaan.
- **DNS-servers voor controles**: alleen gebruikt om de naam van een record op te zoeken voordat de provider wordt gevraagd (split horizon); de adresdiensten en de providers gebruiken altijd de resolvers van de container. Leeg gebruikt ook hier de resolvers van de container. Een IPv4-adres, of een IPv6-adres tussen haakjes, met een optionele poort. Variabele: `DDNS_RESOLVER` (gescheiden door spaties).

Records worden toegevoegd op het tabblad Dynamic DNS met DNS-inloggegevens van een provider die records kan bijwerken.

Een opgeslagen record wordt meteen op de achtergrond bijgewerkt: het toont Wordt bijgewerkt en daarna het resultaat. Tijdens een herstel of een verhuizing van de database, of zolang het openbare adres onbekend is, wacht de update op de volgende ronde.

Bij het verwijderen van een record wordt gevraagd **Ook bij de provider verwijderen**. Het vakje is aangevinkt als NPMpro het record heeft aangemaakt, en niet aangevinkt als het record er al was of NPMpro het niet kan weten (oudere records). Het is uitgeschakeld, met de reden, voor providers zonder verwijderaanroep (bijvoorbeeld DuckDNS, Namecheap of eigen HTTP) en voor aliasrecords. Alleen Cloudflare, DigitalOcean, Hetzner Cloud, Gandi, OVH, deSEC en Porkbun kunnen verwijderen. Alleen een adres dat NPMpro heeft geschreven en dat er nog staat, wordt verwijderd; een record met een andere waarde blijft bij de provider. Mislukt het verwijderen, dan blijft het record uitgeschakeld met **Opnieuw proberen** of **Alleen de rij in NPMpro verwijderen**.
