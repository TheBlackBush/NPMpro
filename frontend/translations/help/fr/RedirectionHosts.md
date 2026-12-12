## Qu'est-ce qu'un hôte de redirection ?

Un hôte de redirection envoie les visiteurs d'un domaine vers une autre adresse. Utilisez-le quand un site change de domaine et que les anciens liens doivent continuer à fonctionner, ou pour envoyer `www` vers le nom principal.

Utilisez **Dupliquer** dans le menu de l'hôte pour copier un hôte dans une nouvelle fenêtre d'ajout. La copie démarre sans les noms de domaine, car un domaine ne peut appartenir qu'à un seul hôte activé.

### Détails

- **Noms de domaine** : les noms qui sont redirigés. Obligatoire. Les jokers ne sont autorisés pour un nouveau certificat qu'avec le challenge DNS. Le champ propose les domaines de vos identifiants DNS et les noms déjà utilisés. Vous pouvez toujours saisir un autre nom.
- **Description** : facultative, une ligne (jusqu'à 255 caractères) qui indique à quoi sert l'hôte. Elle s'affiche sous les noms de domaine dans la liste et la recherche la trouve.
- **Schéma** : le schéma de la cible. « conserver (identique à la requête) » est la valeur par défaut et garde `http` ou `https` de la visite. Ou choisissez `http` ou `https`.
- **Domaine de redirection** : le domaine vers lequel les visiteurs sont envoyés, par exemple `example.com`. Obligatoire.
- **Code HTTP** : le code de réponse. Par défaut 301 Moved permanently. Autres choix : 302 Moved temporarily, 303 See other, 307 Temporary redirect et 308 Permanent redirect. Utilisez 301 ou 308 quand le déménagement est définitif ; les navigateurs et les moteurs de recherche s'en souviennent.
- **Groupe** : une étiquette libre qui garde les longues listes en ordre. Choisissez-en une déjà utilisée ou saisissez un nouveau nom.
- **Étiquettes** : jusqu'à 10 étiquettes, par exemple « Production » ou « labo maison ». Saisissez une étiquette et appuyez sur Entrée ; les étiquettes déjà utilisées sur un hôte sont proposées. Cliquez sur une étiquette de la liste pour n'afficher que les hôtes qui la portent.
- **Préserver le chemin** (désactivé par défaut) : ajoute le chemin et la requête d'origine à la cible. Avec cette option, `old.example/a?b=1` va vers `new.example/a?b=1`. Sans elle, chaque visiteur arrive au début de la cible.

### DNS

- **Sur l'onglet Détails** : une ligne **DNS** résume les noms : combien atteignent cette instance, pointent ailleurs ou n'ont aucune adresse, et combien ne sont pas encore vérifiés. **Ouvrir l'onglet DNS** mène à l'onglet.
- **Onglet DNS** : une ligne par nom de domaine avec son état (une icône et un mot) et, si l'hôte en a un, l'enregistrement que NPMpro tient pour lui. Un nouvel hôte doit d'abord être enregistré avant que ses noms puissent être vérifiés.
- **Vérifier à nouveau** : relit le DNS des noms et indique quand ils ont été vérifiés pour la dernière fois. La vérification ne fait que lire; elle ne change rien.
- **Créer l'enregistrement** : les utilisateurs autorisés à gérer les enregistrements DNS peuvent cocher un nom. Enregistrer crée alors son enregistrement chez le fournisseur DNS, et la ligne dit ce qui sera créé. Si NPMpro ne peut pas confirmer que ce serveur répond, vous confirmez que les ports 80 et 443 l'atteignent.
- **Menu de la ligne** (les trois points) : **Reprendre et mettre à jour**, **Ne pas toucher** et **Supprimer de nouveau chez le fournisseur**, selon ce qui s'applique à l'enregistrement du nom.
- **Noms que cet hôte n'a plus** : enregistrements de noms retirés de l'hôte, avec les mêmes actions.

NPMpro vérifie les noms de l'hôte en arrière-plan après une sauvegarde lorsque l'hôte est nouveau, que ses noms ont changé ou que ses enregistrements DNS ont changé (un nom coché, décoché ou converti) ; la liste et cet onglet affichent le résultat dès qu'il est prêt. Toute autre sauvegarde ne relance pas la vérification.

Un nom couvert par un joker (wildcard, par exemple `*.example.com`) peut utiliser le joker ou avoir son propre enregistrement. Dans un nouvel hôte, choisissez **Utiliser le joker** (par défaut : rien n'est créé) ou **Enregistrement propre**. Dans un hôte enregistré, **Convertir en enregistrement propre** crée l'enregistrement propre du nom à la sauvegarde ; le joker reste en place. **Convertir en joker** supprime à la sauvegarde l'enregistrement propre créé par NPMpro, de sorte que le joker répond de nouveau; un enregistrement repris n'est jamais supprimé, il n'a donc pas de Convertir en joker. Lorsqu'un nom porte déjà un autre enregistrement, **Convertir en enregistrement propre** le reprend lors de la même sauvegarde et y écrit l'adresse de ce serveur. Lorsque le nom porte plusieurs valeurs ou un CNAME, supprimez-les d'abord chez le fournisseur. **Annuler** reprend une conversion avant la sauvegarde.

Rien ne change chez le fournisseur tant qu'aucun nom n'est coché.

### TLS

- **Certificat TLS** : Aucun, Demander un nouveau certificat, ou un certificat existant. Les options ci-dessous demandent un certificat.
- **Certificat mTLS** : une autorité de certification de clients. **Rendre mTLS facultatif** laisse entrer les visiteurs sans certificat client.
- **Forcer HTTPS** : redirige d'abord HTTP vers HTTPS.
- **Prise en charge de HTTP/3** : autorise HTTP/3 (QUIC).
- **HSTS activé (2 ans)** : demande Forcer HTTPS. **HSTS sous-domaines + preload** demande HSTS.
- Pour un nouveau certificat : **Réutiliser la clé (déconseillé)** et **Utiliser le challenge DNS**, avec fournisseur, identifiants et secondes de propagation.

Toutes les options TLS sont désactivées par défaut.

### Avancé

Configuration nginx personnalisée ajoutée dans le bloc server de l'hôte. Seuls les administrateurs peuvent la modifier ; les autres utilisateurs la voient en lecture seule.

### Limite de débit

Dans l'onglet **Avancé**. La carte **Limite de débit** démarre fermée et affiche un résumé : **Désactivé**, ou **Activé** avec le débit et la rafale, le statut et **simulation**. L'interrupteur de son titre active la limite (chaque IP cliente a sa propre limite, et les requêtes au-delà reçoivent une erreur) et ouvre la carte. Elle est désactivée tant que vous ne l'activez pas.

- **Débit** et **Rafale** : combien de requêtes par seconde ou par minute un client peut envoyer, et combien de requêtes en plus il peut envoyer d'un coup. **Préréglage** renseigne des valeurs courantes.
- **Requêtes en excès** : **Servir tout de suite**, **Tout retarder** (ralentit chaque requête au-dessus du débit jusqu'au débit) ou **Délai après** (les N premières requêtes au-dessus du débit sont servies tout de suite, les suivantes ralenties ; N est le nombre du délai, de 1 à la rafale moins 1). Les requêtes au-delà de la rafale sont refusées.
- **Statut** : les requêtes refusées reçoivent 429 Too Many Requests ou 503 Service Unavailable.
- Les **Exclusions** ne sont jamais limitées ; les adresses privées ne le sont que si vous cochez **Limiter aussi les adresses privées**.
- **Compter et journaliser seulement** compte et journalise mais ne refuse rien, et ne mène jamais à un bannissement CrowdSec.

**Requêtes en excès**, **Statut**, **Compter et journaliser seulement**, **Exclusions** et **Limiter aussi les adresses privées** se trouvent sous **Plus d'options**.

Derrière un autre proxy, définissez d'abord les **IP de proxy de confiance** (Paramètres, Réseau), sinon tous les visiteurs partagent l'adresse du proxy. Plus dans le wiki : Rate limiting et CrowdSec.
