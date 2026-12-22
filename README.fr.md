<p align="right"><sub><a href="README.md">English</a> · <b>Français</b></sub></p>

<p align="center">
  <img src="public/app-icon.svg" width="96" alt="Icône de l'app Sagax">
</p>

<h1 align="center">Sagax</h1>

<p align="center">
  <strong>Une app de clavardage pour diriger une équipe d'agents IA.</strong><br>
  Chaque bot fait tourner un vrai moteur d'agent sur un ordinateur bien à lui,<br>
  et rien d'important ne se fait sans votre accord.
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases"><img src="https://img.shields.io/github/v/release/pulsatrixtechnologies/sagax?include_prereleases&label=version&color=1084fe&cacheSeconds=300" alt="Dernière version"></a>
  <img src="https://img.shields.io/badge/plateformes-macOS%20%C2%B7%20Windows%20%C2%B7%20iPhone%20%C2%B7%20iPad-2b2e3a" alt="Plateformes : macOS, Windows, iPhone, iPad">
  <a href="#licence"><img src="https://img.shields.io/badge/licence-Sagax%20Public%20License%201.0-38d591" alt="Licence : Sagax Public License 1.0; le code du projet d'origine et celui de tiers gardent leur propre licence"></a>
  <a href="#confidentialité"><img src="https://img.shields.io/badge/t%C3%A9l%C3%A9m%C3%A9trie-aucune-38d591" alt="Aucune télémétrie"></a>
</p>

<p align="center">
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/T%C3%A9l%C3%A9charger-macOS-1084fe?style=for-the-badge" alt="Télécharger pour macOS"></a>
  <a href="https://github.com/pulsatrixtechnologies/sagax/releases/latest"><img src="https://img.shields.io/badge/T%C3%A9l%C3%A9charger-Windows-1084fe?style=for-the-badge" alt="Télécharger pour Windows"></a>
  <a href="mailto:hello@pulsatrix.ca?subject=Sagax%20TestFlight"><img src="https://img.shields.io/badge/TestFlight-iPhone%20%26%20iPad-2b2e3a?style=for-the-badge" alt="iPhone et iPad : bêta TestFlight sur invitation"></a>
</p>

<p align="center">
  <a href="#pourquoi-sagax">Pourquoi Sagax</a>
  &middot;
  <a href="#démarrage-rapide">Démarrage rapide</a>
  &middot;
  <a href="#fonctionnalités">Fonctionnalités</a>
  &middot;
  <a href="#hébergement">Hébergement</a>
  &middot;
  <a href="docs/overview.md">Fonctionnement</a>
  &middot;
  <a href="ROADMAP.md">Feuille de route</a>
  &middot;
  <a href="https://pulsatrix.ca">Site web</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.webp">
    <img src="docs/readme/hero.webp" alt="Animation : dans l'app de bureau Sagax, un message au bot Quill est tapé et envoyé, une ligne de travail montre ce qu'il fait, puis sa réponse s'affiche; la barre latérale liste les bots avec le hibou et les formes" width="900">
  </picture>
</p>

Sagax est une app de clavardage locale d'abord, où vos contacts sont des
agents IA, appelés bots. Vous parlez à un bot comme à un collègue, et il fait
le travail : il lance des commandes, modifie des fichiers, navigue sur le web,
remplit des formulaires et publie des pages, et il vous demande d'abord quand
une action compte.

Utilisez-la seul sur votre ordinateur, sans compte, ou partagez des bots avec
votre équipe sur un serveur que vous contrôlez. Le code source est disponible.

## Pourquoi Sagax

| | Un modèle dans une fenêtre de clavardage | Un bot Sagax |
|---|---|---|
| **Ce qu'il fait** | Il répond | Il lance des commandes, modifie des fichiers, navigue, remplit des formulaires, publie des pages |
| **Où il travaille** | Dans la conversation | Sur un ordinateur bien à lui |
| **Pendant votre absence** | Il attend votre prochain message | Il continue; ses routines le lancent selon un horaire ou un événement |
| **Avant d'agir** | Rien à approuver : il ne fait que répondre | Il demande sur une carte : Refuser, Toujours permettre ou Permettre une fois |
| **Moteur** | Un seul modèle | Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, tout agent ACP, un point d'accès compatible OpenAI ou un modèle local |

Et vous pouvez faire travailler plusieurs bots, sur différents moteurs, dans un
même groupe.

## Démarrage rapide

1. **Téléchargez** l'app de bureau depuis la
   [dernière version](https://github.com/pulsatrixtechnologies/sagax/releases/latest)
   et ouvrez-la. Elle vous demande si elle doit fonctionner seule sur cet
   ordinateur ou avec votre organisation.
2. **Connectez un moteur**, comme [Claude Code](https://claude.com/claude-code)
   ou [Codex](https://github.com/openai/codex), ou démarrez un
   [modèle local](docs/local-models.md). Réglages > Compte montre ce qui est
   connecté.
3. **Créez un bot** et envoyez-lui un premier message.

Aucun compte n'est nécessaire en solo. Le
[démarrage en 10 minutes](docs/quickstart-msp.md) vous guide pas à pas.

<details>
<summary><b>Téléchargements par plateforme</b></summary>

| Plateforme | Fichier, dans la [dernière version](https://github.com/pulsatrixtechnologies/sagax/releases/latest) |
|---|---|
| macOS, Apple silicon | `Sagax-X.Y.Z-arm64.dmg` |
| macOS, Intel | `Sagax-X.Y.Z-x64.dmg` |
| Windows, x64 et arm64 | `Sagax-X.Y.Z-setup.exe` (un seul installateur pour les deux) |
| Windows, portable | `Sagax-X.Y.Z-win-x64.zip` ou `Sagax-X.Y.Z-win-arm64.zip` |
| iPhone et iPad | Bêta TestFlight, sur invitation : écrivez à hello@pulsatrix.ca |
| Web, Ubuntu, Android, serveur | Voir [toutes les plateformes](docs/overview.md#platforms) (en anglais) |

Les versions macOS sont signées et notariées par Apple. L'installateur Windows
est signé; si SmartScreen affiche quand même un avertissement, choisissez
**Informations complémentaires**, puis **Exécuter quand même**. Les mises à
jour viennent seulement des versions de ce dépôt et sont toujours confirmées,
jamais silencieuses. Le canal Nightly est optionnel, dans Réglages > Général.

</details>

<details>
<summary><b>Compiler à partir des sources</b></summary>

Il faut : macOS, Windows ou [Ubuntu 24.04 x64 en bêta](docs/linux-desktop.md), Node 24 ou plus récent, pnpm 10.34.6 et un moteur connecté.

```sh
git clone https://github.com/pulsatrixtechnologies/sagax && cd sagax
pnpm install --frozen-lockfile

pnpm dev:server    # serveur Sagax sur 127.0.0.1:8799
pnpm dev           # l'app dans un navigateur, http://127.0.0.1:5199
pnpm dev:desktop   # l'app de bureau (gardez les deux commandes ci-dessus actives)
```

```sh
pnpm typecheck && pnpm lint && pnpm check:terms
pnpm exec vitest run scripts/testing/verification-docs.test.ts  # exemple pour la doc, adapte la liste aux fichiers modifiés
pnpm package:fork:mac   # version macOS dans release/
pnpm package:fork:win   # version Windows dans release/
```

Chaque capture de ce README vient d'une seule commande, `pnpm readme:shots`
([comment](docs/features.md#about-these-captures)); `pnpm check:readme` échoue
quand le README montre un fichier absent de `docs/readme/`.

</details>

## Fonctionnalités

<table>
<tr>
<td width="50%" valign="middle">
<h3>De vrais moteurs d'agent, avec l'abonnement que vous payez déjà</h3>
<p>Chaque bot fait tourner Claude Code, Codex, Grok, Gemini, Cursor, OpenCode, tout agent ACP, un point d'accès compatible OpenAI ou un <a href="docs/local-models.md">modèle local</a>, connecté avec votre propre compte. Choisissez Auto, Fast, Expert ou Heavy, ou un fournisseur et son modèle. Quand un compte atteint sa limite d'utilisation, le tour continue sur un moteur ou un compte de relève.</p>
</td>
<td width="50%" valign="middle">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/model-menu-light.webp">
  <img src="docs/readme/model-menu.webp" alt="Animation : le menu des modèles s'ouvre sur les modes Auto, Fast, Expert et Heavy; Custom liste les fournisseurs, puis les modèles d'un fournisseur" width="100%">
</picture>
<p align="center"><sub>Un mode, ou un fournisseur et son modèle.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/routine-run-light.webp">
  <img src="docs/readme/routine-run.webp" alt="Animation : la routine Invoice reminders du bot Ledger est lancée depuis sa page; l'exécution apparaît sous Runs pendant que son résultat arrive dans la conversation" width="100%">
</picture>
<p align="center"><sub><b>Ledger</b> lance sa routine de rappels de factures; le résultat arrive dans sa conversation.</sub></p>
</td>
<td width="50%" valign="middle">
<h3>Un ordinateur, une mémoire et des routines bien à lui</h3>
<p>Un bot travaille dans un bureau Linux isolé sur votre machine, sur votre propre ordinateur par le contrôle de l'ordinateur, ou dans un environnement serveur isolé. Il garde ce qu'il apprend sous forme de notes que vous pouvez lire, modifier et annuler. Ses routines roulent selon un horaire, sur un webhook, un courriel ou un événement GitHub, ou quand un fichier change.</p>
</td>
</tr>
<tr>
<td width="50%" valign="middle">
<h3>Rien d'important ne se fait sans vous</h3>
<p>Une action au-dessus du niveau d'approbation du bot devient une carte : Refuser, Toujours permettre ou Permettre une fois. Écrivez des règles comme « n'envoie jamais de courriel sans moi ». Votre écran n'est utilisé que si vous le demandez, toujours avec un bouton Arrêter, et la boîte de réception sous la cloche rassemble ce qui vous attend.</p>
</td>
<td width="50%" valign="middle">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/card-answer-light.webp">
  <img src="docs/readme/card-answer.webp" alt="Animation : la carte épinglée où le bot Pixel demande à lancer un git push reçoit Allow once; elle se replie en une ligne et le bot continue" width="100%">
</picture>
<p align="center"><sub><b>Pixel</b> demande avant un <code>git push</code>. Permettre une fois, et il continue.</sub></p>
</td>
</tr>
</table>

### Des bots à l'œuvre

<table>
<tr>
<td width="62%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/group-light.webp">
  <img src="docs/readme/group.webp" alt="Animation : dans un groupe nommé Launch room, un message qui mentionne Scout, le bot d'assurance qualité, est tapé et envoyé, une ligne de travail apparaît, puis la réponse de Scout s'affiche au fil du texte sous le point que le bot chef d'équipe Atlas a fait" width="100%">
</picture>
<p align="center"><sub>Dans la <i>Launch room</i>, mentionnez <b>Scout</b> avec <code>@</code> et il répond sur place, après le point d'<b>Atlas</b>.</sub></p>
</td>
<td width="38%" valign="top">
<p align="center">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/ios-iphone-chat-light.png">
  <img src="docs/readme/ios-iphone-chat.png" alt="Conversation sur iPhone avec le bot Pixel : la correction qu'il a faite, et sa carte d'approbation pour pousser la branche" width="260">
</picture>
</p>
<p align="center"><sub>Le même bot, la même conversation sur iPhone : la correction de <b>Pixel</b>, et sa carte pour pousser la branche.</sub></p>
</td>
</tr>
</table>

### De plus près

<table>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/bot-page-light.webp">
  <img src="docs/readme/bot-page.webp" alt="Animation : depuis le panneau du bot Quill, le pointeur ouvre sa page sur l'onglet General; Knowledge montre ses consignes permanentes, Analytics une semaine de messages et d'heures gagnées; la page se referme sur le panneau" width="100%">
</picture>
<p align="center"><sub><b>Une page par bot</b> : son modèle, ce qu'il peut faire seul, ce qu'il sait et combien il travaille.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/automations-light.webp">
  <img src="docs/readme/automations.webp" alt="Animation : la page Routines montre les exécutions des 7 derniers jours et combien ont réussi; un clic sur la routine Morning briefing du bot Atlas ouvre sa page sur sa consigne, son horaire et sa dernière exécution, puis les exécutions de sa semaine avec leurs résultats, et la page se referme" width="100%">
</picture>
<p align="center"><sub><b>Toutes les routines au même endroit</b> : la semaine d'un coup d'œil, puis une routine, sa consigne et ses exécutions.</sub></p>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/memory-light.webp">
  <img src="docs/readme/memory.webp" alt="Animation : la page Memory liste les entreprises, les personnes, les projets, les décisions, les promesses et les documents avec leur nombre; une recherche de signup liste les documents, la promesse, le projet et la décision qui en parlent, puis la recherche est effacée et la vue d'ensemble revient" width="100%">
</picture>
<p align="center"><sub><b>Une mémoire lisible</b> : chercher ce que vos bots ont retenu, par le sens.</sub></p>
</td>
<td width="50%" valign="top">
<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/connect-apps-light.webp">
  <img src="docs/readme/connect-apps.webp" alt="Animation : Connections montre six apps connectées et les apps recommandées; un clic sur Productivity liste les connecteurs du compte Claude et les apps de cette catégorie, un clic sur Code les apps pour le code, et All ramène la première liste" width="100%">
</picture>
<p align="center"><sub><b>Vos apps à un clic</b> : ce qui est connecté, et le reste par catégorie.</sub></p>
</td>
</tr>
</table>

### Aussi inclus

<table>
<tr>
<td width="50%"><a href="docs/team-sharing.md"><b>Groupes et salles d'équipe</b></a><br>Mentionnez un bot avec <code>@</code> et il se joint à la discussion.</td>
<td width="50%"><a href="docs/features.md"><b>Pages et bibliothèque</b></a><br>Publiez, partagez et lisez les commentaires des pages qu'un bot propose.</td>
</tr>
<tr>
<td width="50%"><a href="docs/voice-mode-xai.md"><b>Voix et téléphone</b></a><br>Dictée, lecture à voix haute, appels, et une ligne qu'on peut appeler ou texter.</td>
<td width="50%"><a href="docs/custom-mcp-servers.md"><b>Vos outils</b></a><br>Connecteurs Claude et Grok, serveurs MCP, plugiciels et compétences.</td>
</tr>
<tr>
<td width="50%"><a href="docs/features.md"><b>Un coffre-fort</b></a><br>Identifiants et clés dans le trousseau de votre système; un achat attend sur une carte.</td>
<td width="50%"><a href="docs/local-models.md"><b>Modèles locaux</b></a><br>Splash, Ollama, LM Studio ou llama.cpp : vos requêtes restent sur votre machine.</td>
</tr>
<tr>
<td width="50%"><a href="docs/overview.md#platforms"><b>Tous vos appareils</b></a><br>macOS, Windows, web, iPhone, iPad, Apple Watch, CarPlay; Ubuntu en bêta.</td>
<td width="50%"><a href="docs/mascots.md"><b>Mascottes</b></a><br>Des bots qui bougent pendant qu'ils travaillent.</td>
</tr>
</table>

Chaque écran, avec ses captures, est dans la [visite guidée](docs/features.md)
(en anglais).

## Hébergement

- **Solo.** Ni compte ni serveur à installer : l'app de bureau fait tourner le
  sien, et tout reste dans `~/.sagax` sur votre ordinateur.
- **Avec votre organisation (Sagax Business).** L'app se joint au serveur
  Sagax de votre organisation, et les bots peuvent être partagés avec des
  personnes et des équipes. Les tours de chaque personne roulent avec ses
  propres accès, sur son propre abonnement ou sa propre clé, ou sur la clé de
  l'organisation.
- **Sur votre propre serveur.** Pour un serveur qui reste allumé, ou que
  plusieurs appareils partagent, une seule ligne l'installe avec Docker et
  affiche un lien de connexion :

```sh
curl -fsSL https://raw.githubusercontent.com/pulsatrixtechnologies/sagax/main/install.sh | bash
```

Guides (en anglais) : [installation](docs/install.md),
[auto-hébergement](docs/self-hosting.md),
[un serveur personnel sur un VPS](docs/deploy-vps.md),
[Kubernetes](docs/sandbox-kubernetes.md), ou confiez
[SETUP_PROMPT.md](SETUP_PROMPT.md) à votre agent de code.

> [!IMPORTANT]
> Sagax Business, la couche organisation (console d'administration, personnes
> et équipes, politiques, clés partagées, journal d'activité), est fourni par
> Perspicax, un produit Pulsatrix distinct, et son code est **fermé**. Voir
> [Licence](#licence).

## Confidentialité

En solo, les bots, les conversations, la mémoire, les fichiers et les clés
restent dans `~/.sagax` sur votre ordinateur, chiffrés au repos, et Sagax
n'envoie aucune télémétrie. Un tour va seulement au fournisseur d'IA que vous
avez choisi pour ce bot; avec un modèle local, il ne quitte pas votre machine.
Les clés n'atteignent jamais le modèle, et les mots de passe, codes et numéros
de carte sont masqués dans tout ce qu'il voit.

[Confidentialité et sécurité en détail](docs/overview.md#privacy-and-security)
(en anglais) · [Signaler une vulnérabilité](SECURITY.md)

## Pour aller plus loin

La documentation est en anglais, sauf le démarrage en 10 minutes.

| Pour | Lire |
|---|---|
| Comprendre Sagax | [Fonctionnement, plateformes, moteurs, modèles locaux, confidentialité et FAQ](docs/overview.md) |
| Voir chaque fonctionnalité | [Visite guidée](docs/features.md) |
| Commencer | [Démarrage en 10 minutes](docs/quickstart-msp.md), [installer un serveur](docs/install.md), [auto-hébergement](docs/self-hosting.md) |
| Choisir moteurs et modèles | [moteurs](docs/custom-engines.md), [modèles locaux](docs/local-models.md), [modes](docs/model-modes.md), [mesures de performance](docs/benchmarks.md) |
| Encadrer ce que les bots peuvent faire | [niveaux d'approbation](docs/approval-levels.md), [sécurité](docs/security/), [fils confidentiels](docs/confidential-threads.md) |
| Automatiser | [horaires de routines](docs/routine-schedules.md), [dossiers de routines](docs/routine-folders.md), [bots proactifs](docs/proactive.md) |
| Parler à vos bots | [voix](docs/voice-mode-xai.md), [Reach me](docs/reach-me.md), [iPhone et iPad](docs/ios-companion.md) |
| Brancher des outils | [vos serveurs MCP](docs/custom-mcp-servers.md), [Sagax comme serveur MCP](docs/mcp-server.md), [API d'agent](docs/agent-api.md), [ligne de commande](docs/cli-onboarding.md) |
| Travailler en équipe | [partage d'équipe](docs/team-sharing.md), [environnements serveur](docs/user-sandbox.md), [API d'administration](docs/org-admin-api.md) |
| Connaître vos bots | [mémoire](docs/memory.md), [mascottes](docs/mascots.md), [réalisations](docs/achievements.md) |
| Lire le code | [docs/code/](docs/code/), [AGENTS.md](AGENTS.md) |

Tout le reste est dans [docs/](docs/), indexé dans [docs/README.md](docs/README.md).

## Feuille de route

Douze thèmes, chacun avec son état actuel. **Offert sous peu** : fusionné, arrive avec la
prochaine version. **En chantier** : une demande de tirage est ouverte ou le travail est en cours.
**À venir** : décidé, pas commencé. **Plus tard** : prévu, en attente d'un choix de conception.
Aucune date n'est promise.

| Thème | État | En une ligne |
|---|---|---|
| [Apple Watch](ROADMAP.md#1-apple-watch) | Offert sous peu | Lire ses conversations, dicter une réponse et répondre aux cartes depuis la montre. |
| [Une seule mémoire pour tous vos bots](ROADMAP.md#2-one-memory-for-all-your-bots) | En chantier | Ce que vos bots savent, gardé en fiches lisibles avec leurs sources. |
| [Des historiques longs plus rapides](ROADMAP.md#3-faster-long-histories) | En chantier | Les conversations passent dans une base de données, pour qu'un long historique s'ouvre vite. |
| [Recherche approfondie](ROADMAP.md#4-deep-research) | En chantier | Un rapport gardé, tiré de plusieurs sources, publié comme une page. |
| [Écrire une page à plusieurs](ROADMAP.md#5-several-people-editing-one-page) | En chantier | Plusieurs personnes écrivent dans la même page en même temps. |
| [L'iPad comme le bureau](ROADMAP.md#6-ipad-like-the-desktop) | En chantier | L'app iPad prend la disposition et les écrans de l'app de bureau. |
| [Compétences et outils connectés](ROADMAP.md#7-skills-and-connected-tools) | À venir | Chercher les apps et les compétences ensemble. |
| [Sur le téléphone](ROADMAP.md#8-on-the-phone) | À venir | Numériser, photos, et actions sur ce qu'un message contient, sur iPhone et Android. |
| [Plus pour les appels et les réunions](ROADMAP.md#9-more-for-calls-and-meetings) | À venir | Répondre à un bot pendant qu'il est au téléphone; d'autres services de réunion. |
| [Envoyer plus tard un brouillon approuvé](ROADMAP.md#10-send-an-approved-draft-later) | Plus tard | Un bot peut proposer l'heure; vous seul planifiez l'envoi. |
| [Plusieurs comptes dans une fenêtre](ROADMAP.md#11-several-accounts-in-one-window) | Plus tard | Passer d'un compte, d'une organisation ou d'un profil local à l'autre sur place. |
| [Rôles sur mesure pour les organisations](ROADMAP.md#12-custom-roles-for-organizations) | Plus tard | Un administrateur compose un rôle et voit qui gagne quoi avant d'enregistrer. |

Le détail de chaque thème, ligne par ligne, est dans [ROADMAP.md](ROADMAP.md) (en anglais), et ce qui est
sorti, dans les [notes de version](docs/releases/).

## Contribuer

Les signalements et les demandes de tirage sont les bienvenus. Lisez d'abord
[CONTRIBUTING.md](CONTRIBUTING.md); les contributions externes demandent
l'entente signée dans [CLA.md](CLA.md). Tout le monde suit le
[code de conduite](CODE_OF_CONDUCT.md).

## Licence

### Puis-je utiliser Sagax au travail?

| Votre usage | Sagax |
|---|---|
| Usage personnel, hors d'une entreprise et hors d'un travail payé | Gratuit |
| OBNL, école ou organisme public, pour son propre usage | Gratuit |
| Un essai de 90 jours par organisation, hors production et sans servir un client | Gratuit |
| Tests internes seulement pour évaluer ou développer des contributions à Sagax, et développer, tester et soumettre des contributions | Gratuit |
| Tout autre usage par ou pour une entreprise, pour produire son propre travail | Avec une entente de client |
| Donner à un client une copie, un compte, un accès ou un bot, ou faire tourner Sagax pour un autre | Avec une entente de revendeur |
| Distribution par une boutique d'apps ou un catalogue installable | Avec une permission écrite préalable |

Ce tableau est un résumé. Les conditions qui s'appliquent sont celles de la
section [License](README.md#license) en anglais, de
[LICENSING.md](LICENSING.md) et des fichiers de licence.

Sagax est à code source disponible : le code est public et les contributions
sont les bienvenues. Tout ce que Pulsatrix Technologies inc. a écrit est sous
la [Sagax Public License 1.0](LICENSE). Un usage commercial demande une
entente de client ou de revendeur avec Pulsatrix; [LICENSING.md](LICENSING.md)
dit comment en obtenir une. Une contribution peut réduire les frais d'une
entente, jusqu'à zéro : voir [CONTRIBUTING.md](CONTRIBUTING.md). Deux sortes de
code gardent une autre licence :

- **Le code du projet d'origine.** Sagax s'appuie sur un projet antérieur,
  publié sous la licence Apache 2.0. Le code qui en vient reste sous cette
  licence, avec ses avis de droit d'auteur, d'attribution et de marques dans
  [NOTICE](NOTICE).
- **Les composants de tiers** gardent leur propre licence; leurs avis sont
  dans [`third_party/`](third_party/).

Quel fichier est sous quelle licence : voir [LICENSING.md](LICENSING.md). Les
fichiers de licence sont le texte légal. Les marques Sagax et Pulsatrix sont
décrites dans [TRADEMARKS.md](TRADEMARKS.md).

Sagax Business (Perspicax) est un produit commercial propriétaire distinct de
Pulsatrix Technologies inc., hors de la portée des licences de ce dépôt.

Sagax est fait par Pulsatrix Technologies inc. Il n'est affilié ni à
Anthropic, ni à OpenAI, ni à xAI, ni à aucun autre fournisseur de modèles;
les noms de leurs produits sont des marques de leurs propriétaires.
