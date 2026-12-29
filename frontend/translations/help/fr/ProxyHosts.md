## Qu'est-ce qu'un hôte proxy ?

Un hôte proxy est la porte d'entrée d'un service web. Les visiteurs ouvrent votre domaine dans NPMpro, et NPMpro transmet la requête au service qui se trouve derrière. Il peut aussi ajouter TLS (HTTPS) pour les services qui n'en ont pas. Les hôtes proxy sont l'usage le plus courant de NPMpro.

Utilisez **Dupliquer** dans le menu de l'hôte pour copier un hôte dans une nouvelle fenêtre d'ajout. La copie démarre sans les noms de domaine, car un domaine ne peut appartenir qu'à un seul hôte activé.

### Détails

- **Noms de domaine** : les noms utilisés par les visiteurs. Obligatoire. Pour un nouveau certificat, les jokers (`*.example.com`) demandent le challenge DNS. Le champ propose les domaines de vos identifiants DNS et les noms déjà utilisés. Vous pouvez toujours saisir un autre nom.
- **Description** : facultative, une ligne (jusqu'à 255 caractères) qui indique à quoi sert l'hôte. Elle s'affiche sous les noms de domaine dans la liste et la recherche la trouve.
- **Schéma** : la façon dont NPMpro parle au service : `http://`, `https://`, `grpc://`, `grpcs://`, `path` (servir des fichiers ou du PHP depuis un dossier) ou `empty` (pas d'amont). Par défaut `http://`. Un changement de schéma désactive les options qui ne lui conviennent pas.
- **Nom d'hôte / IP / chemin de destination** : l'adresse du service. Vous pouvez ajouter un sous-chemin, par exemple `127.0.0.1/path`. Avec `path`, saisissez plutôt un dossier. Montez vos fichiers sous `/var/www` ; seuls les administrateurs peuvent utiliser un dossier en dehors. Un nom commençant par `cu_` désigne votre propre bloc upstream nginx (voir Load balancing dans le wiki).
- **Port de destination** : facultatif. Avec `path`, c'est la version de PHP.
- **Groupe** : une étiquette libre qui garde les longues listes en ordre.
- **Étiquettes** : jusqu'à 10 étiquettes, par exemple « Production » ou « labo maison ». Saisissez une étiquette et appuyez sur Entrée ; les étiquettes déjà utilisées sur un hôte sont proposées. Cliquez sur une étiquette de la liste pour n'afficher que les hôtes qui la portent.
- **Options** (toutes désactivées par défaut) :
  - **Envoyer l'en-tête noindex et bloquer certains user agents de robots** : demande aux moteurs de recherche de ne pas indexer le site et bloque certains robots d'indexation.
  - **Désactiver CrowdSec AppSec** : désactive CrowdSec AppSec pour cet hôte seulement. N'a d'effet que si AppSec est configuré.
  - **Désactiver la détection de bots** : désactive seulement la détection de bots de CrowdSec, pour les hôtes auxquels des applications se connectent. Les autres contrôles AppSec restent actifs. Il faut une petite règle dans CrowdSec ; tant qu'elle manque, l'option est grisée pour les administrateurs, avec un lien vers les étapes. Chaque emplacement personnalisé a sa propre option.
  - **Désactiver la mise en tampon des requêtes** : pour les amonts http et https. Gardez la mise en tampon activée, sauf si vous envoyez de gros fichiers sur une liaison rapide et stable. Désactiver la mise en tampon des requêtes désactive aussi AppSec.
  - **Activer la compression par l'upstream** : laisse le service compresser lui-même ses réponses. Gardez-le désactivé sauf si le service en a besoin. Pas pour `path` ni `empty`.
  - **Activer fancyindex** : affiche une liste de fichiers quand un dossier n'a pas de fichier d'index. Seulement pour `path`.
- **Mise en tampon des réponses** : comment les réponses du service arrivent au client, pour les amonts http et https. **Activée (auto)** (par défaut) convient à la plupart des services. **RAM seulement** n'écrit jamais les réponses sur disque. **Désactivée** les transmet dès leur arrivée, pour les flux en direct et les événements envoyés par le serveur. Avec **(auto)**, le service peut la changer pour une réponse avec l'en-tête `X-Accel-Buffering` ; **(forcée)** ignore cet en-tête. Chaque location personnalisée a son propre choix.
- **X-Frame-Options** : `SAMEORIGIN` (par défaut), `DENY`, `none` (supprime l'en-tête) ou `upstream` (garde ce que le service envoie).
- **Auth Request** : place une connexion ou un contrôle anti-robots devant l'hôte (Anubis, Tinyauth, OAuth2 Proxy, VoidAuth, Authelia, Authentik). Par défaut `none`. **Upstream Auth Request** est facultatif ; vide, il utilise la valeur par défaut de Paramètres, Authentification déléguée.
- **Listes d'accès globales** : **Accessible au public** (par défaut, sans connexion) ou **Personnalisée**, une ou plusieurs listes d'accès.

Les websockets sont toujours activés.

### DNS

- **Sur l'onglet Détails** : une ligne **DNS** résume les noms : combien atteignent cette instance, pointent ailleurs ou n'ont aucune adresse, et combien ne sont pas encore vérifiés. **Ouvrir l'onglet DNS** mène à l'onglet.
- **Onglet DNS** : une ligne par nom de domaine avec son état (une icône et un mot) et, si l'hôte en a un, l'enregistrement que NPMpro tient pour lui. Un nouvel hôte doit d'abord être enregistré avant que ses noms puissent être vérifiés.
- **Vérifier à nouveau** : relit le DNS des noms et indique quand ils ont été vérifiés pour la dernière fois. La vérification ne fait que lire; elle ne change rien.
- **Créer l'enregistrement** : les utilisateurs autorisés à gérer les enregistrements DNS peuvent cocher un nom. Enregistrer crée alors son enregistrement chez le fournisseur DNS, et la ligne dit ce qui sera créé. Si NPMpro ne peut pas confirmer que ce serveur répond, vous confirmez que les ports 80 et 443 l'atteignent.
- **Menu de la ligne** (les trois points) : **Tenir à jour** (ouvre la fenêtre de l'enregistrement DNS dynamique pour le nom), **Reprendre et mettre à jour**, **Ne pas toucher** et **Supprimer de nouveau chez le fournisseur**, selon ce qui s'applique à l'enregistrement du nom.
- **Noms que cet hôte n'a plus** : enregistrements de noms retirés de l'hôte, avec les mêmes actions.

NPMpro vérifie les noms de l'hôte en arrière-plan après une sauvegarde lorsque l'hôte est nouveau, que ses noms ont changé ou que ses enregistrements DNS ont changé (un nom coché, décoché ou converti) ; la liste et cet onglet affichent le résultat dès qu'il est prêt. Toute autre sauvegarde ne relance pas la vérification.

Un nom couvert par un joker (wildcard, par exemple `*.example.com`) peut utiliser le joker ou avoir son propre enregistrement. Dans un nouvel hôte, choisissez **Utiliser le joker** (par défaut : rien n'est créé) ou **Enregistrement propre**. Dans un hôte enregistré, **Convertir en enregistrement propre** crée l'enregistrement propre du nom à la sauvegarde ; le joker reste en place. **Convertir en joker** supprime à la sauvegarde l'enregistrement propre créé par NPMpro, de sorte que le joker répond de nouveau; un enregistrement repris n'est jamais supprimé, il n'a donc pas de Convertir en joker. Lorsqu'un nom porte déjà un autre enregistrement, **Convertir en enregistrement propre** le reprend lors de la même sauvegarde et y écrit l'adresse de ce serveur. Lorsque le nom porte plusieurs valeurs ou un CNAME, supprimez-les d'abord chez le fournisseur. **Annuler** reprend une conversion avant la sauvegarde.

Rien ne change chez le fournisseur tant qu'aucun nom n'est coché.

### Emplacements personnalisés

Un emplacement envoie un chemin de l'hôte (par exemple `/api/`) vers un autre service. Chacun a **Activé**, un chemin avec un type de correspondance facultatif (`=`, `~`, `~*`, `^~` ou `@`), son propre schéma, hôte, port, options, Auth Request et listes d'accès. Sa liste d'accès peut être **Globale**, ce qui utilise les listes de l'hôte. Il n'hérite pas de l'Auth Request de l'hôte. Ajoutez une barre oblique finale à un chemin, sauf si vous voulez une correspondance par préfixe. Les administrateurs peuvent ajouter une configuration nginx propre à chaque emplacement avec le bouton en forme d'engrenage.

### Répartition de charge

**Ajouter un serveur** sous la ligne de destination envoie un hôte (ou un emplacement personnalisé) vers plusieurs serveurs. La liste **Méthode** apparaît à partir de deux serveurs :

- **Tourniquet (round robin)** : les serveurs passent chacun à leur tour (par défaut).
- **Moins de connexions** : la requête suivante va au serveur qui a le moins de connexions ouvertes. Convient aux requêtes longues et aux websockets.
- **Hachage IP** : la même adresse client arrive toujours sur le même serveur. Convient aux applications qui gardent les sessions sur un seul serveur.
- **Hachage** : pareil, mais sur l'adresse du client, l'URI de la requête ou le nom d'hôte.
- **Aléatoire (deux choix)** : tire deux serveurs au hasard et utilise celui qui a le moins de connexions.

Chaque serveur a les options **Poids** (un poids plus grand reçoit plus de requêtes), **Échecs max.** et **Délai d'échec**, **Secours** (ne reçoit des requêtes que lorsque les autres serveurs sont indisponibles) et **Hors service** (ne reçoit aucune requête). Le secours est refusé avec le hachage IP, le hachage et l'aléatoire.

Les serveurs sont retirés après des requêtes échouées (échecs max. dans le délai d'échec) et reviennent après le délai d'échec. NPMpro n'envoie aucune vérification d'état.

Chaque serveur utilise le schéma et le chemin de l'hôte. Les serveurs supplémentaires ne sont pas possibles avec le schéma `path` ou `empty`, ni avec un hôte de destination commençant par `cu_` ou contenant une variable (`$`). Tant que la mise en tampon des requêtes est désactivée (**Désactiver la mise en tampon des requêtes**), un corps de requête ne peut pas être renvoyé à un autre serveur. Un upstream `cu_` personnalisé reste possible pour les configurations avancées (voir Load balancing dans le wiki).

### TLS

- **Certificat TLS** : Aucun, Demander un nouveau certificat, ou un certificat existant. Les options ci-dessous demandent un certificat.
- **Certificat mTLS** : une autorité de certification de clients. **Rendre mTLS facultatif** laisse entrer les visiteurs sans certificat. **mTLS contourne Auth Request** laisse les visiteurs ayant un certificat valide ignorer l'Auth Request.
- **Forcer HTTPS** redirige HTTP vers HTTPS. **Prise en charge de HTTP/3** autorise HTTP/3 (QUIC).
- **HSTS activé (2 ans)** : demande Forcer HTTPS. **HSTS sous-domaines + preload** demande HSTS.
- Pour un nouveau certificat : **Réutiliser la clé (déconseillé)** et **Utiliser le challenge DNS**, avec fournisseur, identifiants et secondes de propagation.

### Pages

**Mode maintenance** montre la page de maintenance (503) à chaque visiteur de cet hôte, sauf aux vérifications de Let's Encrypt ; désactivez-le pour remettre le site en ligne. **Page introuvable** (404), **Erreur de l'upstream** (502, 503, 504) et **Maintenance** (503) choisissent ce que voient les visiteurs : **Réglage global** (la page de Paramètres, Pages d'accueil), la version NPMpro de cette page (**Page d'erreur 404**, **Page « Site indisponible »**, **Page de maintenance**), une **Page personnalisée** pour cet hôte seulement (collez ou téléversez un fichier HTML), ou la réponse propre du site. « L'erreur propre à l'upstream » laisse intactes les erreurs JSON d'une API. Un 401 ou 403 venant de l'upstream lui-même passe toujours.

### Avancé

Configuration nginx personnalisée pour tout l'hôte (bloc server) et pour l'emplacement principal `location /`. Seuls les administrateurs peuvent la modifier.

### Limite de débit

Dans l'onglet **Avancé**. La carte **Limite de débit** démarre fermée et affiche un résumé : **Désactivé**, ou **Activé** avec le débit et la rafale, le statut et **simulation**. L'interrupteur de son titre active la limite (chaque IP cliente a sa propre limite, et les requêtes au-delà reçoivent une erreur) et ouvre la carte. La limite est désactivée tant que vous ne l'activez pas.

- **Préréglage** : Strict, Normal, Souple ou API renseignent le débit, la rafale et le traitement des requêtes en excès. Modifier une valeur à la main passe le préréglage sur Personnalisé.
- **Débit** : combien de requêtes par seconde ou par minute un client peut envoyer.
- **Rafale** : requêtes supplémentaires au-dessus du débit qu'un client peut envoyer d'un coup (de 0 à 10000). Les requêtes au-delà de la rafale sont refusées.
- **Préréglage**, **Débit** et **Rafale** viennent en premier. **Plus d'options** contient le reste et affiche sur sa ligne ce qu'il contient ; il s'ouvre tout seul quand l'une de ses valeurs n'est pas la valeur par défaut (le préréglage **API** règle **Délai après**) et quand un enregistrement est refusé à cause de l'une d'elles.
- **Requêtes en excès** : ce qui arrive aux requêtes dans la rafale. **Servir tout de suite** les sert immédiatement. **Tout retarder** ralentit chaque requête au-dessus du débit jusqu'au débit. **Délai après** sert tout de suite les N premières requêtes au-dessus du débit et ralentit les suivantes ; N est le nombre du délai, de 1 à la rafale moins 1.
- **Statut** : les requêtes refusées reçoivent 429 Too Many Requests ou 503 Service Unavailable. Avec 503, les visiteurs voient la page d'erreur amont de l'hôte quand il y en a une.
- **Exclusions** : adresses IP ou plages CIDR (une par ligne, 100 au maximum) qui ne sont jamais limitées.
- **Limiter aussi les adresses privées** : désactivé par défaut, donc les adresses privées et locales ne sont jamais limitées, comme pour les règles par pays.
- **Compter et journaliser seulement** (simulation) : compte et journalise mais ne refuse rien, pour essayer une limite d'abord. Les lignes de simulation ne mènent jamais à un bannissement CrowdSec.

Derrière un autre proxy, définissez d'abord les **IP de proxy de confiance** (Paramètres, Réseau). Sinon tous les visiteurs partagent l'adresse du proxy et une seule limite les touche tous.

Chaque emplacement personnalisé a un choix **Limite** : **Limite de l'hôte**, **Limite propre** (son propre débit, sa propre rafale et le reste) ou **Aucune limite**. Activez d'abord la limite de l'hôte pour régler celle d'un emplacement. Avec **Limite propre**, **Requêtes en excès** se trouve sous **Plus d'options**.

CrowdSec peut bannir les clients qui atteignent sans cesse une limite (scénario nginx-req-limit-exceeded) : ajoutez le journal d'erreurs nginx à son acquisition. Plus dans le wiki : Rate limiting et CrowdSec.
