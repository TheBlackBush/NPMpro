## Che cos'è un Host 404?

Un Host 404 è semplicemente una configurazione host che mostra una pagina 404.

Questo può essere utile quando il tuo dominio è elencato nei motori di ricerca e desideri fornire una pagina di errore più gradevole o specificare agli 
indicizzatori di ricerca che le pagine del dominio non esistono più.

Un altro vantaggio di avere questo host è quello di tracciare i log degli accessi e
visualizzare i referrer.

Una **Descrizione** facoltativa (una riga) dice a cosa serve l'host; appare sotto i nomi di dominio nell'elenco. I **Tag** (fino a 10) etichettano l'host; un clic su uno di essi nell'elenco filtra per quel tag.

**Pagina** (404) sceglie ciò che vedono i visitatori: **Impostazione globale** (la pagina 404 di Impostazioni, Pagine di destinazione), la **Pagina di errore 404** o una **Pagina personalizzata** solo per questo host (incolla o carica un file HTML).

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

### Limite di frequenza

Nella scheda **Avanzate**. Il riquadro **Limite di frequenza** parte chiuso e mostra un riepilogo: **Disattivato**, oppure **Attivo** con frequenza e burst, lo stato e **simulazione**. L'interruttore nel suo titolo attiva il limite (ogni IP client ha il proprio limite e le richieste oltre ricevono un errore) e apre il riquadro. Resta disattivato finché non lo attivi.

- **Frequenza** e **Burst**: quante richieste al secondo o al minuto può inviare un client e quante extra può inviarne in una volta. **Preimpostazione** inserisce valori comuni.
- **Richieste in eccesso**: **Servi subito**, **Ritarda tutte** (rallenta ogni richiesta oltre la frequenza fino alla frequenza) o **Ritardo dopo** (le prime N richieste oltre la frequenza sono servite subito e le successive rallentate; N è il numero del ritardo, da 1 al burst meno 1). Le richieste oltre il burst vengono rifiutate.
- **Stato**: le richieste rifiutate ricevono 429 Too Many Requests o 503 Service Unavailable.
- Le **Esclusioni** non vengono mai limitate; gli indirizzi privati solo se spunti **Limita anche gli indirizzi privati**.
- **Solo conta e registra** conta e registra ma non rifiuta nulla, e non porta mai a un ban di CrowdSec.

**Richieste in eccesso**, **Stato**, **Solo conta e registra**, **Esclusioni** e **Limita anche gli indirizzi privati** sono sotto **Altre opzioni**.

Dietro un altro proxy, imposta prima gli **IP dei proxy affidabili** (Impostazioni, Rete), o tutti i visitatori condividono l'indirizzo del proxy. Altro nel wiki: Rate limiting e CrowdSec.
