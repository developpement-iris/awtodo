# Fiches projets — conception (2026-12-07)

> Statut : **conception à valider**, aucun code écrit. Remplace et absorbe les fiches d'évaluation (`docs/superpowers/plans/2026-11-13-evaluations-projet.md`).

## Décisions validées (AskUserQuestion du 2026-12-07)

1. **Les évaluations sont intégrées aux fiches** et deviennent leur phase « Satisfaction ». L'onglet « Évaluations » du hub projet disparaît.
2. **Une fiche part vers un groupe.** Le métier choisit le groupe concerné. La fiche arrive dans la Bibliothèque de ce groupe, qui la rattache à un projet existant ou crée le projet depuis la fiche (même principe que la boîte de réception des incidents).
3. **Les champs sont personnalisés par groupe** (comme le catalogue d'évaluation), gérés par les administrateurs du groupe, et figés dans chaque fiche à sa création.
4. **Le métier se connecte avec Microsoft, mais sans compte Awtodo.** La connexion prouve seulement qu'il s'agit d'une personne du tenant Répar'stores (et pas d'un robot). Elle sert aussi à noter qui a envoyé la fiche (nom, email, `oid`). Aucun `User` n'est créé, aucune session Awtodo n'est ouverte.

## Le circuit

| Phase | Qui remplit | Où |
|---|---|---|
| 1. Besoin | métier (à l'envoi), puis projet (ses propres champs) | page publique `/fiche` (SSO), puis Bibliothèque |
| 2. Développement | projet | Bibliothèque |
| 3. Satisfaction | métier (une ou plusieurs personnes), plus projet si besoin (prestataire) | lien `/fiche/<token>` (SSO), puis Bibliothèque |

États d'une fiche : `soumise` → `en_developpement` → `en_satisfaction` → `cloturee`, plus `rejetee` (avec motif) et `archivee`. Rien n'est jamais supprimé physiquement. Le passage d'une phase à l'autre se fait à la main, par l'équipe projet.

**Choix de simplification (à confirmer)** : chaque champ appartient à **un seul** remplisseur, métier **ou** projet. « Besoin complété par le projet » veut donc dire que la phase Besoin contient aussi des champs projet. L'équipe ne réécrit pas les réponses du métier, ce qui évite deux versions concurrentes d'une même réponse.

## Modèle — évolution sur place de `apps/evaluations`

On garde le libellé d'app `evaluations` (nom interne seulement, l'interface dit « Fiches »). On évite ainsi de recopier des données d'une app à l'autre et de garder des tables orphelines.

- `QuestionDefinition.section` (`client`/`internal`) devient `phase` (`besoin`/`developpement`/`satisfaction`) + `filled_by` (`metier`/`projet`). Migration : `client` → (`satisfaction`, `metier`) ; `internal` → (`satisfaction`, `projet`). Une condition d'affichage reste limitée à la même phase et au même remplisseur.
- `EvaluationSheet` (fiche) :
  - `project` devient nullable ;
  - nouveau `team` (nullable). Au moins un des deux est renseigné, `project` l'emporte. Contrôle dans le service, comme pour `Incident` ;
  - identité de l'émetteur : `submitted_by_name`, `submitted_by_email`, `submitted_by_oid` ;
  - `rejection_reason` ;
  - nouveaux statuts (voir plus haut). Reprise des anciens : `brouillon` → `en_developpement`, `ouverte` → `en_satisfaction`, `fermee` → `cloturee`, `archivee` → `archivee`.
- `ClientResponse` (réponse métier) gagne `phase` (`besoin`/`satisfaction`) et l'identité SSO (`respondent_email`, `respondent_oid`). Une seule réponse de Satisfaction par personne et par fiche : un nouvel envoi remplace le précédent.
- `InternalEvaluation` (réponse projet) : un seul enregistrement par fiche, partagé par l'équipe, toutes phases confondues, avec enregistrement partiel (inchangé).
- Le jeton Microsoft n'est **jamais** stocké : seuls le nom, l'email et l'`oid` sont gardés.

## API

Côté public (sans compte Awtodo). **Chaque appel exige un jeton d'identité Microsoft valide pour le tenant**, vérifié par `apps.accounts.sso.verify_microsoft_id_token`. Envois limités en débit.

- `GET  /api/v1/evaluations/public/need-form/?team=<id>` : groupes disponibles et champs métier de la phase Besoin
- `POST /api/v1/evaluations/public/need/` : crée une fiche `soumise` pour un groupe
- `GET  /api/v1/evaluations/public/mine/` : fiches envoyées par cette personne et leur état (le suivi côté métier)
- `GET|POST /api/v1/evaluations/public/satisfaction/<token>/` : formulaire de Satisfaction

Côté interne (authentifié) : les routes `/evaluations/...` existantes sont conservées et étendues (Bibliothèque filtrable par état, groupe, projet et texte ; `link-project`, `create-project`, `advance`, `reject` ; export CSV). Tout est décrit dans `schema.py`.

## Droits

- **Bibliothèque** (corrigé par l'utilisateur, notions de budget) : les chefs de projet d'au moins un projet du groupe, les administrateurs du groupe et de l'organisation ; pour une fiche rattachée à un projet, aussi les chefs de ce projet. Pas les simples membres du groupe.
- **Champs** : administrateurs du groupe, ou de l'organisation (règle actuelle du catalogue).
- **Créer le projet depuis une fiche** : tout membre du groupe. Il devient chef du projet créé.

## Frontend

- Nouvel onglet classeur **Fiches** (`BinderTabs`), barre latérale avec deux entrées :
  - **Bibliothèque** : liste filtrable (état, groupe, projet, recherche), carte de détail par phase, actions, impression PDF (vue d'impression actuelle étendue aux 3 phases), export CSV ;
  - **Champs** : choix du groupe, puis champs rangés par phase et par remplisseur (l'éditeur de catalogue actuel, adapté).
- Pages publiques `/fiche` (envoyer une fiche + « mes fiches ») et `/fiche/<token>` (satisfaction), avec la connexion Microsoft (MSAL, déjà en place) **sans** appel à `/accounts/sso/microsoft/login/`.
- Hub projet : l'onglet « Évaluations » devient « Fiches » et liste les fiches rattachées au projet.
- Tableau de bord : les 2 widgets d'évaluation lisent les réponses métier de la phase Satisfaction.

## Écarts avec des règles déjà actées (à inscrire dans CLAUDE.md)

- **3ᵉ page hors de la porte de connexion** (`App.tsx` autorise aujourd'hui exactement deux exceptions). Elle n'est pas anonyme pour autant : chaque appel exige un jeton Microsoft du tenant.
- **Le lien public de satisfaction (`/evaluation/<token>`) disparaît.** Il est remplacé par `/fiche/<token>`, qui exige une connexion Microsoft. Un client **externe** au tenant ne pourra donc plus répondre.

## Hors périmètre de cette passe

- Envoi automatique du lien de satisfaction par email (Graph mail disponible) : facile à ajouter ensuite.
- Création de fiche par clé API (Power Automate/QWEASE).

## Côté Entra (action utilisateur)

Ajouter l'URL de retour `https://awtodo.reparstores.com/fiche` (et `http://localhost:5173/fiche` en dev) dans l'application SPA « Awtodo – Connexion ».
