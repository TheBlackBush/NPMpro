## Qu'est-ce qu'un serveur 404 ?

Un Hôte 404 est simplement un hôte configuré pour afficher une page 404.

Cela peut s'avérer utile lorsque votre domaine est indexé par les moteurs de recherche et que vous souhaitez fournir une page d'erreur plus conviviale ou, plus précisément, indiquer aux moteurs de recherche que les pages du domaine n'existent plus.

Un autre avantage de cet hôte est la possibilité de suivre les journaux et de consulter les sites référenceurs.

Une **Description** facultative (une ligne) indique à quoi sert l'hôte ; elle s'affiche sous les noms de domaine dans la liste. Des **Étiquettes** (jusqu'à 10) identifient l'hôte ; cliquez sur l'une d'elles dans la liste pour filtrer par elle.

**Page** (404) choisit ce que voient les visiteurs : **Réglage global** (la page 404 de Paramètres, Pages d'accueil), la **Page d'erreur 404**, ou une **Page personnalisée** pour cet hôte seulement (collez ou téléversez un fichier HTML).

### DNS

- **Sur l'onglet Détails** : une ligne **DNS** résume les noms : combien atteignent cette instance, pointent ailleurs ou n'ont aucune adresse, et combien ne sont pas encore vérifiés. **Ouvrir l'onglet DNS** mène à l'onglet.
- **Onglet DNS** : une ligne par nom de domaine avec son état (une icône et un mot) et, si l'hôte en a un, l'enregistrement que NPMpro tient pour lui. Un nouvel hôte doit d'abord être enregistré avant que ses noms puissent être vérifiés.
- **Vérifier à nouveau** : relit le DNS des noms et indique quand ils ont été vérifiés pour la dernière fois. La vérification ne fait que lire; elle ne change rien.
- **Créer l'enregistrement** : les utilisateurs autorisés à gérer les enregistrements DNS peuvent cocher un nom. Enregistrer crée alors son enregistrement chez le fournisseur DNS, et la ligne dit ce qui sera créé. Si NPMpro ne peut pas confirmer que ce serveur répond, vous confirmez que les ports 80 et 443 l'atteignent.
- **Menu de la ligne** (les trois points) : **Reprendre et mettre à jour**, **Ne pas toucher** et **Supprimer de nouveau chez le fournisseur**, selon ce qui s'applique à l'enregistrement du nom.
- **Noms que cet hôte n'a plus** : enregistrements de noms retirés de l'hôte, avec les mêmes actions.

Rien ne change chez le fournisseur tant qu'aucun nom n'est coché.
