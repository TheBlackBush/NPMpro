## Che cos'è uno Stream?

Una funzionalità relativamente nuova per Nginx, uno Stream serve a inoltrare il traffico TCP/UDP
direttamente a un altro computer sulla rete.

Se gestisci server di gioco, FTP o SSH, questa funzionalità può rivelarsi molto utile.

I **Tag** (fino a 10) etichettano l'host; un clic su uno di essi nell'elenco filtra per quel tag.

### Bilanciamento del carico

**Aggiungi server**, sotto la riga di inoltro, invia uno stream a più di un server. Il menu **Metodo** compare a partire da due server:

- **Round robin**: i server si alternano (predefinito).
- **Meno connessioni**: la connessione successiva va al server con meno connessioni aperte. Adatto alle connessioni di lunga durata.
- **Hash**: lo stesso indirizzo client arriva sempre allo stesso server.
- **Casuale (due scelte)**: sceglie due server a caso e usa quello con meno connessioni.

Ogni server ha le opzioni **Peso** (un peso maggiore riceve più connessioni), **Errori max.** e **Timeout di errore**, **Di riserva** (riceve connessioni solo quando gli altri server non sono disponibili) e **Inattivo** (non riceve connessioni). Il server di riserva è rifiutato con hash e casuale. Ogni server richiede una porta, compresa la porta di inoltro (un socket `unix:` non ne ha).

I server vengono esclusi dopo richieste non riuscite (errori max. entro il timeout di errore) e rientrano dopo il timeout di errore. NPMpro non invia controlli di integrità.

TCP e UDP funzionano allo stesso modo; UDP bilancia per sessione client di datagrammi. Il TLS verso l'upstream e il protocollo proxy valgono per ogni server allo stesso modo. Non sono possibili server aggiuntivi per uno stream su `$server_port`, né quando l'host di inoltro è un nome `cu_` o contiene una variabile (`$`); passare la porta di inoltro a `$server_port` li rimuove con un avviso. Un upstream `cu_` personalizzato resta possibile per configurazioni avanzate (vedi Load balancing nel wiki).

### Limite di connessioni

Nella scheda Avanzate il riquadro **Limite di connessioni** parte chiuso con un riepilogo (**Disattivato**, oppure **Attivo** con le connessioni e **simulazione**); l'interruttore nel suo titolo attiva il limite e apre il riquadro, per limitare quante connessioni un IP client può tenere aperte contemporaneamente verso lo stream. Le connessioni oltre **Connessioni max. per IP client** vengono chiuse. Le connessioni TCP e le sessioni UDP sono contate separatamente. Uno stream vede l'indirizzo del client che si connette a esso, mai `X-Forwarded-For`: dietro un proxy TCP o un bilanciatore di carico tutti i client condividono un indirizzo e un limite. **Solo conta e registra** registra ciò che verrebbe rifiutato e non blocca nessuno. Nessuno scenario CrowdSec legge queste righe. Altro nel wiki: Rate limiting (Streams).
