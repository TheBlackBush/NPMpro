## Che cos'è un Redirection Host?

Un Redirection Host manda i visitatori di un dominio a un altro indirizzo. Usalo quando un sito cambia dominio e i vecchi link devono continuare a funzionare, oppure per inviare `www` al nome principale.

Usa **Duplica** nel menu dell'host per copiare un host in una nuova finestra di aggiunta. La copia parte senza i nomi di dominio, perché un dominio può appartenere a un solo host attivo.

### Dettagli

- **Nomi di Dominio**: i nomi che vengono reindirizzati. Obbligatorio. I caratteri jolly sono consentiti per un nuovo certificato solo con la challenge DNS. Il campo suggerisce i domini delle tue credenziali DNS e i nomi già in uso. Si può sempre digitare un altro nome.
- **Descrizione**: facoltativa, una riga (fino a 255 caratteri) che dice a cosa serve l'host. Appare sotto i nomi di dominio nell'elenco e la ricerca la trova.
- **Schema**: lo schema della destinazione. "mantieni (come la richiesta)" è il valore predefinito e mantiene `http` o `https` della visita. Oppure scegli `http` o `https`.
- **Dominio di Destinazione**: il dominio a cui vengono inviati i visitatori, ad esempio `example.com`. Obbligatorio.
- **Codice HTTP**: il codice di risposta. Predefinito 301 Moved permanently. Altre scelte: 302 Moved temporarily, 303 See other, 307 Temporary redirect e 308 Permanent redirect. Usa 301 o 308 quando lo spostamento è definitivo; browser e motori di ricerca li ricordano.
- **Gruppo**: un'etichetta libera che tiene in ordine gli elenchi lunghi. Scegline una in uso o scrivi un nuovo nome.
- **Tag**: fino a 10 tag, per esempio "Produzione" o "laboratorio casalingo". Si scrive un tag e si preme Invio; vengono suggeriti i tag già usati su qualsiasi host. Un clic su un tag nell'elenco mostra solo gli host che lo hanno.
- **Preserva Percorso** (disattivato per impostazione predefinita): aggiunge alla destinazione il percorso e la query originali. Con questa opzione, `old.example/a?b=1` va a `new.example/a?b=1`. Senza, ogni visitatore arriva all'inizio della destinazione.

### DNS

- **Nella scheda Dettagli**: una riga **DNS** riassume i nomi: quanti raggiungono questa istanza, puntano altrove o non hanno indirizzo, e quanti non sono ancora controllati. **Apri la scheda DNS** porta alla scheda.
- **Scheda DNS**: una riga per nome di dominio con il suo stato (un'icona e una parola) e, se l'host ne ha uno, il record che NPMpro mantiene per esso. Un nuovo host va prima salvato, poi i suoi nomi si possono controllare.
- **Controlla di nuovo**: rilegge il DNS dei nomi e mostra quando sono stati controllati l'ultima volta. Il controllo legge soltanto; non cambia nulla.
- **Crea record**: gli utenti che possono gestire i record DNS possono selezionare un nome. Il salvataggio crea poi il suo record presso il provider DNS, e la riga indica cosa verrà creato. Se NPMpro non riesce a confermare che questo server risponde, confermi tu che le porte 80 e 443 lo raggiungono.
- **Menu della riga** (i tre puntini): **Adotta e aggiorna**, **Lascia stare** ed **Elimina di nuovo presso il provider**, a seconda di cosa vale per il record del nome.
- **Nomi che questo host non ha più**: record di nomi rimossi dall'host, con le stesse azioni.

NPMpro controlla i nomi dell'host in background dopo un salvataggio quando l'host è nuovo, i suoi nomi sono cambiati o i suoi record DNS sono cambiati (un nome spuntato, non più spuntato o convertito); l'elenco e questa scheda mostrano il risultato quando è pronto. Ogni altro salvataggio non controlla di nuovo.

Un nome coperto da un wildcard (ad esempio `*.example.com`) può usare il wildcard oppure avere un record proprio. In un nuovo host scegli **Usa il wildcard** (predefinito: non viene creato nulla) oppure **Record proprio**. In un host salvato, **Converti in record proprio** crea al salvataggio il record proprio del nome; il wildcard resta. **Converti in wildcard** elimina al salvataggio il record proprio creato da NPMpro, così il wildcard risponde di nuovo; un record adottato non viene mai eliminato, quindi non ha Converti in wildcard. Quando un nome ha già un altro record, **Converti in record proprio** lo adotta nello stesso salvataggio e vi scrive l'indirizzo di questo server. Quando il nome ha più valori o un CNAME, rimuovili prima presso il provider. **Annulla** ritira una conversione prima del salvataggio.

Presso il provider non cambia nulla se nessun nome è selezionato.

### TLS

- **Certificato TLS**: Nessuno, Richiedi un nuovo certificato, oppure uno esistente. Le opzioni qui sotto richiedono un certificato.
- **Certificato mTLS**: una autorità di certificazione client. **Rendi mTLS facoltativo** fa entrare anche i visitatori senza certificato client.
- **Forza HTTPS**: reindirizza prima HTTP a HTTPS.
- **Supporto HTTP/3**: consente HTTP/3 (QUIC).
- **HSTS abilitato (2 anni)**: richiede Forza HTTPS. **HSTS sottodomini + preload** richiede HSTS.
- Per un nuovo certificato: **Riusa la chiave (sconsigliato)** e **Usa Challenge DNS**, con provider, credenziale e secondi di propagazione.

Tutte le opzioni TLS sono disattivate per impostazione predefinita.

### Avanzate

Configurazione nginx personalizzata aggiunta all'interno del blocco server dell'host. Solo gli amministratori possono modificarla; gli altri utenti la vedono in sola lettura.

### Limite di frequenza

Nella scheda **Avanzate**. Il riquadro **Limite di frequenza** parte chiuso e mostra un riepilogo: **Disattivato**, oppure **Attivo** con frequenza e burst, lo stato e **simulazione**. L'interruttore nel suo titolo attiva il limite (ogni IP client ha il proprio limite e le richieste oltre ricevono un errore) e apre il riquadro. Resta disattivato finché non lo attivi.

- **Frequenza** e **Burst**: quante richieste al secondo o al minuto può inviare un client e quante extra può inviarne in una volta. **Preimpostazione** inserisce valori comuni.
- **Richieste in eccesso**: **Servi subito**, **Ritarda tutte** (rallenta ogni richiesta oltre la frequenza fino alla frequenza) o **Ritardo dopo** (le prime N richieste oltre la frequenza sono servite subito e le successive rallentate; N è il numero del ritardo, da 1 al burst meno 1). Le richieste oltre il burst vengono rifiutate.
- **Stato**: le richieste rifiutate ricevono 429 Too Many Requests o 503 Service Unavailable.
- Le **Esclusioni** non vengono mai limitate; gli indirizzi privati solo se spunti **Limita anche gli indirizzi privati**.
- **Solo conta e registra** conta e registra ma non rifiuta nulla, e non porta mai a un ban di CrowdSec.

**Richieste in eccesso**, **Stato**, **Solo conta e registra**, **Esclusioni** e **Limita anche gli indirizzi privati** sono sotto **Altre opzioni**.

Dietro un altro proxy, imposta prima gli **IP dei proxy affidabili** (Impostazioni, Rete), o tutti i visitatori condividono l'indirizzo del proxy. Altro nel wiki: Rate limiting e CrowdSec.
