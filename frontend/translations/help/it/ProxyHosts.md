## Che cos'è un Proxy Host?

Un Proxy Host è la porta d'ingresso di un servizio web. I visitatori aprono il tuo dominio in NPMpro e NPMpro inoltra la richiesta al servizio che sta dietro. Può anche aggiungere TLS (HTTPS) ai servizi che non ne hanno uno proprio. I Proxy Host sono l'uso più comune di NPMpro.

Usa **Duplica** nel menu dell'host per copiare un host in una nuova finestra di aggiunta. La copia parte senza i nomi di dominio, perché un dominio può appartenere a un solo host attivo.

### Dettagli

- **Nomi di Dominio**: i nomi usati dai visitatori. Obbligatorio. Per un nuovo certificato, i caratteri jolly (`*.example.com`) richiedono la challenge DNS. Il campo suggerisce i domini delle tue credenziali DNS e i nomi già in uso. Si può sempre digitare un altro nome.
- **Descrizione**: facoltativa, una riga (fino a 255 caratteri) che dice a cosa serve l'host. Appare sotto i nomi di dominio nell'elenco e la ricerca la trova.
- **Schema**: come NPMpro parla con il servizio: `http://`, `https://`, `grpc://`, `grpcs://`, `path` (serve file o PHP da una cartella) oppure `empty` (nessun upstream). Predefinito `http://`. Cambiando lo schema si disattivano le opzioni che non vi si adattano.
- **Hostname / IP / path di destinazione**: l'indirizzo del servizio. Puoi aggiungere un sottopercorso, ad esempio `127.0.0.1/path`. Con `path`, inserisci invece una cartella. Monta i tuoi file sotto `/var/www`; solo gli amministratori possono usare una cartella al di fuori. Un nome che inizia con `cu_` indica un tuo blocco upstream di nginx (vedi Load balancing nel wiki).
- **Porta di Destinazione**: facoltativa. Con `path` è la versione di PHP.
- **Gruppo**: un'etichetta libera che tiene in ordine gli elenchi lunghi.
- **Tag**: fino a 10 tag, per esempio "Produzione" o "laboratorio casalingo". Si scrive un tag e si preme Invio; vengono suggeriti i tag già usati su qualsiasi host. Un clic su un tag nell'elenco mostra solo gli host che lo hanno.
- **Opzioni** (tutte disattivate per impostazione predefinita):
  - **Invia l'header noindex e blocca alcuni user agent di bot**: chiede ai motori di ricerca di non indicizzare il sito e blocca alcuni crawler.
  - **Disattiva CrowdSec AppSec**: disattiva CrowdSec AppSec solo per questo host. Ha effetto solo se AppSec è configurato.
  - **Disattiva il rilevamento bot**: disattiva solo il rilevamento bot di CrowdSec, per gli host a cui si collegano le app. Gli altri controlli AppSec restano attivi. Serve una piccola regola in CrowdSec; finché manca, per gli amministratori l'opzione è disattivata e in grigio, con un link ai passaggi. Ogni percorso personalizzato ha la propria opzione.
  - **Disattiva il buffering delle richieste**: per gli upstream http e https. Lascia il buffering attivo, a meno che tu non carichi file grandi su un collegamento veloce e stabile. Disattivare il buffering delle richieste disattiva anche AppSec.
  - **Attiva la compressione da parte dell'upstream**: lascia che il servizio comprima da sé le proprie risposte. Lascia disattivato se il servizio non lo richiede. Non per `path` ed `empty`.
  - **Attiva fancyindex**: mostra l'elenco dei file quando una cartella non ha un file indice. Solo per `path`.
- **Buffering delle risposte**: come le risposte del servizio arrivano al client, per gli upstream http e https. **Attivo (auto)** (predefinito) va bene per la maggior parte dei servizi. **Solo RAM** non scrive mai le risposte su disco. **Disattivato** le inoltra man mano che arrivano, per flussi in tempo reale ed eventi inviati dal server. Con **(auto)** il servizio può cambiarlo per una risposta con l'header `X-Accel-Buffering`; **(forzato)** ignora quell'header. Ogni location personalizzata ha la propria scelta.
- **X-Frame-Options**: `SAMEORIGIN` (predefinito), `DENY`, `none` (rimuove l'header) oppure `upstream` (mantiene ciò che invia il servizio).
- **Auth Request**: mette un login o un controllo anti-bot davanti all'host (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Predefinito `none`. **Upstream Auth Request** è facoltativo; se vuoto usa il valore predefinito di Impostazioni, Autenticazione delegata.
- **Liste di accesso globali**: **Accessibile Pubblicamente** (predefinito, senza login) oppure **Personalizzata**, una o più Access List.

I websocket sono sempre attivi.

### DNS

- **Nella scheda Dettagli**: una riga **DNS** riassume i nomi: quanti raggiungono questa istanza, puntano altrove o non hanno indirizzo, e quanti non sono ancora controllati. **Apri la scheda DNS** porta alla scheda.
- **Scheda DNS**: una riga per nome di dominio con il suo stato (un'icona e una parola) e, se l'host ne ha uno, il record che NPMpro mantiene per esso. Un nuovo host va prima salvato, poi i suoi nomi si possono controllare.
- **Controlla di nuovo**: rilegge il DNS dei nomi e mostra quando sono stati controllati l'ultima volta. Il controllo legge soltanto; non cambia nulla.
- **Crea record**: gli utenti che possono gestire i record DNS possono selezionare un nome. Il salvataggio crea poi il suo record presso il provider DNS, e la riga indica cosa verrà creato. Se NPMpro non riesce a confermare che questo server risponde, confermi tu che le porte 80 e 443 lo raggiungono.
- **Menu della riga** (i tre puntini): **Mantieni aggiornato** (apre la finestra del record DNS dinamico per il nome), **Adotta e aggiorna**, **Lascia stare** ed **Elimina di nuovo presso il provider**, a seconda di cosa vale per il record del nome.
- **Nomi che questo host non ha più**: record di nomi rimossi dall'host, con le stesse azioni.

NPMpro controlla i nomi dell'host in background dopo un salvataggio quando l'host è nuovo, i suoi nomi sono cambiati o i suoi record DNS sono cambiati (un nome spuntato, non più spuntato o convertito); l'elenco e questa scheda mostrano il risultato quando è pronto. Ogni altro salvataggio non controlla di nuovo.

Un nome coperto da un wildcard (ad esempio `*.example.com`) può usare il wildcard oppure avere un record proprio. In un nuovo host scegli **Usa il wildcard** (predefinito: non viene creato nulla) oppure **Record proprio**. In un host salvato, **Converti in record proprio** crea al salvataggio il record proprio del nome; il wildcard resta. **Converti in wildcard** elimina al salvataggio il record proprio creato da NPMpro, così il wildcard risponde di nuovo; un record adottato non viene mai eliminato, quindi non ha Converti in wildcard. Quando un nome ha già un altro record, **Converti in record proprio** lo adotta nello stesso salvataggio e vi scrive l'indirizzo di questo server. Quando il nome ha più valori o un CNAME, rimuovili prima presso il provider. **Annulla** ritira una conversione prima del salvataggio.

Presso il provider non cambia nulla se nessun nome è selezionato.

### Percorsi Personalizzati

Un percorso (location) invia un percorso dell'host (ad esempio `/api/`) a un altro servizio. Ognuno ha **Abilitato**, un percorso con un tipo di corrispondenza facoltativo (`=`, `~`, `~*`, `^~` o `@`), un proprio schema, host, porta, opzioni, Auth Request e liste di accesso. La sua lista di accesso può essere **Globale**, che usa le liste dell'host. Non eredita l'Auth Request dell'host. Aggiungi una barra finale al percorso, a meno che tu non voglia la corrispondenza per prefisso. Gli amministratori possono aggiungere una configurazione nginx personalizzata per ogni percorso con il pulsante a forma di ingranaggio.

### Bilanciamento del carico

**Aggiungi server**, sotto la riga di inoltro, invia un host (o una location personalizzata) a più di un server. Il menu **Metodo** compare a partire da due server:

- **Round robin**: i server si alternano (predefinito).
- **Meno connessioni**: la richiesta successiva va al server con meno connessioni aperte. Adatto a richieste lunghe e websocket.
- **Hash IP**: lo stesso indirizzo client arriva sempre allo stesso server. Adatto alle app che tengono le sessioni su un solo server.
- **Hash**: lo stesso, ma sull'indirizzo del client, sull'URI della richiesta o sul nome host.
- **Casuale (due scelte)**: sceglie due server a caso e usa quello con meno connessioni.

Ogni server ha le opzioni **Peso** (un peso maggiore riceve più richieste), **Errori max.** e **Timeout di errore**, **Di riserva** (riceve richieste solo quando gli altri server non sono disponibili) e **Inattivo** (non riceve richieste). Il server di riserva è rifiutato con hash IP, hash e casuale.

I server vengono esclusi dopo richieste non riuscite (errori max. entro il timeout di errore) e rientrano dopo il timeout di errore. NPMpro non invia controlli di integrità.

Ogni server usa lo schema e il percorso dell'host. Non sono possibili server aggiuntivi con lo schema `path` o `empty`, né con un host di inoltro che inizia con `cu_` o contiene una variabile (`$`). Finché il buffering delle richieste è disattivato (**Disattiva il buffering delle richieste**), il corpo di una richiesta non può essere ritentato su un altro server. Un upstream `cu_` personalizzato resta possibile per configurazioni avanzate (vedi Load balancing nel wiki).

### TLS

- **Certificato TLS**: Nessuno, Richiedi un nuovo certificato, oppure uno esistente. Le opzioni qui sotto richiedono un certificato.
- **Certificato mTLS**: una autorità di certificazione client. **Rendi mTLS facoltativo** fa entrare anche i visitatori senza certificato. **mTLS salta Auth Request** permette ai visitatori con un certificato valido di saltare l'Auth Request.
- **Forza HTTPS** reindirizza HTTP a HTTPS. **Supporto HTTP/3** consente HTTP/3 (QUIC).
- **HSTS abilitato (2 anni)**: richiede Forza HTTPS. **HSTS sottodomini + preload** richiede HSTS.
- Per un nuovo certificato: **Riusa la chiave (sconsigliato)** e **Usa Challenge DNS**, con provider, credenziale e secondi di propagazione.

### Pagine

**Modalità manutenzione** mostra la pagina di manutenzione (503) a ogni visitatore di questo host, tranne ai controlli di Let's Encrypt; disattivalo per riportare online il sito. **Pagina non trovata** (404), **Errore dell'upstream** (502, 503, 504) e **Manutenzione** (503) scelgono ciò che vedono i visitatori: **Impostazione globale** (la pagina di Impostazioni, Pagine di destinazione), la versione NPMpro di quella pagina (**Pagina di errore 404**, **Pagina «Sito non disponibile»**, **Pagina di manutenzione**), una **Pagina personalizzata** solo per questo host (incolla o carica un file HTML) o la risposta propria del sito. «L'errore proprio dell'upstream» lascia invariati gli errori JSON di un'API. Un 401 o 403 dello stesso upstream passa sempre.

### Avanzate

Configurazione nginx personalizzata per l'intero host (blocco server) e per la location principale `location /`. Solo gli amministratori possono modificarla.

### Limite di frequenza

Nella scheda **Avanzate**. Il riquadro **Limite di frequenza** parte chiuso e mostra un riepilogo: **Disattivato**, oppure **Attivo** con frequenza e burst, lo stato e **simulazione**. L'interruttore nel suo titolo attiva il limite (ogni IP client ha il proprio limite e le richieste oltre ricevono un errore) e apre il riquadro. Il limite resta disattivato finché non lo attivi.

- **Preimpostazione**: Rigorosa, Normale, Ampia o API compilano frequenza, burst e gestione delle richieste in eccesso. Cambiare un valore a mano porta la preimpostazione su Personalizzata.
- **Frequenza**: quante richieste al secondo o al minuto può inviare un client.
- **Burst**: richieste extra oltre la frequenza che un client può inviare in una volta (da 0 a 10000). Le richieste oltre il burst vengono rifiutate.
- **Preimpostazione**, **Frequenza** e **Burst** vengono per primi. **Altre opzioni** contiene il resto e mostra sulla sua riga cosa contiene; si apre da solo quando uno dei suoi valori non è quello predefinito (la preimpostazione **API** imposta **Ritardo dopo**) e quando un salvataggio viene rifiutato a causa di uno di essi.
- **Richieste in eccesso**: cosa succede alle richieste dentro il burst. **Servi subito** le serve immediatamente. **Ritarda tutte** rallenta ogni richiesta oltre la frequenza fino alla frequenza. **Ritardo dopo** serve subito le prime N richieste oltre la frequenza e rallenta le successive; N è il numero del ritardo, da 1 al burst meno 1.
- **Stato**: le richieste rifiutate ricevono 429 Too Many Requests o 503 Service Unavailable. Con 503 i visitatori vedono la pagina di errore upstream dell'host se ne è impostata una.
- **Esclusioni**: indirizzi IP o intervalli CIDR (uno per riga, al massimo 100) che non vengono mai limitati.
- **Limita anche gli indirizzi privati**: disattivato di default, quindi gli indirizzi privati e locali non vengono mai limitati, come le regole per paese.
- **Solo conta e registra** (simulazione): conta e registra ma non rifiuta nulla, così puoi provare prima un limite. Le righe della simulazione non portano mai a un ban di CrowdSec.

Dietro un altro proxy, imposta prima gli **IP dei proxy affidabili** (Impostazioni, Rete). Altrimenti tutti i visitatori condividono l'indirizzo del proxy e un solo limite colpisce tutti.

Ogni percorso personalizzato ha una scelta **Limite**: **Limite dell'host**, **Limite proprio** (con frequenza, burst e il resto propri) o **Nessun limite**. Attiva prima il limite dell'host per impostare quello di un percorso. Con **Limite proprio**, **Richieste in eccesso** è sotto **Altre opzioni**.

CrowdSec può bannare i client che raggiungono ripetutamente un limite (scenario nginx-req-limit-exceeded): aggiungi il log degli errori di nginx alla sua acquisition. Altro nel wiki: Rate limiting e CrowdSec.
