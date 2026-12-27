# Passe iPhone • #9616

Inventaire statique. Une entrée identifie une destination ou un état à vérifier, sans attester de son rendu. Grand iPhone et SE, Sagax, apparence de référence et Duet, clair et sombre, français. Ajouter anglais et Dynamic Type AX XXXL pour les principaux (accueil, fil, réglages, recherche, profil, appel et contrôle à distance).

## Navigation et panneaux

* Démarrage, jumelage, visite, démo, serveur indisponible, reconnexion.
* Accueil, favoris, groupes, dossiers, historique, recherche et résultats, menu +, nouveau chat, création de bot et import.
* Fil court, long, vide, hors ligne, envoi différé, activité, citations, actions, pièces jointes, aperçu, transcription, audio, mode et modèle, personnalisation, clavier, cartes et widgets.
* Appel entrant, en cours, sourdine, choix de voix et fin. Ordinateur, sélection, écrans, trackpad, clavier et déconnexion.
* Dot, entrée et retour au fil. Duet, lieux, fil, réglages, personnalisation. Apparence de référence, fil, carte + et personnalisation.
* Profil, identité, instructions, modèles, outils, accès, skills, liens, médias, fichiers, routines, automatisations et équipe.
* Réglages, compte, apparence, notifications, connexions, plugins, mémoire, avancé, à propos, notes de version.
* Watch (cible distincte du même build), accueil, bot, historique, chat, carte, voix, appel, réunion, enregistrement et complication.

## Widgets système et formats
* WatchWaitingWidget .accessoryCircular
* WatchWaitingWidget .accessoryCircular, .accessoryRectangular, .accessoryInline
* BotWidget .systemSmall
* DotWidget .systemMedium
* NeedsYouWidget .systemSmall, .systemMedium
* PinnedWidget .systemMedium
* UpdatesDigestWidget .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline
* WorkingMonitorWidget .systemMedium

## ParityScreen (téléphone)
* 01-home
* 02-chat
* 03-profile-info
* 04-profile-info-scrolled
* 05-routine-detail
* 06-routine-instruction
* 07-profile-more-menu
* 08-profile-links
* 09-profile-media
* 10-profile-files
* 11-computer-trackpad-toast
* 12-settings-top
* 13-computer
* 14-settings-bottom
* 15-plugins
* 16-account
* 17-new-group-chat
* 18-home-plus-menu
* 19-search
* search-typed
* new-chat
* 20-create-bot
* create-bot-import
* 21-bot-computer
* bot-wizard
* 22-appearance
* theme-gallery
* profile-computer

* cards, cards-top
* bot-wizard (choose, choose-bottom, identity, rules, tools, recap, guided)

## Sources de vérification

Les écrans de référence viennent de `ParityScreen` dans `App/ParityLaunch.swift`.
Les tests dans `UITests` ajoutent les parcours par interactions. `ParityShots.save`
nomme les états capturés. `DesktopPagesSweep` et `DesktopChatSweep` servent de
référence pour la tablette. Ne pas compter un test ignoré sur téléphone comme
un écran vérifié.

Pour chaque état, relever le format, la langue, le look, l’apparence et la taille
du texte. Vérifier les libellés, le contraste, les zones masquées, la superposition
des commandes et le contenu attendu. Comparer chaque échec au même parcours sur
la branche principale. Mesurer séparément le défilement du long fil, l’ouverture
du fil, la présentation et la fermeture d’une feuille et le changement d’onglet.
