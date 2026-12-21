## Qu'est-ce qu'un Stream ?

Fonctionnalité relativement récente de Nginx, un Stream permet de rediriger le trafic TCP/UDP directement vers un autre ordinateur du réseau.

Si vous gérez des serveurs de jeux, FTP ou SSH, cela peut s'avérer très utile.

Des **Étiquettes** (jusqu'à 10) identifient l'hôte ; cliquez sur l'une d'elles dans la liste pour filtrer par elle.

### Répartition de charge

**Ajouter un serveur** sous la ligne de destination envoie un stream vers plusieurs serveurs. La liste **Méthode** apparaît à partir de deux serveurs :

- **Tourniquet (round robin)** : les serveurs passent chacun à leur tour (par défaut).
- **Moins de connexions** : la connexion suivante va au serveur qui a le moins de connexions ouvertes. Convient aux connexions de longue durée.
- **Hachage** : la même adresse client arrive toujours sur le même serveur.
- **Aléatoire (deux choix)** : tire deux serveurs au hasard et utilise celui qui a le moins de connexions.

Chaque serveur a les options **Poids** (un poids plus grand reçoit plus de connexions), **Échecs max.** et **Délai d'échec**, **Secours** (ne reçoit des connexions que lorsque les autres serveurs sont indisponibles) et **Hors service** (ne reçoit aucune connexion). Le secours est refusé avec le hachage et l'aléatoire. Chaque serveur a besoin d'un port, y compris le port de redirection (un socket `unix:` n'en prend pas).

Les serveurs sont retirés après des requêtes échouées (échecs max. dans le délai d'échec) et reviennent après le délai d'échec. NPMpro n'envoie aucune vérification d'état.

TCP et UDP fonctionnent de la même façon ; UDP répartit par session client de datagrammes. Le TLS vers l'upstream et le protocole proxy s'appliquent de la même façon à chaque serveur. Les serveurs supplémentaires ne sont pas possibles pour un stream sur `$server_port`, ni quand l'hôte de destination est un nom `cu_` ou contient une variable (`$`) ; passer le port de destination à `$server_port` les supprime avec un avis. Un upstream `cu_` personnalisé reste possible pour les configurations avancées (voir Load balancing dans le wiki).

### Limite de connexions

Dans l'onglet Avancé, la carte **Limite de connexions** démarre fermée avec un résumé (**Désactivé**, ou **Activé** avec les connexions et **simulation**) ; l'interrupteur de son titre active la limite et ouvre la carte, pour plafonner le nombre de connexions qu'une IP client peut garder ouvertes vers le flux. Les connexions au-delà de **Connexions max. par IP client** sont fermées. Les connexions TCP et les sessions UDP sont comptées séparément. Un flux voit l'adresse du client qui s'y connecte, jamais `X-Forwarded-For` : derrière un proxy TCP ou un répartiteur de charge, tous les clients partagent une adresse et une limite. **Compter et journaliser seulement** journalise ce qui serait refusé et ne bloque personne. Aucun scénario CrowdSec ne lit ces lignes. Plus dans le wiki : Rate limiting (Streams).
