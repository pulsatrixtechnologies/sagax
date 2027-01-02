# Référence UX : Grok Bot et Cursor

> **Règle de JC (2026-11-01), prioritaire sur tout le reste du fichier :** « Si t'as un
> doute, valide comme Grok Bot le fait. Prends l'option comme Grok Bot. » Pour toute
> décision d'interface où on hésite, on prend ce que fait Grok Bot, sans demander. Quand
> la surface n'est pas décrite ici, on la mesure une fois et on l'ajoute (section 7).

- Statut : en vigueur, à étendre
- Date : 2026-11-01
- Portée : Sagax bureau (Electron, web) et iPhone/iPad. Perspicax garde ses propres
  specs (`docs/design/look.md`, `gabarits.md`, ADR 0007 et 0008 du dépôt Perspicax) ;
  ce fichier reprend leurs règles quand elles valent aussi pour Sagax.
- Sources : captures privées de Grok Bot (macOS 0.78.1 et iOS, octobre 2026), mesures
  déjà faites (`docs/plans/grok-convergence-native-visual-audit.md`,
  `docs/plans/grok-convergence-interface-evidence.md`, audits iOS du 2026-10-17 et du
  2026-10-26), les sections de design de l'ancien `AGENTS.md` (la section 8 depuis #3292), et ce qu'on sait publiquement de
  Cursor. Aucune capture, aucun texte ni aucun dessin de ces apps n'est copié ici : on
  décrit les patrons dans nos mots.

**Règle d'usage.** Avant tout travail d'interface, lire ce fichier. Ne pas rouvrir
Grok Bot ni Cursor pour « voir comment ils font » : si une surface manque ici, la
mesurer une fois, puis ajouter la section à ce fichier dans la même PR. Une mention
« à vérifier » veut dire : pas observé directement, à confirmer avant de s'y fier pour
une mesure fine.

**Ce qu'on garde à nous.** Les mascottes, les habillages (familles, variantes, Hibou 98),
le bot principal et son étoile orange, l'épinglage, plusieurs moteurs, les modèles
locaux, l'auto-hébergement, les fils, la vue partagée et l'autonomie de la personne sans
admin. On copie une façon de ranger, jamais une fonction en moins.

---

## 1. Principes

1. **Les surfaces Sagax gardent leur famille existante : ce qui était une fenêtre
   reste une fenêtre, sauf si JC demande autrement.** Une conversion en page ou en
   panneau ne se fait que sur demande explicite. Fenêtres centrées (DialogLayer /
   DialogFrame / CATEGORY_MODAL) aujourd'hui : **Edit bot**, **bulk edit**, **team bot
   from thread**, **New bot / bot creation wizard**, **Org import**, **Archived bots**,
   **Bot catalogue** (Browse Bots), **Réglages**, **Capacités**, **À propos**, **notes
   de version**, **raccourcis**, visionneuse de fichier distant. Pages (rester pages) :
   Mémoire (avec carte), Automations, carte d'équipe, Achievements. Panneau / chat :
   exécution de routine dans la colonne de chat, création/édition de routine dans le
   panneau latéral, calendrier en popover/panneau de détail.
2. **Haut de gamme et calme.** Fond presque uni, peu de couleur, aucune décoration qui
   ne porte pas d'information. La couleur sert à un état réel (en cours, en attente,
   erreur, en ligne) ou à l'action principale. Tout le reste est en gris.
3. **Dense sans être tassé.** Une rangée dit beaucoup en deux lignes : un titre, puis une
   ligne de contexte grise (« horaire · état », « 1 connecteur · 27 skills »,
   « examen auto actif · 20 règles »). On évite les cartes géantes avec une seule valeur.
4. **Une option, un seul endroit.** Un réglage vit à une adresse. Les autres surfaces
   y mènent par un lien, elles ne le recopient pas. Si deux écrans montrent le même
   interrupteur, l'un des deux est un bogue.
5. **Divulgation progressive, jamais de perte.** Le défaut montre l'essentiel ; le reste
   est derrière « Plus d'options », une sous-page, « Afficher plus » ou un onglet. Une
   refonte réorganise, elle ne retire aucune information ni aucune action.
6. **Confirmation destructive et surfaces listées au point 1.** Une confirmation
   (alertdialog) sert à confirmer une suppression ou un retrait, ou à avertir d'un
   changement non enregistré. Les autres fenêtres listées au point 1 sont des
   exceptions décidées par JC ; ne pas en inventer d'autres « pour faire comme les
   Réglages ». Restent aussi hors confirmation : la palette, le lanceur de recherche,
   l'aide des raccourcis, un menu.
7. **Clavier d'abord.** Tout se fait au clavier : palette, recherche, Échap pour reculer,
   flèches dans les listes, lettres pour répondre à une question, raccourcis visibles
   dans les menus et les info-bulles.
8. **La personne voit seulement ce qui est à elle.** Pas de nom d'autre personne, pas
   d'identifiant technique (jamais d'UUID, voir la section 8.8 « Never a UUID/GUID on
   screen »), pas de jargon d'outil.

### Panneau, vue ou popover : laquelle choisir

| Besoin | Forme | Exemples |
|---|---|---|
| Un contexte qui accompagne la conversation et qu'on garde ouvert en parlant | **Panneau latéral** à droite, redimensionnable, se ferme par son × ou en recliquant la pastille du bot | Panneau du bot (Détails, Bibliothèque, Ordinateur), fil à côté, filtres d'une liste |
| Un objet qu'on lit ou qu'on modifie, ou une liste complète | **Vue** (page) qui prend la zone de contenu, avec retour nommé ; la vue d'origine reste montée et retrouve son défilement | Mémoire, Automations, carte d'équipe, page publiée, exécution d'une routine, sous-page d'un réglage |
| Le détail d'un élément d'une page qu'on parcourt (calendrier, liste, journal), ou son éditeur, pendant qu'on garde la page sous les yeux | **Panneau de détail** à droite (`DetailPanel`), même bord, même allure et même poignée que le panneau du bot ; il remplace le contenu au lieu de s'empiler | Détails d'une routine ou d'un appel du calendrier, éditeur de routine, routines en pause (voir 2.17) |
| Un choix court, sans saisie longue, qui se referme seul | **Popover ou menu** ancré au contrôle qui l'ouvre | Menu + du compositeur, menu du compte, choix de modèle, partage d'une page, sélecteur de valeur |
| Une décision irréversible | **Confirmation** (seule fenêtre permise) qui dit ce qui va disparaître | Supprimer un bot, réinitialiser l'ordinateur, retirer une capacité |

Règles qui en découlent : un popover ne contient jamais de formulaire de plus de deux
champs ; un panneau ne s'empile pas sur un autre panneau ; une vue a toujours une adresse
qui la rouvre ; au téléphone, un panneau devient une page poussée et un popover devient
un menu natif ou une feuille courte.

---

## 2. Patrons par surface

Chaque surface décrit le bureau, puis l'iPhone. L'iPad suit le bureau (barre latérale,
panneau) avec les contrôles tactiles de l'iPhone.

### 2.1 Coquille et accueil

**Bureau.** Trois colonnes au plus : la barre latérale, la conversation, le panneau du
bot quand il est ouvert.

- Tête de la barre latérale : dans la rangée de la barre de titre, à hauteur des feux
  macOS, le bouton qui replie la barre, puis deux boutons ronds (recherche, nouveau),
  cercles de 36 px espacés de 8 px. Pas de logo par défaut.
- Bot principal : grande tuile centrée sous la tête (mascotte, nom dessous, coupé par
  une ellipse), avec l'étoile orange dans le coin de l'avatar. Plusieurs épinglés :
  grille de tuiles centrée (spécifique à Sagax).
- Sections : nom en casse de phrase, petit et gris, sans compteur, avec un chevron qui
  dit l'état replié. Jamais de petites capitales.
- Rangées : mascotte d'environ 44 px, nom en poids moyen, une ligne d'aperçu grise
  coupée. La rangée choisie est une carte arrondie d'un ton plus clair que la barre,
  sans bordure. Les actions de rangée n'apparaissent qu'au survol ou au focus.
- Pied : avatar rond et nom complet, sans pastille de fond, puis à droite un bouton rond
  séparé (grille d'apps) qui ouvre Connecter des apps. Un clic sur l'avatar ouvre le
  menu du compte en popover, au-dessus du pied : forfait et pourcentage utilisé (avec
  chevron vers Utilisation), app mobile, soutien (sous-menu), Réglages, un filet, ajouter
  un compte, se déconnecter.
- Largeur (#4093, mesuré) : sous 640 px la barre est un tiroir ; de 640 à 703 px elle
  passe seule en rail d'icônes de 88 px (mascottes seules séparées d'un filet ; au
  pied : recherche, nouveau, grille d'apps, avatar) ; dès 704 px (280 px de barre plus
  424 px de conversation au minimum, la règle de la référence), la densité choisie par
  la personne. Le tableau « Shell by window width » (section 8.1) donne chaque mesure.

**iPhone (402 x 874 pt mesuré).** Avatar rond en haut à gauche, bouton rond + en haut à
droite, tous deux en verre. Le bot principal centré, grand (encre mesurée d'environ
92 pt), étoile orange d'environ 21 pt sur le coin. Sections repliables avec chevron.
Rangées : mascotte d'environ 46 pt d'encre, nom et rôle sur une ligne coupée, heure
relative grise à droite, aperçu sur une ligne avec une petite icône quand c'est un
envoi, une liste ou une pièce jointe. En bas, barre flottante : bouton rond grille
d'apps, puis une capsule de recherche large. Rien d'autre à l'écran.

### 2.2 Conversation et compositeur

Dans le fil du layout Grok Bot, le tableau reprend les coins de la bulle et la taille
du texte du message. Comme le bloc de code sans nom de fichier, il ne garde aucune bande
libre au-dessus. À la souris, seuls la copie du code et un petit bouton d'outils se
montrent au survol, à un endroit sans texte ; les autres outils s'ouvrent par-dessus le
contenu quand le pointeur est sur ce bouton, ou au focus clavier sur un outil. Au
toucher et en mode Personnaliser, les outils gardent leur rangée. Le tableau agrandi et
le code avec nom de fichier gardent leur barre.

**Bureau.**

- En-tête (Grok Bot, #2141, #4093) : une rangée centrée au-dessus du fil avec la pilule du
  nom (36 px de haut, mascotte d'environ 20 px, puis « Nom · Étiquette » sur une ligne
  en 14 regular, le titre en gris secondaire), une pilule
  qui dit qui voit le bot (« Privé » ou le libellé de partage, icône cadenas ou
  personnes), puis un bouton rond engrenage. La pilule et l'engrenage ouvrent et
  ferment le panneau du bot. Le fil défile dessous, l'en-tête n'a pas de bande opaque.
  Le panneau du bot s'ouvre à environ 308 px de large.
- Colonne de lecture étroite et centrée (environ 70 caractères). Les messages du bot sont
  des blocs à fond légèrement plus clair, coins d'environ 12 px, sans avatar répété à
  chaque message. Les messages de la personne s'alignent à droite.
- Lecture à voix haute (D-20261210-046, M-20261211-001). Sous une réponse lisible,
  la barre de message ajoute le haut-parleur entre Répondre et le menu. Le mini-lecteur
  s'ouvre sous la barre, avec lecture et pause, progression, temps, vitesse et arrêt.
  Un fond léger suit la phrase, un fond plus marqué suit le mot. Un clic sur un mot
  y saute. Au clavier, les flèches déplacent le focus entre les mots et Entrée active
  le mot. Le mouvement réduit garde les deux surlignages et enlève leur transition.
- Écouter son brouillon (#9709). Quand la boîte contient du texte et qu'une voix peut
  le lire, le menu + offre « Lire le brouillon à voix haute » en première rangée ; pendant
  la lecture, la même rangée l'arrête. Aucun bouton de plus dans la barre. Le mini-lecteur
  des messages paraît au-dessus de la boîte, sans la déplacer ; un échec se dit dans la
  bande d'avis du compositeur, et l'avis part dès que le brouillon change ou part. La
  lecture ne modifie pas le brouillon et n'envoie rien, et quitter la conversation l'arrête.
- Encre de la bulle de la personne (#4096) : la référence écrit toute bulle en couleur
  d'accent en blanc (son jeton « texte sur primaire », blanc en clair et presque blanc en
  sombre), jamais en foncé, et elle garde pour chaque teinte sa propre nuance de bulle,
  plus profonde que le bouton, pour que le blanc se lise. Règle ici : sur un accent en
  couleur, le texte est blanc ; le fond est l'accent lui-même si le blanc s'y lit à 4.5:1,
  sinon la même teinte un cran plus profonde jusqu'à 4.5:1. Tout ce que la bulle porte
  suit (lien, code, mention, petite ligne « pris en compte », icônes), et ses surfaces
  internes (code, citation, puce) s'assombrissent sous le blanc au lieu de pâlir. Un accent
  neutre (blanc, gris, noir) garde l'accent exact et l'encre de son bouton. Sur un duo, le
  léger dégradé de la bulle va vers l'autre bout du duo dans sa nuance où le blanc se lit
  à 4.5:1 (`bubbleDrift`), jamais vers sa couleur brute. Une seule
  fonction décide : `userBubble` dans `src/lib/bubble-colors.ts` (bureau, web, salon,
  bulle colorée), `BubbleColors.user` dans `ios/Sources/CompanionCore/BubbleColors.swift`
  (téléphone, mêmes valeurs). Tests : `src/lib/bubble-colors.test.ts`,
  `ios/Tests/CompanionCoreTests/BubbleColorsTests.swift`.
- Séparateur de date : petit texte gris centré, sans filet.
- Nouveaux messages hors de vue : une pastille flottante en haut, couleur du bot, flèche
  vers le haut, compte, ×.
- Question du bot : une carte sous la bulle, même fond, question en gras, une rangée par
  réponse avec une touche lettre (A, B, C) arrondie ; plusieurs questions se suivent avec
  des points de pagination et des boutons pilule Précédent et Suivant. Réponse au clic ou
  à la lettre. Voir la section 8.4 « One look for every interactive question ».
- Carte épinglée au-dessus du compositeur (#3214, #3438) : tout ce que le bot attend
  de la personne, quel que soit le sujet où il l'a demandé (question à choix, question
  en mots, demande d'un travail confié, approbation), le plus ancien d'abord, « 1 sur N »
  avec flèches. Le corps est la carte standard de la conversation (QuestionSheet ou
  panneau d'approbation), jamais une boîte à part. Une demande qui attend n'est dessinée
  qu'une fois (#3681, le propriétaire 2026-11-11) : tant que la carte épinglée la tient,
  le chat direct garde une ligne compacte pour chaque carte à choix ou d’approbation.
  Les mots du bot avant et après restent. Une fois répondue, passée ou expirée, sa trace
  revient à sa place dans la conversation (la question avec la réponse donnée, le reçu de
  l'approbation avec sa pastille). Une seule règle, lue par les deux surfaces dans la même
  liste (`pinnedHeldIds`, `src/lib/pinned-waiting.ts`), au chat direct comme au salon. Là
  où aucune carte épinglée ne peut la tenir (vue sans compositeur, conversation en lecture
  seule, page Approbations, sorte de demande que l'app ne sait pas dessiner), la
  conversation garde sa carte. « Voir dans la conversation » mène à l'endroit où le bot a
  demandé (sa ligne compacte ou les mots qui la précèdent), dans le sujet plus ancien au besoin, sans
  panneau de fil. Test : `src/components/ChatView.pinned-once.dom.test.ts` (une carte
  par demande, dans les tests de garde).
- Ligne de travail : sous le dernier message, la mascotte, des points animés et l'étape
  en mots simples (« Lecture de ton courriel »), jamais un nom d'outil. Elle ne
  montre jamais les mots du bot (#4437) : une phrase que le bot écrit pendant le tour
  est une bulle dès son premier mot, au bureau comme au téléphone.
  Elle porte le petit Stop du tour (D-20261204-015, #6316) : un disque de 20 px
  après le temps écoulé, visible au survol de la ligne ou au focus clavier, toujours
  sur un écran tactile (iPhone, iPad). Pendant que la réponse s'écrit dans sa bulle,
  la ligne s'efface et seul son Stop reste là où elle était, révélé de la même façon
  (toute la bande), jusqu'à la fin du tour ; au téléphone, sous la bulle qui s'écrit. La barre du compositeur n'a plus de Stop ;
  Échap dans un champ vide et un message « stop » arrêtent toujours le tour.
- Activité du tour (#3581, #4437, M-20261211-001). Chaque texte du bot reste une
  bulle dans l'ordre du chat, dès son premier mot et après le rechargement.
  Dans le chat direct desktop et web, la bulle d'activité du tour en cours et
  celle du dernier tour terminé présentent chaque appel avec son état et son
  minuteur. La carte rejoint la réponse adjacente du même tour. Pendant un
  appel, le temps part de son `at`. À la fin, il vient de `tool.durationMs`.
  Le chatoiement « Au travail » reste dans l'en-tête. Les réussites sont
  grises et les erreurs utilisent la couleur danger. Un appel ouvre ses
  arguments et son résultat déjà expurgés, avec Copier et Tout afficher.
  Après réussite, la carte se replie en « 5 outils utilisés ». Tant qu'une
  erreur attend, elle reste ouverte par défaut. Réessayer appartient à
  l'appel seulement si le moteur peut reprendre précisément cet appel.
  « Appels d'outils » règle la visibilité des rangées. Les tours plus anciens,
  les salons, les exécutions de routine et les échanges gardent le pli
  `ActivityRun` et la rangée `StepRow`. Une délégation échouée garde sa
  rangée. Tests `src/lib/activity-runs.test.ts`,
  `src/components/ChatView.turn-fold.dom.test.ts` et
  `src/components/StepRow.test.ts`.
- Suggestions de suite : jusqu'à trois pastilles sous la dernière bulle écrite
  d'un tour terminé, après les actions de la réponse. Un appui envoie la
  suggestion tout de suite comme prochain message ; le brouillon du compositeur
  ne bouge pas. Une pastille montre tout son texte : une suggestion longue
  passe sur plusieurs lignes, jamais coupée, jamais en défilement de côté ;
  sous 640 px les pastilles s'empilent. Une ligne garde la pilule de 32 px
  (36 px sous 640 px). Tab dans le compositeur vide envoie la première. Un
  nouvel envoi retire les pastilles. Réglages > Apparence > Conversation donne
  le choix de les afficher.
- Fiches de la Mémoire utilisées (#7861, #8324) : sous la réponse d'un tour qui
  s'est appuyé sur des fiches de la personne (nommées dans son message, ou lues
  par le bot pendant le tour), une pastille de 32 px par fiche : son nom et un
  chevron. Elles restent sous cette réponse, jamais sous la suivante. Le groupe
  se nomme « Mémoire utilisée pour cette réponse » ; l'infobulle de chaque
  pastille dit ce qu'elle est. Un clic ouvre la fiche dans le panneau de droite
  (celui d'une personne), à la phrase utilisée. Les fiches sont celles de la
  personne du bot : pour quelqu'un d'autre (un salon), le nom reste un texte
  dans son contour, sans chevron ni clic. Galerie
  `src/gallery/reply-memory-refs.html`, captures
  `node scripts/capture/reply-memory-refs.mjs`.
- Compositeur : une capsule flottante, détachée du bas, largeur de la colonne. À gauche
  un bouton +, au centre « Message » suivi du nom du bot, à droite le micro (dictée)
  puis un bouton rond plein à la couleur du bot (mode voix). Le + ouvre un petit menu
  court (joindre des fichiers, montrer une tâche) ; Sagax y ajoute ses entrées (note
  vocale) sous un filet. La puce du modèle reste dans la capsule tant que la capsule a
  au moins 560 px (35rem) ; plus étroite, la puce se replie et la rangée Modèle du +
  ouvre le même menu (#4093, `COMPOSER_NARROW_ONLY` et `COMPOSER_WIDE_ONLY` dans
  `src/components/ComposerControls.tsx`).

**iPhone.** En-tête : bouton rond retour (avec pastille de non-lus), pastille centrée du
bot, bouton rond « … ». Le + du compositeur ouvre un menu flottant (photothèque, photo,
fichier, note vocale, puis les commandes de la conversation). La capsule du compositeur
reste au-dessus du clavier, coins pleins.

Dans le layout Grok Bot (#9901), le retour au dernier message est un bouton rond
neutre de 32 px (44 au toucher), sans libellé, au centre au-dessus du
compositeur ; le mode Personnaliser le place à gauche, au centre, à droite ou le
masque. Les autres layouts gardent la pastille à la couleur du bot.

### 2.3 Panneau du bot

**Bureau.** Panneau à droite, même fond que la conversation, séparé par un simple
changement de surface. En haut à droite : partager (export) et fermer, boutons ronds.

- En tête : mascotte centrée, « Nom · Titre » dessous sur une ligne, puis les onglets texte
  (Détails, Bibliothèque, Ordinateur). L'onglet choisi est une pilule remplie discrète ;
  les autres sont du texte gris. Pas de quatrième onglet ni de « … » dans l'en-tête :
  le menu du bot est un clic droit sur la mascotte ou le nom, l'édition passe par le
  crayon sur la mascotte (Sagax) ou un bouton Modifier sous le nom (iPhone).
- **Détails** : d'abord les sessions à distance temporaires (assistées), seulement
  tant qu'il y en a au moins une active (en attente ou connectée) : une rangée par
  session avec le nom de l'hôte (jamais un GUID), l'état, l'heure de début, Ouvrir et
  Terminer. Cette section disparaît entièrement quand aucune session n'est active.
  Elle se place au-dessus des routines. Puis la liste des routines dans une seule
  carte, une rangée par routine (titre coupé, sous-titre gris avec l'horaire en mots
  ou « En pause »), interrupteur à droite à la couleur du bot. Puis Activité et Code
  chez Sagax ; une section vide n'est pas dessinée. Les hôtes non surveillés
  (unattended) n'apparaissent pas ici : ils vivent dans le sélecteur de lieu de
  l'onglet Ordinateur.
- **Mesures de l'en-tête et des rangées (#4151, mesurées le 2026-11-13 sur la
  référence, police de la référence et prose du chat à 15 px, valeurs seulement)** :
  mascotte de 64 px dessinée aussi grande que sa boîte (`fillBox`), 8 px sous la
  barre du haut (engrenage et X) ; « Nom · Titre » sur UNE ligne, 16 px sous la
  mascotte, 17/24 medium, nom, point et titre dans la même encre primaire, le
  titre coupé le premier avec des points de suspension, le texte entier en
  infobulle (la forme jointe de la pilule du chat, `PillName`, voir 8.0) ; le sélecteur Activité / Bibliothèque
  16 px sous le nom et 10 px au-dessus du contenu. Rangée de routine sur deux
  lignes (nom en 13/18, horaire en mots en 12/16 gris), horloge de 16 px trait
  1,5 à gauche dans une case de 20 px. Le dernier résultat se dit par la couleur
  de l'horloge, avec les jetons d'état existants : gris (`ink-tertiary`) quand la
  dernière exécution s'est bien passée ou qu'il n'y en a pas, rouge (`danger`)
  quand elle a échoué ou a été manquée, orange (`warning`) quand elle s'est
  terminée avec des problèmes ou attend quelque chose. Les mots de l'ancienne
  troisième ligne (résultat, il y a combien de temps, le court détail) sont
  l'infobulle et le nom accessible de l'horloge ; un toucher ou Entrée sur la
  rangée ouvre la routine et son journal, où ils restent. La ligne sous le nom
  est UNE seule ligne (#4202) : « En pause » quand la routine est arrêtée (ou
  « En pause après N échecs », ou la raison d'une pause du serveur), sinon
  l'horaire ou le déclencheur en mots (« Selon les changements » pour un
  changement), jamais les deux, dans toutes les listes ; l'horaire et le
  déclencheur restent dans l'infobulle et sur la page de la routine. Pendant
  une exécution, aucune ligne « En cours · à l'instant » : l'horloge devient la
  roue de chargement de l'app (16 px dans la même case de 20 px, arrêtée si le
  mouvement est réduit), « En cours » et depuis quand dans son infobulle et son
  nom accessible ; l'horloge revient avec sa couleur de résultat à la fin. Une seule composante
  (`RoutineList` avec `leadingClock`) dessine la liste « À venir » et la liste
  complète du panneau ; la page Routines garde sa ligne du dernier résultat.
  Captures : `node scripts/capture/bot-panel-head.mjs` (galerie
  `src/gallery/bot-panel-head.html`).
- **Ouverture (#6319, D-20261204-019)** : le panneau glisse de la droite avec un léger
  ressort, comme une feuille iOS (96 px à côté du chat, toute la largeur quand il couvre
  le chat sur un téléphone ; il dépasse sa place de 4 px puis s'y pose, en `enter`, 320 ms). Puis la
  mascotte et le nom, les onglets et chaque carte montent de 10 px l'un après l'autre,
  20 ms d'écart, tout en place vers 350 ms. Un changement de bot panneau ouvert (#5228)
  et un changement d'onglet ne rejouent rien ; « Réduire les animations » (système ou
  app) n'en joue aucune. Un seul mouvement pour le panneau et la page :
  `src/lib/open-motion.ts` et les règles `open-motion` de `src/styles.css`.
- **Alignement de l'en-tête (D-20261203-018)** : tout l'en-tête du panneau du bot
  (mascotte, nom et titre, ligne de confidentialité, sélecteur Activité /
  Bibliothèque) est centré par défaut. Réglages > Apparence > Barre latérale >
  « En-tête du panneau du bot » offre Centré ou À gauche ; À gauche garde
  l'en-tête aligné à gauche de #5985. Un choix de la personne, pour tous ses
  bots, qui la suit d'un appareil à l'autre (`src/lib/bot-panel-head-align.ts`,
  `sagax.botPanelHeadAlign.v1`) ; l'app native lit la même clé.
- **Travaux interrompus (#9821, #11355, D-20270101-054)** suit Tâches par défaut. Une seule fiche dépliée
  montre les étapes réussies, celle qui s’est arrêtée et le motif. Ouvrir mène à
  la conversation. Recommencer repart du début. Reprendre poursuit à l’étape
  arrêtée. Sans travail interrompu, la section ne prend aucune place.
- **Sections et boutons à soi (M-20261203-037, #6268)** : la personne cache et
  déplace les sections de l'onglet Activité (À venir, Suggestions, Ordinateur,
  Clavardage vocal, Tâches, Travaux interrompus, Tâche, Sessions à distance, Permissions, provenance du
  paquet) et les boutons ronds du haut (engrenage, partager, fermer). La barre de
  message n'a plus de bouton Arrêter (D-20261204-015) : la ligne d'activité au-dessus
  le porte. Une seule préférence, la disposition de toute
  l'app (`sagax.uiLayout.v1`, zones `botPanelSections` et `botPanelButtons`), qui suit
  la personne d'un appareil à l'autre. Deux entrées :
  clic droit > Personnaliser, où chaque section prend un cadre pointillé avec, en
  haut à droite, la poignée, Monter, Descendre et l'œil (la section ne prend ni clic
  ni focus pendant ce temps), puis Enregistrer ; et Réglages > Apparence > Plus
  d'apparence, « Disposition du panneau du bot » (onglets, sections, boutons) et
  « Boutons de la barre de message », la même liste dans le même ordre, avec
  Réinitialiser. L’œil de Suggestions et de Permissions applique leur préférence
  de visibilité dès le clic, dans Personnaliser comme dans « Disposition du panneau du bot ».
  Fermer caché, Échap et le bouton du panneau en haut de la conversation le
  ferment ; sa rangée le dit. Par défaut : l'ordre d'avant, tout affiché.
  Captures : galerie `src/gallery/bot-panel-customize.html`.
  Sur iPad et iPhone, un appui prolongé ouvre les mêmes réglages dans le panneau
  ou dans la barre de message. Apparence donne aussi accès aux deux listes.
  L'iPhone applique la disposition aux rangées de son panneau et aux sections
  de sa page Activité. Partager et Retour suivent les boutons Partager et Fermer
  du layout. Le bouton Modifier continue d'ouvrir le profil du bot.
- **Bibliothèque** : groupes datés (Épinglés, Cette semaine, Plus ancien), chaque groupe
  une carte de rangées fines (icône de type, nom du fichier ou de la page). Vide : une
  icône de dossier et une phrase qui dit ce qui apparaîtra ici.
- **Ordinateur** : voir 2.6.

**iPhone (#4101, mesuré sur les photos du propriétaire, téléphone de 430 pt).** Règle
de toutes les pages du téléphone : le contrôle de sortie (retour ou fermer, rond) est
toujours en haut à gauche ; les actions (partager, « … », aide) sont en haut à droite.
Jamais d'engrenage ni de fermeture à droite.

- Panneau du bot : retour rond à gauche ; partager puis « … » à droite (le menu du
  bot). Pas d'engrenage : la page de profil qu'il ouvrait est la pilule Modifier.
  Mascotte centrée, nom en gras sur une ligne, pilule Modifier sous le nom. Puis des
  cartes groupées, toutes au même bord gauche et droit. Carte 1 : Bibliothèque,
  Ordinateur (son état en gris), Activité. Titre gris « Configurer le bot », puis
  carte 2 : les canaux qu'on a (Slack, adresse courriel), Clavardage vocal, Routines
  (« N actives »). Carte 3 : Notifications avec interrupteur, note grise sous la carte.
  Chaque rangée pousse sa page ; pas d'onglets Activité / Bibliothèque. Rien n'est
  perdu : suggestions, tâches et travail de code dans Activité, les routines à venir
  dans Routines.
- Mesures (pt) : marge de page 17 pour les cartes, les puces et les boutons du haut ;
  centre des boutons du haut à 31 sous la zone sûre, 13 entre partager et « … ». Mascotte
  104, 14 sous la barre ; nom 20 semi-gras ; pilule Modifier 40 de haut, 11 de
  côté, 15 medium ; 26 entre la pilule et la première carte et entre deux groupes.
  Rangée 52, icône contour centrée à 33 du bord de la carte, libellé et filet à 57,
  chevron qui finit à 24 du bord ; libellé et valeur 16, valeur grise. Titre de groupe
  et note 13 gris, à 20 du bord de la carte, 8,7 entre le titre et sa carte, note à 10
  sous la carte. Rangée à interrupteur 61, interrupteur 66 x 30 à 20 du bord. Rayon de
  carte 16, filet de contour pâle de 0,75 autour de chaque carte du panneau et de ses
  pages. Icône de Bibliothèque : un dossier qui tient des livres (dessinée, 21, trait
  1,2), pas la rangée de livres seule.
- Barre d'une page poussée (Bibliothèque, Routines, Activité, Clavardage vocal,
  adresse courriel) : la nôtre, pas celle du système. Retour rond de 44 sur la marge
  de 17, centré à 31 sous la zone sûre ; titre centré 16 medium sur une ligne ;
  claire sur la page, matière floue dès que la liste passe dessous ; le glissement
  vers la droite ramène en arrière.
- Bibliothèque : retour rond, titre centré ; puces Tous, Médias, Liens (35 de haut,
  texte 12 medium à 14 du bord, 8 entre elles, la choisie blanche, centrées à 61,5
  sous le centre de la barre), seulement celles qui ont du contenu ; titre de
  groupe daté gris (« Plus ancien ») ; rangées de 69 : vignette arrondie de 26 à 19 du
  bord, nom sur une ligne coupé par « … » à 55, deuxième ligne grise 14 (genre et date,
  ou l'hôte seul pour un lien). Tous liste tout : les liens du bot parmi les fichiers,
  artefacts et pages, dans les mêmes groupes datés, du plus récent au plus ancien ;
  Médias garde images et vidéos ; Liens garde sa liste paginée. Aucun compteur sur
  les puces. « Afficher plus » centré, gris, sous la carte (puis, sur Tous, la page de
  liens suivante). Les actions d'une rangée sont dans son appui long.
- Ordinateur : page noire ; retour rond, petite mascotte et nom sur une ligne coupé,
  aide ronde à droite ; roue et phrase d'état centrées au démarrage. Les boutons du
  haut et ceux du bas (presse-papiers, clavier) sur la marge de 17, comptée une seule
  fois (la barre n'ajoute pas son propre bord), centrés à 31 sous la zone sûre (la zone
  sûre comptée une seule fois) ; en portrait, aucune bande de matière derrière les
  barres, seulement en paysage où elles flottent sur l'image. Écrans d'organisation
  (environnement serveur, VM locale, navigateur) : le choix d'écran, l'étiquette et
  l'image commencent sous le retour, jamais dessous, sur la même marge de 17.
- Routines : retour rond, titre centré, la barre floute la liste. Une carte ; chaque
  rangée : nom sur une ligne coupé, horaire en mots et état en gris 14 sur deux lignes
  au plus, interrupteur à droite ; filets pleine largeur. Puis Ajouter une routine,
  Trier par préfixe, Journaux d'exécution.

### 2.3b Panneau d'une personne

**Bureau et iPad / iPhone (#2117, 2026-11-05).** Panneau (ou feuille) d'un
membre de l'organisation : avatar, nom, étiquette, Message. Trois onglets texte
(Profil, Bibliothèque, Succès). Pas de section Connexions, pas de lien
« Gérer dans Perspicax ». Titre et points vivent dans Succès, jamais sous le
nom. **Profil** : À propos (courriel, login, équipes) puis En commun seulement
quand il y a au moins un groupe partagé ou un de leurs bots visibles ; chaque
partie absente reste absente. **Bibliothèque** : les fichiers des salles que
les deux personnes partagent (`GET /api/people/:id/library`), même allure que
la Bibliothèque d'un bot. **Succès** : carte publique (niveau, titre, barre,
déblocages récents, grille) ; si la personne ne partage rien, une note privée.

### 2.3c Photo d'un groupe

**Bureau et web (M-20261207-033, #6664).** L'avatar en tête du panneau du groupe
(144 px, à la place de la mascotte du bot) est la photo du groupe quand il en a
une, ronde ; sinon les visages de ses bots, ou le glyphe des personnes de la barre
latérale s'il n'a aucun bot. Qui peut renommer le groupe clique dessus : sans
photo, le choix du fichier s'ouvre ; avec une photo, un petit menu (Changer la
photo, Retirer la photo). Glisser-déposer ou coller une image marche comme sur
l'avatar d'un bot. Une pastille caméra paraît au survol et au focus clavier
seulement. Les autres voient la photo, rien à cliquer. La même photo remplace
les visages dans la rangée de la barre latérale, la pilule d'en-tête et la palette.

### 2.4 Pages d'édition du bot

- Décision de JC du 2026-11-04 : aucun réglage de profil Perspicax par bot,
  sur bureau, iPhone ou iPad, ni dans le bulk edit. Le compte détient les rôles;
  le MCP principal choisit celui requis par la tâche avec `identity_switch` live.
  Les recettes Flow sont partagées, sans liaison de compte ni allowlist de profils.
- Création rapide (référence iPhone) : une feuille avec × rond, titre centré, l'aperçu
  de la mascotte en très grand, un champ nom centré, la grille des formes, la rangée
  des couleurs (la choisie entourée d'un anneau), et un seul gros bouton Créer en bas,
  grisé tant que le nom est vide.
- Chez Sagax, l'assistant de création (six étapes) et la page profil du bot gardent leur
  contenu ; leur forme suit ce patron : identité en haut (avatar à côté du nom), une
  section par sujet.
- Page profil du bot (#3397) : chaque changement s'applique sur place, tout de suite,
  comme dans les Réglages. Aucune barre Annuler / Enregistrer, aucun brouillon, aucune
  question quand on quitte une sous-page (Échap revient à sa rangée). Les éditeurs de
  texte long qui ont leur propre Enregistrer le gardent (un fichier de règles, la
  condition « Ne pas finir avant »). La sous-page Versions liste chaque changement et le
  restaure : c'est le chemin du retour après un changement fait par erreur.
- Nom et étiquette se modifient là où ils s'affichent (édition en place), pas dans un
  formulaire à part.

### 2.4 bis Page de profil du bot

Code : `src/components/bot-profile/` (bureau et web, une seule page). Audit côte à côte
avec l'app de référence : #3388 ; ce patron : #3398.

- La page remplit le panneau principal à la place du chat, à côté de la barre latérale
  inchangée. Une colonne centrée de 920 px, gouttières de 32 px (16 px sur un téléphone),
  mesurées sur la page du bot de la référence (#4420).
- Ouverture (#6319, D-20261204-019) : la page apparaît en fondu avec un très léger zoom
  (98 % à 100 %, 320 ms), puis l'en-tête (mascotte et nom), les onglets et chaque carte
  montent en cascade, comme le panneau du bot (2.3). Changer d'onglet ne rejoue rien ;
  « Réduire les animations » n'en joue aucune. La mascotte se mesure à sa place de repos
  pendant l'ouverture (`drawn-inset.ts`).
- En-tête (#4420, mesuré sur la référence) : une bannière de 124 px dans la couleur de la
  mascotte, la mascotte à gauche, son milieu sur le bord bas de la bannière, le nom à
  26 px (interligne 32, medium, -0,015 em) suivi du titre du bot sur la MÊME ligne
  (« Nom · Titre », le titre en gris secondaire, tronqué en premier, jamais une
  deuxième ligne au bureau), puis qui le voit et son propriétaire. Aucune description
  dans l'en-tête (JC 2026-11-17) : on la change en la demandant au bot
  (update_agent_settings). La mascotte (160 px dans une plaque de 168 px, son milieu sur le bord de la
  bannière ; JC 2026-11-19 : l'image du bot, plus la hauteur d'une ligne de texte ; la
  référence mesurait 64 px) est nue, sans anneau, sur cette page seulement. La mascotte, le nom, ces lignes, le
  texte des onglets et les étiquettes grises des cartes partagent un même bord gauche,
  12 px dans la colonne. Pour la mascotte, c'est le bord de son dessin qui s'aligne sur la
  première lettre du nom, pas celui de son cadre : chaque personnage laisse de l'air à
  gauche dans son carré (une forme ronde environ 26 px, la chouette environ 28 px au
  repos), mesuré sur ce qui est dessiné au premier rendu (M-20261119-081,
  `src/components/floating-bots/drawn-inset.ts`). Partager (bouton rond à icône, même disque que Fermer ; infobulle et nom accessible « Partager ») puis le bouton rond Fermer ensemble en
  haut à droite (Partager reste la seule porte du partage des personnes et des
  groupes). Aucune barre en haut de la page (owner 2026-11-25, #5371, remplace le
  2026-11-08) : les deux boutons ronds flottent seuls en haut à droite, sans fond, sans
  filet, sans mascotte ni nom, en haut de la page comme pendant le défilement ; leur
  rangée a la hauteur partagée du cadre (`--app-topbar-height`), donc ils sont à la même
  distance du bord du haut que les autres boutons ronds de la rangée du haut (#5379).
  Une fois l'en-tête défilé, le nom du bot n'est plus affiché sur la page.
- Onglets en pilules : Général, Objectifs, Connaissances, Analytique (Simple
  masque Analytique). Apparence n'est plus un onglet (owner 2026-11-19, remplace #4420) :
  c'est le sélecteur de mascotte (8.3, #5369), un petit panneau ancré sous la mascotte,
  que la rangée Apparence de Réglages (M-20261119-081) et la mascotte de l'en-tête
  ouvrent (infobulle et aria-label « Apparence », curseur main) ; ce n'est plus une
  modale [M-20261125-063]. Rien d'autre ne l'ouvre : la roue dentée du panneau du
  bot ouvre la page sur Général, sans modale par-dessus (M-20261119-082). Personnalité
  n'a plus de rangée (Connaissances > Dossier du bot > SOUL.md ouvre sa page),
  Partagé avec non plus (la bulle Partager de la barre tient les personnes, les niveaux
  et Qui peut le voir), et l'Accès n'a plus de rangée de moteur (Réglages > Modèle).
  La loupe à droite cherche dans tous les réglages.
- Chaque bouton ou rangée de la page qui ouvre une autre surface l'ouvre dans une
  fenêtre modale par-dessus la page, comme la référence, jamais comme une page à sa
  place (#4470, qui corrige #4420). Une seule coquille, `BotPageModal`
  (`src/components/bot-profile/BotPageModal.tsx`), mesurée sur la coquille des
  dialogues de la page du bot de la référence : 560 px de large (la largeur moins
  16 px de chaque côté sur un téléphone), 700 px de haut (moins 48 px en haut et en
  bas dans une fenêtre basse), coins de 20 px, un filet d'un demi-pixel, le voile à
  50 % de noir ; le titre centré à 22 px (interligne 28, medium, -0,012 em), à 40 px
  du haut et des côtés, sa ligne grise dessous à 14 px ; le bouton rond Fermer à 10 px
  du coin haut droit ; un corps à 24 px des côtés qui défile ; les pilules en bas à
  droite. La couche, le bouton Fermer et le clavier sont ceux de l'app (`DialogLayer`,
  `DialogCloseButton`, `useModalDialog`). Une fenêtre ouverte depuis une fenêtre
  s'empile par-dessus avec son propre voile ; Échap ferme celle du dessus et le focus
  revient au bouton qui l'a ouverte ; une liste ouverte dedans garde son Échap.
  - Dans les modales : chaque rangée (Modèle, Apparence, Avant d'agir, Règles, Quand il agit seul, Voix, Réglages avancés,
    Versions), Routines (par un lien), le Gérer ou Connecter de chaque canal, Ajouter > Connexion du coffre (son
    formulaire), et, depuis le « … » du Dossier du bot, Compétences (la carte des compétences) et Ouvrir la page
    Mémoire (à la taille de la fenêtre des Réglages ; son propre X la ferme).
  - Ce qui était une fenêtre reste une fenêtre, ouverte par-dessus la page qui reste
    là : Connecter des apps (Ajouter > Applications ou Serveurs MCP, Connecter d'une
    rangée d'Accès, Messages sur ce Mac) ouvre la fenêtre que la barre latérale
    ouvre ; « Tous les bots » d'Analytique ouvre la fenêtre des Réglages à
    Utilisation. Un lien vers Partagé avec ouvre la bulle Partager de la barre.
  - Restent sur place : les interrupteurs de Réglages, les
    objectifs (une rangée s'ouvre sur place, #4098) et Afficher N de plus.
  - Un lien vers une section d'une sous-page ouvre la page avec la modale de cette
    sous-page. La recherche montre l'onglet et marque la rangée de la sous-page qui
    tient le résultat pendant qu'on tape ; Entrée ouvre sa modale, ses rangées
    marquées.
  - Téléphone : l'app iOS pousse aujourd'hui la plupart des rangées comme des pages de
    sa pile de navigation (`ios/App/Profile/BotPanelPhone.swift`), et ouvre Me joindre
    et l'Accès en feuilles (`BotProfilePage.swift`) ; passer ses rangées en feuilles
    suit dans son propre lot.
- Général est fait de cartes de section avec leurs contrôles sur place, comme la
  référence : une étiquette grise de 13 px au-dessus d'une carte pleine sans bordure,
  24 px entre les groupes.
  - Réglages : d'abord les interrupteurs, sur place (« Les collaborateurs peuvent créer
    des routines », « M'avertir quand ce bot termine ou a besoin de moi ») ; puis les
    rangées Modèle, Apparence (ce que le bot porte à droite, la modale de la mascotte),
    Avant d'agir.
  - Canaux : une rangée par canal (logo ou icône, nom, une ligne grise d'état, Connecter
    ou Gérer à droite) ; Gérer ouvre les réglages du canal dans une modale (#4470). Un canal que le
    serveur n'offre pas n'est pas dessiné, et une carte sans canal n'est pas dessinée.
    Slack et Microsoft Teams comme canal entre une équipe et le bot sont retirés pour
    le moment (décision de JC du 2026-11-10, `shared/team-chat-channels.ts`) ;
    l'intégration complète suit après le gel (#3411).
  - Accès (« Access », #4075 : ni « Comptes du bot », ce ne sont pas des comptes du
    bot, ni « Ce qu'il peut utiliser ») : un seul nom pour la carte, la rangée du
    moteur avec Gérer, les applications, serveurs et connexions du coffre, et Ajouter
    à droite de l'étiquette. Une longue liste montre ses trois premières rangées (le
    moteur d'abord), puis une ligne grise centrée « Afficher N de plus » qui déplie le
    reste sur place et devient « Afficher moins » ; trois rangées ou moins : aucune
    ligne. Même ligne que Routines et Tâche (`SHOW_MORE_ROW`, `src/lib/grouped-card.ts`),
    dessinée par le pli partagé `ShowMoreFold` (`src/components/ShowMoreFold.tsx`).
    Chaque app, serveur ou connexion du coffre une seule fois, son contrôle dans sa
    rangée ; une personne que le serveur refuserait voit l'état sans interrupteur.
    Sans compte, une rangée vide porte Ajouter. Le menu Ajouter : Applications,
    Serveurs MCP et « Connexion du coffre » (formulaire dans une modale, #4470 ; rangée
    avec Retirer ; plus dans Partagé avec, décision de JC du 2026-11-10, #3399).
  - Plus : Partagé avec, Règles, Quand il agit seul, Voix, Réglages avancés, Versions.
- Connaissances (M-20261119-081, avant lui #3400) : À réviser, puis le Dossier du bot sur
  place (Utiliser la mémoire, le chemin, SOUL.md, MEMORY.md, RULES.md, docs/, inbox/,
  memory/, rules/, skills/, Nouveau, Téléverser et « … »). Plus de sections Compétences,
  Écrire une commande ni Son travail ; aucune fonction perdue, chacune dans un menu « … »
  du dossier ou de son entrée, sans nouvelle section :
  - À réviser : une rangée par apprentissage qui attend (son nom, une ligne grise de ce
    qu'il change), Activer (ou Mettre à jour) et Refuser à droite, et l'icône Ouvrir
    dans le chat. La décision se prend ici ou sur la carte du chat : c'est la même
    carte, répondre à un endroit règle l'autre, et une décision prise ici laisse une
    ligne discrète dans le chat (rien d'invisible). Le chat rappelle de lui-même ce qui
    attend : une ligne discrète pour tout, au plus une fois par jour (décision de JC du
    2026-11-10). Rien n'attend : une rangée « Tu es à jour » et une ligne grise.
  - « … » du dossier : Compétences (la carte des compétences dans une modale : chaque
    compétence, les partagées aussi, son interrupteur et son menu, « + Ajouter » depuis
    la bibliothèque, un fichier, un lien ; les compétences de l'organisation ; Écrire une
    commande ; « Afficher N de plus »), Apprendre à l'usage (case cochée), Écrire une
    commande (la même modale, son champ prêt), Ouvrir la page Mémoire, puis Entretien et
    changements de la mémoire.
  - skills/<nom>/ : l'état de la compétence sous son nom (« À réviser » en orange,
    « Désactivée », ce qu'elle fait, avec qui elle est partagée) et ses actions en tête
    de son « … » (Ouvrir, Relire les changements, Modifier, Activer ou désactiver,
    Partager avec mes bots, Arrêter le partage, Retirer), la même liste que les rangées
    de la carte des compétences. skills/ dit sous son nom combien attendent une révision
    et porte Compétences dans son « … ».
  - Routines n'a plus de rangée ; un lien vers les routines ouvre toujours sa modale
    sur Connaissances.
- Analytique (#3401) : d'abord le bloc de la référence, puis nos groupes.
  - La plage de dates à gauche et 7, 30 ou 90 jours à droite (7 par défaut) ; ce choix
    mène tout le bloc et nos groupes. Les cartes Messages et Heures économisées
    (chiffre à 28 px, « Estimation en cours… » tant que la base manque), puis
    Principaux utilisateurs avec son tri.
  - Puis Utilisation (avec Tous les bots) et Proactivité, puis la ventilation des coûts :
    une étiquette grise « Statistiques d'usage » dont l'intro est une bulle d'aide ;
    sa période, $ ou jetons et le menu Grouper par sont dans la rangée d'en-tête de sa
    carte (sa période reste la sienne) ; total à 28 px, les autres chiffres à 20 px.
  - L'argent suit la langue et la devise (« 9,59 $ » en français).
- Une rangée n'ouvre une sous-page que pour un réglage trop long pour une carte
  (Modèle, Avant d'agir, Règles, Quand il agit seul, Voix, Réglages avancés, Versions ;
  Apparence ouvre la modale de la mascotte). Elle garde à droite sa valeur courte et un
  chevron.
- Une sous-page : le lien de retour nommé d'après l'onglet où il revient (« ‹ Général »),
  en haut à gauche de la barre, qui reçoit le focus à l'ouverture ; le titre dans le style des titres de page des
  Réglages (20 px, semi-gras) ; une ligne d'intro ; puis ses cartes. Échap revient à la
  rangée qui l'a ouverte.
- Chaque changement s'applique sur place (voir 2.4) ; Versions restaure.
- Menus Ajouter : chaque élément porte un titre et une ligne grise qui dit ce qu'il
  fera. Échap avec un menu ou une fenêtre ouverte ferme ce menu seulement (il prend la
  touche en premier) ; Échap sans rien d'ouvert quitte la sous-page, puis la page.
- Un lien ou une recherche vers un canal ou un compte ouvre Général et défile jusqu'à
  sa carte.

#### 2.4 ter Onglet Objectifs (Outcomes, #4098)

Mesuré le 2026-11-12 sur l'app de référence installée (valeurs de mise en page
seulement, lues dans une copie hors du dépôt ; ni code ni dessin repris). L'onglet
Objectifs de la référence n'est pas encore dans sa version installée : on mesure
sa barre d'onglets et ses rangées de liste, qui le porteront.

- Barre d'onglets de la page du bot (taille « sm ») : une rangée flex, 2 px entre
  les onglets, 26 px de haut ; chaque onglet 4 px en haut et en bas, 8 px à gauche
  et à droite, texte 13 px sur une ligne de 18 px, pilule entièrement arrondie ;
  l'onglet choisi en encre principale sur un fond secondaire discret, les autres
  en encre secondaire. Le conteneur : 4 px de retrait horizontal, 16 px au-dessus,
  10 px dessous, puis 16 px avant le panneau (26 px de la barre au contenu).
- Section : une étiquette grise de 13 px sur 18 px (encre secondaire) dans un
  en-tête de 24 px au moins, 12 px de retrait à gauche, son action à droite ;
  10 px entre l'en-tête et la carte ; 22 px entre deux sections.
- Carte de liste : rayon 12 px, 4 px de retrait intérieur, fond surélevé.
- Rangée : 6 px en haut et en bas, 8 px à gauche et à droite, 8 px entre ses
  éléments, rayon 8 px, fond secondaire au survol ; titre 13 px sur 18 px en
  encre principale ; ligne grise 12 px sur 16 px en encre tertiaire ; chevron
  tertiaire à droite (vers le bas une fois ouverte).

Chez nous (`BotProfilePage.tsx-parts/Outcomes.tsx`, `BotProfileTabs.tsx`) :

- Onglets : Général, Objectifs, Apparence, Connaissances, Analytique. Pas
  d'onglet Mises à jour : ce qu'un bot rapporte se dit une fois, dans sa
  conversation. La barre prend les mesures ci-dessus (13 px, 26 px de haut, 2 px
  entre les onglets) ; Objectifs porte le point d'attention (le même point orange
  que la navigation de la mémoire) tant qu'un objectif attend la personne.
- Une étiquette grise « Objectifs » sur une carte de rangées. Chaque routine est
  un objectif à elle seule, nommée par son objectif quand elle en a un
  (`shared/outcomes.ts`, ses cas dans `shared/outcomes.vectors.json`). Rangée : le
  nom, une pastille à droite du nom (drapeau et « T'attend » dans la couleur
  d'avertissement de l'habillage, crochet et « En bonne voie » dans sa couleur de
  succès), une ligne grise (son horaire ; « En pause », « Horaire terminé » ou
  « Atteint le ... » sans pastille), un chevron. Ceux qui attendent la personne
  d'abord, puis l'ordre de création ; cinq rangées, puis le pli partagé
  « Afficher N de plus » (`ShowMoreFold`), qui ne cache jamais un objectif qui
  attend.
- Une rangée s'ouvre sur place : s'il attend la personne, la carte compacte du
  chat (`AskCard`) avec la phrase, « T'attend » dessous et « Répondre dans le
  chat » à droite, qui ouvre l'exécution dans le chat (rien ne se répond ici) ;
  puis trois rangées `PanelRow` : Résultats (la note de progrès de l'objectif,
  sinon le résumé de la dernière exécution qui avait quelque chose à dire),
  Routines (nom, horaire, Activé ; ouvre la page de la routine), Exécutions
  récentes (crochet ou tiret, nom, Fait ou « Rien à signaler », date ; cinq puis
  le pli ; une ligne ouvre l'exécution dans le chat).
- Aucune routine : la ligne discrète des routines et son « Demande-le dans le
  chat » (`RoutinesAskHint`), la même que la carte Routines.
- « Nouvel objectif » à droite de l'étiquette (la pilule d'action partagée, un
  plus et le libellé, comme l'action des autres sections) : un champ sous
  l'étiquette, en haut de la carte ; Entrée envoie les mots de la personne comme
  son propre message dans la conversation du bot, marqué comme demande
  d'objectif (`dataContext.outcome`), et la page passe au chat, où la carte de
  proposition de routine arrive comme toute autre ; Échap range le champ. Le
  regroupement (« Déplacer vers un objectif ») vient avec les enregistrements
  d'objectifs du serveur.

### 2.5 Réglages

**Bureau.** Une colonne de sections à gauche (icône monochrome et libellé, la choisie en
rangée remplie arrondie), le contenu à droite. Les six pages de la référence, dans son
ordre (M-20261211-002, D-20261211-004) : Général (Apparence, Saisie, Mises à jour, puis
Notifications et Système de Sagax), Compte (Profil, Comptes connectés : l'ancienne page
Fournisseurs), Utilisation, Bot (Personnalisation : le fuseau ; Voix ; Ordinateur des bots),
Permissions (Approbations, Exceptions : Demander d'abord, Ne jamais demander, Toujours
refuser ; Cet ordinateur ; Confidentialité ; Connexion et achats ; Appareils), Coffre.
Chaque ancienne page s'ouvre à sa nouvelle place (`PAGE_MOVES`, `src/lib/settings-sections.ts`).
En bas de la colonne, « Inviter des coéquipiers » sur un serveur d'organisation, pour ses
admins (le formulaire de nouvelle personne de la console), caché sur un serveur solo
(D-20261211-005). Grand titre de page en haut ; quand la page défile, un petit titre centré
reste en haut avec un filet dessous. Cartes à grand coin, un filet entre les rangées, rangées
de 14 px d'environ 60 px, pilules et interrupteur aux mesures de la référence : règles
limitées à la fenêtre (`[data-settings-window]`, `src/styles.css`).

- Page : titre en haut, puis des groupes. Un groupe = un petit libellé gris au-dessus
  d'une carte de rangées. Une seule profondeur de carte (pas de boîte dans une boîte).
- Rangée : libellé à gauche (et une ligne d'aide grise dessous si nécessaire), contrôle à
  droite : interrupteur, valeur dans une pilule déroulante (« Suivre le système » avec
  un chevron bas), ou bouton pilule gris. Une action destructive est une pilule rouge
  pleine, seule dans sa rangée, avec sa conséquence écrite dessous.
- Compte : avatar, nom, courriel avec un petit bouton copier, équipe sur une ligne grise ;
  Ajouter un compte et Se déconnecter en pilules grises à droite.
- Un réglage trop long pour une carte ouvre une sous-page (retour, fil d'Ariane,
  Échap revient à la section). Voir la section 8.5 « Settings layout ».
- Recherche des réglages en tête de la colonne (Sagax).
- Forme de l'écran (décision de JC, 2026-11-01) : comme la référence, les Réglages du
  bureau restent une grande fenêtre centrée sur l'app voilée, avec la colonne de
  sections à gauche. C'est une exception permise au principe 5, pas une vue à
  convertir. Ce qui s'ouvre depuis les Réglages (coller une clé, recadrer un avatar,
  choisir une région) se fait dans la fenêtre même : en place dans la rangée, ou en
  sous-page avec retour, jamais une deuxième fenêtre par-dessus.

**iPhone (#4510, Réglages : taille corrigée, remplace les mesures de rangée et de texte de #4103 ci-dessous).**
Le propriétaire trouvait les menus des Réglages « genre 10 % trop gros ». Mesuré : la
refonte #4103 avait repris tels quels les chiffres du panneau du bot (photos d'un
téléphone de 430 pt, #4101) ; les références du harnais de parité (402 x 874 pt,
`measure-settings.md`, écrans 12, 14, 15, 16, 21) en donnent d'autres, plus petits :
la géométrie de Sagax était 14 % plus grande et le texte 18 % plus grand (le 10 % de
l'oeil du propriétaire est la moyenne perçue). Les Réglages et leurs pages lisent
maintenant les chiffres du 402 pt (`PhoneSheetMetrics`, un seul endroit : rangée,
titre de groupe, note, titre de page, interrupteur ; le panneau du bot garde les siens).
Avant, après (points ; mesures de Sagax sur iPhone 17 Pro, 402 pt, relevées dans les
captures du harnais ; entre parenthèses la référence du 402 pt) :

- Texte de rangée et valeur : 16 devient 13,5 (13,5) ; sous-titre, titre de groupe et
  note : 13 devient 11 (11) ; titre de page : 16 moyen devient 13,5 moyen (13,5 moyen).
- Rangée d'une ligne : 52,5 devient 44,8 (44,5) ; la personne : 89,2 devient 66,0
  (65,5) ; titre et une note : 72 devient 64 (61) ; deux notes : 15,5 de marge devient
  14,5 (74 à 75 de haut).
- Marges : cartes 17 devient 15 (15,2) ; texte 20 devient 17,5 (17,5) ; chevron 24
  devient 21 (21,2) ; entre deux cartes 31,3 devient 27,3 (27) ; titre de groupe :
  55,4 devient 48,6 (48,6) ; première carte à 102 devient 90 du haut de la feuille (90,2).
- Pastille ronde de la personne : 42 devient 38,5 (38,5) ; à côté du nom 12 devient 10 ;
  glyphe de tête de rangée 19 devient 17 (17) ; interrupteur 66 x 30 devient 60,3 x
  26,3 (60,3 x 26,3).
- Connecter des apps : nom 16 devient 13,5, ligne 14 devient 11, titre de section 16
  devient 11 gris, tuile 42 devient 38,5, rangée 68 devient 69 de pas (69), pastille
  Ajouter 35 de haut devient 32,7 (32,7) et mots 13 devient 11 moyen ; recherche : mots
  17 devient 13,5.
- Zones tactiles : une rangée reste de 44,5 (au moins 44) ; la pastille d'une rangée est
  dessinée à 32,7 mais se touche sur 44 ; la recherche et la roue restent à 44 ; le
  texte suit le Dynamic Type à partir de la base corrigée.
- Pas corrigé faute de mesure de référence : la demi-feuille d'un plugin (nom 20, texte
  16, pastille 48 : voir #4103) et les pages ouvertes depuis les Réglages qui ont leurs
  propres champs.

**iPhone (#4103, mesuré sur les photos du propriétaire, téléphone de 430 pt).** Les
feuilles reprennent la carte, la rangée, le titre de groupe, la note et l'interrupteur
du panneau du bot (#4101) : une seule carte groupée, un seul style de rangée, un seul
contrôle rond pour tout le téléphone. Mesures dans `PhoneSheetMetrics` (CompanionCore).

- Feuille des réglages : grands coins arrondis en haut sur la page voilée ; × rond de 44
  à 17 du bord gauche et du haut de la feuille, rien à droite (la recherche attend
  au-dessus de la première carte, hors de vue : tirer la liste vers le bas la montre).
  Première carte à 102 du haut de la feuille ; cartes à 17 des bords, 31 entre deux
  cartes, 55,4 quand un titre de groupe est entre elles. Carte 1 : la personne
  (rangée de 89, avatar rond de 42 à 20 du bord, initiales grises sur le gris relevé,
  nom 16, courriel gris 13 dessous, chevron), Utilisation (pourcentage gris à 15 avant
  le chevron), Coffre (sous-titre gris 13). Carte 2 : Connecter des apps seule
  (« Rechercher des plugins »). Titre gris « Bot », puis sa carte : Permissions
  (« N règles » ; la référence ajoute « Révision auto activée », absente de Sagax
  depuis un seul niveau d'approbation par bot), Régler le fuseau automatiquement (phrase
  d'aide, interrupteur 66 x 30), Fuseau horaire (valeur grise), Ordinateur du bot, puis
  les autres réglages des bots de Sagax dans la même carte (Me joindre, Mes moteurs,
  Réponses rapides, Voix d'appel, Développeur). Puis notifications, apparence, langue,
  retour haptique ; confidentialité ; aide et liens (flèche oblique) ; déconnexion en
  rouge ; logo, version et droit d'auteur.
- Couleurs mesurées sur les photos (sombre) : page voilée #0B0B0B, feuille #1E1E1E,
  carte #2C2C2E, avatar #3E3D42, interrupteur actif gris clair. Sagax garde les
  couleurs de son habillage (fond, carte, carte relevée, interrupteur), les mêmes que
  le panneau du bot (#4101) : l'écart de teinte se règle dans l'habillage, pour tout
  le téléphone à la fois, jamais page par page.
- Rangées : une ligne 52 ; deux lignes 15,5 au-dessus du titre et sous la deuxième
  ligne, 3 entre elles (70 avec une ligne de 13) ; texte à 20 du bord ; chevron qui
  finit à 24 du bord ; filet de 1 qui part du texte. Absent chez Sagax, donc caché (pas
  grisé) : la rangée de mise à jour (l'app se met à jour par l'App Store) et Gérer tes
  appareils. Pages publiées passe dans la puce Pages de Connecter des apps (la racine
  la garde seulement là où Connecter des apps n'est pas offert).
- Page Compte (poussée dans la feuille) : retour rond à gauche, titre centré 16
  medium. Carte de la personne (sans chevron) ; titre gris « Changer de compte » ; carte
  du compte en cours (son courriel seul, coche) puis « + Ajouter un compte » (glyphe à
  20 du bord, texte à 50) ; carte « Se déconnecter » en encre rouge ; carte « Supprimer
  le compte » avec la corbeille en rouge et la note grise dessous à 10. Rangées de 52.
  Chez Sagax, la photo à soi (serveur d'organisation) et Détails de la connexion
  gardent leur carte.
- Connecter des apps : × rond à 17 du bord, titre 16 à 13 après lui, pilule « N
  connectées » à droite (44 de haut, texte 19, 17 de côté) qui ouvre ce qui est
  connecté. Puces qui défilent de côté (celles de la Bibliothèque : 35 de haut), le haut
  à 38 sous le contrôle, à 24 du bord : Tout (choisie, blanche), les catégories qui ont
  des apps, les types, puis Bots, Pages, Sources (les anciens onglets). Sections : titre
  16 et chevron quand la section a plus. Rangée de 68 : icône de 42 à 24 du bord
  (coins à 30 %), nom 16 à 15 après l'icône, ligne grise 14 sur deux lignes au plus,
  pilule à 24 du bord (35 de haut, 16 de côté, texte 13 medium) : Connecter ou Ajouter
  (gris relevé), Autoriser (bleu plein), Connectée (grise éteinte, rien à presser).
  Recherche flottante en bas : 50 de haut, 31 des bords, 12 au-dessus du bas, texte 17.
- Fiche d'un plugin : demi-feuille sur la liste (la référence flotte à 9 des bords ;
  Sagax garde la demi-feuille du système), coins de 40 ; × rond à
  gauche et « … » rond à droite, à 16 des bords (le « … » seulement s'il contient
  Désinstaller). Icône dans une tuile arrondie de 56 (coins 14) centrée à 39 du haut ;
  nom 20 gras centré à 16 sous la tuile ; description 16 grise, pas de 20, à 18 des
  bords et 18 sous le nom. Une pilule centrée en bas (48 de haut, 135 de large au moins,
  à 33 du bas, texte 15 medium) avec l'état ou l'action. Sous la description, les
  sections de Sagax, chacune un seul conteneur : Comptes seulement quand un compte
  s'applique (pas de « Aucune connexion requise »), Outils sauf si le serveur n'en a
  aucun (pas de « 0 sur 0 »), Contenu, Détails.

### 2.5 bis Notes de version / What's new

**Forme de l'écran (décision de JC, 2026-11-02)** : les notes de version restent une
**grande fenêtre centrée** (DialogLayer + DialogFrame, largeur `xl`, colonne de lecture
comme les Réglages), exception au principe 5. Le lot « bannières » les avait passées en
page de contenu avec une bannière d'annonce ; JC a corrigé : modal.

- Après une mise à jour (une fois par version, jamais à la première installation, jamais
  en build de développement) : la fenêtre « What's new » s'ouvre seule.
- Depuis Réglages > Mises à jour > À propos > Notes de version, le menu du compte et la
  palette : même fenêtre en mode parcours (sélecteur de version, « depuis ma dernière
  version »).
- La boîte « Mise à jour prête » garde son propre dépli « What's new » avec les notes de
  la version téléchargée ; elle n'est pas cette fenêtre.
- Contenu : markdown des fichiers `docs/releases`, liens, titres de version et date,
  liste des versions. Échap et le × ferment. Voir `ReleaseNotesPrompt.tsx`.

### 2.6 Écrans d'ordinateur

Une carte écran dans l'onglet Ordinateur, au ratio de l'écran, avec une légende grise
dessous (« écran de » suivi du nom du bot).

- **Sélecteur de lieu** (dropdown) : Nuage, chaque ordinateur de la personne, les
  hôtes non surveillés inscrits (unattended), puis Navigateur quand il est offert.
  Les hôtes non surveillés vivent seulement ici : on les choisit, on les renomme, et
  on les attache ou détache de ce bot depuis le menu du lieu (plus de rangée séparée
  « Ordinateurs à distance »). Un hôte non encore attaché s'attache depuis ce menu
  (ou en le choisissant). Le libellé montré est le nom d'hôte lisible, jamais l'id
  opaque.
- **Endormi** : carte sombre, glyphe de robot générique monochrome (tête carrée
  arrondie, deux yeux, antenne) en encre atténuée à opacité réduite (environ 40 %),
  sans peau ni couleur du bot, avec de petits z flottants atténués, et la phrase
  d'état au centre. La mascotte du bot reste ailleurs (en-tête, chat, profil).
  Sagax ajoute deux boutons pilule : Réveiller (plein, clair) et Ouvrir (gris).
  Ouvrir ne réveille jamais seul un ordinateur pour en montrer l'état.
- **Réveil** : même carte, même glyphe de robot générique atténué (animation
  discrète monochrome) et « Réveil en cours... ». Aucun bouton pendant ce temps.
  Le démarrage d'un ordinateur nuage dit « démarrage » tant que le pod attend
  (voir `docs/code/computers.md` « Cloud computers »).
- **En marche** : l'image vivante de l'écran remplit la carte. Au survol (focus clavier
  aussi), une pilule « Ouvrir » apparaît au centre, sur un léger voile ; un clic ouvre
  l'écran en grand pour regarder ou reprendre la main. Au toucher, un tap ouvre. *À
  vérifier* contre la référence : position exacte de la pilule et intensité du voile
  (l'état en marche n'est pas dans les captures).
- **Grande fenêtre d'ordinateur** (environnement serveur, VM, session à distance,
  même coquille pour le navigateur du bot) : fenêtre sombre, calme, centrée. Chrome
  seulement en haut : fermer à gauche (feu rouge façon macOS, ou un seul ×), et à
  droite l'icône qui replie la fenêtre vers le panneau. Pas de barre d'outils pleine
  (pas d'état « En marche · Vous avez le contrôle », pas de pilule Rendre le contrôle,
  pas de Play / Pause / Arrêter ni de plein écran dans l'en-tête). L'écran vivant est
  centré, marges égales, coins arrondis. Sous l'écran, **un seul** contrôle segmenté
  centré : « Observation » (icône œil, le bot conduit) | « Prendre le contrôle »
  (vous conduisez) ; le segment actif est mis en évidence. Quand vous avez le
  contrôle, les segments lisent « Observation » | « Vous avez le contrôle », et
  choisir Observation rend la main. Play / Pause / Arrêter et le plein écran restent
  joignables dans un petit menu « … » (jamais dans l'en-tête). Échap et
  Cmd/Ctrl+Maj+Échap ferment toujours la fenêtre selon les règles clavier existantes ;
  fermer ou replier rend le contrôle. Pour le navigateur du bot, la coquille est la
  même sans le contrôle segmenté (sa propre barre dit qui conduit).
- **Panneau d'écran latéral** (Cmd+Maj+B, à côté du chat ; propriétaire, M-20261127-181) :
  une seule rangée du haut pour chaque lieu. À gauche, ce qui est propre au lieu (les
  onglets de pages du navigateur, le nom de la VM ou de l'ordinateur distant) ; à droite,
  toujours dans cet ordre : Prendre le contrôle (le même interrupteur partout ; « Tu as le
  contrôle » quand la personne conduit), sélecteur de lieu (Navigateur, VM, Ordinateur
  distant), Annoter, Détacher, Agrandir, Fermer. Un bouton ne bouge jamais quand on passe
  d'un lieu à l'autre : Prendre le contrôle, le seul qu'un lieu peut ne pas avoir (une VM
  locale), est à gauche du sélecteur, qui ne se déplace donc pas sous le pointeur. Le navigateur ajoute une seule rangée dessous (précédent,
  suivant, recharger, l'adresse, profils, menu). L'écran de la VM ou de l'ordinateur
  distant occupe toute la largeur ou toute la hauteur libre à ses propres proportions,
  collé sous la rangée du haut comme la page du navigateur, sans bande vide au-dessus, et
  suit chaque redimensionnement du panneau et de la fenêtre.
- Réglages de l'ordinateur (Réglages > Ordinateur) : exécution sur cet ordinateur
  (demander, toujours, jamais), routage du trafic par cet ordinateur avec une phrase
  qui dit l'état actuel, liste des appareils (icône, nom, point vert « en ligne
  maintenant » ou « ouvert il y a 4 h »), puis Mettre à jour (pilule grise) et
  Réinitialiser (pilule rouge) avec leur conséquence écrite. iPhone : Réinitialiser en
  texte rouge dans sa carte, la note « un seul ordinateur partagé par tes bots »,
  l'espace disque en valeur.
- iPhone et iPad : pas de navigateur des bots proposé.

### 2.7 Routines

- **Liste** : une rangée par routine, titre, horaire en mots (« jours de semaine à
  8 h 30 », « toutes les 2 heures, de 7 h à 21 h », « quand un webhook arrive »), état
  (« En pause » en gris, actif sans mot), interrupteur à droite. Jamais d'expression
  cron à l'écran ; un horaire qu'on ne sait pas dire s'appelle « Horaire personnalisé ».
  Une horloge rouge ou verte marque l'état sur iPhone.
- **Éditeur** : titre « Modifier la routine », le nom en haut avec une phrase résumé
  (horaire, où vont les résultats, au nom de qui). Trois sections : Quoi (instructions,
  pièces jointes), Quand (répétition, heures, jours, fuseau par sa ville, phrase vivante,
  trois prochaines exécutions), Où (bot, au nom de, où ça roule, publier le rapport).
  Puis « Plus d'options » replié et mémorisé. Enregistrer et Annuler collés au bas.
  Voir `docs/code/routines.md` « Edit routine, Grok-simple » et « A routine's schedule in words ».
- **Exécution** : un passage s'ouvre comme un échange (même forme qu'une conversation
  personne à bot) dans la colonne du fil, pas dans une fenêtre. En tête : état en une
  phrase (« Terminé · en 12 min »), Arrêter et Ouvrir la conversation à droite ; puis ce
  qui attend la personne ; puis les étapes groupées ; les faits repliés sous Détails.
  Historique : liste datée avec un mot d'état vert (« Réussi ») ou rouge. Le rapport
  arrive dans la conversation unique du bot.
- **Résultat dans le chat (#3581, refait par #4234)** : JC le 2026-11-13 sur la grande carte
  arrondie (« c'est laid ») : plus de surface ni de carte, la rangée suit la façon dont la
  référence dessine une routine dans son chat, un événement système. Valeurs mesurées dans
  le bundle installé de la référence (lecture seule, valeurs seulement, app jamais lancée) :
  - Rangée : flex, alignée au début, `min-height` 24 px, toute la largeur, `gap` 2 px ;
    texte 12 px sur une ligne de 16 px, poids normal, encre secondaire ; un texte trop long
    se coupe avec des points de suspension.
  - Puce de la routine : `inline-flex`, hauteur 24 px, coins en pilule (9999 px), 4 px avant
    le glyphe et 6 px après le nom, 4 px en haut et en bas, `gap` 2 px, fond transparent ;
    au survol le fond secondaire et l'encre principale, en 120 ms. Le glyphe de routine est
    une horloge de 12 px (taille `sm` de la référence). La puce ouvre la routine : chez nous
    elle ouvre la fenêtre de l'exécution (ses Détails, infobulle « Détails »).
  - Un formulaire (widget) sous la rangée : largeur max `min(88 %, 520 px, 100 % - 82 px)`,
    coins de 24 px, aligné au début ; une carte de question : `min(80 %, 560 px, 100 % - 82 px)`,
    coins de 24 px. Espacements de la référence : 4, 8 et 12 px.
  Chez nous (`RoutineRunCard`, une seule forme pour chaque rangée de routine du chat) : la
  ligne porte la puce, la même que celle de la rangée de problème (#4275) : le glyphe (le
  triangle d'avertissement quand il y a un problème, la roue pendant qu'elle roule, nommé
  par l'état dans son infobulle), le nom, puis « · » et ce qu'elle dit quand c'est une
  rangée (en cours, en file, échouée, repliée), puis « · » et l'heure (ou depuis combien de
  temps elle roule) en encre tertiaire, puis le chevron. Toute la puce ouvre la fenêtre de
  l'exécution : une seule façon d'ouvrir les détails sur chaque rangée (problème, résultat,
  en attente de la personne, en cours), au même endroit, avec la même cible au toucher ;
  plus de « Détails › » à part au bout de la ligne. Reprendre et Arrêter restent leurs
  propres puces au bout de la ligne. Le nom ne rétrécit jamais avant les mots d'état
  (`shrink-0`, borné par la largeur de la ligne, `cqw`) : à la largeur étroite, ce sont les
  mots d'état qui se coupent, jamais le nom en premier. Un mot d'état seul (« En cours »,
  « En file ») est entier ou absent, jamais un bout (« En … ») : la roue dit déjà qu'elle
  roule, et la durée et Arrêter restent. Un résultat met ses mots sous le nom (alignés
  sur le nom, 18 px), 13 px sur 18 px en encre principale, une ou deux lignes tirées des
  propres mots du bot (sa ligne de conclusion, `reportBrief`), jamais une phrase qui ne fait
  que pointer un formulaire (« Décoche-le ou appuie sur Passer », `isPointerLine`), jamais un
  appel de modèle. Puis la ligne d'état s'il y a quelque chose à dire, les points pour la
  personne (une question sans réponse : une seule ligne calme « X a besoin de toi », ses
  options sont dans la zone épinglée, une seule fois, #4204 ; répondue, ses points restent), la ligne « A demandé » des coéquipiers, et enfin le widget que la passe a dessiné
  pour la personne, utilisable sur place : sa réponse est le message de la personne au bot
  dans cette conversation. Aucune bande vide, aucun « Détails » détaché sur la ligne ni en bas à droite de la carte. Le
  rapport ne se déplie jamais dans le chat : la puce ouvre la fenêtre de l'exécution avec le
  rapport entier, comme un message normal du bot. Aucune police de terminal.
- **Rangée de problème d'une routine (#4161)** : le propriétaire le 2026-11-13 sur la rangée
  d'une routine en échec (« This should look nicer. It looks very bad. » : « Échouée » seul
  sur sa ligne, « Détails » à part au bout). Un échec, le résumé après une série (#3695,
  #4058), un résultat avec problèmes, un blocage, un objectif d'équipe ouvert et des points
  pour la personne sont UNE rangée compacte (`RoutineRunCard`, forme `problem`), dessinée
  avec les mesures de l'événement système ci-dessus : la puce de la routine grandie aux
  lignes de la rangée (4 px en haut et en bas, 4 px avant le glyphe, 6 px après, `gap` 2 px,
  texte 12 px sur 16 px, fond de survol en 120 ms, coins de 12 px), aussi large que ses mots,
  jamais toute la colonne. Première ligne : le glyphe d'état de 12 px dans la couleur d'état
  des rangées de routine (`routineRunTone` : rouge `danger` et cercle d'alerte pour un échec,
  orange `warning` et triangle pour des problèmes ou ce qui attend la personne), le nom,
  « · » et l'heure en encre tertiaire, puis un chevron. Sous le nom (18 px) : la phrase, 13 px
  sur 18 px en encre principale, une ou deux lignes ; puis le compte de la série et « En pause
  après N échecs » en tertiaire. L'état se dit une fois : la couleur du glyphe et son nom
  accessible (« Échouée »), jamais un mot seul sur sa ligne. Toute la rangée ouvre
  l'exécution (son chevron), plus de « Détails » à part. Relancer et Arrêter sont leurs
  propres boutons sous la rangée, alignés sur le nom ; « X a besoin de toi » et la ligne
  « A demandé » suivent. Une rangée qu'un résultat plus récent replie reste la ligne
  ci-dessus, son glyphe dans la même couleur d'état. Galerie :
  `src/gallery/routine-runs-chat.html?case=problem-rows`.

### 2.8 Bibliothèque, skills, Connecter des apps

- **Forme de l'écran (décision de JC, 2026-11-02)** : Capacités / Connecter des apps
  reste une **grande fenêtre centrée** (même coquille que Browse Bots utilisait, taille
  Settings), exception au principe 5 comme les Réglages. Le lot 5 l'avait passée en
  page de contenu ; JC a corrigé : modal. Onglets, recherche, Tailscale, Paiements et
  Messages restent. Les bots archivés restent une page de contenu.
- **Connecter des apps** (Capacités) est une seule surface dans cette fenêtre : titre,
  une capsule « N connectées » à droite (avec les logos empilés), puis des puces de
  catégories qui défilent à l'horizontale (Tout, iPhone, Gestionnaires de mots de passe,
  Productivité...), la choisie en blanc plein.
- Sections avec un titre et un chevron « voir tout » : Pour toi, Plugins de l'équipe,
  En vedette. Rangée : logo dans un carré arrondi, nom, une raison grise d'une ligne
  (« utilisée par 2 coéquipiers », « parce que tu utilises Azure ») ou une description
  coupée, puis un bouton à droite dont la forme dit l'état : Connecter (pilule grise),
  Autoriser (pilule bleue pleine, une action est requise), Connectée (pilule grise
  éteinte).
- Installés : même rangée, sous-titre de contenu (« 1 connecteur · 27 skills »,
  « 4 comptes »).
- Dans la portée d'un bot, une ancienne copie du plugin tenant que le pack Flow
  signé fournit déjà dit « Remplacé par le pack Flow de l'organisation
  (osprey 0.1.41) ». La version est celle du tenant installé. « Retirer » enlève
  cette copie en un clic et garde le pack de l'organisation. Le bouton reste
  désactivé pendant la suppression; un échec laisse la copie et affiche l'erreur.
- Recherche : une seule, flottante en bas sur iPhone (« chercher dans les apps et les
  skills »), sous le titre sur le bureau ; elle couvre tous les onglets de Sagax
  (Découvrir, Bots, Installés, Fournisseurs, Pages, Sources).
- Fiche d'un plugin (iPhone de référence) : en-tête icône et nom, description, carte
  Comptes (par défaut, connecté, ajouter un autre compte), carte Contenu (connecteurs,
  liste des skills, lien vers la source), capsule flottante Ajouter ou Ajouté,
  Désinstaller rouge dans « … ».

### 2.8bis Messages sur ce Mac (Connecter des apps > Mac > Messages)

Surface Mac seule (iMessage et SMS via l'app Messages de la personne). Structure alignée
sur la référence Grok Bot (placement, étapes, états) ; les mots, la marque et les
mascottes restent ceux de Sagax. Jamais de texte juridique ou d'assets tiers recopiés.

**Placement.** Connecter des apps > Installés : section « Ce Mac » avec la rangée
Messages (sous-titre On / Off / À configurer sur le Mac). « Tout voir » ouvre le hub
Mac. La fiche Messages est aussi joignable depuis Réglages > Ordinateur (raccourci
qui ouvre Connecter des apps sur Mac > Messages). Sur un serveur d'organisation ou
hors Mac, la fiche dit que Messages reste dans l'app Mac de la personne.

**Bureau (Electron solo sur darwin).**

1. Intro : ce que Sagax peut faire (lire les textos, envoyer des textos), avec Full
   Disk Access pour lire `chat.db` et Automatisation pour envoyer via Messages.
2. Liste d'étapes avec contrôles live : Accès complet au disque, Automatisation de
   Messages, Tester une lecture (compte de noms de conversations récentes seulement,
   jamais le contenu dans les journaux), interrupteur « Autoriser Sagax à utiliser
   Messages ».
3. Chaque permission a un état live (accordé, refusé, pas encore demandé) et un bouton
   « Ouvrir Réglages système » tant qu'elle n'est pas accordée.
4. L'interrupteur reste **éteint** jusqu'à ce que la personne l'active (comportement
   de référence). Les outils `read_messages` / `send_message` ne s'exposent qu'après,
   seulement sur ce Mac. Les envois suivent le niveau d'approbation et les destinataires
   permis du bot. Pas de pont desktop, pas de machine partagée ni nuage.
5. Autonomie de la personne : activer pour ses propres bots ne demande pas un admin.
   Les règles Ask/Deny de l'org et l'isolement entre personnes restent.

**iPhone / iPad.** Même rangement (Installés > Ce Mac > Messages). Quand le serveur
joint répond 404 ou hors Mac : carte « Messages n'est pas disponible ici » et
consigne d'ouvrir Sagax sur le Mac. Quand le Mac solo répond : les mêmes étapes ; les
boutons Réglages système appellent l'API du Mac (les permissions se donnent sur le Mac).

**Pointeurs.** `shared/mac-messages-setup.ts`, `server/routes/messages.ts`,
`src/components/plugins/MessagesSetupView.tsx`, `MacAppsView.tsx`,
`ios/.../MacMessagesSetupView.swift`, `docs/code/reach.md` « Messages and lifecycle hooks ».
Galerie `src/gallery/mac-messages.html` (états off / ready / enabled / unavailable).

### 2.9 Coffre

Vue avec des onglets filtres comptés (Tout, Identifiants, Paiements, Coordonnées), le
choisi en pilule. Rangées : icône, titre, sous-titre, pilule Gérer. Sous la liste, une
note grise qui dit ce que le bot voit et ne voit pas (jamais le numéro complet d'une
carte ni son code). Recherche flottante en bas sur iPhone, + rond en haut à droite.

Formulaires d'ajout (identifiant, carte, coordonnées) :
- Champs en cartes : libellé à gauche et valeur à droite pour les champs courts ;
  libellé en petit au-dessus pour les champs longs. « Ajouter un site », « Ajouter un
  téléphone » en liens bleus qui ajoutent une rangée.
- Œil pour révéler un mot de passe ; appareil photo en haut à droite pour lire une carte.
- Un grand champ « Indices » qui dit au bot quand utiliser l'entrée, avec une aide dessous.
- Enregistrer en haut à droite (iPhone) ou capsule pleine largeur en bas, grisé tant que
  le minimum n'est pas rempli.

### 2.9.1 Paiements (onglet du Coffre)

Ajouté le 2026-11-01. Structure alignée sur l'onglet Payments du coffre de la référence
(Grok Bot 0.77+ / 0.78.1) : méthodes, méthode par défaut, autorisations par bot,
historique. Texte, marques et mascottes restent ceux de Sagax ; on ne recopie aucun
libellé juridique ni aucune capture tierce.

**Placement.** Pas une section de Réglages à part : l'onglet **Paiements** du Coffre
(`Settings > Vault`, filtre `payments`). Deep links existants
(`credentials.wallets`, `credentials.purchases`) restent valides.

**Bureau.** Sous les pilules du coffre, l'onglet Paiements empile quatre groupes :

1. **Moyens de paiement.** Cartes enregistrées (marque · •••• last4, jamais le numéro)
   et portefeuilles à usage unique déjà connus (Shop Pay, Link) : interrupteur pour
   brancher le compte que la personne a déjà. PayPal et les autres comptes sans API
   OAuth utilisable ici restent en mode carte seulement (la personne enregistre une
   carte). Une rangée « Ajouter une carte » ouvre le formulaire carte du coffre.
2. **Par défaut.** Une pilule ou un menu « Les bots utilisent d'abord » : une carte ou
   un portefeuille branché. Absent : le bot nomme la méthode dans `request_purchase`.
3. **Autorisations par bot.** Une rangée par bot de la personne : interrupteur « peut
   payer » (allumé par défaut, autonomie de la personne), plafond par achat, plafond
   par mois (UTC), liste optionnelle de marchands (hôtes). Pas de porte admin : la
   personne règle ses propres bots. Les règles Ask/Deny de l'org et l'isolement entre
   personnes restent.
4. **En attente** puis **Historique.** Les achats `pending` avec Annuler / Payer ;
   l'historique liste les achats tranchés ou reçus (montant, marchand, méthode
   masquée, date, référence de commande quand `record_purchase` l'a posée).

**Carte dans le fil.** Titre : « Payer {montant} à {marchand} avec {méthode} ? ».
Deux réponses : **Annuler** et **Payer** (un seul achat ; pas de « toujours » pour
l'argent, règle du 2026-10-22). Le bot ne reçoit jamais le numéro : le remplissage
passe par `fill_credential` après l'accord. Niveau d'approbation de la personne et
flux `VaultPurchase` / `OutboundCard` inchangés pour le reste (Full peut trancher
à sa place, clé de sécurité si la personne a protégé « money »).

**Activité.** Après `record_purchase`, une rangée de reçu dans l'activité du bot
(libellé lisible : reçu / achat enregistré, marchand et montant dans le résumé), en
plus de la carte mise à jour dans le fil.

**iPhone.** Mêmes quatre groupes dans l'onglet Paiements du Coffre ; interrupteurs
natifs ; historique en liste native. Pas de numéro complet ni de CVC à l'écran.

**Hors portée de cet onglet.** Les connecteurs MCP finance (Stripe, PayPal MCP)
restent dans Connecter des apps. Les envois d'argent via un outil MCP suivent les
cartes d'envoi ordinaires, pas cet onglet.

### 2.9.2 Coffre : page et fenêtres, mesures de la référence (#4094)

Ajouté le 2026-11-12. Valeurs relevées sur la référence installée (mise en page
seulement : aucun code, nom de classe, image ni texte recopié).

**Page.** Titre « Coffre », un seul bouton « Nouvel élément » en haut à droite, au
niveau du titre : pilule pleine (primaire) de 30 px, les mots puis un chevron bas.
Colonne de la page : 28 px entre l'en-tête et le contenu, 24 px entre la rangée
d'onglets et la liste, 6 px entre la liste et la phrase grise.

- **Menu Nouvel élément.** Ouvert sous le bouton, aligné à droite. Une section des
  sortes (icône 16 px et libellé) puis, après un trait, Importer (et Exporter chez
  Sagax, quand il s'applique). Sagax garde ses six sortes : identifiant, clé API,
  note sécurisée, carte, adresse, contact.
- **Onglets et recherche, une rangée.** 12 px entre les onglets et la recherche,
  centrés en hauteur. Onglets : pilules sans bordure, 5 px de haut et 10 px de côté,
  6 px entre le libellé et le compte (chiffres tabulaires, gris tertiaire), 4 px entre
  deux onglets ; choisi = fond gris secondaire et encre primaire, les autres
  transparents en gris secondaire, survol gris. Tous les onglets sont dessinés, même à
  zéro. Recherche : pilule de 32 px, base de 180 px, bordure de 1 px, loupe 16 px,
  6 px entre la loupe et le champ, texte « Chercher dans le coffre ». Sagax lui donne
  220 px, pour que ce texte français se lise en entier. Les onglets restent sur une
  ligne : trop étroite, la rangée défile de côté ; sur un téléphone, la recherche passe
  seule sur la ligne sous les onglets, pleine largeur.
- **Liste.** Une carte : bordure 0,5 px, rayon 12 px, fond surélevé. Rangée : icône
  dans une tuile, nom, ligne grise (site ou carte, compte), bouton « Gérer » à droite.
  Sagax dessine ses rangées avec `DescribedRow` et la tuile d'icône partagée.
- **Vide.** Pas de carte : une phrase grise centrée, 110 px de haut au moins, propre
  à l'onglet (et « Rien ne correspond à … » pendant une recherche).
- **Phrase sous la liste.** 12 px, gris tertiaire, 8 px de retrait à gauche : ce que
  les bots ne voient jamais. Le chiffrement est dit une fois, dans la phrase sous le
  titre de la page ; l'onglet Paiements n'a pas cette phrase, puisque la sienne, au-dessus
  des cartes, dit déjà que le bot ne voit jamais un numéro de carte complet.
- **Paiements.** « Les bots utilisent d'abord » en première rangée, puis les cartes et
  les portefeuilles à usage unique (interrupteurs) dans une même liste ; Sagax garde
  ensuite quels bots peuvent payer, les achats en attente et l'historique.

**Fenêtres (Nouvel élément, Gérer, Modifier, Importer, Exporter).** Centrées sur la
page voilée, largeur 560 px (min avec la fenêtre moins 32 px), le cadre partagé
`DialogLayer` et `DialogFrame` (`width="lg"`), titre en haut à gauche et × rond en
haut à droite, Échap ne ferme que la fenêtre. Champs empilés (`EditorStack`) :
libellé au-dessus, champ pleine largeur, aide grise dessous, 12 px entre deux champs,
4 px entre un libellé et son champ ; deux champs courts côte à côte (mois et année,
ville et région) avec 20 px entre eux. « (Facultatif) » en gris après le libellé, dit
une fois : jamais repris dans le texte indicatif du champ.

- **Nouvel identifiant.** Ordre : Site web (puis « Ajouter un site web », lien bleu
  qui ajoute un champ ; l'aide des jokers et des ports dessous), Nom (facultatif,
  repris du premier site s'il est vide), Nom d'utilisateur ou courriel (facultatif),
  Mot de passe, Clé de code à usage unique (facultatif ; texte indicatif « Clé ou lien
  otpauth:// »), Note (facultative ; « Jamais montrée aux bots » en aide grise), puis une ligne grise « Les bots que tu autorises peuvent utiliser
  cet identifiant pour se connecter pour toi ». Un seul bouton en bas à droite,
  « Enregistrer l'identifiant », grisé tant que l'élément ne peut pas être enregistré
  (un nom ou un site ; la clé d'une nouvelle clé API ; le numéro d'une nouvelle carte).
- **Gérer.** Titre = nom de l'élément, sous-titre = sa ligne grise. Révéler, note,
  bots permis ; en bas : Supprimer à gauche (en deux temps), Modifier, Terminé.
  Modifier remplace la fenêtre par le formulaire de l'élément.
- **Clavier.** Le crochet partagé `useModalDialog` : Tab et Maj+Tab restent dans la
  fenêtre, Échap la ferme sauf si une liste ouverte dedans l'a déjà pris (elle se ferme
  seule), le focus revient à ce qui l'a ouverte. Réglages laisse les touches à une
  fenêtre de la couche de dialogue tant qu'elle est ouverte.
- **Importer.** Titre, le paragraphe des formats, Annuler et « Choisir un fichier
  d'export » ; une fois le fichier lu, l'aperçu dans la même fenêtre et « Importer N ».

Code : `src/components/settings/CredentialsSettings.tsx`, `VaultItemForm.tsx`,
`CredentialsTransfer.tsx`, `VaultPayments.tsx`, `VaultDialog.tsx`. Captures :
`scripts/capture/vault-page.mjs` (galerie `settings-pages.html?section=credentials&vault=empty|full`).

**Téléphone (à suivre dans son lot).** Mêmes onglets comptés et même recherche ;
un seul « + » pour Nouvel élément avec les six sortes, Importer et Exporter ; une
liste avec Gérer ; la phrase grise sous la liste ; Nouvel identifiant en feuille aux
champs empilés dans le même ordre (Site web avec Ajouter un site web, Nom
facultatif, Nom d'utilisateur, Mot de passe, code à usage unique, Note) et
Enregistrer grisé tant qu'il manque le minimum ; Paiements avec « Les bots utilisent
d'abord » en tête puis cartes et portefeuilles dans une liste.

### 2.10 Permissions et cartes d'approbation

- **Page Permissions** : une carte avec l'interrupteur d'examen automatique et sa phrase.
  Puis deux groupes, chacun avec un titre, une phrase d'aide et une pilule Ajouter une
  règle à droite : « Toujours demander » puis « Permettre sans demander » (avec la limite
  de règles en petit bleu). Les règles sont des phrases en langage clair, une par rangée,
  coupées à trois lignes avec « Afficher plus ». Groupe vide : une carte « Aucune règle
  pour l'instant » en gris.
- **Carte d'approbation dans le fil** : titre qui dit l'action en mots (« veut écrire à
  2 bots »), la cible nommée (personne, fichier, site), le contenu cité coupé avec
  « Voir tout », puis trois réponses : Permettre une fois, Toujours permettre (avec la
  portée exacte écrite : ce bot, cet outil, cette cible), Refuser. Une approbation réglée
  quitte le fil (le message reste stocké). Voir `docs/code/approvals.md` « Always allow on every card »
  et « Settled approvals in the chat ».
- Une approbation née sans la personne (routine, autre bot) le dit sur la carte et expire.
- **Passer une carte qui attend** (#3471) : chaque carte qui attend la personne
  (approbation, question à choix ou en mots, question d'un travail confié ou d'une
  routine, proposition) a un seul × discret au bout de sa rangée du haut, dans le fil
  et sur la carte épinglée sur le compositeur (infobulle « Passer sans répondre »).
  Passer n'est pas refuser : la carte se replie en une ligne discrète (« Passé, sans
  réponse »), le bot qui attend entend une ligne simple une fois et rien n'est fait ;
  la carte épinglée passe à la suivante. Toutes ces cartes expirent selon le même
  délai (#1940 : celui de la personne, sinon celui de l'organisation, sinon 7 jours),
  repliées en « Expiré, sans réponse ». « Toujours permettre » reste sur l'approbation.
- **La seule demande ouverte** (#9817) : quand la conversation n'attend qu'une chose et
  que c'est une demande en mots, la carte épinglée offre « Marquer comme traité » avant
  le × (l'icône seule sur un écran étroit). Elle ferme la demande et retire son attente.
  Un compte rendu de routine montre alors ce bouton sans ×. Dès que deux choses
  attendent, aucune carte ne l'offre et chacune garde son ×.
- **Carte de choix d'un domaine de veilles** (#3457) : la carte compacte de l'approbation
  (#3414), avec une cloche au lieu du bouclier : le titre (« Recevoir les alertes de
  répartition ? »), une ou deux lignes simples, « Pas maintenant » en pilule neutre et
  « Oui » à l'accent, la rangée « Ne plus proposer » à gauche (sans pouces). Détails
  repliés : chaque veille avec sa cadence, son interrupteur et les outils en lecture
  qu'elle utilise, en mots (le nom d'outil reste dans l'infobulle). Le oui garde les
  interrupteurs tels quels. Répondue, elle se replie en une rangée discrète.

Dans le layout Grok Bot (bureau et web, #9889), la copie qui flotte au-dessus du
compositeur quand la carte du fil est sortie de l'écran est une seule ligne
compacte, pas plus large qu'une bulle, par-dessus le fil : qui demande, quoi, sur
quoi, avec les trois réponses, toujours visibles sans défiler. L'outil est nommé
sur la ligne et les détails techniques s'y ouvrent d'un appui, comme sur la
carte ; un long contenu y est borné, sauts de ligne gardés, et défile seul. Un
chevron l'ouvre en carte complète, son titre ramène à la carte du fil, et le mode Personnaliser la place à gauche, à droite
ou la masque : masquée, la carte entière reprend sa place, on peut toujours
répondre. Les réponses restent sur la ligne pour les outils, les compétences, les
routines, les profils et les configurations d'équipe. Une demande à lire en entier
s'ouvre en carte, demande affichée, au premier appui. Une règle d'approbation, un
lot de compétences et un brouillon X gardent la carte entière.

### 2.11 Utilisation

Une carte : « Limite d'utilisation de la semaine » à gauche, « se remet à zéro dans
5 jours » en gris à droite, une barre de progression fine à l'accent, le pourcentage
dessous. Puis une rangée « Gérer l'utilisation ». Le même pourcentage apparaît dans le
menu du compte (bureau) et sur la rangée Utilisation des réglages (iPhone) : c'est un
lien vers cette page, pas un second réglage. Sagax ajoute ses coûts par moteur et ses
traces sous divulgation progressive.

**Page Utilisation et facturation, mesurée (#4095, 2026-11-12, lecture des valeurs de
mise en page de l'app de référence installée, sans son code).** Le titre de la page,
puis trois groupes, chacun un petit titre gris au-dessus d'une seule carte :

- Mon forfait : le nom du forfait, puis une rangée Facturation (ligne d'aide grise,
  bouton pilule gris à droite). Sagax : une rangée « Se renouvelle le 1er déc. » ; le
  coût du mois n'est dit qu'une fois, en grand chiffre du groupe Utilisation, et le
  renouvellement qu'une fois, ici (pas sous la limite de dépenses).
- Limites d'utilisation : une carte par limite à la référence (Sagax : une carte, un
  bloc par limite). Bloc : marges 16 en haut et en bas, 14 sur les côtés ; le nom de la
  limite en corps 13/18 encre ; 12 plus bas le grand pourcentage, chiffre en 22/28
  (régulier, chiffres tabulaires) suivi de « utilisé » en 13/18 encre tertiaire, sur
  la ligne de base ; 10 plus bas une barre de 4 px, rayon plein, piste en surface
  secondaire, remplissage à l'accent ; 6 plus bas une ligne en 12/16 encre secondaire,
  la remise à zéro à gauche et le second chiffre à droite, alignés sur la ligne de base
  avec 10 entre eux. Sagax : la limite de dépenses (sa rangée Modifier au-dessus, sous
  la barre le dépensé sur la limite seulement), puis
  chaque moteur (nom et forfait, étoile du menu) avec ses fenêtres de 5 heures et de
  semaine côte à côte quand la carte est large ; un moteur illisible est une ligne
  grise avec Réessayer, jamais une phrase rouge ; le bouton Actualiser est dans la
  rangée du titre du groupe, à droite.
- Utilisation de l'app (Sagax : « Utilisation de tes bots ») : la tête de la carte à
  14 du haut et 14 des côtés, le grand chiffre en 22/28 et, 2 dessous, son libellé en
  12/16 encre tertiaire (la période) ; à droite un contrôle segmenté petit (24 de haut,
  piste grise, 2 de marge, le choisi un ton plus clair) : Par source, Par bot (Sagax
  ajoute Par modèle). Dessous, 20 entre les blocs : une barre de parts de 8 px, rayon
  4, 2 entre les segments, une couleur par série ; la légende en grille
  (colonnes d'au moins 136 px, 16 entre les colonnes, 12 entre les lignes), chaque
  entrée un point de couleur et son nom, puis le chiffre et la part en 12/16 encre ;
  puis le graphique quotidien (152 de haut à la référence, une aire ; Sagax garde son
  histogramme partagé `UsageChartCard`, ses flèches passent du cycle courant au
  précédent).
- Sagax garde en plus un groupe Détail : l'historique des limites et les traces par job.

**Mise à jour (#5987, le propriétaire, 2026-11-30), qui remplace ce qui précède là où
les deux diffèrent.**

- Limites d'utilisation : chaque rangée est une grille de trois colonnes (`LimitRow`) :
  le nom et sa ligne grise, puis deux colonnes fixes de même largeur, la fenêtre courte
  et la semaine, alignées d'une rangée à l'autre. Une fenêtre absente laisse sa colonne
  vide en place. Dans chaque colonne : le libellé et le pourcentage sur une ligne, la
  barre de 4 px, la remise à zéro dessous. Toutes les rangées ont la même hauteur (62) ;
  la raison d'une lecture échouée suit le forfait sur la ligne grise sous le nom, avec
  son bouton Réessayer, et n'ajoute jamais de ligne. Carte étroite (téléphone, menu) :
  le nom sur sa ligne, les deux colonnes côte à côte dessous.
- Utilisation de tes bots : le grand chiffre en 26/32 graisse 500 ; dessous, en gris
  13/18, la période (« Ce mois-ci · 1 nov. au 30 nov. 2026 ») ; puis une phrase avec le
  reste (les tours, la tendance) ; les onglets en pilule à droite (Par source, Par bot,
  Par modèle) ; une seule barre de parts mince (6 px, rayon plein) ; la légende en
  colonnes égales (trois, deux quand la carte est étroite), chaque entrée un carré de
  couleur et son nom, puis les chiffres dessous (coût, part, tours) ; puis le graphique
  de la période en aire (`UsageChartCard`, `shape="area"`) sur la même grille légère,
  avec une étiquette de jour à intervalles réguliers.
- Réglages > Fournisseurs n'affiche plus « Ce qui sert quoi » ni la carte Modèles.
  « Modèles et taille du contexte » est une rangée d'Avancé ; les défauts des nouveaux
  bots ouvrent cette page ; « Titres de conversation générés » est un interrupteur de
  Général > Avancé > Fonctions expérimentales.

iPhone (à suivre, pas encore fait) : les mêmes trois groupes et le même ordre ; le
grand pourcentage, la barre et la ligne de remise pour chaque limite ; le contrôle
segmenté sous le grand chiffre quand la largeur manque ; la légende en deux colonnes ;
le moteur en erreur en ligne grise avec Réessayer ; Actualiser dans la rangée du titre.
Code : `src/components/UsageSection.tsx`, `src/components/PlanUsage.tsx` (`LimitMeter`),
captures `scripts/capture/usage-page.mjs`.

### 2.12 Pages publiées

Une page ouverte couvre la conversation qui reste montée dessous. La pastille
du titre est centrée. À droite, Options et Fermer sont côte à côte. Un clic sur
le titre le transforme en champ. Entrée enregistre le titre (D-20261211-020).
Le compositeur flottant se
pose sur la page avec le même texte (« Message » et le nom du bot). Contenu par défaut :
grand titre, un paragraphe d'état daté, onglets texte soulignés avec compte, grille de
statistiques (grand chiffre, libellé, une ligne de couleur seulement pour un état),
cartes de graphiques sans ombre. Voir `docs/code/pages.md` « Page view » et « Bot content has a
default theme ».

**Depuis « Mes apps » (M-20261207-004, D-20261207-004, D-20261207-005,
M-20261207-006).** Un clic sur la carte d'une app (ou Ouvrir sous son « … ») ouvre
l'app dans la zone principale, à la place de la liste, par la même surface et la même
barre qu'au-dessus d'une conversation : rien d'ajouté, rien de retiré. Ce qui dépend
de la conversation d'où la page a été ouverte (le bouton de conversation, le
compositeur posé, demander au bot sur un passage) n'est pas dessiné, jamais grisé. La
liste reste montée dessous : le × (« Retour à Mes apps ») et Échap ramènent à la liste,
au même défilement, le focus sur la carte ; depuis une conversation, le × ramène à
cette conversation. Aucun fil d'Ariane ni autre bouton de retour. La fenêtre Gérer
(style, audience, mises à jour, versions) reste une fenêtre. Un exemple s'ouvre
dans la zone principale, comme une app (M-20261208-107).

**Depuis la bibliothèque (M-20261209-017, D-20261209-041).** Le clic,
l'activation au clavier et « Ouvrir » dans le menu placent la page ou l'artifact
dans la conversation de son bot, avec la barre de page et le compositeur.
La bibliothèque se ferme quand elle recouvre la page. « Retour au fil » ou Échap
ramène à la conversation de départ, avec son défilement et son brouillon, et
rétablit le focus. Si le fil est inaccessible, la même barre accompagne le
lecteur dans la zone principale. Le côté et la fenêtre restent des choix du menu.

**« Partagé » dans « Mes apps » (M-20261209-027).** Les pages reçues
occupent leur propre section, après « Publiées », avec la même grille et les
mêmes vignettes fixes. La carte affiche le titre, le nom de la personne qui
a partagé la page et la date. La vignette et l'action « Ouvrir » mènent au
lecteur existant. La section disparaît quand elle est vide.

**Vignettes de « Mes apps » (M-20261208-106, M-20261208-109).** Une image
fixe de la version affichée illustre chaque app et chaque exemple dans le thème
et l'habillage en cours. Si l'image manque, l'état « Aperçu indisponible » reste
dans la vignette. Ouvrir la carte charge l'app ou l'exemple en entier.

**Les fondus d'un chat de bot (M-20261207-049, #6671).** Une app ouverte en page (depuis
« Mes apps » ou sa conversation) a les mêmes fondus qu'un chat de bot, par le même
composant (`ChatEdgeFade`) : sous la barre du haut, une bande du fond de la page puis
un fondu de 24 px. Le fondu du bas monte de 16 px au-dessus du bord ou du compositeur.
Le cadre défilant garde le dégagement des deux fondus pour laisser ses première et
dernière rangées lisibles (M-20261209-018). En Pulsatrix Light, le fondu du haut est
masqué comme dans le chat et son dégagement est retiré. Les fondus laissent passer
les clics. La fenêtre
propre d'une page garde sa rangée avec un filet (M-20261207-027), comme la fenêtre
propre d'un chat : pas de fondu.

**Options (D-20261211-020).** Un bouton rond ouvre le menu des actions disponibles
à toute largeur. Chaque ligne montre son icône et son libellé. Une coche indique
les options actives. Afficher la conversation et Masquer la conversation alternent
selon la position du fil. La commande disparaît si le fil ne peut pas se placer à
côté de la page ou dans une fenêtre autonome. Télécharger enregistre en HTML la
version affichée. Le titre se raccourcit pour laisser les commandes accessibles
à 390 px. Le nom du mode et Terminer restent visibles pendant le mode.

**Panneau d'un mode (M-20261212-003).** Commentaires, Annoter, Versions, Modifier et
Design system s'ouvrent à droite de la page dans un seul panneau, sur le fond de la
fenêtre avec le filet des panneaux de l'app, 380 px au plus (40 % de la fenêtre quand
elle est étroite). En-tête de 48 : une tuile de 28 avec l'icône du mode, son nom (16,
poids moyen) et son compte en pastille. Pas de second × (M-20261212-007) : Terminer,
dans la barre de la page, et Échap quittent le mode, pour ne pas le confondre avec
fermer la page. Le seul bouton Fermer ferme la page. Corps qui défile, 16 de marge,
16 entre deux groupes, 8 entre deux cartes.
Pied collé au bas pour les actions : une seule action principale, en pilule pleine.
Le contenu se dessine en cartes de Réglages (même fond, même filet), jamais en bloc
brut : un passage de la page est une citation avec le type d'élément en petite
pastille (son chemin reste dans l'info-bulle), le message envoyé au bot se lit derrière
un dépli, fermé par défaut. Une liste de choix (versions, design systems) est une carte
de rangées à deux lignes, la rangée choisie remplie avec sa coche à l'accent. Chaque
mode a son état vide (une icône fine, une phrase), sa forme de chargement et son
message d'échec avec Réessayer ; rien de ce qu'on pouvait faire avant ne disparaît.
Le focus entre dans le panneau à l'ouverture et revient à Options à la fermeture. Le
panneau arrive par la droite au pas `ui` et repart au pas `micro` ; pendant sa sortie
il ne prend ni touche, ni clic, ni focus. La consigne du mode Annoter est dans le
panneau, plus en bandeau sur la page. Captures :
`node scripts/capture/page-mode-panels.mjs`.

**Éditer une page par sa sélection, mesuré (2026-11-17, #4099, valeurs lues en lecture
seule dans l'app de référence installée, sans la lancer).** Le texte choisi dans la
page porte un contour et un compositeur flottant sous lui ; le bot ne change que ce
passage. Mesures du compositeur de la référence (son éditeur de note, forme « roomy ») :
360 de large, rayon 18, bordure de 0,5 en gris translucide, fond surélevé, ombre de
popover (0 0 0 0,5 de bordure, 0 2 6 et 0 10 24 à 10 % d'encre) ; 8 de marge
intérieure et 8 d'écart ; hauteur minimale 44 ; l'avatar du bot de 28 à gauche, le champ
qui grandit (corps 14/20, rayon 14, 4 de marge, 28 à 128 de haut, Entrée envoie, Maj+Entrée
change de ligne), le bouton d'envoi rond de 28 à l'accent à droite ; posé à 10 sous le
passage (au-dessus quand il n'y a pas la place dessous), jamais à moins de 8 d'un
bord, jamais sous le compositeur de la page (96 gardés au bas) ; il entre en 0,16 s de
96 % à 100 % avec un fondu, depuis le point où il est ancré. Le contour : 4 de marge
autour du passage, trait de 1,5, rayon 8, l'accent à 90 % en trait et 12 % en fond.
Notre étiquette « Texte sélectionné » (la référence n'en dessine pas dans la version
installée, la capture de JC en a une) : un onglet de l'accent collé sur le bord haut du
contour, à gauche, coin gauche carré, 11 px gras moyen, 18 de haut. Le bot répond par une
nouvelle version de la page, dessinée en place dès qu'elle arrive ; une ligne dit « {bot}
a modifié ce passage » avec Annuler (la version demandée revient, la version du bot reste
dans la liste). Échap (dans le champ, dans la page ou ailleurs) ou un clic ailleurs range
le tout sans fermer la page ; une sélection au clavier (Maj et flèches, Tout sélectionner)
ouvre le compositeur comme une sélection à la souris. Page en lecture seule pour la
personne : pas de compositeur. iPhone et iPad : le menu d'édition de la sélection
ajoute « Demander à {bot} », qui ouvre le même compositeur.

### 2.13 Aperçu d'un fichier

Visionneuse en lecture seule : grand cadre sur l'app voilée, nom du fichier en haut à
gauche, télécharger et fermer en haut à droite, colonne de lecture centrée. Échap ferme.
C'est l'exception de lecture du principe 5, confirmée par JC le 2026-11-01 (elle reste
une fenêtre superposée, comme la palette) ; aucune modification ne s'y fait. Même règle
pour le plein écran d'un artefact, d'un widget, d'un tableau, d'un PDF ou d'un
diagramme et pour l'écran d'un ordinateur en grand. Le **navigateur de fichiers
distants** (télécharger / envoyer sur une session distante) reste la même famille :
fenêtre centrée façon Réglages (restaurée le 2026-11-02 après un passage en panneau).

### 2.14 Accueil de première fois (onboarding)

**Forme** : écrans en fenêtre (dialogue) sur l'app, exception décidée au principe 5
avec les Réglages et Capacités. Pas une page de contenu.

- Un écran par décision, une action principale, un lien discret pour passer.
- Le logo Pulsatrix, jamais un hibou générique dans le chrome.
- Aucune adresse de serveur préremplie : champ vide, aide « demande cette adresse à ton
  administrateur ».
- La visite guidée ne démarre jamais seule ; elle s'ouvre depuis Réglages.
- La première conversation commence avec le bot principal, qui propose une tâche
  concrète. *À vérifier* : la séquence d'accueil de la référence n'a pas été capturée.

### 2.15 États vides

Une icône monochrome fine, une phrase qui dit ce qui apparaîtra ici et comment
(« les fichiers et pages de ce fil apparaissent ici »), au plus une action. Jamais
d'illustration lourde, jamais « Aucune donnée ». Une section vide dans une page qui en
a d'autres n'est pas dessinée du tout.

### 2.16 Notifications et alertes

- Dans l'app : pastille flottante (nouveaux messages), point de couleur sur une rangée
  (non lu, attend la personne), une main sur la rangée d'un bot qui attend une réponse,
  compteur rouge seulement pour un échec.
- Bannière : surface de carte, filet et icône de la couleur du ton, une phrase, un × pour
  l'ignorer pour de bon. Pas de toast qui couvre le compositeur.
- Système : la notification dit qui (le bot), quoi (une phrase), et offre les réponses
  directes quand c'est une approbation. Par bot, un interrupteur « me prévenir quand ce
  bot finit ou a besoin de moi » dans Détails.
- « Ce que je reçois » (Réglages, Notifications, sous le budget quotidien et les heures
  calmes ; #3432) : tout ce que les bots de la personne peuvent envoyer d'eux-mêmes, en
  groupes de rangées (titre gris « Ce que je reçois · <groupe> ») : alertes de
  l'organisation (domaine, bot qui le suit en pilule quand plusieurs peuvent, dernière
  alerte, puis chaque veille avec son interrupteur), brief du jour, contexte de l'écran,
  listes de vérification, adressé à mes bots (l'interrupteur du bot et ses déclencheurs
  directs). Chaque interrupteur agit tout de suite, sans confirmation ; une rangée qui ne
  peut pas fonctionner n'est pas dessinée ; jamais un identifiant. Sur la page du bot,
  Permissions, sous les rangées Proactif : le groupe « Ce que ce bot suit pour toi », les
  mêmes rangées pour les domaines que ce bot peut suivre.
- Alerte d'une veille choisie (#3457) : sous sa carte de tour, deux sorties discrètes,
  « Arrêter cette veille » et « Arrêter ce domaine ». Elles agissent tout de suite, sans
  confirmation, et une ligne grise dit ce qui s'est arrêté, par son nom.

### 2.17 Panneau de détail d'une page, calendrier des automatisations

Ajouté le 2026-11-01 (lot 1 du plan sans fenêtres modales). Mesuré sur Sagax ; la
référence montre le même patron pour le panneau du bot (un panneau à droite, pas de
voile), on l'étend aux pages.

**Panneau de détail (`src/components/DetailPanel.tsx`).**
- Il s'ouvre au bord droit de la fenêtre, dans la case des panneaux de l'app
  (`panel-slot.tsx`), avec l'allure, la poignée de largeur et la bande du haut des
  panneaux du bot, d'une personne et d'un groupe. Largeur retenue à part
  (360 à 760 px, 480 par défaut).
- Pas de voile, pas de piège de tabulation : la page reste utilisable ; un clic sur un
  autre élément change le contenu du panneau. Échap dans le panneau le ferme, sauf si
  un élément plus proche a déjà pris la touche (liste d'un sélecteur, question sur des
  changements non enregistrés). Le focus entre à l'ouverture et revient à l'élément qui
  l'a ouvert.
- Un seul panneau à droite : l'ouvrir ferme le panneau du bot et celui d'une personne.
  Sous 1024 px il couvre la page, comme les autres panneaux.
- En-tête : une marque ou un retour, le titre (16, poids moyen), puis un bouton rond
  Fermer. Corps qui défile ; rangée d'actions collée au bas, dans la carte.
- Mode `bare` : le contenu apporte son propre en-tête (l'éditeur de routine, l'échange
  d'une exécution quand la colonne du fil n'est pas là).

**Calendrier des automatisations.**
- Création rapide : un popover ancré à côté de la colonne du jour cliqué (ou sous le
  bouton Nouveau), jamais au milieu de la fenêtre et sans voile. La case choisie reste
  marquée sur la grille tant qu'il est ouvert. Deux champs texte au plus (nom,
  instructions), le bot en sélecteur, Routine ou Appel en segment. Vide, un clic
  ailleurs le ferme ; avec un brouillon, il reste (un clic sur une autre case y déplace
  le brouillon) et Échap ou Fermer demande avant de le perdre. « Plus d'options »
  ouvre l'éditeur complet dans le panneau de détail.
- Détails d'une routine, d'une exécution ou d'un appel : panneau de détail. Modifier
  remplace les détails par l'éditeur dans le même panneau ; fermer l'éditeur revient
  aux détails. Supprimer garde sa confirmation (seule fenêtre).
- Routines en pause : panneau de détail, chaque rangée garde Reprendre et Modifier.
- Captures : `node scripts/capture/calendar-panels.mjs` (galerie
  `src/gallery/routines-ux.html?view=calendar`).

### 2.18 Connecter Tailscale (ordinateur du bot sur le tailnet)

Ajouté le 2026-11-02. Structure et états alignés sur la surface Grok Bot
(Connections > Tailscale) ; mots, mascottes et marque Sagax seulement. Jamais
de texte, formulation légale ou asset Grok copiés.

**Où ça vit.** Une rangée synthétique dans Connecter des apps (filtre Apps /
Recommandé), clé `tailscale:tailscale`, catégorie Autre. Ouvrir la rangée
pousse une sous-page dans le panneau (même navigation que GitHub / détail
plugin), jamais une fenêtre.

**États (un seul écran, contenu qui change).**
1. **Déconnecté / setup** : titre Connecter Tailscale, aide courte, pilules
   Clé d'auth / Client OAuth, champs secrets (type password, jamais relus),
   capsule Enregistrer et continuer. Les secrets vont au coffre scellé ; la
   réponse publique ne les renvoie jamais (hint rédigé seulement).
2. **Prêt** : identifiants présents ; choisir l'ordinateur du bot, pilules
   Éphémère / Réutilisable (éphémère par défaut), Rejoindre le tailnet,
   Oublier les identifiants.
3. **En attente de l'approbation admin** : titre et aide, nom de l'appareil,
   Déconnecter. Le client interroge toutes les ~2 s tant que la phase est
   `joining` ou `pending_approval`.
4. **Connecté** : pastille verte, nom de l'appareil, IP du tailnet,
   ordinateur, Déconnecter.
5. **Erreur** : phrase actionnable sous la carte ; Déconnecter / Oublier
   reste disponible.

**Autonomie.** La personne active Tailscale pour ses propres bots sans admin
Sagax. Restent seulement les règles Ask/Deny de l'org et l'isolement entre
personnes. L'approbation demandée est celle d'un admin du *tailnet*
Tailscale (console Tailscale), pas un gate Sagax inventé.

**Sandbox AKS.** `tailscaled --tun=userspace-networking` dans le sandbox de
la personne seulement, jamais sur le nœud. DENY_HOSTS hors tailnet reste en
vigueur. Tag public : `tag:sagax`.

**Téléphone.** Même flux en page poussée sur la pile Connections ; mêmes
états et mêmes libellés (catalogues en + fr).

**Captures.** `node scripts/capture/connect-apps-tailscale.mjs --out DIR`
(galerie `src/gallery/connect-apps.html?view=manage&tailscale=…`).

### 2.19 Appels téléphoniques dans la conversation

Ajouté le 2026-11-02 (parité structure Grok Bot, mots Sagax). Mesuré sur la carte
d'appel conversationnel et le consentement d'usage acceptable. Captures : galerie
`src/gallery/outbound-cards.tsx` et `src/gallery/phone-call-consent.tsx`.

**Consentement une fois (`PhoneCallConsentCard`).**
- Avant le premier appel placé pour la personne, une carte AskCard dans le fil : titre
  sur l'autorisation des appels pour ses bots, trois points d'usage acceptable, Accepter
  et Refuser. La réponse part via `answerCard` (libellé fixe que le serveur mappe) ; elle
  n'est jamais appliquée toute seule. Une fois réglée, la carte se plie en une ligne
  calme. Attribut `data-phone-call-consent`.

**Demande d'appel (`OutboundCard`, statut pending).**
- Titre « Appeler {nom} ? {numéro} » quand le nom est connu, sinon « Appeler {numéro} ? ».
  Objectif, durée max, langue, ouverture, instructions et boîte vocale derrière
  divulgation. Case de confirmation du numéro, puis Appeler / Annuler (Annuler = refuser).
  Rien n'est placé tant que le numéro n'est pas confirmé.

**Carte en direct (placé, pas encore de résultat, ou phase live).**
- En-tête « Appel téléphonique », pastille d'état (Composition / Sonnerie / En attente /
  En appel / Transféré), chronomètre depuis `liveStartedAt`, nom et numéro du destinataire.
  Composition et sonnerie : « En attente qu'ils décrochent ». Flux de transcription en
  direct (locuteur, texte), événements système (attente, DTMF, transfert) dans le même
  flux, repliable. Bouton Terminer l'appel : `POST /api/me/phone-calls/{id}/hangup`.

**Carte terminée (résultat présent).**
- Pastille Terminé avec la durée, ligne « Appel terminé · {numéro} », lecteur
  d'enregistrement si `recordingUrl` (élément audio, sélecteur de vitesse 1x), menu « … »
  pour télécharger l'enregistrement et copier la transcription, résumé / engagements /
  transcription complète comme avant.

Composants : `src/components/OutboundCard.tsx`, `src/components/PhoneCallConsentCard.tsx`.
Helpers purs : `shared/phone-call-live.ts`, `shared/phone-call-consent.ts`. Serveur :
`business/server/outbound/outbound-calls.ts`, contrôles mid-call, `server/routes/phone-call-consent.ts`.

#### Indicateurs du mode voix dans la barre latérale et le chat (#6260)

- La pastille verte de la rangée du bot indique la durée de l'appel. La puce dans
  l'en-tête d'un autre chat affiche la mascotte du bot en appel et sa durée, et ramène
  à l'appel.
- Sur la pastille de la rangée, quatre points blancs font une vague continue.
  L'amplitude suit les niveaux du micro et du bot quand le mode voix les fournit.
  Le mouvement réduit du système ou de l'app laisse les points allumés et immobiles.
- Galerie : `src/gallery/call-ui.html`.

### 2.20 Boutons de carte qui mènent quelque part, et fin de tour

Ajouté le 2026-11-02 (rapport : un bouton « Ouvrir le tableau des routines » a reçu « je
vais l'ouvrir », puis plus rien). Pas de nouvelle observation de Grok Bot : la règle
retenue suit son principe déjà noté ici, une carte agit, elle ne relaie pas. *À vérifier*
sur l'app au prochain audit.

**Bouton qui nomme un endroit.**
- Un bouton de widget qui ouvre un endroit de Sagax porte une action d'appareil :
  `open_page` (`routines`, `approvals`, `team_map`, `achievements`, `code`,
  `remote_sessions`), `open_routine` (`routineId`) ou `open_run` (`runId`). L'app
  l'ouvre tout de suite, comme `open_url` ouvre un lien ; la carte reste vivante.
- L'appui est ensuite noté comme le message de la personne, marqué fait
  (`deviceAction`), sans lancer de tour : le modèle le lit au tour suivant comme déjà
  fait et n'essaie jamais d'ouvrir une page qu'il ne peut pas atteindre.
- Code : `shared/widget.ts` (`widgetAppAction`), `src/components/widget/widget-device.ts`,
  `server/routes/bots-messages.ts`, `server/messages/replies.ts` (`transcriptText`).

**Fin de tour.**
- Un tour pour la personne se termine toujours par une réponse. Un tour qui finit sur
  une annonce (« I'll ... », « Je vais ... », « Let me ... ») sans appel d'outil après,
  ou sur des appels d'outils sans un mot, est repris une seule fois par une note interne
  courte : le faire maintenant, ou dire simplement que ce n'est pas possible.
- Jamais après une question à la personne, une carte ou un widget à répondre, un arrêt,
  un échec, une routine, un tour entre bots, un appel vocal, une boucle que le garde de
  boucle traite, ni sur le tour déjà repris. Inscrit au journal des étapes
  (`sagax.unfinished_turn`). Code : `server/turns/unfinished-turn.ts`.

### 2.21 Mémoire (page principale)

Ajouté le 2026-11-02 (correction de JC : Mémoire n'est pas une entrée du panneau de
droite ; c'est une page comme Automations et la carte d'équipe).

- **Où ça vit.** Menu du compte › Mon profil › Mémoire (#6476). Page qui remplit la colonne principale : en-tête
  avec titre, sous-titre gris, bascule Liste / Carte, recherche, Nouveau. Pas de panneau
  de droite pour cette surface.
- **Liste.** Colonne gauche : sources (bots, équipe, Perspicax), dossiers et corbeille.
  Corps : liste des notes, lecture, édition, sélection multiple, déplacer, supprimer avec
  annulation, arbre JSON pour les notes JSON.
- **Carte.** Même langage visuel que la carte d'équipe (zoom, pan, nœuds arrondis) :
  sources, dossiers et notes en nœuds ; liens `[[notes]]`, mêmes étiquettes et même
  dossier en arêtes. Un clic sur une note l'ouvre. iOS : inchangé sauf renommage du menu
  Outils si besoin.
- Code : `src/components/memory-manager/MemoryManagerPanel.tsx`,
  `MemoryMapCanvas.tsx`, `src/lib/memory-map.ts`.
- **Dans Mon profil (#6183, maquette version 12, D-20261202-016).** Mémoire est une vue du
  profil (#6476 : Mon profil est pour tout le monde, l'interrupteur a disparu), dessinée
  dans son cadre avec les blocs partagés (section 8.15).
  - **Rangée de titre.** « Mémoire », le nombre de notes dans la ligne grise, et UNE action
    principale, « + Nouvelle note », dont le menu réunit : Nouvelle note, Nouvelle note dans
    le dossier affiché, À partir d'un modèle, Nouveau dossier, Nouvelle collection. Une
    entrée impossible à cet endroit n'est pas listée.
  - **Barre d'outils.** Notes, Carte, Étiquettes, Qualité ; la pastille « Toutes les notes ▾ »
    remplace le panneau des sources : les mêmes listes, paliers et dossiers, chacun avec son
    compte, puis Ouvrir une note (Cmd+O) et ce que le dossier affiché permet (nouvelle note,
    renommer, supprimer, à quoi il est lié). La recherche garde ses opérateurs (en
    infobulle). Le « ⋯ » porte la vue nommée, Palier, Étiquettes, Auteur, Modifiée, Ordre,
    Effacer les filtres, puis Propositions à réviser, Importer, Actualiser et Corbeille.
    Vue, Modifiée et Ordre restent visibles. Chaque liste de choix défile sous son libellé.
  - **Liste.** Une carte de rangées : case à cocher, titre (une punaise si épinglée), une
    ligne grise (pastille et nom du palier, dossier, extrait), puis étiquettes, liens, auteur et
    date, et le « ⋯ » de la rangée. Sous 560 px de colonne, le groupe de droite passe sous
    le titre. La barre d'actions groupées apparaît à la première case cochée. Une
    proposition montre « À réviser », Refuser et Approuver ; une note archivée ou supprimée
    montre Restaurer. Une bannière annonce les propositions en attente.
  - **Un clic ouvre la page de la note (D-20261202-022).** Il n'y a plus d'aperçu sur le
    côté. La page : le titre, la ligne grise (où elle est, modifiée quand et par qui,
    comment une modification est gardée), UNE action principale (Modifier, ou Approuver pour
    une proposition), les pastilles (palier, étiquettes, Épinglée) et un « ⋯ » (Épingler,
    Déplacer, Voisinage sur la carte, Ajouter à une collection, Refuser, Supprimer). Le
    texte dans une carte, à côté des Propriétés, des Liens et des Rétroliens (sous le texte
    en dessous de 700 px de colonne). Modifier garde la page ; Enregistrer devient l'action
    principale. Échap et Cmd+[ ferment d’abord ce qui est ouvert dans la vue (sélecteur
    de notes, formulaire ou édition).
  - **Carte, Étiquettes, Qualité.** Les vues d'aujourd'hui, sous la même rangée de titre et
    la même barre d'outils, jusqu'à leur propre lot.
  - Code : `src/components/memory-manager/MemoryProfilePage.tsx` et ses parties
    (`MemoryProfileHeader`, `MemoryNewMenu`, `MemorySourcesMenu`, `MemoryProfileNotes`,
    `MemoryProfileRow`, `MemoryProfileNote`) ; l'état est celui de la page Outils
    (`useMemoryManagerState.ts`, `useMemoryList.ts`). Captures :
    `node scripts/capture/my-profile.mjs --gallery memory`. Test d'inventaire :
    `src/components/memory-manager/memory.inventory.dom.test.ts`.
  - Captures de référence pour les parcours de collection et de recherche (#6183) :
    création depuis une collection ouverte ([sombre](../screenshots/my-profile/memory-review-6328/new-collection-dark.png), [clair](../screenshots/my-profile/memory-review-6328/new-collection-light.png)),
    resélection d'une étiquette ([sombre](../screenshots/my-profile/memory-review-6328/repeat-tag-dark.png), [clair](../screenshots/my-profile/memory-review-6328/repeat-tag-light.png))
    et la page Outils > Mémoire d'avant #6476 ([sombre](../screenshots/my-profile/memory-review-6328/tools-notes-dark.png), [clair](../screenshots/my-profile/memory-review-6328/tools-notes-light.png)).

### 2.22 Messages d'un autre bot (boîte d'entrée du bot)

Ajouté le 2026-11-02 (JC : « tu as reçu plein de messages de Osprey, pourquoi tu ne
t'en occupes pas ? », et c'est pareil pour tous les bots). Comme Grok Bot : un bot traite
les messages de ses coéquipiers à leur arrivée et ne montre à la personne que ce qui a
besoin d'elle.

- **À l'arrivée.** Un avis à sens unique (`send_to_bot`) roule une fois dans son propre fil
  du bot qui le reçoit (inchangé). Quand ce tour finit, un bot en mode proactif est réveillé
  dans sa conversation : il voit le message et ce que le tour en a fait.
- **Regroupé.** Plusieurs messages dans une courte fenêtre (30 s, puis au plus un réveil
  aux 2 minutes et 12 à l'heure) donnent un seul réveil, donc un seul rapport.
- **Ce que la personne voit.** Une ligne de rapport dans la conversation du bot quand il y a
  quelque chose ; tout ce qui demande une décision (GO d'une écriture, approbation) est
  réuni dans **une seule carte**, jamais une carte par message. Une question posée dans le
  fil de l'avis arrive aussi en carte dans la conversation du bot qui l'a reçu.
- **Pas de ping-pong.** Une réponse au bot qui a écrit compte comme un saut ; la chaîne
  s'arrête à 3 sauts. Un bot ne répond pas seulement pour accuser réception.
- **Tous les bots.** Bot principal, bot d'équipe ou bot solo : même règle. Mode proactif
  désactivé : rien ne se réveille.
- **Les rangées « Aller à la conversation ».** Les pointeurs vers les fils d'avis se
  regroupent visuellement ailleurs (travail séparé) ; ils ne remplacent pas le réveil.
- Code : `server/proactive/proactive-wake.ts` (`peerNoticeEvent`, `PeerNoticeHops`,
  `PEER_WAKE_RULES`), `server/index.ts` (`offerPeerNotice`, rapport d'un avis à sens unique,
  `postInputRequest`).
- **Dans le chat, une seule forme dans les deux sens (#3581, lot 3, 2026-11-11).** Toute
  trace entre bots est la ligne de noms centrée (`NamesLine`, 12 px, encre secondaire, le
  visage de 16 px et le nom en encre neutre, mi-gras), jamais la demande citée ni une
  infobulle qui la cite : « Demandé par [visage] Bot B » pour une demande reçue (une remise
  reçue, et les copies gardées d'une demande d'un coéquipier ou d'un client IA, d'avant et
  d'après le changement), « Message de [visage] Bot B » pour un avis, « Réponse de [visage]
  Bot B » pour une réponse dont la demande est plus haut que la page. Une rafale se replie
  en une ligne : un nom par demandeur, dans l'ordre, les trois premiers puis « et N
  autres », et « · 5 demandes » quand il y a plus de demandes que de noms. Le nom ouvre les
  échanges de cette ligne, du plus récent au plus ancien (la demande, puis la réponse), dans
  la feuille bot à bot ; « Demande plus récente » et « Demande plus ancienne » passent d'un
  fil à l'autre. Un client IA a l'icône neutre d'agent. Un envoi (`send_to_bot`) rejoint la
  ligne « Messaged » ; son état n'y est dit que s'il a échoué ou t'attend. Deux réponses de
  coéquipiers relayées ou plus pour une demande = une rangée d'étape chacune (le visage de
  14 px, le nom, la première phrase) qui se déplie ; une seule reste la bulle. Toutes les
  cartes d'un chat (question, choix, approbation, résultat) ont la largeur de la carte
  d'approbation : toute la colonne des messages. Code : `src/lib/incoming-line.ts`,
  `src/components/HandoffRow.tsx` (`IncomingLine`), `src/lib/messaged-line.ts`.

---

### 2.23 Connexion Perspicax du compte

Décision remplacée le 2026-11-04 par JC. Un bot n'a plus de profils Perspicax
à configurer et l'éditeur n'affiche ni select « Agit comme », ni puce de rôle.
Chaque harness reçoit le mount fixe `perspicax`, échangé pour le compte de la
personne qui parle. Le compte peut détenir plusieurs rôles; `identity_switch`
et `profile_use` permettent de choisir un rôle pendant le travail, selon les
permissions réelles de Perspicax. La sélection et son catalogue d'outils sont
réinitialisés à chaque frontière de génération, puis rafraîchis après un
changement de rôle.

Code : `server/perspicax/perspicax-mcp.ts`,
`server/perspicax-mcp-bridge.ts` et les adapters de harness. Tests avec un
transport synthétique, aucun compte réel.

### 2.24 Chat de code (une tâche de code ouverte) et section Coding

Décision de JC (2026-11-03, refaite le 2026-11-05, #2099, puis le
2026-11-10, #3581) : une tâche de la section Coding du panneau du bot s'ouvre
comme un chat, là où est le chat. Il fonctionne comme Claude Code (une rangée
compacte par appel, qui se déplie), avec le look de l'application : les
rangées d'étape et les bulles du chat principal, jamais une police de
terminal, un point d'état, « ⎿ » ou « Bash(…) » hors d'un bloc de code.

- En-tête (une seule fois) : flèche Retour au chat, titre de la tâche, pilule
  du bot, un carré Arrêter tant qu'elle roule ; sous la barre, une ligne
  grise : dossier (jamais le chemin) et branche. L'état est dans la carte
  « Cette session » du panneau, avec les marques des rangées Coding : le
  spinner pointillé tant qu'elle roule, sinon l'icône de l'état (crochet vert
  fini, rouge échoué), puis l'étape en mots (« Running src/board tests »,
  jamais la commande brute).
- Chaque appel d'outil = la rangée d'étape du chat principal (`StepRow`, la
  même que les étapes avec Outils affichés) : 13 px, gris secondaire, aucun
  cadre, l'étape en mots, une cible plus pâle (un fichier ou un programme,
  jamais les arguments), la durée plus pâle, un chevron de 13 px qui déplie
  le détail sous un trait fin à gauche. En cours, les mots scintillent ;
  échoué, ils passent à l'encre danger ; fini, rien de plus (aucun point,
  aucun crochet). Une commande : « Ran src/board tests  11 passed · 1 failed
  4s » (ou « Exit 1 » en rouge) ; dépliée, la commande puis les 3 premières
  lignes de sa sortie dans un bloc de code, « … +N lines » pour tout voir,
  « Show less » pour replier. Une modification : « Edited a file  column.ts
  +14 -0 » (vert et rouge, police de l'interface), « Edited 3 files » pour
  plusieurs ; dépliée, le diff (un saut depuis la bande Changes l'ouvre). Les
  lectures d'affilée : « Read 3 files  a.ts, b.ts, c.ts », sans détail. Une
  commande d'attente (sleep, pgrep) : « Waited », gris tertiaire, rien à
  déplier. Tout autre outil : la rangée `ToolActivity` du chat principal.
- Messages : celui de la personne = la bulle de droite du chat, celui du bot
  = une bulle de bot (18 px de rayon, 12 px sur 7 px, 13 px). La police
  monospace reste dans un bloc de code, un diff, un chemin, une branche et un
  identifiant de commit.
- Bande Changes au-dessus du compositeur : « N files changed +A -R » (déplie
  la liste ; un clic saute au diff et l'ouvre), le dernier compte de tests, la
  branche, le commit, la PR (ouvre le navigateur).
- Pied : le compositeur de suivi, toujours visible (aucun bouton Continuer,
  aucun Fermer le chat, aucun Open thread). Échap revient au chat.
- Section Coding du panneau du bot (`AgentRows`) : la liste d'agents de Claude
  Code. Une rangée par tâche ou agent lancé : « ○ » qui tourne (« ● » fini,
  rouge échoué), tag « @Marc », titre, à droite « 20m 58s · ↓ 102k tokens » ;
  deuxième ligne = l'étape en mots puis « repo · branche » ; Stop sur la rangée.
  Au-delà de 5 : « ↓ N more ». Un clic ouvre le chat de code dans la colonne
  du chat, jamais un panneau latéral.
- Dans le chat unifié (#3581, lot 3), une tâche en arrière-plan qui roule =
  la rangée d'étape du chat (`StepRow`), police de l'interface : « Working in
  the background », le titre de la tâche en cible plus pâle, la durée, le
  petit Stop rond (« Waiting for a free slot » en file, « Waiting for your
  answer » quand elle demande, sa question reste dessous). Finie, la rangée
  disparaît : sa réponse dit la même chose. La réponse à une demande de la
  personne reste une bulle entière sous la citation de sa demande, sans
  étiquette ; la réponse d'une tâche que le bot a ouverte lui-même = une
  rangée d'étape (le titre, puis la première phrase) qui se déplie sur la
  réponse entière. Une tâche de code = la carte compacte du chat (`AskCard`,
  la forme du résultat de routine) : l'icône code (le spinner pointillé tant
  qu'elle roule), le titre, l'heure, le résultat court sur deux lignes, l'état
  tant qu'elle n'est pas finie, la branche (monospace) et le lien de la PR,
  « Details » ouvre le chat de code, « Stop » tant qu'elle roule. Le détail
  reste dans la rangée Coding.
- Chemins et identifiants : relatifs au dossier de la tâche, sinon les deux
  derniers segments ; aucun UUID.

Code : `src/components/coding/CodingChat.tsx`, `ToolLine.tsx`, `CodingDiff.tsx`,
`src/components/bot-settings/AgentRows.tsx`, `src/components/ParallelTaskCard.tsx`
(mode unifié), lecture pure dans `src/lib/coding-chat.ts` (`stepWords`,
`humanStep`, `previewLines`). Captures : `node scripts/capture/coding-chat.mjs`
(galeries `src/gallery/coding-chat.html`, `bot-panel-coding.html`). iOS et
Android : la section Coding liste les tâches en cours seulement ; le chat de
code y reste à porter.
- Section Coding d'un bot orchestrateur (#3462, refait par #3575) : seule cette
  section change, et elle reprend 1:1 les rangées Coding déjà là, dans la même
  carte, au-dessus des rangées propres du bot. Aucune grille de mascottes,
  aucune barre de progression, aucun point sur une mascotte, aucun chiffre
  aligné à droite. Un travail = la même rangée (`CodingSessionRow`) : l'icône
  d'état des rangées existantes (spinner pointillé en cours, crochet vert
  fini, main d'attente, triangle d'avertissement quand le tour est silencieux
  depuis 3 min), le titre complet, puis une seule ligne grise : la petite
  mascotte du bot qui travaille (16 px, son vrai avatar) et son nom, la
  progression (« 2/5 ») et sa dernière action (« il y a 20 s », « silencieux
  depuis 6 min », « attend l'ordinateur »), puis le chevron. Un clic déplie :
  une ligne grise « 39 min · 16,7M tokens » (durée et tokens, une seule fois),
  puis les étapes, la même rangée décalée d'un cran (icône sous le titre du
  travail), chacune avec la mascotte et le nom de son bot dans sa ligne grise ;
  étape à venir = horloge, non cliquable ; « ↓ N more » après 8. « Fini
  aujourd'hui · N fusionnés » est la même rangée, sans ligne grise. L'en-tête
  « 3 au travail · 1 silencieux » reste. Un clic sur une étape ouvre le chat de
  code de ce bot, tel qu'aujourd'hui, avec une ligne « travail · étape 2 sur 3
  · dernière action… » sous la barre ; le compositeur écrit à ce bot ; le chat
  de l'orchestrateur reçoit une ligne discrète « Tu as écrit à [visage] bot ».
  Flux coupé : aucun avertissement de silence. Captures :
  `node scripts/capture/team-work.mjs` (galerie `bot-panel-team-work.html`).

---

### 2.25 Écoute d'une conversation (#4100)

Ajouté le 2026-11-14 (structure de la référence, mots Sagax). Captures du lot à côté de la
carte d'appel en direct (2.19).

**Départ.** Dans le chat d'un bot (jamais une salle), le menu + du compositeur offre
« Écouter une conversation ». Le système demande ses propres permissions la première fois
(micro ; sur le bureau, le son de l'ordinateur) ; aucune carte de consentement de l'app.
Sans transcription vocale configurée, l'entrée ouvre la carte des clés, comme la dictée.

**Carte flottante (`ListeningCard`).** En haut de la transcription, sous la barre d'en-tête,
dans la pile des bannières (après la carte d'appel vocal). Surface de carte compacte du chat
(`bg-composer`, `ring-composer-ring`, `rounded-3xl`, largeur de la colonne, max 720 px) :
avatar du bot (32 px), point rouge (`bg-danger`, pulsation, coupée en mouvement réduit) et
« Écoute de la conversation », la source entendue en tertiaire (« Micro » ou « Micro et son
de l'ordinateur »), la ligne la plus récente dessous en secondaire (locuteur en gras). À
droite : le contrôle de chat (bulle, bascule entre la transcription en direct et la
conversation) et le bouton d'arrêt rond rouge (carré plein blanc), le rouge d'enregistrement
de la barre d'appel. Sous l'en-tête, la transcription en direct dans la boîte inset des
lignes d'appel (`TranscriptLines`, partagée avec `OutboundCard`) : étiquette du locuteur en
secondaire, texte dessous, la ligne en cours en gris secondaire jusqu'à ce qu'elle soit
finale. Le compositeur reste dessous et fonctionne. Sur un autre appareil de la même
personne, la carte suit la session par sa ligne (dernière ligne, Arrêter), sans contrôle de chat.

**Ligne dans la conversation.** Une seule ligne par session, mise à jour en place
(`AskSettledLine`). Pendant l'écoute, la ligne ne dessine rien : la carte flottante le dit
déjà, une seule fois. Une fois la session finie, elle montre « Écouté 24 min, 3 interlocuteurs » avec « Transcription », qui déplie la transcription
complète en lecture seule (même boîte inset). Les apps publiées et le téléphone lisent le
texte simple de la ligne.

**Ailleurs dans l'app.** Point rouge sur la ligne du bot dans la barre latérale ; pastille au
bas de la barre latérale quand un autre chat est à l'écran (retour, Arrêter) ; puce dans
l'en-tête pour les fenêtres trop étroites. Le son de l'ordinateur refusé par le système : une
ligne sur la carte avec « Ouvrir les réglages ».

Composants : `src/components/ListeningCard.tsx`, `src/components/TranscriptLines.tsx`.
Logique : `src/lib/listening/` (session, canal, locuteurs, lignes). Serveur :
`server/listening/`, `server/routes/listening.ts`.

## 3. Cursor : ce qu'on retient

Repères tirés de ce qu'on sait publiquement de Cursor, utiles pour les surfaces de
travail (code, journal, réglages longs). Les noms exacts de sections et les raccourcis
sont *à vérifier* avant de les citer à l'écran.

- **Réglages en colonne** : une fenêtre de réglages propre à l'app, colonne de sections à
  gauche (général, modèles, règles, outils et MCP, indexation, réseau, bêta : *à
  vérifier*), pages de rangées « libellé et aide à gauche, contrôle à droite ». C'est le
  même patron que 2.5.
- **Palette de commandes** : une boîte de recherche au centre haut, ouverte au clavier,
  qui liste commandes, fichiers et réglages avec leur raccourci à droite. Chez Sagax :
  `palette-commands.ts`, ⌘K. Toute action d'un menu doit aussi être dans la palette.
- **Panneau d'agent** : la conversation avec l'agent vit dans un panneau latéral à côté du
  travail, pas dans une fenêtre ; on choisit le mode et le modèle depuis le compositeur ;
  les étapes de l'agent sont des lignes repliables. Correspond à notre panneau et à la
  vue partagée.
- **Revue des changements** : un diff par fichier, en ligne, avec Accepter et Refuser par
  bloc et pour tout ; rien n'est appliqué sans le geste de la personne. Patron à suivre
  pour toute modification proposée par un bot (page, mémoire, réglage, règle).
- **Clavier d'abord** : raccourcis affichés dans les menus et les info-bulles, Échap
  recule, navigation aux flèches dans les listes.
- **Calme et dense** : thème sombre presque neutre, icônes monochromes fines, texte de
  12 à 13 px, couleur réservée aux états (ajout vert, retrait rouge, avertissement
  jaune), aucune ombre dans le contenu.

---

## 4. Langage visuel

Les valeurs vivent dans les jetons de l'habillage (`src/styles.css`, `skins.ts`) ;
ne jamais coder une couleur, un rayon ou une ombre en dur dans un composant.

### Espacement

- Échelle de 4 px : 4, 8, 12, 16, 24, 32. Rien entre deux.
- Carte : 16 de marge intérieure. Entre deux cartes d'un groupe : 24 avec le libellé
  du groupe. Gouttière de page : 24 au bureau, 16 pt à l'iPhone (cartes à environ
  16 pt du bord).
- Rangée : environ 40 px au bureau (56 avec deux lignes et avatar), environ 48 pt à
  l'iPhone. Boutons ronds : 36 px au bureau, 44 pt de cible à l'iPhone.

### Typographie

- Geist (Geist Mono pour le code et les chiffres en colonne). iPhone : la police
  système quand l'habillage ne la remplace pas.
- Tailles fermées (bureau) : 11, 12, 13, 14, 16, 20, 28. Corps 13 ou 14 ; libellé de
  groupe 12 gris ; titre de page 20 ; titre de page publiée 28.
- Hiérarchie par la taille et la couleur (encre, encre secondaire, encre tertiaire), pas
  par le gras. Gras réservé à la question d'une carte et aux titres. Casse de phrase
  partout, jamais de capitales pour un libellé.

### Rayons, bordures et ombres

- Rayons par jeton : petit pour les puces, moyen pour les champs, grand (12 à 16) pour
  les cartes et les bulles, plein pour les pilules et les boutons ronds. Hibou 98 est
  carré, c'est voulu.
- Une carte au repos n'a pas d'ombre. Elle se détache par un ton de surface plus clair
  (sombre) ou plus foncé (clair), au besoin un filet très faible.
- Ombre seulement sur ce qui flotte : menu, popover, compositeur, feuille, pastille
  flottante. Tout popover porte `popover-surface`.
- Pas de bordure autour d'une rangée dans une carte : un filet entre les rangées, ou
  rien.

### Couleur

- Gris par défaut. Une seule couleur d'accent par écran pour l'action principale.
- La couleur du bot sert à ce qui est à lui : bouton voix, interrupteurs de son panneau,
  pastille de nouveaux messages.
- Bleu système pour les liens d'action dans une carte et pour l'interrupteur allumé de
  l'habillage de base. Sous une couleur, un duo-ton, une ambiance ou une couleur sur
  mesure choisie par la personne, l'interrupteur allumé prend cet accent, à la
  luminosité qui porte le pouce blanc à 3:1 (M-20261119-073, `switchColors` avec
  `follow`, `src/styles/skin-switch.css`).
- Un texte posé sur un accent plein ou un dégradé prend `text-accent-ink`, calculé
  pour 4,5:1 sur chaque arrêt, jamais un blanc fixe (M-20261119-073,
  `src/lib/accent-ink.guard.test.ts`).
- Rouge seulement pour le destructif et l'échec. Vert pour en ligne et réussi. Orange
  pour en attente et pour l'étoile du bot principal (toujours orange, dans tout
  habillage).
- Contraste : 4,5:1 pour tout texte (aide et indices compris), 3:1 pour icônes, coches,
  anneau de focus et bordures de champ (`pnpm check:contrast`).

#### Encre et interrupteur mesurés sur Grok Bot (2026-11-07)

Valeurs lues dans le bundle de Grok Bot (thème Sand) et vérifiées par échantillonnage
de pixels sur une capture côte à côte du panneau Upcoming. Sagax les reprend telles
quelles dans les habillages Pulsatrix, Studio et Atelier.

| Jeton Sagax | Sombre (Grok Sand Dark) | Clair (Grok Sand Light) |
|---|---|---|
| `--color-ink` (text/primary) | `#f5f5f5` | `#1c1c1c` |
| `--color-ink-secondary` (66 % / 68 %) | `#f5f5f5a8` | `#1c1c1cad` |
| `--color-ink-tertiary` (54 % / 56 %) | `#f5f5f58a` | `#1c1c1cad` (Grok `#1c1c1c8f` tombe sous 4,5:1 sur fond clair) |

- Pixels mesurés sur fond de carte `#1d1d1d` : titre `#f3f3f3`, sous-titre `#aaaaaa`,
  identiques des deux côtés une fois l'encre alignée.
- Lissage du texte : Grok Bot dessine en `-webkit-font-smoothing: antialiased`. Le
  lissage par défaut (sous-pixel) épaissit les fûts sur macOS et rend la même encre plus
  blanche et plus grasse : `body` reprend `antialiased`.
- Interrupteur (taille `md` par défaut de Grok Bot) : piste 32 × 20 px, rayon plein,
  pouce rond de 16 px à 2 px du bord, course de 12 px, ombre `0 1px 2px`. Sagax avait
  44 × 20 avec un pouce en pilule de 26 × 16.

### Mouvement

- Un seul langage (M-20261210-020), des jetons seulement (`src/styles.css`,
  `src/lib/motion.ts`) : court `micro` 120 ms (survol, pression, couleur, menu ou
  popover qui apparaît), moyen `ui` 200 ms (fenêtre, panneau, barre latérale, onglet,
  carte qui arrive dans la conversation), long `enter` 320 ms (feuille, page, toast
  qui apparaît). La sortie prend le pas plus court que l'entrée. Un menu ou un
  popover sort en `instant` 50 ms. Courbes : `--ease-out-quint` (arrivée ordinaire),
  `--ease-emphasized` (arrivée qui mérite un temps de plus : fenêtre, page, réponse),
  `--ease-exit` (sortie), `--ease-standard` (changement d'état dans les deux sens),
  `--ease-spring-out` (chaque jambe du ressort du panneau du bot). Pas de rebond, sauf à
  l'ouverture d'un bot : le panneau du bot arrive avec un léger ressort, voir 2.3
  (D-20261204-019). Le test `scripts/testing/motion-tokens.guard.test.ts` refuse une
  durée ou une courbe brute ; les mascottes, le film d'accueil et une célébration
  gardent leur propre rythme.
- Ce qui bouge : chevron qui tourne, panneau qui glisse, pastille qui apparaît en fondu,
  scintillement d'une étape en cours, mascottes vivantes. Les actions d'un message
  apparaissent en fondu sous le pointeur (`micro`, sortie `instant`) et tout de suite au
  clavier ; une image jointe apparaît en fondu une seule fois (`ui`) (#11692). Seulement `transform` et
  `opacity` pour une surface qui arrive ou repart.
- `prefers-reduced-motion` (ou le réglage de l'app) : rien ne bouge ; une surface qui
  glissait ou grandissait (menu, popover, carte, panneau, fenêtre, réponse) apparaît en
  fondu court (`--transition-duration-fade`, 120 ms, jamais réduit à zéro).

### Densité et états

- Survol : un fond `hover` à peine visible sur la rangée entière ; les actions de rangée
  apparaissent. Pressé : un ton de plus (iPhone : légère réduction d'échelle et retour
  haptique). Focus clavier : anneau de 2 px au jeton `focus`, toujours visible au
  clavier, un seul à la fois ; sur une rangée de la barre latérale il est dessiné 2 px
  à l'intérieur, pour que la liste ne le coupe pas (#11692). Choisi : pilule ou carte remplie, jamais seulement une couleur de texte.
- Désactivé : opacité réduite et une info-bulle qui dit pourquoi.
- Barres de défilement en superposition, sans gouttière (section 8.7 « Overlay
  scrollbars »).

### Thème sombre

- La référence est d'abord sombre : fond presque noir et neutre, surfaces en deux ou
  trois paliers plus clairs, encre presque blanche, encre secondaire grise. Pas de bleu
  marine ni de teinte forte dans le fond par défaut.
- Encre de l'habillage par défaut : celle de Grok Bot, `#f5f5f5`, jamais le blanc pur ;
  encre secondaire `#f5f5f5a8` (voir « Encre et interrupteur mesurés »). Le nom du bot dans son panneau est en poids moyen,
  pas en gras.
- Pastille d'en-tête du bot (chat, session Coding) : 40 px de haut, pilule pleine au
  fond `elevated`, mascotte d'environ 22 px, nom en 15 px, 8 px de marge à gauche et
  14 px à droite.
- Chaque écran se vérifie en clair et en sombre, et dans au moins un habillage autre que
  celui par défaut.

---

## 5. Ton des mots

- Français du Québec d'abord, termes techniques en anglais quand c'est le mot courant.
  Tutoiement dans l'app de la personne.
- Casse de phrase. Phrases courtes. Aucun tiret cadratin ni demi-cadratin.
- Un bouton dit ce qui va arriver (« Réinitialiser l'ordinateur »), la confirmation ce
  qui est arrivé (« Ordinateur réinitialisé »).
- Un sous-titre résume l'état avec des points médians : « examen auto actif · 20 règles »,
  « jours de semaine à 8 h 30 · en pause ».
- Une aide sous un réglage dit la conséquence, pas la définition.
- Les notes de confiance disent clairement ce que le bot voit et ne voit pas.
- Jamais d'identifiant technique, de nom d'outil, de chemin interne ni d'expression cron.
  Un nom manquant devient un mot simple (« bot supprimé »).
- Une erreur dit quoi, pourquoi et quoi faire, en une ou deux phrases.
- Les noms Grok Bot et Cursor ne paraissent jamais à l'écran ni dans un nom de fonction
  de Sagax.

---

## 6. Liste de contrôle avant de dire « c'est au niveau »

Un agent coche chaque point, avec preuve, avant d'écrire qu'une interface atteint la
barre. Un point qui ne s'applique pas se dit, il ne se saute pas.

1. La surface est décrite dans ce fichier ; sinon, la section a été ajoutée dans la même
   PR.
2. Chaque information et chaque action de l'écran d'avant a une place (liste avant et
   après jointe).
3. Chaque option n'existe qu'à un endroit ; les autres surfaces y mènent par un lien.
   Un état se dit une fois. Une approbation se traite dans sa carte de conversation
   (D-20261208-096). Les autres demandes épinglées gardent une seule surface (#3681).
4. Aucune fenêtre modale hors confirmation destructive ou exception listée (principe 5) ;
   le choix panneau, vue ou popover suit le tableau du principe.
5. Seuls les composants partagés (réglages, cartes, rangées, pilules, cartes de
   question, popovers) sont utilisés ; aucune couleur, aucun rayon, aucune ombre en dur.
6. Une seule action principale par écran, à l'accent ; le destructif en rouge, avec sa
   conséquence écrite.
7. Espacements sur l'échelle de 4, tailles de texte dans la liste fermée, casse de
   phrase, aucun libellé en capitales.
8. Cartes sans ombre au repos ; ombre seulement sur ce qui flotte.
9. Survol, pressé, focus clavier, choisi et désactivé vérifiés ; tout se fait au clavier,
   Échap recule, la palette connaît l'action.
10. États vide, chargement, erreur et hors ligne dessinés ; une section vide disparaît.
11. Aucun UUID, nom d'outil, chemin interne ni cron à l'écran ; textes en français et en
    anglais, sans tiret cadratin ni demi-cadratin (`node scripts/generate-locale.mjs --check`).
12. Contraste mesuré (`pnpm check:contrast` si une valeur de palette a bougé).
13. Captures headless, jamais de fenêtre visible sur le poste du propriétaire : bureau
    large, 700 px et 390 px ; clair et sombre ; français et anglais ; iPhone au simulateur
    si l'écran existe sur iOS. Comparées à une page voisine existante (mêmes marges,
    mêmes alignements).
14. Le parcours principal a été essayé pour vrai (pas seulement les tests unitaires).
15. iPhone et iPad suivent le même rangement, ou l'écart est écrit dans la PR.
16. Aucun élément ajouté réservé à un admin pour ce qui reste dans l'environnement de la
    personne.
17. Tests des fichiers touchés seulement ; la passe complète attend la coupe de version.

---

## 7. Comment étendre ce fichier

- Ajouter une surface sous la section 2, au même format : bureau, puis iPhone, puis les
  pointeurs vers `docs/code/` ou le code qui la tiennent. Une règle d'apparence va dans la
  section 8, sous sa surface ; `AGENTS.md` ne garde que les règles courtes.
- Décrire, ne pas recopier : pas de texte d'interface tiers recopié en bloc, pas de
  capture de ces apps dans le dépôt, pas de chemin vers des captures privées.
- Une mesure fine (taille en pt ou en px) dit d'où elle vient (audit daté) ; sinon,
  « à vérifier ».
- Retirer « à vérifier » seulement après une observation directe, datée dans le texte.

## 8. Règles d'apparence par surface

### Joindre le Dot (#8716)

Sur Mac, le profil du bot offre « Afficher dans la barre de menus ». Le
raccourci du panneau reste actif quand l’icône est masquée. Les raccourcis
clavier du groupe Dots permettent de changer ⌘ . Le panneau montre le bot
et Appeler, le champ pour écrire, puis Lire le fil et Dicter. Le fil prend
la place des actions sur demande. En appel, fermer le panneau réduit
l’appel et le bouton rouge le termine.

Le widget iPhone et iPad montre le portrait et le nom, puis Écrire, Dicter
et Appeler. Il ne montre aucun message. Le raccourci ouvre le champ par
défaut. Sur la montre, Lire le fil précède la dictée et le téléphone. Une
réponse non envoyée reste disponible avec Réessayer.

### Voix dans la Barre rapide sur Mac

Le micro garde le geste du compositeur et la dictée reste dans le champ.
Le bouton rond ouvre l’appel du bot dans la même barre. La mascotte et
les points précèdent les commandes de la barre d’appel. La bulle ouvre un
champ pour écrire pendant l’appel. L’engrenage ouvre la carte de réglages
vocale existante. Échap réduit la fenêtre à une pastille sous la barre des
menus. Le micro, le raccrochage et le retour à l’appel y restent accessibles.
Un refus du micro ou du compte laisse le champ disponible. Une perte de
connexion offre de réessayer dans la barre.

La barre se déplace à la souris. On la saisit par son corps, jamais par le
champ, un bouton, la mascotte, une puce ou le texte de la réponse. Le pointeur
y montre une main ouverte, puis fermée pendant le déplacement. Ce qui
s’affiche sous la barre la suit et s’agrandit à partir d’elle. La pastille
d’appel garde sa place sous la barre des menus. À chaque ouverture, la barre
revient au centre de l’écran où se trouve le pointeur.

Les règles d'apparence de `AGENTS.md` vivent ici depuis #3292, une section par
surface. Le texte de chaque surface est la description du code, gardée en
anglais telle qu'elle était. Une règle de cette section l'emporte sur une
description de `docs/code/`. Toute PR d'interface lit cette section et passe la
porte UX (section 6).

### 8.0 Titre du bot

- Partout où le nom d'un bot paraît avec son titre (accueil du chat neuf,
  groupe, Coding, profil, routines, barre latérale, tuiles
  épinglées, rangées) : le nom, puis le titre dessous, plus petit, en gris
  secondaire, en texte simple. Jamais de pastille, d'étiquette ni de contour
  (décision du propriétaire, 2026-11-06, confirmée le 2026-11-07).
- Exception, la pilule de l'en-tête du chat (`PillName`, chat d'un bot, salon,
  fenêtre de Coding ou d'échange) et la rangée d'un bot dans la barre latérale
  (`BotRoleTag`) : « Nom · Titre » sur une ligne, comme la référence côte à côte
  (#4093, le propriétaire 2026-11-12), sans contour ni fond, le titre coupé
  le premier ; l'aperçu du dernier message reste dessous. Dans la pilule, le
  nom, le point et le titre ont la même taille, la même graisse et la même
  encre (14/20 medium, encre primaire : #4163, le propriétaire 2026-11-13,
  mesuré sur la référence) ; dans la rangée de la barre latérale, le titre
  reste en 14 regular gris secondaire. Sous une tuile épinglée, le titre reste dessous, en texte simple.
- L'en-tête du panneau du bot suit la même forme jointe que la pilule
  (`PillName`, #4151, le propriétaire 2026-11-13, côte à côte avec la
  référence) : « Nom · Titre » sur une ligne, en 17/24 medium, encre primaire,
  centré, le titre coupé le premier, les deux restent modifiables sur place
  (voir 2.3).
- Un correctif de cet élément balaye toutes les surfaces qui le dessinent, pas
  seulement celle de la capture.

### 8.0 bis Pied de la barre latérale

- Le pied est la même rangée que la rangée de profil du haut : avatar rond de
  36px (les initiales en 14px medium quand il n'y a pas de photo), nom
  complet en 14/20 medium, sans pastille de fond ; à droite, un bouton rond
  séparé avec l'icône grille d'apps, qui ouvre Connections ; une mise à jour
  qui se télécharge, se prépare ou s'installe est un bouton rond du même
  genre. Une mise à jour téléchargée n'est plus dans le pied : elle est la
  première rangée du menu du compte, et un point sur l'avatar (#4093, la
  référence). Pas d'animation au survol, pas de logos qui se chevauchent
  (décision du propriétaire, 2026-10-27 ; poids medium mesuré sur la
  référence, #4093).
- Le badge des routines actives est au bord droit de la rangée, centré, jamais
  sous le nom.

### 8.1 Barre latérale

#### Sidebar look (owner's reference window, 2026-10-11 and 2026-10-12)

The owner compared Sagax with an upstream window side by side and asked
for the sidebar to look like it, keeping every Sagax feature; a second pass
measured that window (a 2x capture) and matched it. The plus glyph,
sentence-case headers and title-free rows are upstream main's own; the
rest comes from that window (upstream main at 83c10b3 draws pinned bots as
rows or bare circles and marks its Chief of Staff with a crown). Keep
these, covered by `Sidebar.header.test.ts`, `Sidebar.head.layout.test.ts`,
`Sidebar.simple-mode.test.ts`, `SidebarSectionHeader.test.ts`,
`SidebarBotListItem.test.ts`, `PersonLabel.test.ts`, `PrimaryBot.test.ts`
and `sidebar-logo-preferences.test.ts`:

- Head: the round search and New (`Plus`) buttons, 36px circles 8px apart,
  drawn like every round control of the top bar (see "Round controls and
  the chat pill" below, #4163): the reference's elevated fill, a faint ring,
  the glyph in the primary ink, never a dimmer grey on the rail.
  New still opens the compose-to picker (which holds Create new Bot). With a
  title bar (macOS inset lights, or the browser's stand-in dots) and no
  logo, they sit in the title bar's own row (`SIDEBAR_TITLE_ROW`, `pr-4`),
  whose height is the frame's shared header height (`--app-topbar-height`,
  56px): the circles sit 10px under the window's top edge, like every other
  round control of the top row (owner, 2026-11-25, #5379), and the tiles
  start right under. The logo
  (Settings > Appearance > Sidebar logo) is off unless turned on (`"1"`);
  with it on, or without a title bar, the brand row under the inset strip
  holds them as before (`SIDEBAR_HEAD_ROW`, the chat header's 56px).
- Pinned tiles (the Primary Bot among them when pinned): 95px wide, their
  height set by what they hold (6px over a 60px portrait, 6px to the name
  12/16, 4px to the role 12/16, 4px under: 112px with a role, 92px
  without), 4px apart and centred as a group, 12px under the head; the
  name 12px in the primary ink, the bot's title as
  plain secondary-grey text under the name on one centred line cut with an
  ellipsis, never a tag, a pill or an outline (the owner's rule of 2026-11-06; see "Titre du bot" in docs/design/ux-reference-grokbot-cursor.md). The
  tile's corners are 12px (owner's configuration; default 10); the
  selected tile is a card in `--color-sidebar-card` (7% of the rail's
  ink over the rail: #222222 on Midnight). Sagax's wording stays: Primary
  Bot, and the bot's own title.
- The Primary Bot star's ring and the sharer badge's (`.avatar-cutout`) take
  the fill under them: the row or tile sets `--avatar-wash` beside its own
  hover or selected fill (#11694). A tile's hover is the rows' full wash.
  A status dot on a sidebar avatar (`.status-dot-cutout`) takes it too, ring and
  hole (#11701).
- The Primary Bot star (`PrimaryBotBadge`): a quarter of the avatar (16 on a
  tile), tucked into the corner of the avatar's box, ringed in what it sits
  on (the card colour on a selected tile), orange `#f48a29` in every skin
  (`--color-primary-badge`, a deeper orange on the light rails, its disc
  held to 3:1 on the rail in `scripts/check-skin-contrast.mjs`), never the
  skin accent (#188 had made it grey or navy in some skins).
- Sidebar bot rows keep the activity dot at the bottom left of every avatar.
  The Primary Bot star and the shared bot owner’s portrait keep the bottom right.
  Working bots show the same dots below their title (#5232).
- Section headers (group titles, #4093, measured on the reference in the
  owner's configuration, see "Shell by window width"): the name
  first, in sentence case, 13/18 regular in the secondary ink, 30px tall (8px
  over, 6px under, 8px aside, 6px corners), then the attention marks, then
  one 16px seat at the row's end: the folded group's row count (so a folded
  group is never mistaken for an empty open one, #1664), and in its place on
  hover or keyboard focus a chevron (`ChevronRight`, turned down while open,
  `data-section-chevron`); a click folds and `aria-expanded` says which way.
  The small capitals rule (`.sidebar-section-label` uppercase) is gone; the
  class stays as Hibou 98's hook.
- Mascots (a shape in a row, on a pinned tile, in the rail; #5404): sharp and
  alive. A shape fills its portrait by being laid out 1.6 times larger
  (`avatarFillBox`), never by a CSS transform: a body in a material is a
  canvas painted at its laid-out size times the device pixel ratio, and a
  transform stretched it. It lives as the large mascot does (idle life, the
  six states from the bot's activity), only while on screen, still under the
  bot's Motion setting or `prefers-reduced-motion`; at most twenty live at
  once, more than a window of the usual height shows (every mascot on screen
  lives there, the pinned tile always), the others at rest taking turns
  past that (`shape-alive.ts`, `docs/mascots.md` "Sharp and alive in the
  sidebar"). A row's drawing stops 1px short of the name. Covered by
  `scripts/testing/sidebar-mascot-quality.e2e.test.ts`.
- Rows (comfortable): 54px tall, 8px padding, 12px corners, a 36px portrait
  10px before the text (#4093, the owner's configuration); the name 14px
  medium, then " · Title" on the same line, 14px regular
  in the secondary ink, never a tag, a pill or an outline (#4093, the owner's
  side by side of 2026-11-12; see "Titre du bot"), then 1px lower the last
  message 13/18 under it on every row (a question card with no title reads as its
  first question, #4093). Compact density (quiet rows) is this app's own
  choice and keeps only the name and what happens now. Group and people rows
  share the inset and the 36px box (a room's stacked mascots fit inside
  it; a room with its own picture shows it there, round, in place of the
  stack, M-20261207-033), so every row's avatar and name start at one x in every density;
  people rows keep their custom label (a Sagax feature upstream does not
  have). A room is one conversation like a bot: no thread list under its
  row and no thread picker in its header (unified chat: see "One conversation: THE rule"; the owner's rule of 2026-11-05, #2098). The row actions show on
  hover or focus only, and on touch screens.
- Midnight's rail secondary ink is `#fcfcfca1` (#a5a5a5 on the rail, the
  window's preview and header grey); the default skin stays Pulsatrix.
- iOS: the iPad desktop shell (`ios/App/Desktop/DesktopSidebar*.swift`,
  `DesktopTheme.swift`) mirrors the head (no logo), tiles, and rows; its
  section headers still show the folded item count (web uses the chevron
  instead, #1664).

#### Sidebar by window width (2026-11-01, measured again for #4093)

Below 640px (`sm`) the sidebar is a drawer (`AppSidebar.tsx`: menu button,
scrim; drawer classes are `max-sm:` only). From 640 to 703px it is the icons
rail automatically; from 704px (the reference's rule: a 280px sidebar beside
a conversation of at least 424px, `SIDEBAR_DEFAULT_WIDTH +
SIDEBAR_CHAT_MIN_WIDTH`) the person's density. The automatic rail
is drawn by `effectiveSidebarDensity` and never saved: no edge, no "full
sidebar" toggle, ⌘B inert there; widening restores the saved density. The
breakpoints live in one place (`src/lib/sidebar-preferences.ts`:
`SIDEBAR_DRAWER_BELOW`, `SIDEBAR_AUTO_RAIL_BELOW`, `SIDEBAR_RAIL_WIDTH`,
`SIDEBAR_DEFAULT_WIDTH`, `SIDEBAR_CHAT_MIN_WIDTH`); the drawer's equals
Tailwind's `sm`, and room for the drawer button stays `sm:` (not `md:`). The rail
foot (`SidebarRailFoot`) holds the rail's controls, as the reference's rail
does at its bottom: search and New (the head's own buttons at full width),
an update in progress, routines, round apps grid, avatar (a downloaded
update is the account menu's first row and a dot on the avatar). The rail's
top holds no control.
Tests: `src/components/AppSidebar.layout.dom.test.ts`,
`src/lib/shell-parity.test.ts`; captures `node scripts/capture/sidebar-rail.mjs`
(gallery `src/gallery/app-shell-sidebar.html`, `?parity=1&update=1` for the
shell compared with the reference).

#### Shell by window width (#4093, measured 2026-11-12)

The owner put this app beside the reference app and asked for the same
reaction to resizing: the sidebar, the conversation, the composer, and the
account menu. The values below were read from the reference app's own layout
constants and stylesheet (values only), then this app was set to them. The
reference's window stops at 512px; below 640px this app keeps its drawer, the
phone layout.

One configuration for every value (re-measured 2026-11-12): the one the
owner's side by side screenshots were taken in, the reference with its own
typeface and its 15px chat prose both on. Its theme builder then adds two
root overrides on top of the default stylesheet. With the typeface: the
sidebar row's 10px from the portrait to the text (default 8), 1px between
its two lines (default 0), 12px row and tile corners (default 10), the
prose's 22px line and 18px bubble corners, 32px menu rows with 6px from a
row's glyph to its text (default 30 and 4; re-measured 2026-11-13, #4157:
the 6px is the glyph's gap inside a row, the rows themselves are 2px
apart). With the typeface and 15px prose together: the menu's type at the
base size, 14/20 (default 13/18), 16px menu corners (default 12) and 10px
row corners (default 6). The 15px prose flag alone sets the bubbles' 15px
text and the group titles' 13/18 (default 12/16). Widths (sidebar, rail,
column, bubble cap, the composer's fold) do not depend on either flag. The
typeface's letter spacing (+0.01em) belongs to that typeface: this app keeps
its own typeface and its tracking. In the table and the rules below a value
reads "(owner's configuration)" where it differs from the reference's
default.

Rules that hold at every width:

- Sidebar: 280px until the person drags it (240 to 400). The icons rail is
  88px; it replaces the sidebar while the window is narrower than the
  sidebar plus 424px (the narrowest conversation kept beside it), so 704px at
  the default width.
- Rail: each item a 54px square with 12px corners (owner's configuration),
  9px around a 36px portrait, a 32px hairline
  between two items; no control at the top; at the bottom search, New, an
  update in progress (downloading, staged, installing), the routines count,
  the apps grid, then the avatar; a downloaded update is not there (it is the
  account menu's first row, and the avatar's dot).
- Header: the bot conversation names its bot the way the person chose in
  Settings > Appearance > Conversation, "Conversation header" (owner,
  2026-11-23: both looks are fine, it is a setting; #4536). "Centered pill",
  the default: the 40px pill (mascot 24px, the title cut first; #4163),
  centred on the column, floating over the transcript's top. "Title at the
  top left": a plain title (avatar, then "Name · Title" on one line, 14/20
  medium, no pill fill or ring), on the bar's own ground so it does not sit
  over the messages. A group, a split pane, a coding chat and a bot-to-bot
  window keep the pill either way.
- The grok layout's gaps (interface layouts, #8351): `panelIcon: "gear"`
  puts the gear on the header's panel button (same action and label), and
  `pinnedAs: "rows"` keeps the Primary Bot's tile and lists the other pinned
  bots as rows under Pinned (`SidebarPinnedTileRows`); the rail and the tight
  list keep their own. No Computer tab (the owner's rule of 2026-11-01).
- Chat bar (owner 2026-11-25, M-20261125-070 to M-20261125-075, #5372): one
  box holding the +, the field and one voice button (the mic or the waves,
  and an arrow); under it a quiet row in small text, the model chip at the
  left and the context and usage meter at the right. No limit dot and no
  separate controls under the field. Detail: `docs/model-modes.md`.
- Voice as two buttons (interface layouts, #8313): a layout whose composer
  reads `voice: "split"` (Grok Bot, Claude) draws the mic with its
  arrow, then the voice conversation's own button, each starting its mode; the
  arrow keeps the microphone and the language, no mode rows. A group keeps the
  one mic. Sagax keeps the one button.
- Usage by account (D-20261208-033): the account menu, composer meter and
  tray share a dense table. Each row names the provider and plan above the
  account and the reset of its fullest limit, or the alert and return time.
  Session columns follow duration, then Week, then Other for an unnamed
  window. Each cell shows a right-aligned percent and a slim bar, or a dash.
  The current row is highlighted and the count stays above the scrolling rows.
- No token figure in the header (owner 2026-11-25, M-20261125-076): the
  conversation's share of its model's window reads in the meter under the
  message box. The exact cost lives in Settings > Usage and in the bot's
  Activity > Usage (#5224).
- Reading column: the transcript, the cards and the composer share one
  column, centred, at most 960px of content inside a 16px gutter on each
  side (Settings > Appearance > Chat width "Wide" and "Full" stay the
  person's own choice).
- Under the composer: 48px between the field and the window's bottom edge
  (#5158: a click in the field stays clear of an auto-hidden Dock or
  taskbar). The person may choose another step in Settings > Appearance >
  Conversation, "Space under the composer": Small (16px), Standard (48px,
  the default) or Large (80px); the transcript's end follows the dock's
  height by itself (owner, 2026-11-23, #5238; the steps are an agent's
  choice).
- Bubbles: 15px text on a 22px line (owner's configuration; default 14/20),
  7px by 12px padding, 18px corners; a
  bubble of text is at most min(80%, 560px, column minus 82px), the person's
  and the bot's alike; tables, charts and cards take the wide cap
  (min(94%, 780px)).
- Composer: one capsule on the column's edges; the model chip sits inside it,
  just before the voice button (M-20261126-104), the mode's icon then its name
  (a model picked by hand: the model alone, the provider and the account in its
  tooltip, M-20261204-023); it shows while
  the capsule is at least 560px wide (35rem) and folds into the + menu's
  Model row below that.
- Mode menu (owner, 2026-11-19, #5088; 2026-11-23, M-20261123-040,
  M-20261123-045, M-20261123-047): the chip reads the mode's name ("Expert ⌄")
  and opens the model panel's short view as the mode menu, 280px wide (owner,
  2026-11-26, M-20261126-104, #5408): Auto, Fast, Expert, Heavy (never Build, D-20261126-005), Custom, a hairline, Effort;
  the panel's 36px rows, an icon before every row in a 16px slot, the check or
  the chevron in the right icon slot, no heading over the rows, no footer. A hovered or
  keyboard focused mode opens a small tooltip beside the menu, level with the
  row: what the mode does, then the model behind it in secondary ink ("Quick
  responses · Grok 4.7"); a click's own focus stays quiet. Effort shows the
  level in use at its right, in 12px secondary ink (never "Auto"; under Auto
  nothing until the person clicks a level, and no level checked,
  D-20261126-017; off the modes the model's own when none is chosen), and opens beside the menu a 260px level: one
  explaining sentence, the levels of the model in use, "Recommended" beside
  the model's own, an info mark on Max; under Fast, Expert and Heavy it is greyed and
  shows the level the mode imposes. Custom names the model picked by hand at its
  right, whole (cut in its middle only past the row's room, the whole name in
  the tooltip), and opens three levels as cascading submenus (owner, 2026-11-25,
  M-20261125-035, D-20261125-012, #5338): a 280px list (the favorites under
  "Favorites", an outline star before each, an account on a second line; "All models" and the providers, each with
  its mark; the lines of a model picked by hand; "Manage models" at the foot,
  a gear before it), the provider's accounts, the account's models with a search past eight rows,
  each in the menu family's box beside the row that opened it, 4px over the
  box before, level with that row; the menu and the whole path stay on screen,
  no page replaces the menu and there is no back row. The row whose level is
  open keeps the hovered fill. A click, a rest of the pointer (80ms to open,
  250ms to change) or the right arrow opens a level; Escape or the left arrow
  closes the deepest. The path opens to the right, or to the left when the
  right cannot hold it and the left has more room.
  A provider with one account skips the account level. A listed model, including
  a favorite, is dimmed when its account cannot respond. A provider or account
  with no usable model is dimmed and still opens its level. The tooltip gives
  the reason. See
  `docs/model-modes.md`. Tests: `shared/mode-menu.test.ts`,
  `src/components/ModeMenu.dom.test.ts`, `src/components/ModelPanel.modes.test.ts`,
  `src/components/ModelPanel.cascade.dom.test.ts`; captures:
  `scripts/capture/mode-menu.mjs`.
- Message bar (#4152, measured 2026-11-13 in the owner's configuration;
  neither flag changes these values): one line is 44px tall with a 0.5px
  hairline; the field's type is the reference's body step, 14px on a 20px
  line, regular, for the placeholder and the typed text alike (this app had
  13/20; a phone keeps 16/24 so iOS does not zoom). The placeholder reads
  "Message Name · Role" (the role left out when the bot has none), the
  joined form of the sidebar's rows and the header pill, on one line cut
  with an ellipsis, in the reference's quaternary text: the ink at 40% in
  light, 38% in dark (this app had "Message Name" in secondary ink, 68% /
  66%). The + at the start and the round controls at the end are 28px
  circles 8px from the capsule's edge and 8px apart, each a 16px glyph:
  the + and the mic on the reference's secondary fill (ink at 6% light, 4%
  dark; 10% / 8% on hover) with a 0.5px inner hairline in its tertiary
  translucent border (8% / 6%: this app drew the field border's 15%, a
  visible ring), the glyph in tertiary text (56% / 54%); Voice, or Send
  once something is typed, on the filled call to action. A longer draft grows
  the bar: the field on top, the controls on the last line. This app's
  model chip keeps its place before the mic and folds as above. The inks
  are `--composer-*` in `src/styles.css`, mixed from each skin's own ink;
  `SECONDARY_CIRCLE` in `src/components/ComposerControls.tsx` draws the
  quiet circles. The bot chat, the group chat, the coding chat and the page
  chat use the one `Composer`, so they follow. Test:
  `src/components/ComposerControls.look.test.ts`.
- Composer and menu edge (owner's request, 2026-11-17): the composer's field,
  the cards pinned above it and every popover opened from it (the + menu, the
  mode and model menus, the "/" and "@" lists, the memes picker) draw the
  account menu's edge: `.menu-edge` / `.menu-surface`, a 0.5px hairline at 10%
  of the ink (12% in light) and `--menu-shadow` (none in dark, three soft
  layers in light), through `MENU_BOX` / `MENU_SURFACE` in
  `src/components/menu-look.tsx`. At focus, the composer uses one slightly
  lighter edge derived from `--menu-hairline` (D-20261209-031). High contrast
  starts from the same 55% hairline as menus and pinned cards. In Hibou 98,
  the focused edit field uses a single lighter edge in place of its resting
  bevel. Tests: `src/components/menu-look.test.ts` and
  `src/components/Composer.focus.test.ts`.
- Account menu (owner's configuration, re-measured 2026-11-13, #4157):
  opens above the avatar, aligned on its start edge, at least 228px wide;
  16px corners, 6px padding, 32px rows 2px apart with 8px inside each side,
  6px from the glyph to the text, 14/20 type, 10px row corners (the
  reference's default is 12px corners, 30px rows, 4px glyph gap, 13/18, 6px
  row corners). Its surface: the elevated fill (#1f1f1f dark, #fff light), a
  0.5px hairline at 10% of the ink in dark (12% in light), no shadow in dark
  and three soft layers in light (0 3px 8px, 0 2px 5px, 0 1px 1px, each at 7%
  of the ink); the text in the primary ink (#f5f5f5 dark, never pure white);
  the glyphs in an 18px slot, grey at 64% of the ink in dark (66% in light),
  smaller and lighter than the text (this app: 16px, a 1.5 stroke); a hovered
  row fills at 6% of the ink, an open or current row at 8%; a divider is the
  same 0.5px hairline, 8px in from the sides and 4px above and below. Before
  #4157 this app drew a 15% outline, white 18px glyphs on a 2px stroke, rows
  6px apart and a 17% grey hover. The values live once, in `src/styles.css`:
  the `--menu-*` tokens per skin, `.menu-surface`, `.menu-glyph`,
  `.menu-divider` and the `bg-menu-hover` / `bg-menu-active` utilities.
  The reference's override is on its root, so every menu takes these
  values through one shared surface and row (#4183,
  `src/components/menu-look.tsx`: `MENU_SURFACE`, `MENU_ROW`,
  `MENU_ROW_ACTIVE`, `MENU_ROW_DANGER`, `MenuGlyph`, `MenuDivider`): the
  account menu and its side cards (`SidebarPopoverMenu`), the header's
  conversation menu (`ThreadMenu`), and the rows' and cards' three dots
  menus (sidebar bot, section, folder and thread list menus, routines,
  files, skills, branches, plugins, memory, code runs, the conversation's
  "..." menu and the pages' ☰ menus). A bare leading icon in a menu row
  takes the glyph's 16px, 1.5 stroke and ink. Test:
  `src/components/menu-look.test.ts`; captures:
  `scripts/capture/menu-family.mjs`. The account button, open or after a mouse
  click, shows the reference's soft fill only, never an outline (#4156); the
  focus ring is for keyboard focus, for every control of the app through one
  rule (`src/lib/input-modality.ts` marks a focus that follows a click, and
  the global ring and the `focus-visible:` variant skip it). A text field,
  a text area, a select and an editable region are never marked: they keep
  their ring on a click, as the browser treats them. A waiting update is its first
  row: "Update available" in the accent, in the menu's 14/20 regular, on a
  10px card (10px by 12px padding), then Install at 13/18. Then the usage
  line with its percent (its side card, the same menu values, at least
  228px wide when the window allows: the account table from the composer
  meter, up to 400px or the window less 24px. The available count stays at
  the top and the month's cost, a hairline and View usage stay at the foot).
  Rows are hovered at 6% of the
  ink and open or current at 8% (`bg-menu-hover`, `bg-menu-active`). Every
  side card (Usage, Help, Tools, Switch account) is placed as the
  reference's submenu: 4px over its row's trailing edge, so it sits a little
  over the menu, its top on the row's top, 12px from the window's sides and
  bottom and, at the top, under the window's top bar (56px, so it never
  covers the top bar's controls): shifted up near the bottom, flipped to the
  other side when the right is full. Past the window's height only the
  account rows scroll: the month's cost and View usage stay pinned as the
  card's foot, a hairline parts them from the rows, and the rows end through
  a row (60% of it shows) under a 20px fade, so the card never looks
  complete with rows hidden (before
  #4157: 12px off the menu, lower than its row, and the usage card ran past
  a short window's bottom); the mobile app
  (shown once a public store link exists, `SAGAX_MOBILE_URL`; an option that
  cannot work stays hidden), Help (the reference's Support), Settings, Tools,
  a hairline, Switch account (the reference's Add account), Sign out (Log
  out). Tools, the per engine lines, the month's cost and Switch account's
  list are this app's own rows the reference does not have; they keep the
  reference's look. The waiting update is told there only: the foot shows
  no ready button (wide or rail), the avatar wears the reference's update
  dot, and Help > Check for updates steps aside while it waits.

| Window | Reference: sidebar | Reference: column (content) | Reference: bubble cap | Reference: model chip in capsule | This app before #4093 | This app after #4093 |
|---|---|---|---|---|---|---|
| 480 | below its 512px minimum | 448 | 358 | folded | drawer, column 440 (20px gutter), chip shown, text 13/20 | drawer, column 448, chip folded into +, text 15/22 |
| 640 | rail 88 | 520 | 416 | folded | rail 80 (search and New on top), column 520, chip shown | rail 88 (controls at the bottom, dividers), column 520, chip folded |
| 768 | full 280 | 456 | 365 | folded | full, column 428 (300px sidebar), chip shown, pill on two lines | full 280, column 456, chip folded, pill on one line |
| 900 | full 280 | 588 | 470 | shown | column 560, chip shown | column 588, chip shown |
| 1024 | full 280 | 712 | 560 | shown | column 684 | column 712 |
| 1280 | full 280 | 960 | 560 | shown | column 940 | column 960 |
| 1440 | full 280 | 960 | 560 | shown | column 960 | column 960 |
| 1800 | full 280 | 960 | 560 | shown | column 960 | column 960 |

Account menu at 900, 1280 and 1800 (the same at every width: the menu
follows the sidebar's foot, not the window), owner's configuration: at least
228px wide, 16px corners, rows 32px 2px apart with 10px corners, 14/20, the
side card the same and at least 228px. Before #4093 the menu was 12px
corners, rows 30px 2px apart with 6px corners, 13/18, and a waiting
update was told by the foot's round button (and a second one beside the
name) and Help > Check for updates; after, it is the menu's first row, the
foot keeps only a download in progress and the avatar's dot, and Help no
longer repeats it.

The expanded sidebar (#4093, the owner's third example), measured on the
reference; the same at every width where the full sidebar shows (704px and
up), the rail and the drawer drawing the same rows:

| Part | Reference | This app before #4093 | This app after #4093 |
|---|---|---|---|
| Top block | the pinned bot as a 95px tile: 6px over a 60px portrait, 6px to the name (12/16, primary), the role 4px under it in secondary grey, each on one centred line cut with an ellipsis (never wrapped: a long role such as "Chef de cabinet" reads "Chef de cabi..." in the reference too), 4px under, 12px corners (owner's configuration; default 10), selected on the card colour | the same tile with 10px corners; the role under the name was a small outlined chip | the same tile with 12px corners, the role plain secondary text on one line under the name, cut with an ellipsis |
| Group titles | the name first (13/18 regular, secondary, owner's configuration; default 12/16), the count in the same type, 30px tall, 8px over, 6px under, 8px aside, 6px corners; one 16px seat at the end: the row count while folded, a chevron on hover (down while open) | a chevron always shown before the name, no count, 12/16 | the reference's: name first at 13/18, count while folded, chevron on hover or keyboard focus; this app's attention marks before the seat; groups still fold |
| Bot rows | 54px, 8px padding, 12px corners, a 36px portrait 10px from the text (owner's configuration; default 10px corners, 8px), "Name · Role" on one line (14/20, the name medium, the role regular secondary), 1px lower the last message (13/18 secondary) on every row that has one | 44px portrait, the role as a small chip beside the name, the second line empty for a question card without a title | 54px rows, 12px corners, 36px portrait 10px from the text, 1px between the lines, "Name · Role" on one line, the last message on every row (an untitled question card reads as its first question); compact density (this app's own) keeps its quiet rows |
| Bottom row | the account's 36px circle (its photo, else the initials 14px medium in secondary grey), the full name 14/20 medium, uncut while it fits, the round apps control; an update dot on the circle while one waits | the photo or initials (13.7px), the name in the regular weight, cut beside a round ready-update button | 36px circle (initials 14px medium), the name 14/20 medium and whole, the apps control; a waiting update is the dot on the circle and the menu's first row, never a foot button |

Captures (headless, French and English, light and dark, before and after
side by side): `shell-w<width>-*` at the eight widths, `groups-w1280-*` (a
folded group with its count, the chevron on hover), `menu-w<width>-*` at
900, 1280 and 1800 (the update row, usage and its side card, Help,
Settings, Tools, a hairline, Switch account, Sign out).

What the phone and tablet app must follow (not in this change): the header
pill on one line, bubbles 15/22 with the 560px cap, the 16px column gutter,
the update offered at the top of the account menu (and nowhere else), the
model folded into the + menu on a narrow composer, the group titles (name
first, count while folded), "Name · Role" rows with the last message under
every one, and the account row's 14/20 medium name.

#### Round controls and the chat pill (#4163, measured 2026-11-13)

The owner put the two top bars one above the other (this app, then the
reference) and a close-up of the two pills: the search and New buttons had
another fill and a visible ring, their glyphs were smaller and dimmer, and
the pill was shorter, narrower, its type smaller and its title grey. The
values below were read again from the reference app's own stylesheet and
components (values only), in the owner's configuration (its own typeface
with 15px chat prose; neither flag changes these values: the pill's type is
the body size, 14/20, in both). #4093 had measured the pill at 36px with a
20px mascot and a regular, grey title: that was the stacked default of an
older layout; the reference draws its bot pill as the title chip below.

Every round control of the top bar, the sidebar's head and the panels'
heads (search, New, "...", the conversation list, gear, close, back) is one
control: `CIRCLE_BUTTON` (`SIDEBAR_CIRCLE_BUTTON` on the rail, the same
values from the rail's ink), glyphs at `CIRCLE_ICON`.

- Size: a 36px circle, in both themes.
- Fill: the reference's elevated layer, #1f1f1f dark, #ffffff light
  (`--color-circle`: a skin's `raised`, or its `--circle-fill` where `raised`
  means something else: Daylight, Meadow; Pulsatrix Light's navy band and
  rail take a 7% step of the rail's ink over the navy).
- Ring: half a pixel (#11694; 1px before), the ink at 6% dark, 8% light
  (`--color-circle-ring`). It reads
  as no ring on the dark rail, a hairline on the light one. Before: 10% of
  the ink, a visible ring.
- Glyph: the reference's 16px glyphs fill about 13 to 14px with a stroke of
  about 1.3px; this app's 24-unit glyphs at 18px with a 1.75 stroke draw the
  same (`CIRCLE_ICON`). Ink: 90% of the ink dark, 92% light
  (`--color-circle-glyph`). Before: search 16px, the rail's glyphs in the
  secondary grey (66%).
- Hover: a 6% wash of the ink over the fill (#2c2c2c dark, #f1f1f1 light).
  A button whose menu is open keeps the hover wash, as the reference's open
  menus do.
- Pressed (#11694): scale 0.98 in 50ms (`instant`), the same on every shared
  control: `.ui-button`, `.ui-icon-button`, `.ui-pill`, `.ui-circle-button`,
  `.ui-menu-row`, and `.ui-press` for one drawn with its own classes (the top
  pills, the chat pill, pinned tiles, menu rows, the composer's circles).
  Colours ease in 120ms (`micro`). Reduced motion: no scale, no transition.
- Keyboard focus: the shared accent ring (unchanged here).
- Pointer (#11694): the hand on every control; Settings > Appearance >
  Accessibility can keep the arrow (`sagax.a11y.arrowPointer.v1`).

The chat pill (`CHAT_PILL_CLASS`, `PillName`, `CHAT_PILL_AVATAR_PX`; the bot
chat, a group, a person, a split pane, a coding chat, a bot-to-bot sheet and
a routine run window):

- Height 40px: a 24px mascot (a group's faces 24px), 7.5px above and below
  it, a 0.5px ring. Before: 36px with a 22px mascot.
- Inline: 7.5px before the mascot (9.5px before a group's faces), 8px to
  the text, 13.5px after it; the width follows the text up to a 420px
  maximum (the reference's title chip), also cut by the header's centre
  column when that is narrower (the title gives way first, then the name).
  Before: 8px and 14px, no maximum.
- Ring and fill: the round controls' fill, a 0.5px ring at 6% (dark) or 8%
  (light) of the ink; no shadow. The reference's resting chip sets its
  shadow to none and draws one only once the transcript has scrolled under
  its header; this app's header has no such state, so the pill draws none.
- Type: 14/20 medium for the name, the dot and the title, in the primary
  ink. Before: the name 14 regular, the dot and title 14 regular in the
  secondary grey.
- Chevron (a pill that toggles a panel): 12px in the tertiary ink, folded at
  rest and while the panel is open, unfolded on hover or keyboard focus, so
  the pill at rest is as wide as its text. Before: a 14px chevron always
  shown, turned while open.
- Hover: the round controls' 6% wash.

The bar around them keeps its height (56px with its round controls); the
pill is centred in it.

Tests: `src/lib/topbar-parity.test.ts`, `src/components/Sidebar.head.layout.test.ts`,
`src/components/BotHeaderPill.test.ts`, `src/components/coding/CodingChat.dom.test.ts`,
`src/components/routines/RoutineRunWindow.dom.test.ts`. Captures (headless,
French and English, light and dark, before and after side by side): the top
bar at 900, 1280 and 1800, the sidebar's head expanded and as a rail, the
pill with a short and a long name and title (gallery
`src/gallery/app-shell-sidebar.html`, `?select=nova` and `?pill=long`).

#### Sidebar sections are personal

On an organization server a sidebar section is one person's folder and
shares nothing (2026-10-02). Keep these rules, covered by
`src/lib/personal-sections.test.ts`, `server/rooms/section-channels.test.ts` and
`src/components/bot-settings/SharingSection.test.ts`:

- The sections live in the person's preference `sagax.sidebarSections.v1`
  (`src/lib/personal-sections.ts`, synced per person through
  `/api/me/preferences`); the sidebar overlays them on `bot.section` and
  `group.section`, which it never writes in organization mode. A solo
  server keeps the server's sections (one person).
- The menu creates, renames, moves, folds and deletes; no members or
  sharing item. A bot is shared from its own panel; a group has its people.
- Unassigned (what is in none of my sections: my bots, bots shared with me,
  groups, conversations with people) is always shown, on top. Deleting a
  section puts its items back in Unassigned and never deletes anything.
- When Settings > Appearance > Sidebar "Keep people apart" is on (the
  default, `sagax.sidebarPeopleApart.v1`), unassigned conversations with
  people sit in the automatic People section (`builtin:people`), next to
  Unassigned's bots and groups. Personal sections stay free to mix a bot,
  a group and a person. Off mixes people back into Unassigned (#1661).
- The automatic Bot threads section (`builtin:bot-chats`, the conversations
  between two bots) shows only when Settings > Appearance > Sidebar "Show
  Bot threads" is on (`sagax.sidebarBotThreads.v1`). It is off by default
  for everyone (owner, 2026-11-23, #5239). Off hides the section only: the
  threads are neither deleted nor changed.
- The same choice decides where the threads bots opened on a bot sit (a
  teammate's hand-off, `start_thread`; #5289). Off, the default: behind the
  thread list's "Show background", as before. On: rows of that bot's normal
  thread list (sidebar tree and header picker), under their title with the
  "opened by" byline, and no longer repeated under "Show background". A
  routine run, a results thread and an AI client's conversation never move
  (`shared/background-threads.ts`, `ThreadListChoice`). On, those rows stay:
  a thread the background sweep archived (`autoArchived`) is drawn as an open
  row (`listedRows`), and only the person's own Archive puts it away. In the
  sidebar tree they fold after six rows of their own, so the person's first
  six rows are the ones shown with the choice off. Archive all and Delete
  all keep to the person's own threads, on or off.
- Server: bots take no access from a section. At boot each legacy shared
  section became bot grants once (`sectionShareGrants`, marker
  `botSharesMigratedAt` in `section-channels.json`); the records stay and
  rooms keep reading them. `PUT /api/org/sections/:id/members|bots` answers
  410 `sections_are_personal`.

#### Person panel and hidden sidebar entries

A person of the organization opens in the right panel like a bot
(`src/components/PersonPanel.tsx`, store `personPanelId`, action
`openPersonPanel`): from a direct conversation's header or context menu, a
group's person label, the group's People list and another person's name in
a bot chat. It shows the directory's fields (name, login, email,
avatar, role, teams), the groups the viewer shares with them, their bots the
viewer already sees, Message, Close conversation, and for an admin "Manage in
Perspicax": `GET /api/org/directory` adds `manageUrl`
(`<issuer>/console/users/<sub>`) for admins only. The header reads, top to
bottom: avatar, name, the title and points line (`data-member-line`), the
label (`InlineEditableText`), then the buttons; the role line shows only for
an administrator or a disabled account, never for a plain member. An admin also sees
Connections for a person who is in the directory
(`PersonConnectionsSection`): each MCP server, the GitHub connection and
the plugins on that person's bots, with Remove and Remove all behind a
confirm dialog. A member does not see that section. Nothing from a private
thread. Hiding is per person and view-only (`src/lib/sidebar-hidden.ts`,
key `sagax.sidebarHidden.v1`, synced by `/api/me/preferences` on an
organization server): bots by id, groups by id, people by principal; still
reached by search, the palette and the To: picker. The sidebar draws nothing
for a hidden entry, in any width (#3576): Settings > Appearance > Hidden from
the sidebar is the one list, each bot or group with its kind and Show. A conversation with a
person is not hidden but closed (menu "Close", panel "Close conversation",
same `person:` entry): it simply leaves the sidebar and is listed nowhere
(`hiddenSidebarRows` skips it; the "Hidden" category is for bots and
groups). Selecting it again (person panel Message, To: picker, search, a
nudge: `closedDmToReopen` in `Sidebar`) or any new unread message from the
person brings it back, whatever the people setting says. A new unread
message unhides groups by default, bots only when the person turns it on. Archive stays
the bot-wide action. Tests: `src/lib/sidebar-hidden*.test.ts`,
`src/lib/person-panel.test.ts`, `PersonPanel.test.ts`,
`PersonConnectionsSection.test.ts`,
`src/state/person-panel.reducer.test.ts`.

Since M-20261207-002 the person panel is drawn as the bot panel, from the
bot panel's own parts: the colour band (`PersonBanner`, My profile's wash in
the skin's colour), the round head buttons (`BotPanelHeadButtons`: the gear,
then Close), the photo over the band's lower edge, "Name · Label" on one line
(`NameTitleRow`), the round tabs (`PanelTabList`) that move into the top bar
once the body scrolls (`useCompactPanelHead`), the head alignment of Settings
> Appearance, and grey section labels over flat cards (`PANEL_LABEL`,
`PANEL_CARD`). The gear opens the person's profile page, or the viewer's own
My profile on their own panel. A colleague's profile page
(`src/components/my-profile/ColleagueProfilePage.tsx`, D-20261207-003) is My
profile's page and frame (`showProfile` with `personId`), reduced to four
blocks: who they are, their level and achievements (the public card), the
files the viewer shares with them, and their bots the viewer sees; their
memory, routines, webhooks, computers, settings, usage and private bots are
absent, and nothing on it edits. It reads only the panel's own routes
(`server/people/colleague-profile.surface.test.ts` holds each answer's
fields). Tests: `src/components/my-profile/ColleagueProfilePage.dom.test.ts`,
`src/state/store/reduce-profile.test.ts`.

#### Compact sidebar (the reference design parity, 2026-10-16)

- No side thread: a thread never opens in a column beside the main chat,
  and no row menu offers Open beside (unified chat: see "One conversation: THE rule"; the owner's rule of 2026-11-05, #2098).
- Compact sidebar = icons density, the rail (`sidebar-preferences.ts`). The
  head keeps no collapse button (2026-10-02); the rail's foot has the
  pressed toggle back, Enter on the edge toggles, and the arrow keys walk
  the rail (`src/lib/sidebar-rail.ts`). A working room wears the green dot
  like a bot. Tests: `Sidebar.compact.test.ts`, `src/lib/sidebar-rail.test.ts`.

### 8.2 Pied de la barre latérale et menu du compte

#### Account menu

The account row at the foot of the sidebar (`SidebarProfileMenu`) opens
the menu in this order (D-20261207-013): Usage alone, a hairline, My profile
and My apps, a hairline, Settings and Help (then Archived bots when there are
any), a hairline, then Switch account or Switch organization and Sign out. A
row that is not there leaves no hairline at the top, at the end or twice in a
row, and the keyboard follows the drawn order
(`SidebarProfileMenu.order.dom.test.ts`). Connected
apps (puzzle) and Browse Bots (2x2 grid) stay rows above that row
(`SidebarPlaces`) while Settings > Appearance > Sidebar shortcuts is on
(2026-10-14, `src/lib/sidebar-shortcuts-preferences.ts`, per person in
localStorage `sagax-sidebar-shortcuts`; Advanced mode only, Browse Bots not on
a remote client). A person with no stored choice gets the old experimental
switches' value once (`features.connectedApps` or `features.templates` on),
written on first load. Each icon animates once on hover or keyboard focus
(`.sidebar-place-icon` in `styles.css`), never under reduced motion. While the
rows show, the account row drops the title and points line (`memberLine`);
they stay on Settings > Achievements and in the person panel. There is no
"Connections" pill (Connections is the round apps-grid button at the right
of the row, "Sidebar foot" in the UX reference) and no Browse Bots experimental switch. Browse Bots opens
the catalogue on its home view. The old Templates library is gone; New bot's "Browse templates",
Connections' "Browse Bots" row and install links open the catalogue on its
Templates section through `src/lib/templates-entry.ts`. Browse Bots is not in
the composer To: menu, the mascot menu or the sidebar section menu. Your phone and Help Center are not in the menu.
The phone stays in Settings. On its own computer the desktop app also shows the
phone button above the sidebar account row, including on the collapsed rail
(D-20261203-025). Docs stay on About.
The row is the avatar and the full name (14/20 medium, as the reference's,
#4093) with no background
pill, the same row as the head's profile row (the owner, 2026-10-27). The
active routines badge sits at the right edge of the row, centred, never
under the name (`SidebarRoutinesBadge`): the routines icon (`CalendarClock`,
as in the bot panel's Routines section) and the count of the viewer's active
routines (`src/lib/active-routines.ts`: the Active switch on, not suspended,
a next run still due, on a bot the viewer owns). The count opens Automations
and follows routine frames live. At zero the badge is gone. A
failed automation no longer dots the row: it tints the count red; a place in
the menu that asks for attention still dots the closed row. The guided tour's
`tools` anchor sits on the places stack, or on the foot when that stack is
empty. Tests: `SidebarProfileMenu.test.ts`, `SidebarProfileMenu.footer.test.ts`,
`src/lib/active-routines.test.ts`, `Sidebar.header.test.ts`.

My profile (#6129, D-20261130-047, D-20261202-007) is for everyone (#6476,
D-20261206-110): no switch, and the account menu has one My profile row where
Tools › was (`src/components/SidebarProfileMenu.tsx`), on desktop, web,
iPhone (the photo and name that head the menu) and iPad. It carries the tour's
`nav-automations` anchor that Routines had under Tools and is lit while any of
its views is on screen; the palette holds My profile beside Routines and Team
map. Every Tools page opens inside the profile's frame in the main column
(`src/components/my-profile/MyProfileHost.tsx`), whichever button, link or
palette row opened it: the round back follows the view table of
`src/lib/profile-views.ts` (the mock-up's `data-back`), the centred pill (the
person's photo and name only) opens the profile, the round close goes back to
the chat, and Escape and Cmd+[ follow `pageKeyAction`. `#profile` and
`#profile/<view>` open it; `#achievements/settings` opens Edit profile
(D-20261202-019). Tests: `SidebarProfileMenu.test.ts`,
`MyProfileHost.dom.test.ts`, `reduce-profile.test.ts`, `view-hash.dom.test.ts`.

The guided tour (`GuidedTour.tsx`) never starts by itself: not after the
welcome flow, not on a new bot, not per version. It runs only when opened on
purpose (Settings > General > App tour sets `tourOpen`) or when a tour the
person had already begun is resumed after a reload (`tourInProgress`). The
first-conversation spotlights (`FirstConversationTour.tsx`) are not mounted
for the same reason. Tests: `GuidedTour.test.ts`, `guided-tour.test.ts`.

#### Inbox bell and notices (M-20261210-019, M-20261210-022, D-20261210-037, D-20261210-038, D-20261210-039)

The Inbox is no longer a menu row: it is a bell, the foot's own round button
(`SidebarFootButton.tsx`, the same 36px circle, hover and focus as Connect
apps; bare on the rail), immediately left of Connect apps
(`SidebarInboxBell.tsx`). It opens the Inbox tray on Waiting and closes it
again (see "Inbox tray" below); while the tray is open it keeps its hovered
look. Its iOS-style badge is a
filled pill at the top right in the skin's danger fill and its ink
(`--color-danger-ink`), bold tabular digits, "99+" above 99, nothing at zero
(D-20261210-039: the digits keep that ink);
its number is the Waiting tab's (the requests waiting on the person plus the
Inbox's notices, `inboxWaitingTotal` in `src/lib/inbox-notices.ts`). Its name
is "Inbox, N waiting" / « Boîte de réception, N en attente ». The app's
notices are computed once in the shell (`approvals/InboxNotices.tsx`): only
the update ready and a failed update (D-20261210-037), its release notes
("What's new"), the server restarting or upgrading, the server unavailable
and Perspicax unreachable (D-20261210-038) stay in the sidebar's stack
(`SidebarNoticeStack.tsx`; on the rail behind one button wearing the top
notice's glyph, never a second bell; the kept update card wears the spark
glyph). Every other notice (an account to reconnect, a usage limit, failed
routine runs, the shared-workspace tip) is a row of the tray's Waiting tab,
after the requests, with its words, its action and its close (the same
"closed" memory, M-20261209-042). A failed update and Perspicax unreachable
are sidebar cards, so the bell does not count them. Tests:
`SidebarInboxBell.dom.test.ts`, `SidebarNoticeStack.test.ts`,
`approvals/InboxNotices*.test.ts`, `src/lib/inbox-notices.test.ts`.

#### Inbox tray (D-20261212-052, D-20261212-005, M-20261212-001)

The Inbox is a tray that opens above the bell, over the conversation; its
Expand opens the same list as a full page (#11389, below)
(`approvals/InboxTray.tsx`, mounted once in the shell by
`InboxTrayHost.tsx`; its open state is `src/lib/inbox-tray.ts`). It is the
app's menu surface (`popover-surface menu-surface`), placed by
`AnchoredPopover` over the foot row (over the bell on the rail, at the
window's bottom left corner when no bell is on screen) and moved by the
shared menu motion (`useMenuMotion`): 420px wide, at most 640px tall, 20px
corners, 12px over the bell, its left edge on the avatar's; under the app's
windows (Settings, a confirmation). A closing tray is inert.

- Head: no title and no sentence. Three text tabs (`PillTabs`: Waiting with
  its count as a grey figure, History, Journal), then three quiet icon
  buttons (`ui-icon-button`): Filters (a dot when a filter is on; absent on History, which
  only searches), More options, Close; Expand comes before them.
- Waiting: the requests stacked oldest first, one open at a time. The open
  one is a 14px card in the surface's inset fill: a row naming the bot,
  where and since when, with "See in the conversation" (an arrow), Ignore
  (eye-off) and Skip (X), then the conversation's own card drawn flat inside
  it (`QuestionCard` embedded; `PendingApprovalPanel` and
  `PendingApprovalActions` as the transcript draws them; the X draft card; a
  bot's "needs you" card). The others are 52px rows: mascot, name and place,
  what it asks, the age pill. A notice is a row marked with its family (To
  fix in the danger tint); open, it carries its words, its action and its
  close. An answered request folds in its place to two lines (what was
  decided, what the bot does next) until the tray closes.
- Menus: the app's menu rows (`menu-look`). Filters holds All, Mine,
  Organization and Team where they mean something, Ignored with its count,
  the bots, Permissions, Questions, Risky only, Clear filters; on the
  Journal, the outcome, the bot and the window. More options holds Select
  several (ticks, then one floating bar and one confirmation), Restore the
  ignored, Keyboard shortcuts.
- Focus and keys: a keyboard open moves focus onto the tray itself and the
  open item wears the focus ring; a pointer open moves no focus. Escape
  closes a menu, leaves a field, drops the ticks, then closes the tray and
  returns focus to the bell. J and K move; Y, N, S, X and a choice's letter
  answer once per press, only with the keyboard inside the tray. A press
  outside closes the tray, as it closes every menu.
- Entries: the bell, the avatar's waiting dot, a widget's "open approvals"
  button, the address `#approvals` (with `?tab=`, `scope=`, `bot=`, `kind=`,
  `risky=1`, `q=`), `#inbox` and `?view=inbox`. None changes the view behind.

Tests: `approvals/InboxTray.dom.test.ts`, `approvals/InboxTray.keys.dom.test.ts`,
`src/lib/inbox-tray.test.ts`, `src/lib/view-hash.dom.test.ts`. Gallery:
`app-shell-sidebar.html?tray=three|one|none|closed|history|journal|ignored`
(the tray in the real shell) and `approvals-page.html` (the tray alone).

#### Inbox page (#11389, M-20261230-086, M-20261230-087, D-20270101-052 to 054)

The tray's own list on a page of the content frame (`approvals/InboxPage.tsx`,
activeView `inbox`): same data, rows, cards, menus and keys, never a second
store. Reached from the tray's Expand, from the bell with Cmd or Ctrl held (its
tooltip says so), and
at `#inbox/page?tab=…&bot=…&kind=…&open=…` (`src/lib/inbox-page.ts`), an address
that stays while the page is shown: reload, link, browser Back and Forward.

- Head: Back, the title at 23px, one grey line (what the tab holds, the bot,
  the kind), the three tabs with a line under them, then Filters, Bot, Type and
  More options. Bot and Type are picked there only; the Filters menu holds the
  rest (whose requests, Ignored, Risky only; the Journal's period). On the
  Journal the second select picks a result, "All results". The two selects keep
  one width, and the list's column is held while it loads: nothing moves when
  the requests arrive.
- From 736px of page, the list (36%, 310 to 460px) and the open request side by
  side, every bot together, oldest first. Under it, or with the request's pane
  hidden in Customize, two steps: a row opens the request in the list's place
  under one arrow, List, and an answer returns to the list.
- The browser's history, the same for the three tabs: the page is one step, a
  request in the list's place one more over its list. Back, List, Escape, an
  answer or another tab take that step back and land on the list of the tab on
  screen; one Back more leaves the page.
- A row: who and what kind, where in 15px, what it asks, its age, and the blue
  dot of a conversation not read yet.
- Reading: the request on screen, in the tray or on the page, reads its
  conversation (`useReadNotification.ts`), so its dot leaves the sidebar. The
  bell's red number counts what still waits for an answer.
- Every element is in the Customize zones `inboxPage` and `inboxPanes`.

Tests: `approvals/InboxPage.dom.test.ts`, `src/lib/inbox-page.test.ts`,
`scripts/testing/inbox-page-ui.e2e.test.ts` (a real browser).

### 8.3 Mascottes, formes et bots flottants

#### Sélecteur de mascotte (2026-11-25, #5369)

Décision du propriétaire, maquette validée [M-20261125-063] [M-20261125-064]
[M-20261125-065] : l'apparence d'un bot se règle dans un petit panneau calqué sur le
sélecteur du site open-bot-avatar (0.5.1), ancré sous la mascotte de la page du bot.
Desktop seulement pour l'instant.

- Pas de fenêtre ni d'aperçu : la vraie mascotte au-dessus du panneau sert d'aperçu
  et change en direct. Chaque choix s'enregistre tout de suite.
- Deux onglets en pastilles, Formes et Personnages [D-20261125-030], et une roue dentée
  à droite : « Les yeux suivent le pointeur » et « Mouvement » (Système, Réduit, Complet).
- Une grille de 5 par rangée, dans la couleur et la matière du bot ; la mascotte portée
  est entourée ; le nom est en infobulle, jamais en texte. La dernière case des formes
  est un « + » cerclé, seule entrée pour ajouter une forme [M-20261125-065].
- Deux pilules d'icônes, sans texte : la matière (unie, peluche, verre) et l'humeur
  (neutre, joyeuse). Les skins sont fondus avec la matière [D-20261125-029] : le dernier
  segment de la pilule ouvre la liste des skins par rareté, avec les cadenas et la ligne
  qui nomme le succès. Un personnage qui n'est pas une forme n'a que ses skins.
- Une option qui ne s'applique pas est absente, jamais grisée. Seule exception :
  la flèche de retour, au repos tant que la couleur n'a pas changé.
- Une seule rangée de couleurs [D-20261125-028] : 11 couleurs rapides, l'anneau de
  couleur libre, la flèche de retour. Un bot qui porte une ancienne couleur la garde
  et la voit sur l'anneau.
- Ont quitté l'écran avec la maquette : la bannière d'aperçu, les sept onglets,
  « Au hasard », « Réinitialiser », l'aperçu des six états, le volume, la couleur des
  yeux, les filtres et les étagères. Les valeurs déjà enregistrées restent dessinées.
- Choix d'agent, pas encore vus par le propriétaire : le petit mouvement des icônes au
  survol et au choix (les icônes amont sont fixes), la case choisie en fond arrondi,
  la matière à gauche et l'humeur à droite, un personnage verrouillé qui ne réagit
  pas au clic.

Code : `src/components/floating-bots/MascotPicker.tsx`, `MascotPickerPopover.tsx`,
`mascot-picker.ts`. Détail : `docs/mascots.md`, « The mascot picker ».

#### Shapes set and eyes (2026-10-28)

Decision (maintainer): the Shapes bodies are the bloub network's tables (MIT, NOTICE
and `third_party/bloub`) plus our pumpkin, 32 in all (`MASCOT_SHAPES`). The
first eight keep their stored ids; `LEGACY_SHAPES` maps the older ids. Picking
the pumpkin sets the bot's color to orange where the skin paints the bot's
color (`PUMPKIN_COLOR`).

One source, one drawing (the "disassembled shape" fix, 2026-10-28):

- `shared/mascot-geometry.json` is the only place a body (64 radii), its face
  anchor, a move's body, the stem, the eyes, the sixteen faces and a skin's
  base finish live. The web reads it (`shape-art.ts`, `shape-engine.ts`,
  `skin-fx/shape-skins.tsx`); the phone reads `ShapeGeometryData.swift`,
  generated from it by `ios-mascot-export.test.ts` (`UPDATE_IOS_MASCOT=1`).
  `shared/mascot-geometry.test.ts` ties it to `MASCOT_SHAPES`, `SHAPE_SKINS`
  and the faces. Never write a shape, an anchor or a skin finish elsewhere.
- `shape-volume.ts` `drawShape` is the one drawing of a frame in a pose:
  the outline bent with the resting turn only (`uprightPose`, always; a sway's
  lean moves the gaze through `ShapeEngine.lean`, never the outline), the
  eyes in the face's own group (same matrices as the outline, upright, one
  level pair of one size, fitted inside the outline in the mood's style), the
  slices and the face. React (`ShapeFrameSvg`) and the live loop
  (`writeShape`, which writes every part every time, no memo) draw it alike.
- A move never takes the body apart: no dot, no bar, eyes always on; what it
  adds (thought dots, the exclamation mark, specks, rings, ribbons) is drawn
  beside the body. A morph settles into the shape's own body, never the circle.
- A near-white or near-black body keeps one hairline on its face and a tinted
  side (`inkPaint.side`): no hairline on the slices (they drew grey rings).
- Tests: `src/components/shape-set.regression.test.ts` (every shape, skin,
  face, blink, gaze and move at five moments, resting and rolled: eyes inside
  the face, slices touching it, the pair equal and level, back to rest);
  `scripts/capture/shape-mascots.mjs` (headless captures of every surface
  and mood, light and dark, English and French, 1280 and 390, and the
  forty-bot sidebar's cost: run it on any PR that touches the shape
  mascots; since #4145 the engine draws them); iOS `ShapeSetRegressionTests`, `ShapeEngineTests`,
  `ShapeVolumeTests`. Gallery: `src/gallery/shape-set.html`.
- The shape generator is out of the UX but kept: how to generate and add a shape is in `docs/design/shape-generator.md` (`scripts/generate-shape.mjs`).

#### Floating bots and the desktop mascot

A bot put "on the desktop" stands in its own transparent window
(`electron/floating-bot-window.mjs`). The main app page stays the brain
(`src/components/floating-bots/FloatingBots.tsx`, `brain.ts`): it sends each
window a validated snapshot (pose, balloon, `task`, `mood`, `flyAway`,
`liveliness`, `context`, `mascot` (the bot's look), `hints`) and receives clicks,
typed text, `play`, `pet` and `mascot` events. Keep it that way: a floating
window holds no session and calls no API. Changes under `electron/` need an
Electron restart (no HMR); launch-test them before committing.

- `clips.ts` holds every animation clip as a pure function of time;
  `behavior.ts` is the state machine that picks them (scheduler.ts for idle
  actions, with cooldowns and the activity level) and cross-fades them.
  Nothing moves faster than about 4 Hz; reactions keep a minimum dwell.
  Test new behavior there, not in the view.
- Characters live in the registry `mascots.tsx` (id, family, label,
  thumbnail, renderer, capabilities, the Appearance gallery's paint and
  moves; optional `premium: { price }` and `isNew` badge its tile, none is
  set yet); adding one is adding an entry. The desktop owl is the flat one (`Owl25D.tsx`, owl-art's own SVG
  parts). A stored look `style` of `3d` still validates and is drawn flat.
  The modeled 3D owl and three.js are gone (2026-10-11); a skin's material
  finish (`skinFinish`) lives in `src/lib/owl/owl-skins.ts`.
  `src/lib/floating-bots.test.ts` guards that nothing brings a 3D renderer
  back.
- `fit.ts` sizes the stage for the widest pose; `pilot.ts` moves the window
  (flights, walks) through `floating-bots:geometry`, `move-to` and
  `autopilot`; main clamps every move and never saves spots flown to.
- Position anywhere: main keeps only the character's own box on screen
  (`clampBodyToDisplays`), never the whole window: the page reports that box
  (`floating-bots:body`, `bodyRectIn`), main uses `FLOAT_BODY` until it does
  (kept equal to `homeBody` by the window-frame test), and the window's
  transparent room may hang off a screen's edge (larger-than-screen windows,
  put back after creation and show). A drag follows the pointer's own path
  (`entry.drag`, so it crosses seams in small steps and loses no ground at an
  edge). Spots are saved per display setup as the character's own corner
  (`v: 2`; an older save reads as the window's corner); a restart puts it back
  exactly, a setup that is gone falls back to the default spot. macOS undoes
  a move that puts more than about a fifth of a window on a neighbouring
  display: there the room stays within `SEAM_SHARE` (`keepOffNeighbours`),
  geometry sends the `limits` and the chat's room opens away from the seam
  (`sideWithin`). Measure with `node scripts/verify/dev/verify-mascot-desktop.mjs`
  (corners of every display, the seam, a restart, the menu, the bubble,
  the effects; screenshots next to the report).
- Placement rules live in `placement.ts` (pure, `placement.test.ts`):
  `placeChat` picks the chat's side from where the character stands (above
  and left by default; below near the top, right near the left edge) and its
  room on that display (60 % of its height at most); `effectSide` and
  `effectLane` put the effects beside the character, never over it. The
  window holds the chat's room on that side: `FloatingBotWindow` reads the
  layout when the mascot comes to rest (a drop, a walk, the chat opening, a
  display change) and, when the side flips, moves the window to its new
  corner with `floating-bots:frame` (the page hidden for that frame, the box
  it drew just before sent along), so the character never jumps.
- The chat stays put (`window-frame.ts`): while the mascot is home the
  window already holds the quick chat's room (`chatHomeSize`,
  `FLOAT_HOME`), anchored on the character's bottom-right corner, so
  opening and closing the balloon does not resize or move the window. The
  balloon is drawn in that room, above the character, and scrolls. A grip
  resize or a drag away grows the window in one step, and closing fits
  back to that room rather than to the bare character. The away badge
  still fits the window to itself. Drags move the window once a frame
  (`setPosition`, one request in flight); main saves a spot once the window
  stands still and only calls `setIgnoreMouseEvents`, `setFocusable` and
  `focus` on a change. A focus that moved the window is put back on that
  same turn. With the balloon open the mascot stays home (no
  wander, no flight while its bot works), draws at 30 fps at most and the
  skin's loops rest. Measure with `node scripts/verify/dev/verify-mascot-chat.mjs`
  (isolated real Electron: open latency, window moves, clipped and dropped
  frames, mascot jumps, position writes, the balloon's gap to the
  character and click-through of the transparent parts, theme).
- The balloon has no shield: dragged by its header it comes right up to
  the character from any side (over the stage's empty room, touching its
  box), never over it (`clampBalloon` in `Balloon.tsx`, `FACE_INSET` 0).
  The quick chat keeps the width its window holds (288 px) unless the person
  sizes it, grows in height up to the room on its display and then scrolls
  (`balloonSize`), and slides back onto the display when the stage hangs off
  the edge (`shift`). It wears the main chat's tokens and type (18 px
  corners, 13 px on a 20 px line, the user bubble) and the app's composer row
  at its scale: clip, field, model chip, voice button (Send once typed). The
  clip and the chip are menu events (`attach`, `model`): main brings the app
  forward and the brain opens that bot's own composer file picker or model
  picker (`COMPOSER_ATTACH_EVENT`, `COMPOSER_MODEL_EVENT`). It opens and
  closes with `useHeldMenuMotion` (the open played backwards). Only the part
  of its offset away from the mascot grows the window; the part toward it is
  a `translate` inside the window it has. It sits above the art (z-index 2),
  under the effects (z-index 3).
- Voice calls with the mascot reuse the app's call, never a second one: the
  engine (`LiveCallEngine`) runs once in the app page (`CallEngineHost` in
  App, for the bot `useOnCall()` names) and publishes the call
  (`src/lib/voice-mode/live-call-store.ts`); the app's pill (`LiveCall`) and
  the mascot only show and drive it. The mascot's call button (the balloon
  composer's voice button, `hints.call`, and the menu's "call") starts that same call for its bot
  (`mascot-call.ts`, `runMascotCallEvent`): one call at a time across app and
  mascots (`lib/call.ts`). The brain sends `snapshot.call` (`FloatingCall`)
  and the levels on their own channel (`floating-bots:level`, 20 Hz, rounded);
  the window draws `MascotCall.tsx` (the pill under the mascot's feet, inside
  the stage's room; the card where the balloon goes) and the mascot bounces
  (`--fb-voice`) and leans in (`data-call`), never under reduced motion. The
  microphone is the app page's (its permission), never the mascot window's.
  Main sanitizes `call`, its events and their settings patches. Measured in
  `verify-mascot-chat.mjs` (call leg); the app's call: `verify-voice-mode.ts`.
- Under the pointer (#11690) the character grows to 1.2 about its centre, at
  once (no delay), over the `micro` step on `ease-out-quint`, and back the same
  way; pressed or carried it gives to 0.95 of that (`HOVER_GROWTH`,
  `PRESS_GIVE`, `grownUnderPointer` in `hover-controls.ts`). It is a transform
  on `.fb-grow`, around `.fb-body`: no layout, no window resize, and the box
  main keeps on screen does not change. Reduced motion jumps to the size. The
  outline moves as it grows, so `grownPoint` keeps the pointer over it. The
  ogre's stomp crosses the stage and is done at rest size. Captures and frame
  times: `scripts/capture/desktop-pet-hover.mjs`.
- Mascot mode, slice 2 (ChatGPT Pets style). A plain click on the idle
  character starts point and chat where the desktop app has it (#11705, the
  Mac), opens the chat balloon elsewhere, and never starts a call (the field's voice
  button and the hotkey do; `mascotClick` in `hover-controls.ts`: a press
  that travels `DRAG_SLOP` is a drag, a long press or right click is the
  menu, a double click opens the app, a click on a call never ends it).
  Nothing stands beside the character (#11704): the prompt field
  (`ReplyPill`, `peek`) comes out under it `HOVER_IN_MS` after the pointer
  arrives and goes `HOVER_OUT_MS` after it leaves (`hoverControlsShown`), and
  stays while it has the focus or holds text; a press on the mascot
  (`onMascotPress`) pins that same field with its draft. Where the press
  starts point and chat, the field goes at once and keeps its draft; the
  mascot leaves its place, and once it is back the field waits for the
  pointer again. Under a finger the press always opens the field. Against a screen's
  edge the field slides in (`fieldShift`), the mascot does not move. What
  waits (`waiting.ts`: every open approval, kept while the card is closed) is
  said in words for `ANNOUNCE_MS`, then folds into a count on the shoulder
  (`MascotBadge`); the field's bell carries it while the field is pinned.
  Both, and Activity in the menu, open the activity card, which stands
  above the mascot's head, the mascot in sight under it (`CARD_PLACE` in
  `placement.ts`); with no room above it opens under the feet, and against a
  screen's side it slides in. The field and the count hide in Customize (zone `mascotHover`). The
  mascot itself is never drawn see-through. It answers the pointer on a
  circle around it (`HIT_CIRCLE`, the reference's 80 px for 56) as well as on
  what is painted past it, a two-finger scroll carries it (`scrollMove`), and
  its eyes follow the pointer every 50 ms while that moves near it: main reads
  it (`electron/floating-bot-pointer.mjs`, one 200 ms timer at rest for every
  mascot, none while they sleep or are hidden) and sends a still or far
  pointer's place only once (#11701). Captures and frame times:
  `scripts/capture/mascot-hover-field.mjs`. The card
  (`MascotTray`, events `tray` and `work`): the brain builds it from the bot
  panel's list (`loadBotActivity`, running only) and the approvals its
  threads wait on (`tray.ts` `buildTray`); the window only sees opaque ids
  (`a0`, `r1`, `TRAY_ID`), the brain keeps the thread and request and answers
  through `decideRequest` or `interrupt`. During a call the status chip and
  live captions (`captions.ts`: the person's words as heard, the bot's
  sentence word by word at the voice's pace, three lines at most) stand beside
  the character on the side the window holds room on (`MascotCaptions`);
  the switch is `captions` in the call settings (Settings > Appearance). The
  mascot's pose follows the phase (`callPose`).
- The call hotkey (`electron/mascot-hotkey.mjs`, Control+Option+Space by
  default, `HOTKEY_CHOICES`, Settings > Appearance) is registered with
  `globalShortcut` only while the brain asks (setting on and a mascot shown,
  `hotkeyConfig`), never twice, and let go when no mascot is shown, when the
  main page goes and at quit. Main reports `tap`, `hold` and `release`
  (`floating-bots:hotkey`); holds are read only on the mascot's push-to-talk
  call, through a short-lived macOS probe of the chord's modifiers
  (osascript, `NSEvent.modifierFlags`; elsewhere every press is a tap). The
  brain decides (`hotkeyAction` in `hotkey.ts`): start the call with the
  mascot's bot, mute or unmute, talk while held. Tests:
  `electron/mascot-hotkey.node-test.mjs`, `hotkey.test.ts`,
  `hover-controls.test.ts`, `captions.test.ts`, `tray.test.ts`; real Electron:
  `node scripts/verify/dev/verify-mascot-desktop.mjs` (hover controls and click-to-call
  legs, screenshots next to the report).
- The desktop mascot's menu (right click, long press, the menu key or
  Shift+F10) is main's native menu, popped exactly at the pointer
  (`floating-bots:menu`, `menuPopupPoint`: the page's CSS pixels times its
  zoom, kept inside the work area of the display under it); the drawn
  `.fb-menu` stays for the in-app overlay and an older preload. Its items
  come from the brain (`floatingMenu` in `brain.ts`): Talk, Start a voice
  call, Open in Sagax; Switch bot (`switch:<botId>`) and Moves
  (`move:<clip>`, the list of `moves.ts`, shared with the Appearance gallery);
  Hide for 1 hour (`snooze`, `hiddenUntil`, the window reopens by itself) and
  Put back in the window (`dock`); On the desktop (always on top, fly away, activity) and
  Settings (Settings > Appearance). Items may be separators, greyed or one
  level of submenu (`menuTemplate`). A move goes from main straight to that
  window (`floating-bot:move`), never through the brain. A switch re-keys the
  window in main (`floating-bots:rekey`): same mascot, same spot.
- Effects (signs, thought dots, Zzz, hearts, sparkles, confetti, Trombi's
  sparkle) are drawn in the lane beside the character (`.fb-fx[data-side]`),
  never over it; add a new one there.
- The floating cluster (the character and the pill hanging on it: the quick
  input "Écrire à ...", or the call's pill) never goes under the macOS Dock,
  the Windows taskbar, a Linux panel Electron reports in `workArea`, or off
  screen (2026-10-13). The page reports the pill's box with the character's
  (`setBody(rect, keep)`, `keepRectIn`); main keeps their union inside the
  display's `workArea`, never `bounds` (`clusterBox`, `clampClusterToDisplays`),
  on every drag step, at drag end, when the pill opens, on `display-added`,
  `display-removed`, `display-metrics-changed` (the Dock resized or hidden,
  scale or resolution changed) and on show. When the union is taller or wider
  than every work area, the character stays inside and the pill may hang out.
  Where the Dock is right under its feet the pill goes over its head instead
  (`pillSide` in `placement.ts`, `layout.pill`), the reply's bubble stacked
  above it. Linux: the same `workArea` clamp; click-through stays off (a
  compositor that reports `workArea === bounds` does not hide its panel).
  Positions stay in `floating-bot-positions.json`: per display setup as before
  (`{x, y, v: 2}`, 32 keys, the shape older builds `slice(0, 32)`). Per-display
  spots live in a second file, `floating-bot-display-spots.json`, keyed by
  `displayIdentity` (`<id>@<origin>`, not size or scale; 64 keys, with `t`).
  A mixed `display:` key left in the setups file is purged on load. Tests:
  `electron/floating-bot-cluster.test.mjs`.
- A sleeping mascot is unmistakable (2026-10-13): the stage carries
  `data-asleep` when it naps or the brain's pose is `sleep` while it rests
  (`mascotAsleep` in `sleep.ts`; never while dragged, walking or flying).
  The shared layer dims the character and floats outlined "z Z" beside the
  head; reduced motion keeps the glyphs still and the closed eyes. The crab
  draws a closed-eye `asleep` face. Tests: `floating-bots/sleep.test.ts`.
- The balloon wears the app's theme: the brain sends `theme` (the skin and
  the brand accent, `theme.ts`, followed live) and the window stamps it;
  Trombi keeps its Hibou 98 balloon whatever the theme.
- Main retries a page that fails to load, reloads a dead or silent one, keeps
  a state sent before its window exists, and logs the page's errors; the
  window falls back to the plain owl rather than drawing nothing.
- The character (owl, Shapes, Trombi, Bunbu, Shiba, Frog) and its look live with the bot
  (`bot.mascotLook`, `shared/mascot-look.ts`, validated by the server), chosen
  in the mascot picker (`MascotPicker.tsx`, #5369: see the rules just below) and
  drawn by `BotAvatar` for every bot avatar in the app; never draw a bot's
  mascot outside `BotAvatar`. By default the owl and its Common skins are
  the bot's to wear. The picker shows every other character in its grid,
  greyed with its padlock, its achievement and progress: it is not worn
  (and no longer previewed: the picker has no preview). Shapes unlocks with
  a linked Grok account; locked, every shape carries the padlock and the "+" is absent. Trombi
  stays out of the gallery until its hidden command earns it (an easter egg
  behind a secret achievement; do not write the command down). Bunbu and
  every skin above Common unlock with their achievement. Every skin card
  shows (2026-10-14): a locked one greyed with the padlock, not
  selectable (`aria-disabled`, a click does nothing), its tooltip and label
  naming the achievement that unlocks it. An earned skin unlocks its
  character (Trombi excepted), worn in that skin. A locked reward stays out
  of the app icon picker. What a bot already wears stays listed. The phone
  follows the same rules from the server's reward keys and has no Grok
  detector of its own.
- Bunbu is an original character of ours (a collectible-vinyl little monster:
  long paddle ears, gumdrop body, five small teeth, a tummy heart). It is
  inspired by the designer-toy genre, never a copy of an existing one: keep
  its silhouette, name and palette our own (no Labubu or Pop Mart design,
  name, logo or packaging). Its parts are SVG paths in `bunbu-art.ts`
  (`BunbuMascot.tsx`), its skins in `skin-fx/bunbu-skins.tsx` (shared
  finishes from `shape-skins.tsx` plus Plush and Velvet); its signature ear
  flop is the `ruffle` clip (the registry's `moveLabels`). iOS shows the owl
  for it until ported (`ios/README.md`).
- Shiba (direction C, "aplat net", approved by the maintainer on 2026-10-09) is an
  original drawing: a front-facing cartoon dog in flat tones, no photo or
  pose traced. Its art is data in `shiba-art.ts` (draw ops with paint roles,
  sixteen faces with the Shapes ids, sit, stand and lie stances, the bust
  under 48 px, the coat darkened when light so the cream mask reads); its
  moves are pure functions of time in `shiba-moves.ts` (the fourteen shared
  moves ported plus the dog's own, composed by `ShibaRig`, never run under
  reduced motion). The CSS idle in `shiba-mascot.css` must keep its
  transform origins scoped to `:not(.shiba-rig)`: an inline origin would
  shift the rig's transform attributes. Its skins are palettes per role
  (`skin-fx/shiba-skins.tsx`); strokes take the solid `lid` role, never a
  gradient. It is a Mastery character: its unlocks are in
  `shared/mascot-unlocks.ts` only. iOS draws it from the generated
  `ShibaStillArt.swift` (`ios-mascot-export.test.ts`).
- Frog (the smug sad frog, direction C, approved with the Shiba) follows the
  same contract (docs/mascots.md): art as data in `frog-art.ts` (the head's
  outline carries the eye domes, the lids and the lips carry the sixteen
  faces, the brow layer stays empty), the skin a 24 % tint of the bot color,
  moves as keyframe tracks in `frog-moves.ts` laid over the idle life as
  changes from rest by `FrogRig` (so the breath and the blinks never stop),
  the legs, the haunches, the arms and the pond redrawn by the loop only when
  their quantized value changes. Its CSS origins are scoped to
  `:not(.frog-rig)` like the Shiba's. A Mastery character: its unlocks are in
  `shared/mascot-unlocks.ts` only. iOS draws it from the generated
  `FrogStillArt.swift`.
- Crab (the pixel-rect crab, a free default with the owl) follows the same
  contract (docs/mascots.md): art as data in `crab-art.ts` (only
  axis-aligned rectangles, a coral fill and two black square eyes), skins in
  `skin-fx/crab-skins.tsx` (all common), moves as keyframe tracks in
  `crab-moves.ts` laid over the idle life by `CrabRig`. Its CSS origins are
  scoped to `:not(.crab-rig)`. Do not brand it Claude or Clawd. iOS draws it
  from `CrabArt.swift` (hand-written rects, palettes fixture-checked).
- Shapes: clean-room, 2026-10-08. The Shapes character matches the look
  and behaviour the maintainer measured on a public avatar studio, written entirely in
  our own code: no code, data table, path or asset of that site was copied
  (it has no licence; do not open or paste from it). Facts matched: one SVG
  body from 64 radii smoothed into a closed outline, radius unit R; eight
  shapes (Circle, Heart, Squircle, Capsule, Triangle, Hexagon, Cloud,
  Teardrop), each derived from our own figure (`shape-art.ts`: superellipse,
  stadium, grown triangle and hexagon, five-circle union, two-circle hull,
  parametric heart) and sliding into one another over 0.45 s; the clay finish
  (the Clay skin, id `plain`: a light upper left to a darker rim in four
  steps, 62% white, 20% white, the color, 40% near black); eyes as rounded
  bars cut through the body (fill-rule evenodd, the page shows through),
  placed on an imaginary head turned 28 and tilted 29 degrees,
  foreshortened, pushed to the outline, kept inside it by our gaze solver,
  an eye turning away fades (`shape-engine.ts`); sixteen faces and twelve
  Clay colors (`shared/mascot-colors.ts` palette `clay`, cobalt #3b93f0)
  blended over 0.45 s; idle wander on five slow loops, drift and breath on
  3.4 s, blinks every 1.9 to 4.6 s (0.18 s, sometimes double); the face turns
  toward the pointer (16 degrees sideways, 13 up or down, easing over
  0.85 s, touch ignored); fourteen moves (`shape-moves.ts`: Thinking, Wink,
  Wide eyes, Alert, Notification, Exclamation, Sleep, Egg, Hexagon, Play,
  Orbit, Swirl, Burst, Comet) with our own 3D ring and ribbon generators.
  Reduced motion draws the still pose and plays no move; avatars under 44 px
  draw the still pose. The stored shape ids stay the ones the server and the
  phone know (`bean` is the heart, `pill` the capsule, `pick` the triangle,
  `drop` the teardrop); the five retired shapes map to the nearest one
  (`LEGACY_SHAPES`). The Clay colors are new color names: the server needs
  this build to save them, and the phone shows them only once ported
  (`src/lib/mascot.test.ts` exempts them until then). Tests:
  `src/components/shape-engine.test.ts`.
- Bot colors live in `shared/mascot-colors.ts` (palettes Vivid, Pastel, Deep,
  Neon, Neutral; the original fifteen ids keep their values) and every skin,
  the owl's included (`OWL_SKIN_TIER`, `LEGACY_OWL_SKINS`), has a rarity. The
  gallery's detail shows one palette and one rarity at a time
  (`editor-tabs.ts`, covered by `editor-tabs.test.ts`); a renamed skin id
  goes in the legacy table, never removed.
- Per device:, the mood (`omb.floatingBots.mood.v1`, never punishing),
  and the settings "Fly away during tasks" and "Activity level"
  (`omb.floatingBots.prefs.v1`, Settings > Appearance and the right-click
  menu). The bar under the mascot is the thread's context, from the chat
  header's own figures. User docs: `apps/docs/content/docs/features/floating-bots.mdx`.

### 8.4 Cartes et questions dans le chat

#### Approbation dans la conversation (D-20261208-096)

La carte nomme le bot, montre les faits de l'appel ainsi que l'échéance du
serveur quand elle existe. Les actions de décision restent dans la carte.
Si un de ses boutons actifs est hors de portée, le composeur affiche la même carte
avec ses actions et un lien vers les boutons de la carte chargée. Si le fil est couvert, les actions suivent le
composeur en avant-plan ou le rappel de la fenêtre. Les Réglages les suspendent
jusqu'à leur fermeture.

#### Question épinglée au-dessus du contenu (M-20261209-025)

Dans une conversation, une page, un salon ou une feuille de tâche, la carte
épinglée flotte au-dessus du compositeur. Seule la fin de la zone défilante
gagne de l'espace. Le flou remplace le fondu du bas dans la bande en dégradé
au-dessus de la carte et l'espace jusqu'au compositeur. Un voile plus opaque
prend le relais si le navigateur ne peut pas flouter. La carte reste opaque
et défile à l'interne en fenêtre courte. Dans les rangées d'activité
sous la carte, le statut s'atténue jusqu'au survol ou au focus.

#### One look for every interactive question (2026-10-20)

The maintainer's capture: every question a bot asks looks the same. Under the bot's
bubble, a separate card in the bubble's own fill (`bg-card`), 16px corners,
12px padding (the reference's bubble surface, measured 2026-11-16, #4490),
the bubble's width; the question in bold; one row per answer (7px padding,
16px corners): a 24px key with 8px corners (A, B, C, a lighter fill and a
hairline, the picked key in the accent fill) then the label in 14/20 plain
text. No outline, no technical header, no Send for a one-pick question. A
row lights up under the pointer, a click is the answer, the letter keys
answer once the card has focus. Choose several, a set or a form: boxes in
place of keys and the reference's Submit, a filled ink pill (8px by 16px,
14/20 medium); a checklist's other buttons are the same pill unfilled. A
form (#4490, #4910) is answered one question at a time, the way Claude Code's
AskUserQuestion is: a step bar of short chips (the row's header, a check on
an answered one, then Review), the question on top at full width, its
answers as a numbered vertical list (1-9 pick, Enter continues, Esc folds
the pinned card) with "Other, specify" as the list's last row, a follow-up
field (a row with `when`: parent question and option) hung under the one
answer that needs it, Back and Next, then a review step and the one Submit.
An old card with no `when` hangs an optional text row under the choice row
before it, always shown. An answer in words: one plain
field (the "Other" row opens it). Once answered the card stays, the chosen
row marked and the others dimmed (never folded into a line).

- Web/desktop: `src/components/QuestionSheet.tsx` (`QuestionSheet`,
  `SheetChoices`, `SheetKey`, `SheetField`, `picksInAnswer`). Used by
  `QuestionCard` (AskUserQuestion and the engines' asks, also on the
  Approvals screen), `OptionCard` (ask_person and flat asks, in a chat, a
  room or a bot-to-bot thread) and a widget's one choice (`ChoiceRows` in
  `widget/WidgetBody.tsx` shows the key in place of a radio ring).
- iOS/iPad: `ios/App/Cards/QuestionSheet.swift`, used by
  `QuestionCardView` and `FlatQuestionCardView` (a live flat ask; a
  permission or a proposal keeps `CardView`). `AskQuestionAnswer.byQuestion`
  and `.picks(in:labels:)` mirror `picksInAnswer`.
- Gallery: `src/gallery/question-cards.html` (`?lang=fr&skin=midnight`);
  the phone's `ios/parity/capture.sh cards` shows the same variants.
- Tests: `QuestionSheet.test.ts`, `QuestionCard*.test.ts`,
  `OptionCard.test.ts`, `WidgetChoiceList.test.ts`, `AskQuestionTests.swift`.

#### Carte d’Artifact Claude (#6104)

Dans une réponse du bot en conversation directe, « Demander une copie Sagax » se
place à côté d’« Ouvrir » et reprend le style du bouton de la carte. Le bot dépose
son brouillon dans la carte de page habituelle. Le brouillon s’ouvre dans la vue
de page, avec les actions de partage masquées.

#### Side cards on the chat's right edge (2026-10-19)

The dev context pods (Environment, Context, Connectors, Changes) and the
"This run" checklist above the composer are one column: same width, same
right edge, same card. Both draw with `src/lib/side-card.ts` (`SIDE_CARD`,
`SIDE_CARD_HEADER`, `SIDE_CARD_ICON_BUTTON`) and take their width from
`railGeometry` (`src/components/dev-pods/DevPods.tsx`); the run card sits
in `RailAligned`. The person enables it in Settings > Developer. When the rail fits
it sits beside the messages. In a narrow pane the composer reserves its height.
Closing the card dismisses the current run, including steps that arrive later.

#### Cartes d’affichage sur Apple Watch

La pile précède le hub du bot gardé, accessible par le bouton de grille. Une
carte de confirmation est un panneau blanc arrondi : le contexte, le titre
(34 pt, gras, arrondi, rapetissé s'il le faut pour garder l'action à l'écran), la note et l'action tiennent dans le panneau. Le point
et l’action prennent l’accent du bot émetteur, avec le calcul de contraste
partagé. Le texte suit la langue de l’app.
Un gabarit que cette version ne dessine pas reste à l’écran avec son titre,
sans corps inventé. Captures watchOS en français et en anglais avec
`-watch-demo card-hero` et `-watch-demo card-empty`.
La montre conserve son apparence sombre sur le simulateur.

#### Fichiers cités dans un message sur ordinateur (D-20261220-026)

Le bouton Afficher dans le dossier reste en place. Un clic droit sur le nom
du fichier, la touche Menu ou Maj+F10 ouvre le menu du fichier. Enregistrer
une copie suit la commande d’affichage et précède Copier le chemin. Ouvrir
reste en tête quand l’application peut ouvrir le fichier. Échap ramène le
focus au nom du fichier. Le dialogue du système choisit la destination.
Une annulation reste silencieuse. Un fichier disparu ou un dossier ne propose
pas de copie. [Captures en clair et en sombre](../mockups/save-copy/).

#### Dernière capture d'une session (#9883)

- Un tour qui a agi sur un ordinateur ou un navigateur laisse une seule rangée
  compacte : vignette de taille fixe, « Écran final », loupe. Un clic ouvre l'image
  dans la visionneuse habituelle. La capture que la personne a demandée reste
  affichée en entier, sans rangée en double.
- La rangée ne devient jamais la ligne d'aperçu dans la barre latérale et se masque
  avec Personnaliser (Détails du message). iPhone et Android ne l'affichent pas.

### 8.5 Réglages

#### Settings layout: one card level, sub-pages for long settings

The rail starts with search. The Settings page title stays at the top with the
round Close button and no shadow (M-20261208-084, M-20261208-086). The title lines
up with the group labels and row text (M-20261208-090). The Vault explains its
encryption beside its content. Shared pieces from `SettingsPrimitives.tsx` include
`SettingsNotice` for errors and messages (a one-row card),
`SettingsGroup` (grey heading, one card of rows), rows with the row insets
(`DescribedRow`, `CompactRow`, `SettingsTextRow`, `FieldRow`), `FIELD`,
`PILL` and `PRIMARY_PILL`. No page-made cards, inputs or buttons.
Settings draws one level of card: what sits inside a card is flat (no
bordered box in a bordered box; `ManagedProfileIdentity flat` in General).
A setting too long for a card gets a sub-page instead of a growing card
(`src/components/SettingsSubPage.tsx`): the section shows a
`SettingsSubPageRow` (title, one-line summary, Edit) and the page replaces
the section with a back arrow and the breadcrumb "General > More appearance".
Back, the breadcrumb and Escape return to the section (Escape is taken in
the capture phase, so it never closes Settings from a sub-page). The open
page is `appSettingsSubPage` in the store (`toggleAppSettings` with
`subPage`; any other navigation clears it); register a page in `SUB_PAGES`
in `SettingsModal.tsx`. About me was the first; it left the settings on
2026-11-17 (the owner: the person's bots keep it, `sagax_settings`
`account.aboutMe`). General keeps Mode and Accent as rows. In the Grok Bot
layout the rows read as the reference desktop app draws them (1.15.0, and again
in 1.17.0, #11365): Theme
(Follow system, Light, Dark), then the accent of the messages (Black, Bot
color), each a row with an outlined menu, never a tile; Sagax's own accent
follows as App accent. The rows never stack: a long label wraps. Measured in 1.17.0:
rows 56px tall, 14px side margins, 20px between label and control, menus 32px
tall; this card follows them, the window's other rows keep their 60px. More appearance
holds the theme gallery and its customizations (M-20261208-042). Advanced
follows Backups and storage inside System (D-20261208-043). The Mascots
entry is hidden and its existing sub-page is available (M-20261208-049).
Advanced applies to older Simple preferences. The switch, per-bot cards,
Context pods and help link are hidden (M-20261208-050 to M-20261208-053,
M-20261208-070). Release notes ends the Updates card (D-20261208-057).
The About entry is hidden there (M-20261208-089). The account menu still
opens the app version and licenses. Tests: `src/components/SettingsSubPage.test.ts`,
`src/components/SettingsModal.serverMode.test.ts`.

#### Settings split: Account, Security, Vault, Models, Voice (2026-10-28)

The account card shows the signed-in organization on its own Team line
when a name is available (M-20261208-044). Account keeps the account (who is
signed in, name, photo, About me,
language, time zone) and what General held (server, default bot, tours,
Advanced). Security (`security`) holds the security keys, the approvals that
need a key, the person's approval rules (`MyApprovalRules`, paged with
`SettingsPager`, the Usage traces' pager) and My tool access. Vault
(`credentials`, label Vault) holds the vault, the one-time card, purchases and
1Password. Models (`engines`) keeps engines, every key, web search and
images; Voice (`voice`) holds the person's voice keys, the microphone, the
voice engine and Live calls. Nothing was removed and no right changed.
`CARD_HOME` (`src/lib/settings-sections.ts`) sends an old link's card to its
new page; the self-knowledge builder reads it too. Tests:
`src/components/SettingsModal.splitPages.dom.test.ts`. Captures:
`scripts/capture/settings-pages.mjs`.

### 8.6 Skins, couleurs, bulles et icône

#### Skins and contrast (2026-10-08)

Skins are blocks of tokens in `src/styles.css` (`[data-skin="x"]`), listed
in `src/lib/skins.ts`: Pulsatrix, Pulsatrix Light, Midnight, Atelier,
Foundry, Lagoon, Graphite, Linen, Dusk, Daylight, Hibou 98 (`retro98`, plus
its structural `src/styles/retro98.css`) and Meadow. Each skin is one mode
(light or dark).

##### Skin families (2026-10-19)

Decision: "chaque skin devrait avoir ses propres variantes au lieu d'avoir des
skins très proches visuellement". Settings > Appearance > Skin shows
FAMILIES (`src/lib/skin-families.ts`), then the chosen family's Variant
(swatches, like Background effects' Colour) and its Mode (Light, Dark,
Auto: follows the system; a pill like Intensity). A variant in a scheme IS
one of the skins above, unchanged:

- Sagax, the default: the website's palette (`sagax-light` / `sagax-dark`).
- Pulsatrix Blue, the former default: Blue (`pulsatrix-light` / `pulsatrix`).
- Studio: Neutral (`daylight` / `midnight`), Slate (`linen` / `graphite`),
  Plum (`dusk`, dark only), Meadow (`meadow`, light only).
- Atelier: Brass (`atelier` / `foundry`), Lagoon (`lagoon`, light only).
- Hibou 98: its own family, secret as before, no variant or mode row.

Storage: `omb-skin` still holds the worn skin id (CSS, the Windows caption
overlay, the phone's "Same as my computer" and older builds read it as
before), so every saved skin maps to itself with no migration step.
`omb-skin-mode` = "auto" adds Auto: the first-paint script (`index.html`,
`src/lib/skin-bootstrap.ts`, kept equal by `skin-families.test.ts`),
`readSkin()` and `installSkinAutoFollow()` (main.tsx, live on a system
change) swap a paired skin for the system's scheme; a variant with one
scheme turns Auto off. `omb-skin-variants` remembers the last variant per
family. Both travel with the person (`shared/user-preferences.ts`), in
backups, and `omb-skin-mode` in `/api/me/appearance`.

- One option, one place: General's Theme menu (12 skin names) is gone; the
  skin, its variant and the mode are chosen only in Appearance > Skin.
- A new skin goes in a family (a variant's `light` or `dark`); the tests
  fail if a skin id has no place or two. Each skin block sets
  `--skin-swatch` (the decorative variant swatch, never text).
- iOS mirrors the model (`ios/Sources/CompanionCore/SkinFamilies.swift`):
  families Black (Black, Dim: the phone's own), Pulsatrix, Studio, Atelier;
  Auto is ThemeMode `.system` with the variant's pair, Light or Dark is
  `.fixed`; "Same as my computer" stays a source toggle. Meadow is not on
  the phone yet, and Hibou 98 stays desktop only.
- Tests: `src/lib/skin-families.test.ts`, `src/components/SkinPicker.dom.test.ts`,
  `src/lib/skin-bootstrap.test.ts`, `ios/Tests/CompanionCoreTests/SkinFamiliesTests.swift`.
  Gallery: `src/gallery/skin-families.html` (`?view=board` every family and
  variant; `?skin=&auto=1&unlocked=1` the picker).

- Never hard-code a colour in a component. Fix a failing pair in the skin
  block (or in `retro98.css` for Hibou 98), never in the `.tsx`.
- Every popover, menu, picker, sheet and floating card wears
  `popover-surface` next to its background class. The class points the
  generic tokens (`ink`, `ink-secondary`, `ink-tertiary`, `panel`, `inset`,
  `hairline`, `raised`) back at the `--color-popover-*` set, which each skin
  resolves once at its root. Without it a popover opened from a band that
  re-points `ink` (Pulsatrix Light's navy `.content-topbar`, the inverted
  bubbles of Daylight and Meadow) inherits the band's light ink onto a
  white card: the thread picker measured 1.11:1 that way.
- New popover code paints from the popover tokens directly: `bg-popover`,
  `text-popover-ink`, `text-popover-ink-secondary`,
  `placeholder:text-popover-placeholder`, `bg-popover-field`,
  `border-popover-border` (a field outline, 3:1), `border-popover-hairline`,
  `bg-popover-hover`, `text-popover-accent`. `TaskPicker` is the reference.
- Targets, measured on the surface the thing is actually drawn on: 4.5:1
  for text (body and secondary alike, placeholders included), 3:1 for
  icons, check marks, the focus ring and field borders, a just-perceptible
  step for decorative hairlines and surface-on-surface fills.
- `pnpm check:contrast` (`scripts/check-skin-contrast.mjs`) measures every
  skin at its root and inside every context that re-declares tokens (a
  `[data-skin="x"] .class { … }` band, `.popover-surface`, the bubble
  `@scope` blocks), including translucent washes (`hover`, `selected`,
  status tints like `bg-danger/10`) composited over what they sit on. It
  runs inside `pnpm test:unit` via `src/lib/popover-contrast.test.ts`. A new
  band or a new token pair goes in that script, not in a one-off test.
- Run it after touching any palette value. For the real app, launch the
  harness
  (`node --experimental-strip-types scripts/control-omb.ts ui launch`), set
  the skin with `ui eval --js "localStorage.setItem('omb-skin','<id>');
  location.reload()"`, open the surface, and screenshot or measure its
  computed colours with `ui eval`.

##### Skin families with a sheet of their own (M-20261217-036, #8297)

The themes of the interface presets (Claude, Grok Bot, Dots) are
skin families on the mechanism above, never a second theme path: the same
`omb-skin` choice, a light and a dark skin per family, Auto. A family that
brings more than tokens keeps its two blocks and its structural rules in
`src/styles/skins/<family>.css` (the file named after the family's id):

- `src/styles.css` imports the sheet last. Tailwind inlines an `@import`
  where it stands, so the family's blocks follow the generic `[data-skin]`
  block and the light skins' shared rules, as a skin block of `styles.css`.
- Every rule in the sheet starts with one of the family's own skins
  (`[data-skin="x"]` or `:is()` of them), so it is inert once the person
  wears another skin; structural rules use the hooks the app exposes
  (`data-chat-bubble`, `data-composer-box`, `data-retro-role`), never a new
  class in a component.
- The skin tools read the sheet with `styles.css` through one list,
  `scripts/skin-stylesheets.mjs`: `pnpm check:contrast`, `pnpm gen:switch`,
  `pnpm gen:bubble` and the tests that look a skin's block up.
- A light family's skin joins each shared light-skin `:is()` list of
  `styles.css` (the mascot's shadow, the menus' light appearance, the
  composer's fills, the round controls).
- Claude Duet is the iPhone app's own look (M-20261221-168): a stored
  `duet-light` or `duet-dark` wears Pulsatrix here and stays stored
  (`PHONE_SKINS`, `src/lib/skin-duet.test.ts`).
- The free face of the Claude family is Schibsted Grotesk
  (OFL 1.1, `src/styles/fonts/`), never an app's own font; nothing of that
  app (logo, wordmark, icon set, font) is copied.
- Tests: `src/lib/skin-family-sheets.test.ts`.

##### Custom colours and textures (M-20261119-073)

Each row of swatches (Colour, Duo-tone, Mood) ends with a custom swatch: the
person's colours inside a ring of every hue (`.custom-swatch-ring`). A click
wears them and opens `CustomColourEditor.tsx` under the swatch
(`AnchoredPopover`): one colour; two colours and the gradient's angle; the
mood's ground and two accents, each the system's colour well beside its hex
code, and the light and dark miniatures of the family. Every change is worn at
once. The choice is the tint itself, `omb-skin-tint` =
`custom:#rrggbb` | `custom-duo:#a,#b,<0-359>` | `custom-mood:<ground>,<a>,<b>`
(`src/lib/custom-tint.ts`, the same form as the Perspicax account), stamped on
the root as its kind; `omb-skin-custom` remembers each row's last colours and
travels with the person. `src/lib/custom-colours.ts` writes one adopted sheet
for every skin of the colour families with the tokens a variant block sets:
the fill and the accent text toned like a bot colour (`holdContrast`,
`toneForSurface`), `accentInk` on the fill with every gradient stop fitted to
4.5:1 under it, the person's bubble from `bubbleColors`, the switch following
the accent, and for a mood (or a colour at full intensity) a palette of its
hue with its inks at 4.5:1. The grounds it fits on are
`src/lib/skin-grounds.ts`, written by `pnpm gen:switch`. Tests:
`src/lib/custom-colours.test.ts` (every skin, black to white),
`src/components/SkinPicker.dom.test.ts`. Gallery:
`src/gallery/skin-families.html?view=settings&sample=1`.

Textures: none, grain, fine grain, paper, grid, mesh, dots, lines, frosted
glass (`src/styles/skin-texture.css`). Fine grain, paper and frost are an inline
SVG noise of a few hundred bytes in a mid grey; each glow layer under a
texture keeps its own size, so a glow never tiles.

#### Bot content has a default theme (2026-10-28)

Pages and widgets bots make draw in the app's look, sober as the reference design.
Every page the sandboxed frame route serves (`pageDocument`) starts with
one inline stylesheet (src/lib/page-theme.ts): the skin's tokens (the app
preview sends `theme=` and the person's skin as `skin=`, base64url JSON of
known tokens with safe values only, `decodeSkinTokens`; a reading link gets
light plus dark by the reader's system), Geist as a data: font
(server/geist-face.ts), the widget kit's components and a centered reading
column. It sits in `@layer sagax-theme`, so a page's own CSS always wins; a
Markdown page or a presentation follows it entirely. Widgets keep their kit
(src/lib/widget-kit.ts), now with plain content and the new components
(`CONTENT_KIT_CSS`: .stat-card, .stat-delta, .bar-chart, svg.chart, .list,
.lead). The phone draws the same kit (WidgetKit.generated.swift, from
`node --experimental-strip-types scripts/gen-ios-widget-kit.ts`) in its
skin's colors and sends `skin=` with its page previews. The prompt
(`WIDGET_KIT_PROMPT`), propose_page and show_html tell bots to use the
classes and variables. Same CSP and sandbox. Tests:
`src/lib/page-theme.test.ts`, `server/pages/published-pages.test.ts`,
`ios/Tests/CompanionCoreTests/ContentThemeTests.swift`. Captures:
`scripts/capture/bot-content-theme.ts`, docs/screenshots/bot-content-theme.

#### Accent on bot bubbles (desktop and iOS)

Settings > Appearance > "Accent on bot bubbles" (`sagax.botBubble.v1`, off
by default, one synced key; desktop `src/lib/bot-reply-bubbles.ts`, iOS
`ios/Sources/CompanionCore/BotBubble.swift`). On, only a bot's own reply
bubble, in a 1:1 chat and in a room, takes 14 % of the skin's accent mixed
into the skin's bubble grey, the page's own ink on it. The person's bubbles,
another person's message and the cards stay as they are. "Show bot replies in
bubbles" (`sagax.botReplyBubbles.v1`, on by default) draws a bot's replies as
plain text when off, on both. Notification sounds stay the existing choice in
`NotificationSounds.swift`.

#### App icon: the Pulsatrix logo (2026-10-14)

The app's default icon is the official Pulsatrix owl mark (white outline,
blue eyes and heartbeat line) on a night blue tile (2026-10-14). Every
surface comes from one generator, `pnpm icons:generate`
(`scripts/generate-app-icon.mjs`, helpers in `scripts/app-icon.mjs`): it
composes the SVG sources from `public/brand/pulsatrix-owl-mark-color-tight.svg`
(master `build/icon-pulsatrix.svg`, `build/icon.svg`, `public/app-icon.svg`,
`ios/AppStore/app-icon-ios.svg`, the Icon Composer layers in
`build/icon.icon/Assets/`), then rasterises the macOS iconset and `.icns`,
`electron/resources/app-icon.png`, `build/icon.ico`, the web manifest PNGs,
`public/apple-touch-icon.png` and the iOS AppIcon (RGB, no alpha channel).
16 to 64 px use a thickened variant so the pulse line stays visible. Never
edit an output by hand; change the composition and regenerate.
`scripts/app-icon.test.mjs` fails when a source drifts from the mark. The
Sagax owl, the default until then, stays in Settings > Appearance > App icon
as "Owl" (`public/brand/sagax-owl-app-icon.svg`); the default choice keeps the
id `sagax` so a saved reset still means "the bundle's icon". The Android
launcher is a separate artwork.

### 8.7 Fond et barres de défilement

#### Background effects behind the conversation (2026-10-18)

Settings > Appearance > Background effects ("Effets d'arrière-plan"), shown
as the skins are: a live preview (move the pointer and click in it), a
gallery of miniatures, the effect's colour (swatches) and the intensity
(low / medium / high). Per person and computer, nothing goes to the server:
`sagax-background-effect` (JSON `{effect, palettes, intensity}`,
`src/lib/background-effect-preferences.ts`), other windows follow through the
storage event. Default None: no canvas, no listener. Migration: the old
switch `sagax-glyph-ripple` "1" reads as Glyph ripple, anything else as None;
the first write removes it. Desktop only (a fine pointer), main conversation
only; the iOS app (native) has none. Keep these rules, covered by
`src/lib/background-effects.test.ts`,
`src/lib/background-effect-preferences.test.ts`,
`src/lib/background-engine.test.ts` and
`src/components/settings/BackgroundEffectsPicker.dom.test.ts`:

- Registry `src/lib/background-effects.ts`: id, kind (`none`, `glyphs` = the
  field below, `shader`), palettes offered (first = default), names and
  descriptions in i18n (`settings.backgroundEffects.effect.<id>.*`). Palettes
  `theme` (the skin's `--glyph-ripple-tint`, a hue shift, a hot core) and
  `mono` (the ink) follow the skin; the others have a light and a dark
  variant. Effects: glyphs, matrix, starfield, aurora, magnetic, synthwave,
  ink, bubbles, constellation, sonar, fireflies, crystal.
- Shader effects: one WebGL2 fragment shader each (`background-shaders.ts`,
  `vec4 effect(vec2 p)` over a shared prelude and footer), engine
  `background-engine.ts` (`ShaderField`), mounted through the glyph field's
  `mountGlyphField` wiring (size, density, skin, visibility, focus loss,
  reduced motion, click fences). Every effect reacts to the pointer and to
  clicks. Drawn at CSS resolution at most and under 1.44 Mpx; on battery
  (Battery Status API) half that and 30 fps; otherwise 60 fps at most. The
  clock runs only while a click lives or the pointer moved in the last
  1.4 s, then eases to a stop; the last frame stays, nothing runs at rest.
  Readability: while it runs, the quiet map of the glyph field dims the
  effect to 40% under text; alpha capped per scheme (`MAX_ALPHA`).
- No WebGL2, or a shader that does not compile: a shader effect falls back
  to the glyph field's 2D ring in the effect's colour, on a NEW canvas (one
  that holds a WebGL context never gives a 2D one; `data-fallback="2d"`);
  the picker says so. Unmounting an effect gives its context back
  (`WEBGL_lose_context`), so switching effects never piles contexts up; the
  miniatures' shared context starts over if it is lost.
- Focus loss (`blur`) settles the field, the glyph field included: a wave in
  flight stops when focus leaves the window (devtools, another app).
- Shaders: no `pow()` of a possibly negative base (`sq`), no `smoothstep`
  with reversed edges (`sstep`): both are undefined in GLSL ES and break on
  ANGLE/D3D.
- Miniatures (`background-preview.ts`): ONE shared hidden WebGL2 canvas for
  the whole gallery, copied to each tile's 2D canvas; first frames staggered
  (one shader compile per idle slot); a still frame, animated at 30 fps only
  while hovered, never with reduced motion; redrawn on a skin change.
- A click fence that contains the whole pane (the Settings dialog around the
  live preview) does not fence it (`startsRipple` with `pane`).
- Gallery: `src/gallery/background-effects.html`
  (`?effect=&palette=&intensity=&skin=`, `?view=settings`).

##### Glyph ripple (the `glyphs` effect, 2026-10-16)

- One `<canvas>` (`GlyphRippleLayer.tsx`), first child of the main chat
  pane, `pointer-events: none`, `aria-hidden`; the transcript scroller is
  `relative` only while the field is on, so it paints over the canvas. No
  canvas, listener or class when off. Side chats never show it.
- At rest: faint monospace letters and digits in islands, drawn ONCE (and
  again on resize, density or skin change). No React in the loop. A hidden
  window settles at once.
- The click effect is the energy weave (`src/lib/glyph-energy.ts`, WebGL2,
  2026-10-17): per glyph cell, a front torn by angular and spatial fbm,
  a wake threaded by ridged domain-warped veins flowing outward, a short
  flash at the click, scramble and flicker at the front, a bloom on hot
  glyphs, interference (cross terms of a coherent sum) where waves
  overlap, exponential decay and a per-cell afterglow (ping-pong energy
  texture). Pass 1 computes the energy on a cols x rows texture; pass 2
  only reads textures (glyph atlas, rest field, energy, quiet map). At
  most 6 waves of 1.8 s; requestAnimationFrame stops 650 ms after the last
  wave or pointer move; the last frame stays on screen. A faint glow
  follows a mouse or pen over the transcript (`pointermove`, passive).
- Readability: when a wave starts (and every 300 ms while waves run, in a
  frame, never in the handler) the text boxes of the message rows on
  screen (`QUIET_SELECTOR` inside `[data-message-row]`) become a quiet
  map: lit glyphs under text keep 38% of their brightness and get no
  bloom. Mark anything else to protect with `[data-glyph-quiet]`.
- No WebGL2 (or shaders that fail): the 2D ring (`src/lib/glyph-ripple.ts`,
  1.1 s, only the ring's cells redrawn, at most 3 rings) through the same
  `mountGlyphField` wiring (`GlyphEngine`).
- Colours: `--color-ink` and `--glyph-ripple-tint` (the skin's accent, a
  blue on Midnight whose accent is grey), read as resolved colours from the
  canvas; opacities per scheme in `LEVELS`.
- A ring starts on a main-button mouse or pen pointerdown in empty space on
  the transcript scroller, including the dock's empty margins. Message
  bubbles, transcript cards and errors, fields, menus, dialogs and
  `[data-no-glyph-ripple]` fence the effect. The composer is outside the
  scroller. The click is never stopped or delayed (passive listener).
- Reduced motion (the system setting or the app's `data-reduced-motion`,
  `prefersReducedMotion()`): the still field stays, no wave and no glow.
- Colour and intensity: the layer sets the canvas's border colour to the
  palette's tint and `data-gain` to the intensity (a multiplier of `LEVELS`).
- Gallery: `src/gallery/glyph-ripple.html` (`?skin=<id>&off=1`).

#### Overlay scrollbars (2026-10-18)

Scrollbars never reserve a gutter: `src/styles.css` sets
`scrollbar-width: none` on every element (and hides `::-webkit-scrollbar`)
in every skin but Hibou 98, which keeps its classic bars
(`src/styles/retro98.css`). `src/lib/overlay-scrollbars.ts`
(`installOverlayScrollbars`, called from `src/main.tsx` and the verification
preview) draws one thumb per axis over the edge of the element being
scrolled. It shows while a wheel, touch, scroll key or drag scrolls that
element, or while the pointer rests on the 12px strip along its edge, and
fades after `IDLE_MS` (1 s). The scrolled element wears `is-scrolling` while
its bar shows. A programmatic scroll (the chat following a stream) shows
nothing. The thumb reads the scroller's own `--color-ink`, respects
`--glass-top`/`--glass-bottom`, can be dragged, and is `aria-hidden`.

- Do not add `::-webkit-scrollbar`, `scrollbar-width`, `scrollbar-gutter` or
  `[scrollbar-width:thin]` styles in a component; there is one rule.
- An element that must keep a native bar takes `data-native-scrollbar`
  (the terminal, `.xterm`, is skipped already).
- Inside an open `<dialog>` the thumb is mounted in the dialog (top layer).
- Tests: `src/lib/overlay-scrollbars.dom.test.ts`.

### 8.8 Identifiants à l'écran

#### Never a UUID/GUID on screen (2026-10-19)

Decision: "N'affiche JAMAIS des GUID, on ne comprend rien." Jamais d'UUID/GUID
visible ; libellé humain, identifiant seulement en info-bulle ou action
Copier. On desktop, web, iOS and Android:

- Show a name: the bot's, the person's, the engine's, the environment or
  computer ("Cloud computer", "Local VM", the Mac's name), the repository
  or folder. When the name is gone, show a plain word ("Deleted bot",
  "Unknown person", "Removed engine", "Account 2"), never the id. Never cut
  an id short as a label (`id.slice(0, 8)` reads no better).
- The id may stay in a `title` tooltip or a Copy action for support, never
  in the text itself.
- Helpers: `shared/human-id.ts` (`isOpaqueId`, `containsUuid`,
  `readableOr`, `sagaxFolder`, `quotedIdOr` for server text a person may
  read), `src/lib/human-label.ts` (`personLabel`, `botLabel`,
  `engineLabel`), `src/lib/short-path.ts` (`shortPath`/`humanPath`: the
  folders Sagax names after ids, task-workspaces/<bot>/<thread>,
  parallel-worktrees/<bot>/<thread> and workspaces/<bot>, read as "This
  conversation's folder", "Parallel task's folder", "The bot's own
  folder"). iOS: `HumanID` (`ios/App/HumanID.swift`).
- Text the server returns to a bot that holds an id it needs (a cloud
  agent's `cloud_agent_id`, an `env_id`) tells the bot to name the thing
  to the person, never the id.
- Guard: `src/lib/no-visible-ids.test.ts` renders key cards and labels
  with UUID fixtures and fails when a UUID reaches visible text. Add a
  case there for any new screen that names records.

### 8.9 Connections rows, About and Keyboard shortcuts (measured, #4097)

Values read on the installed reference app's layout (2026-11-12), values
only. Sagax follows them in `src/components/plugins/plugins-style.ts`,
`src/components/AboutDialog.tsx` and `src/components/KeyboardShortcutsModal.tsx`.

#### Connections: two columns of rows

- The list is a grid of **two** equal columns (`repeat(2, minmax(0, 1fr))`),
  8px between the columns, 2px between the rows. Under **560px of list
  width** (a container query on the list, not the screen) each row spans
  the whole width: one column. Never three columns.
- A row has no border and no fill at rest: 16px corners, 12px padding on
  every side, 12px between the icon and the text, a 5% ink wash on hover.
  The icon is 40px, rounded. Row height comes to 64px.
- The name: 13px, medium weight, 18px line, one line with an ellipsis.
  The grey line under it: 13px, 18px line, the secondary ink, 1px under
  the name. The reference cuts it with an ellipsis; Sagax lets it wrap on
  whole words to two lines (the owner: never cut mid-word), and it says the
  kind and the source in full ("Plugin · claude-plugins-official", "Connector
  · Claude account"), never a parenthesis.
- The state at the right: "Connected" is a 12px green check, then 12px
  words in the tertiary ink, 5px apart (Sagax: "Installed" on the home,
  "Connected" in Manage). "Connect" is a small secondary pill (Sagax:
  "Connect", "Sign in", "Reconnect" keep that pill).
- A group title: 14px, medium, 20px line, 8px over it, 6px under it, 12px
  from the left so it lines up with the rows' text; its action ("View
  all", Sagax's "Manage on ...") is a 12px pill in the secondary ink, 2px
  by 8px of padding, 4px from the right edge.
- A shelf shows at most 6 rows (three lines of two) before "View all".

#### Connections: "Recommended for you" (measured, #4207)

Read on the installed reference app's bundle (2026-11-13), values only.

- It is the home's first shelf, under the search and the category chips,
  before the team's plugins and the featured ones; its key is
  `recommended-plugins`, its title "Recommended for you".
- It holds **6** picks (the same shelf of three lines of two) and its View
  all lists every pick. Nothing to recommend: no shelf.
- A pick is never installed already, and an item the team's admin blocked
  is left out, not greyed.
- The reference has no fixed list of apps: it orders its picks by what it
  knows of the person, first the plugins teammates installed (most
  teammates first, at most half the shelf), then the plugins of the
  categories the person already uses (the most used category first), then
  the other teammate picks; ties by catalog rank, then by name. A remote
  setting may add up to 4 plugin names per job role; its default is empty.
  Its grey line says why ("used by 2 teammates", "because you use ...").
- Sagax has no teammate counts or job roles to read, so it follows the
  owner's rule (2026-11-13: "pick things that are good and usually a good
  pick for bots") with one curated, ordered list in
  `src/lib/recommended-picks.ts`: the work basics first (mail, calendar,
  files and documents, chat and meetings, the code host, a browser, the
  ticketing or CRM product), then notes, tasks, library docs, design,
  errors and payments. One pick per kind comes first, in that order, then
  the others. A pick the person has (installed in any scope, or an account
  connector of theirs) is left out, and so is any pick of a kind they
  already cover (one mail app is enough); a pick this person cannot add
  here is hidden. The grey line is the pick's why, by kind; the row is the
  shared `PluginRow` (glyph, name, why, Connect), the item's own
  description in the line's tooltip.

#### About

- A small dialog: 320px wide (or the window minus 32px), 14px corners,
  a close button at the top right.
- The content is centred, one column, 12px between the lines, 32px of
  padding over it and 16px on the sides and under it.
- In order: the app icon at **64px**; the name at **22px**, semibold, 28px
  line; then "Version x.y.z" and "Built <medium date>" in 12px, 16px line,
  the secondary ink, 2px apart; the copyright line in 12px, the tertiary
  ink; then one pill, **"Copy version info"** (it becomes "Copied"), 8px
  over it. The copied text: version, build date, release track and
  platform, one per line.
- Sagax keeps under the pill, as quiet 12px text links in the secondary
  ink, Release notes (opens the notes in the app), GitHub, Documentation
  and License, then the kept credit line with the base version in 11px tertiary ink. Its
  copy: version, build date, platform, upstream base.

#### Keyboard shortcuts

- A wide dialog: **900px** (or the window minus 32px), the app's dialog
  corners. The title "Keyboard shortcuts" at 15px semibold, 22px line,
  16px over it, 8px under it, 32px from the left; the close button at the
  right of the title row.
- No search field, no footer, no Done button. The list scrolls when it is
  longer than the window, and takes the focus so the arrows scroll it.
- **Two columns** of groups, 64px apart, 32px of side padding, 8px over
  and 16px under; 20px between two groups of a column. The groups fill
  the first column until it holds at least half of the rows, the rest go
  to the second. Sagax shows one column when the window is narrow.
- A group title: 13px, medium, primary ink, 4px under it.
- A row: borderless, at least 34px high, 12px between the label and the
  keys, a 0.5px hairline under it in the translucent tertiary border (none
  under the last row of a group). The label at 14px, 20px line; the grey
  hint beside it at 13px in the tertiary ink, 8px from the label, cut with
  an ellipsis when it runs out of room.
- The keys at the right, 4px apart: each a separate cap, 20px high, at
  least 20px wide, 1px by 4px of padding, 4px corners, a 0.5px border in
  the quaternary translucent border, the secondary background, 11px
  secondary ink, tabular figures. Between two alternatives, "or" or "/"
  in 11px tertiary ink.
- Groups and order: **Essentials** (Search, New Bot, Send with "⇧↵ for new
  line", Go to Bot, Compact sidebar, Settings, Keyboard shortcuts), Chat
  (Focus chat, Find in chat, Dictate "Hold to talk", Add selection),
  Navigation (Previous / next Bot, Back / forward, Switch Bots "Hold ⌃"),
  Panels (Details, Bot settings, Skills, Connections), Pages, Window
  (Zoom, Full screen). Sagax keeps every shortcut of its one registry
  (`src/lib/keyboard-shortcuts.ts`): Essentials (with Settings, the macOS
  app menu's ⌘,, shown on macOS only), Chat, Navigation, Panels and Window
  (Zoom "In or out" ⌘ + / −, Full screen ⌃⌘F or F11: the View menu's
  roles) where both apps have the group, then its own Calls and "Sidebar &
  groups"; the new-line row is Send's grey hint. On a narrow window a hint
  wraps under its label instead of being cut.

#### The phone must follow

- Plugins on iPhone and iPad: the rows' second line in the "Plugin ·
  source" words and the green-check state; one column as on a narrow window.
- About on iPhone and iPad: the 64px icon, Version and Build lines, the
  copyright, "Copy version info", then the links as quiet text links.
- Keyboard shortcuts on iPad (`ios/App/Desktop/DesktopShortcuts.swift`):
  the groups, their order, the short labels and the grey hints already
  follow (the `shortcuts.*` keys, copied by `ios/parity/desktop-wording.json`;
  the iPad's own sidebar button and menu items keep their full sentences
  under their own keys); the sheet still has its search field, its footer
  and Done and one column of cards: it moves to the wide dialog, the two
  columns and the borderless rows above. Settings and Window stay out (the
  iPad has neither chord).

### 8.10 Settings > Providers: the list, Add and a provider's page (#4329 lot 1, #4376)

The reference app has no provider list of its own; its pattern for "pick
one, connect, done" is the Connections row of 8.9, and Providers follows it.

Measured on the installed reference app's bundle (2026-11-15, values only,
#4376), its list row that opens a detail page (the "pane row"): the WHOLE
row is one `<button>` (lead, title and meta inside it), `width: 100%`,
`gap: 6px`, `padding: 6px 8px` (10px top and bottom when it is tall),
`border-radius: 8px`, no border, transparent at rest, the secondary
background on hover, `cursor: pointer`, the 24px lead in the secondary ink,
the title 13px on 18px, then a `chevron-right` (`size: sm`) at the end in
the tertiary ink that turns primary while the row is hovered or focused.
A row with its own actions keeps them beside the button, inside the row's
`<li>`, and moves the hover from the button to the whole `<li>`: the
highlight always covers the whole row, never cut by an action. Its
settings page with sections: a `<section>` per part, a heading row 24px
high (12px from the left, 6px from the right, 12px between its words and
its action) over the section's list, 10px between them.

Sagax's values (`ProvidersSettings.tsx`, `ProviderPage.tsx`):

- The list: one row per provider, in the order and under the names of
  `shared/model-provider.ts` (signed-in accounts first, Claude, OpenAI, then
  the xAI group under its one label, then keys, servers added by address,
  This computer last). A row keeps the Connections size of 8.9 (64px, 12px
  padding, 16px corners, 12px between logo and words, the logo in a 40px
  tile, the name 13px medium on 18px, the line 13px on 18px) and takes the
  pane row's pattern: one button under the words, the whole row wide
  (`absolute inset-0`), the 5% ink wash on the whole row's `<li>` on hover
  and on keyboard focus, a 16px chevron at the right in the tertiary ink,
  the ink on hover. ONE line sums the provider up: "Connected", "2 accounts
  connected", "Connected · your bots there too", "Sign in to use it", "6
  models on this computer"; a state to fix in amber ("Session expired, sign
  in again", "Key missing", "Offline"). No second line. A connected
  provider has no button; a provider not connected yet carries its first
  step only (Sign in, Sign in again, Add key, Turn on: the 26px grey pill of
  Connections, `pluginActionClass`), sitting over the row, before the
  chevron. "Add a provider" is the list's last row, drawn as a row: a 40px
  tile with a +, its words 13px medium, the chevron.
- Add a provider: in place of the list, the round search of Connections and
  its two-column grid (8px between columns, 2px between rows, one column
  under 560px of list), in three groups with the 14px medium group title:
  Sign in with your account, Paste a key, Something else. A provider already
  connected is not in it. Pick, then one step.
- A provider's page is a settings sub-page (8.5): "Providers > OpenAI", the
  back arrow, Escape returns. Its sections, each a `SettingsGroup` (grey
  13px heading, one card), each absent with nothing to show: Accounts (one
  line per sign-in, 52px: its name 13px, which the person renames in place
  with a click on it or on the 24px round pencil, Enter saves, Escape
  cancels; under it in 12px grey the sign-in address and the state; one
  button, Sign in or Sign out; "Add another account" at the end), Server (a
  server added by address and its Remove), API key (whether a key is saved,
  "ending in 1234", Replace and Remove as two equal grey pills, Remove
  armed in red; or "No key saved" and Add key), Your bots there, Runs with
  (#4384: one described row, "Runs with" 13px and under it in 12px grey
  "What runs your bots when they use <provider>.", the reference's pill menu
  at the right with "Its own tool (recommended)"; the opened list gives each
  value one 12px grey line naming the tool, the reference's grey line; absent
  where one engine only can; the same control is the model menu's line, a
  "Runs with" column of Bot models with the plain words and a row of the
  bot's Model tab), Models (#4417: first a described row "Context size",
  the same shape as Runs with, its pill menu "Each model's own", 200K, 1M,
  absent where every model has one size; the same control is the model
  menu's line beside Thinking effort and a row of the bot's Model tab, its
  first value "Default (1M)"; then a fold row whose line is
  "75 of 75 on" and whose count pill unfolds the switches in place, a search
  from 12 models) and Advanced folded each time the page opens: who pays,
  the tool by its name (version, location, updates), a server's address,
  the model list problem, Copy the identifier.

#4415, Accounts: one sign-in is one line (two engines reading the same
sign-in folder, Codex and the ChatGPT plan, are one account); a line has
one way in or out (Sign in, Sign in again, Sign out, the 26px grey pill)
and, while the provider keeps another account (#4426: the first one too,
signed in or not, in one gesture), Remove, armed in red on a first click as
the API key's Remove; the only account has none. No older block of one
engine is drawn in a line. A sign-in runs in its line
(`src/components/settings/AccountSignIn.tsx`, the one flow of every
provider): the pill is replaced by the flow's state, a 12px spinner and
"Waiting for sign-in..." in the secondary ink, with Cancel as a quiet 12px
text action; under the line, with no card, one 12px sentence with the
expiry, then the one step left: the device code (13px mono, a 24px copy
button) and "Open sign-in page" (the grey pill with its external-link
glyph), or the code field (26px) and Finish. A refused removal is one 12px
line under the row naming the bots to move.

Captures: `scripts/capture`-style headless Chrome of the gallery
`src/gallery/settings-pages.html` (`&subPage=providers.provider:<id>`,
`&empty=1`) beside `src/gallery/connect-apps.html`.

### 8.11 Record card (#4507, S3)

A record of a connected product, mentioned by its number in a bot's message,
is a chip (the reference pill of GitHub references, with the product's mark)
and opens a card on hover, focus or click.

Measured on the installed reference app's bundle (2026-11-17, read only from
`app.asar`, the app never started; its atomic classes resolved against its
stylesheet). The reference has two hover surfaces, the link card
(`sand-link-hover-card`) and the agent card (`sand-agent-hover-card`), both
drawn by one `PreviewCard` layer:

- Delays: `openDelay` 250 and `closeDelay` 100 by default; the link card
  passes 350 and 200. The layer's `offset` is 8px, `dismissOnScroll` on, the
  default `maxHeight` 300 (the link card 380), the default `width` 280 (the
  link card 300).
- Surface: fill `bg-elevated`, a 1px inset hairline in `stroke-secondary`
  (12% of the base ink), radius 12px (`radius-xl`), shadow `box-shadow-popup`
  (`0 3px 8px`, `0 2px 5px` and `0 1px 1px`, each in `shadow-secondary`),
  `overflow: hidden`, the card's own padding 0 and the inset set by the layer:
  10px on each side for a preview card, the link card's content 10px at the
  top and bottom and 12px at the sides.
- Type: the title `body2` medium, 13px on 18px; the description `body2` in the
  secondary ink, 13px on 18px, clamped at 3 lines; the detail line `label`
  level, 12px on 16px, secondary ink, 4px above the title. The agent card
  keeps its header (mark, name) on one row, 4px between them.
- The skeleton while a title loads: a 13px high bar, 4px radius, a 1.4s
  `ease-in-out` sweep of a 100deg gradient between the secondary fill and
  itself plus 8% of the primary ink.
- Motion: a link card's background eases in `fast` (0.1s).

What Sagax builds from it (one scale, tokens only): the card wears
`popover-surface` and `menu-surface` (the menu family's fill, hairline and
shadow, which are the reference's `box-shadow-popup` values) with `rounded-xl`
(12px). 12px inset on the sides, 10px above the head, 8px under the title and
inside the panes; 4px between a person's icon and rows; 8px between groups.
Type: the title 15px on 20px semibold (the link card's neighbour,
`LinkPreviewCard`, uses 15px semibold), body and values 13px on 18px (the
reference's `body2`), labels, dates and notes' meta 12px on 16px in the
secondary ink; numbers in the mono face. Delays stay Sagax's own, one
mechanism for every hover card: open 300ms, close 150ms, a pointer rest of
80ms before the prefetch, 80ms for a card that opens within 300ms of another
closing. The reference's 250 and 350ms are not adopted: the shared constants
belong to all three users of `HoverCard`.

Shape of the hovered card (owner, 2026-11-16: "La carte plus sur le largeur
que la hauteur", then "parfait" on the landscape sketch; the opened card has
its own size since #5053, below): `min(40rem, 100vw - 1rem)` wide, at most
`min(20rem, 100vh - 1rem)` tall, never taller than wide. The head (mark, kind,
number, then the priority and state chips) and the title across the top; two
panes under a hairline, left about 40% (company, contact, owner, dates, key
fields; a percent field is an inline bar), right about 60% (the description,
then the latest notes on a rail); one row of actions across the bottom (open
in the product, ask, copy the number, "up to date at", refresh). Below 34rem
of available width the panes stack and the body scrolls; a record with no
description and no notes keeps the left pane only, `min(22rem, 100vw - 1rem)`.
A clipped pane fades at its foot while the card is hovered, and scrolls once
it is pinned. A name that is also the title (a company) is said once, a GUID
is never a label, a note that is the description's own text is shown once.
States (loading, no access, unknown, not connected, sign in, busy, down,
organization refused and ask) keep the landscape width: the head, one icon,
one centred sentence, one action. The priority chip sits in the head, not
beside the owner: next to a long name it cut the name.

A service ticket with detail support has its counted tabs, in the opened card
only (see "The opened record card is a window over the chat" below). The
schedule sits in the right pane, the tabs under it, with Discussion selected
when present and All otherwise; a time note expands in place. The tabs are the
bot profile's shared 26px pill tabs. A field picker uses the shared searchable
list and keeps the card open after a choice.

Captures: `scripts/capture/record-hover-card.mjs` (headless Chrome, DPR 2) of
`src/gallery/record-card.html`, scene `neighbour` beside the link card.

#### The opened record card is a window over the chat (#5053; the owner's two requests, M-20261119-055 and M-20261119-056)

The owner, on a ticket's card: "Faudrait que ça soit plus gros, on voit rien,
c'est trop compact", then "Faudrait que tu autorises de resize l'infobulle et
que tu saves sa grosseur en mémoire." A chip opens its card on a click (#4785),
so the opened card is no longer the 40rem by 20rem tooltip above (that frame
stays the hovered card's, untouched). It follows the file preview's family
(2.13), a window over the conversation, without its veil: nothing is blocked,
a click outside or Escape closes it.

The owner asked for two things: a larger, readable card, and a card that can
be resized with its size kept. Everything else below is an agent's choice, not
decided by the owner, and each can be changed on his word: the sizes (1000px,
80%, 840px, 480 by 320), the centred place without a veil, the two panes and
where they stack, a size kept on the device only, and the eight-line fold of a
note.

- **Size**: 1000px wide and 80% of the window's height (840px at most) by
  default; never under 480 by 320; never past the window, 16px from its sides
  and its foot. A window too small for the kept size bounds the card and
  leaves the kept size alone. While nothing is kept, the height follows a
  window that changes size with the card open.
- **Place**: centred across the window, its top 8% of the window's height
  under the window's top (16 to 72px), the same for every record whatever its
  content: the head and its Back arrow never move from one card to the next,
  and a scroll of the conversation moves nothing.
- **Resize**: the two sides, the bottom edge and the two bottom corners, with
  the app's one handle (`.app-resize-handle`, `ResizeHandle` in
  `DockedPanelResize.tsx`): invisible at rest, the 2px accent line on hover,
  drag and focus. The card stays centred, so a side moves the width by twice
  the pointer's travel and the edge follows the pointer. A double-click on any
  handle (Enter on a focused edge) returns to the default size. The right and
  bottom edges take the arrow keys, 24px a step. A card as tall as its content
  has its sides only: its bottom edge appears when it takes the height it may.
- **Kept**: on the device, where the sidebar's width is (`localStorage`,
  `sagax.recordCard.width.v1` and `sagax.recordCard.height.v1`), one size for
  every record and every kind, read again when the app starts.
- **Type and air**: the body at the chat's size, 15px on 22px; labels, dates
  and meta 13px on 18px in the secondary ink; the title 20px on 28px semibold,
  whole (never clamped); chips 24px high with 13px words; actions 32px high
  with 14px words. 24px of gutter, 20px above and under a pane, 16px between
  blocks, 10px between facts.
- **Every fact has a label**: the company and the people sit in the same list
  as the dates and the fields ("Company", then the person's own label), their
  icon kept before the value. A person's detail (a phone) goes under the name
  when the row is short of room, never cut.
- **Nothing is cut**: the head, the title and the actions stay; everything
  between them is one scroll (a 16px fade at its foot while there is more).
  No pane has a box of its own, so no row can end under another part. No
  name ends on an ellipsis either: a long company, person or value goes on a
  second line, inside its chip or its picker too.
- **Two panes**: left, the facts (three eighths of the width, 22rem at least);
  right, what the record says: its text, its schedule, then its tabs. The tabs
  take the height left and grow with the card; their row stays in view at the
  top of the scroll, and wraps before it cuts a tab. Under 50rem the panes
  stack; facts that have the card's whole width (stacked, or a record with no
  right pane) lay two a row from 40rem.
- **Height**: a card with tabs takes the whole height; any other is as tall as
  its content, up to that height, so a record with little content is a short
  card, never a large empty one.
- **Notes**: several at once, each with its whole text. A note longer than
  eight lines offers "Less" to fold it to three, and "More" to open it again.
  Nothing is folded by default: a record without tabs shows its notes open
  too, at every width (stacked, their title row folds them on a click).
- Nothing was removed: the status and priority menus, the six tabs and their
  counts, the notes' filters, the product's link, Ask, copy, "up to date at"
  and refresh.

#### The record window (M-20261127-101, #5458)

The owner validated a mockup of the record windows (ticket, company,
contact, board, invoice and the other plugins' records) and asked that they
be redone after it; the frame first, then the kinds (D-20261127-009). It
replaces the sizes and places above: what follows is the owner's, each line
with its id; the rest is an agent's choice, named as such.

- **One window for every record of every plugin** (M-20261127-101): the head
  (the plugin's mark, the kind and number, the title renamed in place, the
  state pills, close), the tabs, the body, and the foot of the opened card.
- **Opening and closing** (D-20261210-041, D-20261210-044). In the app the frame
  grows from its preview or chip in `ui` (200 ms) and returns to the visible
  chip in `micro` (120 ms). A missing chip or Reduce Motion gives a 120 ms
  fade. On desktop the default separate window fades in its own document.
- **Moved and resized** (M-20261127-101): moved by its head (a double-click
  on its empty part puts it back in the middle), resized by its sides, its
  bottom edge and its bottom corners with the app's one handle look.
- **Kept per person and per type of window** (M-20261127-147): size, place,
  the split between the sides and each table's columns, in one preference
  that follows the person. Agent's choice: a type never sized opens at the
  mockup's 1240 px by the window's height less 48 px (860 px at most),
  centred, or at the size the person gave the opened card before.
- **Never past the app's window** (M-20261127-124): 16 px from each side;
  each side scrolls on its own, never the window as a whole; under 760 px
  (agent's choice) the sides are one column that scrolls.
- **The tabs stay in view** (M-20261127-134): out of what scrolls; in one
  column they stick at its top.
- **The frame and its controls follow Settings** (M-20261209-029): the
  app ground, shared dialog title, close and footer, Settings card fill and
  hairline, app fields, pickers, pill tabs and buttons. Each record keeps
  its layout, tones and data. The app scrollbar follows the skin.
- **In-place field pickers read as text at rest** (D-20261209-051): the
  shared quiet picker reveals its frame, fill and chevron on row hover,
  keyboard focus or while open. Its height stays fixed. Unset values stay
  muted, and the title pencil and record-opening arrows stay visible.
- **Add, edit and remove sit at the right** (M-20261127-122,
  M-20261127-126); an input zone opens only on a click on + and every entry
  is edited or removed (M-20261127-110); removing asks once, in place.
- **A note is written in a sheet inside the window** (M-20261129-033): not
  moved, well proportioned, the app's markdown editor in it, never over the
  app. Agent's choices: about 80 % of the window on a dimmed layer over it,
  Escape, Cancel and the cross asking before dropping a change
  (`RecordSheet.tsx`, #5759). Its frame is `DialogFrame`, an exception on
  this decision listed in `src/lib/modal-usage.guard.test.ts`.
- **One dynamic filter** (M-20261127-139): the Data window's own
  `DataFilter` (a column or all of them, then the words); no checkbox
  column, no row of filters. Columns move (drag a head, or Alt and an arrow)
  and resize (their right edge); the split is dragged (M-20261127-125).
- **An empty tab or block where nothing can be added is hidden**
  (M-20261127-143).
- **A person or a company opens its record in the same window, with a way
  back** (M-20261127-101): the trail above the head and the Back arrow.

The ticket window: the fields column at the left in every tab
(M-20261127-105), version A (D-20261127-008, M-20261127-119); the tabs over
the right side only (M-20261127-106), Notes first, then Schedule, Time &
expenses, Configurations, Attachments, Data last, no Overview
(M-20261127-118, M-20261128-152, D-20261127-010); status and priority as
pills in the head, no Mark done there (M-20261127-112).
The fields column reads as one aligned grid at every width (M-20261129-032):
the label at the left, the value at the right; every value's words on one
edge, a picker filling its cell so the chevrons make one column, the arrow
that opens a record or a person at the row's end in the next column, the
company's name, contact, phone and site on the same edge. Type, Subtype and
Item are on one line when the whole cascade fits, else each level whole on
its own line. Agent's choices: the label goes over its value and the
company's mark steps aside under 18rem of column.
Notes: the four filters with their counts on the row of "+ New note"
(M-20261127-137), no "Customer notified" (M-20261127-136). Schedule:
meetings, resources and activities in one table, each type in its tone
(meeting the purple token, resource the accent, activity the warning, agent's
choice), the open ones newest first, "Show completed", "Mark done" on each
row, "Schedule me" and "Dispatch the ticket" at the top, + for Meeting,
Resource, Activity (M-20261127-109, D-20261127-007). Time & expenses: one
tab (M-20261127-108), the totals with the B, NC and DNB share (success,
warning, the secondary ink), one list by day, each entry's tag changed in
place (M-20261127-138). Data: the same figures as a company's Data tab
(hours per month, tickets by type, time to resolve, billable share) from
the console's `stats` section (M-20261128-152, M-20261128-008).

The company's and the contact's window (M-20261127-140, D-20261127-010):
the tabs across the window with their counts (M-20261127-117), the body one
column that scrolls. The Profile is Sagax's own drawing of the mockup, not the
product's screen (M-20261127-123): a head with the record's mark (its
initials on the pods' fill, agent's choice: no picture is sent), its context
in one line and round buttons to call, write, open its site and its LinkedIn
page; four figures, each a button to its tab; at the left "Coming up" as
dated cards and "What moved" as a timeline with one icon per kind; at the
right the key contacts with their role, then the contact details (a contact:
its preferences). Tickets use the board's grid (M-20261127-145) with the next
planned entry and who in its tooltip (M-20261127-129); Activities list what
comes then what is done, "Done" on each row; Contacts, Projects,
Opportunities, Attachments and Sites are cards; Configurations are grouped by
type; Agreements draw the block of hours as a ring; Finance and Data are
figures and one-series bars in the accent. A contact opens in the same window
with the trail back to its company (M-20261127-101).

The board window (M-20261127-101, M-20261127-140): a board a bot names
opens in the same window as a ticket does and shows its active tickets.
On top, four tiles that are quick filters, Active, Urgent, Not scheduled,
Waiting (each a pod, the chosen one ringed in the accent; a tone is a dot
beside the quiet words, agent's choice); then All, My tickets, Urgent, Not
scheduled, Waiting, the owner and the one dynamic filter
(M-20261127-139). Tabs across the window: List, one plain grid never
grouped by status (M-20261127-145): the priority as a bar of its colour, the
number, the subject with the company under it, the status, the type, the
next scheduling (a calendar, going on now in the success tone, or not
scheduled, and its date; resting on it says who is planned, when and
whether they saw it, M-20261127-129), the owner, the age; Columns, one pod
per status; Data, the active tickets by owner, opened and closed by week
(the app's one chart), the age of the active tickets and the first
response time (D-20261127-010). A ticket opens in the same window with a
way back to the board, which keeps its tab and its filters (agent's
choice). The ticket grid is shared (`TicketGrid.tsx`) for every record
that lists tickets.

The invoice window (M-20261127-101, M-20261127-140): the invoice as a
document at the left (number, dates, billed to, the tickets and the
agreement it comes from, its lines with their detail, subtotal, each tax,
total, paid); at the right the balance due and how late it is, Send a
reminder, Record a payment and PDF, the timeline (issued, sent, due,
reminder, next reminder) and the company's summary; tabs Invoice, Payments,
History. Every amount is the product's text, never computed; a console that
serves no detail for invoices leaves the card's facts in the same layout,
and what it does not send is not shown (agent's choice).

Captures: `scripts/capture/record-window.mjs` (headless Chrome, DPR 2) of
`src/gallery/record-window.html`: every tab of the ticket window, the note
being written, the + menu, the completed entries, a billing menu, the
company opened from the ticket, the window narrow and the shared blocks
(`--only left`: the fields column with long values at the default size, the
least width, the column at its least and widened),
dark and light, French and English, each beside the mockup's capture with
`--mockup`. The board and the invoice: `scripts/capture/record-window-board-invoice.mjs`
(the same gallery, its board and invoice scenes).

The windows of the other plugins (M-20261127-141, M-20261127-146), in the
same frame, their tabs across the window under the head:

- **AcmeGuard, a threat** (M-20261127-141): the verdict and what the agent
  already did; Undo the changes, Isolate from the network, True threat, False
  positive, then "Create a ticket" at the right; the execution chain as a
  tree, the file's facts, the endpoint; tabs Overview, Timeline, Device,
  Notes, Exclusions only when it has some (M-20261127-143).
- **Axcient x360Recover, a protected system** (M-20261127-141): four tiles
  (last backup, next, boot check, retention), the last days as cells in their
  tone, the volumes as bars, the vault, the actions; tabs Overview, Restore
  points, Volumes.
- **BookStack, a page** (M-20261127-141): the page to read beside the book's
  contents, its facts and tags; tabs Page, Revisions, Attachments.
- **Twilio, a conversation** (M-20261127-146): bubbles by day with their
  delivery state, the chosen message the Twilio way beside it (SID, life of
  its status, from and to, service, segments, price, an error with its cause
  and what to do); tabs Conversation, Log (a grid), Calls, Number, Media only
  when it has some.
- **X, a post** (M-20261127-146): drawn as X shows it by the chat's own X
  card (`XPostItem`, X's own inks, the one exception to the app's look), its
  reply, bookmark and share as buttons; its replies and its statistics.
- **A folder** (M-20261127-146): the Finder's sidebar, toolbar (back and
  forward along the window's trail), icon, list and column views and path
  bar, whatever plugin serves it; its search and a tag are its one filter.

Agent's choices: the tones of a step, a day or a pill are the success,
warning and danger tokens; an action a bot does with the person (create a
ticket, restore files, suggest a reply) is a button with the sparkle that
asks the conversation's bot; a console that serves only the card leaves the
frame's own view of the card. Captures: `scripts/capture/record-window-plugins.mjs` of
`src/gallery/record-window-plugins.html`.

## The bot row menu and a bot's own window (owner, 2026-11-17, #4639)

Read from the reference's renderer (read only): the row menu is one menu with
a separator between its sections, a leading line icon on every row and the
last row in red. Its first section is Pin (pin, or pin-slash when pinned),
Move to, Mark as Unread (bell with a dot, or Mark as Read with a plain bell),
New window (two windows); then Rename and Copy link (link); then Copy
conversation ID (copy); then Hide from sidebar (eye-slash) and Delete (trash,
red). Sagax draws it with the menu family's one look (`menu-look.tsx`) and
keeps what it already had, each in its own section: New thread first, Edit
bot, Share, Make primary bot, Put on the desktop, the bulk thread actions and
Archive. Copy link and Copy conversation ID are not in Sagax's menu (owner,
2026-11-25, #5373): the bot's `sagax://bot/<id>` link (`botRefUrl`, opened by
`openChatLink`) is copied from the Share bubble of the bot page and from the
bot's "..." menu. Mark as Unread flags the conversation the bot is on,
so the row's dot stays until the bot is opened. New window is hidden where no
second window can open (a phone).

"New window" opens the bot's chat in a window of its own: the reference loads
the same app with the sidebar off (a pop-out of one bot), so the window is the
chat view alone, its header (mascot, name with the title under it, "...") and
the composer. Desktop: a real second window through the artifact bridge
(`chat:<botId>`, one per bot, size and place remembered, macOS inset title
bar). Browser: the `/artifact-window` route in a named popup window.
Captures: `scripts/capture/bot-context-menu.mjs`.

### 8.12 Team map: the org chart (owner, 2026-11-17)

The Team map is an org chart, not a free canvas. The owner chose direction A by
card, asked for more air ("ça respire plus") and a layout whose placement means
something ("avec une logique UX"), and approved v3. Code: `src/lib/team-map-layout.ts`
(pure placement and links), `src/components/team-map/`.

- Placement follows the work. The lead (the person's Primary Bot) is on top at
  the centre. The teams that receive the most handoffs from the lead sit in one
  row under it, the busiest in the middle. A team that gets work from another
  team sits under it. A team with no link fills the free cells of the second
  row, left first. "Sans équipe" is last, apart, a dashed tray: one row of avatars
  with the count, opened on a click (a tray, not hidden detail).
- Air: 72 px between teams both ways, a 60 px lane under the lead, a team block
  216 px wide. A team shows its first four bots, then "+N" that opens (a search
  that matches a hidden bot opens it; "+1 more", "+3 more", in French "+1 autre", "+3 autres"). Bots in a team read in the order of the
  work: a delegation chain reads down, a bot that hands work to another team is
  last, nearest its link; the person's own drag order wins once they arranged.
- Cards: two lines (name, then role and model) and the live state as a dot on the
  avatar (working pulses green, waiting for you is orange with "Needs you",
  no signal red, idle a hollow ring). The last handoff is the card's tooltip and
  the popover's line, never a third line.
- Links: delegation flows top to bottom, a solid line with an arrow head;
  a review is dashed with an open circle at its end. Links route around
  cards and never through a team block (a link that would cross one is not drawn;
  it stays in the detail column). The lead links to a team on a bus; a team links
  to the team under it (the sum of its bots' handoffs); inside a team the
  delegation runs down the left of the cards and reviews on a bracket at the
  right. A count badge sits on each link and only there: the detail list shows
  a bar, the reason and the time, never the number again. Green and thick is
  running now, orange queued, grey the rest. Counts and the delegates or reviews
  kind come from `GET /api/team-map` (`handoffs`, seven days; a pair is a review
  when every one of its handoffs was a consultation) and only for the bots the
  person sees.
- One popover per selected bot, drawn beside its card with an arrow that points at
  it, on the menu family's lifted surface (`popover-surface menu-surface`,
  12 px corners, as the record card): who, team, live state, model (opens the
  model settings), last handoff, Open chat, Open page, Computer. It flips to
  the left when there is no room on the right. Esc closes it.
- The right column is the detail, narrow and closable (remembered): the busiest
  five pairs by default; a team's handoffs when its title is pressed; a bot's
  received and sent handoffs only when asked for ("Show its handoffs" in the
  popover, or the toolbar toggle with a bot selected), and then the popover
  closes: a bot is never shown twice at once. The popover sits on the side
  that covers less of another team (the right on a tie). A row's small open icon opens the
  thread doing the work, the room it ran in, or else the bot.
- Toolbar: search (Cmd or Ctrl + F, highlights matches and dims the rest), the
  searchable team select, the state segment (All, Working, Waiting), Fit and the
  zoom, the detail toggle and "..." (legend with the gesture hint as its text,
  minimap, export image, keyboard keys). Opens fitted, never under 75 %; Fit
  fits everything. The minimap shows by itself above 30 bots.
- Kept from the old canvas: drag a card to arrange within its team, drop it on
  another team to move it (the same confirmation), Alt + arrows reorder, the team
  menu (move or add bots, instructions, memory, rename, delete), sub-team marks,
  the team computer chip, the bot's model and computer shortcuts, wheel zoom,
  trackpad pan. The hint line left the canvas for the legend.
- 390: the lead, then each team as a block in the order of the work with
  connectors (arrow and count) between cards and between teams, "Sans équipe",
  and the busiest handoffs always listed below. A tapped bot opens in place with
  its handoffs.

### 8.13 The composer's model menu: one right column, dense Auto, whole reasoning levels (owner, 2026-11-19, #5046)

The one model menu (`src/components/ModelPanel.tsx`, every place it opens:
composer chip, bot Model row, wizard, team settings), 360px wide
(`MENU_WIDTH`).

- Left edge: the headings ("Model", "Reasoning") start where the rows'
  names start, 14px from the menu's edge (6px of list, 8px of row).
- Right column, the same on every row (Auto, a bot's model followed, a
  favorite, the model in use, All models, every row of All models): the
  text at the right (the followed model's name, a context size) ends on one
  edge, then a fixed icon zone of two slots, `ROW_SIDE_SLOT` (20px) then
  `ROW_ICON_SLOT` (28px). The icon slot holds the row's one icon: the
  check of the choice in use, a model's star, the All models chevron; all
  fall on one centre. The side slot holds only the star of the model in
  use, beside its check; it stays empty on every other row. The account
  line sits under the model's name, at its left edge.
- Auto, outside the composer's mode menu (D-20261124-002: the mode menu
  never shows it): while it is on, "Optimize for" is one 32px line right under it, the
  label in 12px grey at the names' edge, the small segmented control at the
  right edge; no heading band, no full-width control.
- Reasoning: "Reasoning" and "More effort is slower" on one 12px grey line,
  then every level the model takes on the small segmented control across the
  section's width. Up to four levels share one line; more take balanced
  lines (seven read 4 and 3, Default first), each line's segments in equal
  parts, a label never cut or shrunk in any language. The chosen level is
  the lighter segment in medium weight.
- One segmented control: `SegmentedChoice` (`src/components/SegmentedChoice.tsx`),
  the reference's small one (24px, a 6% grey track, round, the chosen
  segment a shade lighter), as a radio group; `PageSegment`'s compact look
  takes the same constants; the models window's "Optimize for" and its
  effort (`EffortSegments`) are the same control, so one window never shows
  two looks of it.

Captures: `node scripts/capture/model-menu.mjs --scenes` (the owner's menu
followed and on Auto, a chosen model with no account or pill, a long name,
and the right column zoomed with its guides). Tests:
`src/components/ModelPanel.test.ts` ("the menu's layout"),
`src/components/SegmentedChoice.test.ts`.

### 8.14 The docked screen panel: the app's sizes (owner, 2026-11-27, M-20261127-179)

The browser, VM and remote panel beside the chat (and the artifact panel in
the same column) keeps its compact two rows (M-20261127-064), but every
control is the size of the app's own, never a smaller copy:

- Round controls (+, Mark up, Detach, Expand, Close, Back, Forward, Reload,
  Give back, profiles, the menu): the chat header's `CIRCLE_BUTTON` (36px)
  with its `CIRCLE_ICON` glyph (18px, 1.75), 8px apart in the top row.
- The top row is the frame's header height (`--app-topbar-height`), so its
  circles sit on the chat header's centre line; the address row holds the
  same circles. The top row carries `.content-topbar` and the body under it
  `.content-card-body`, like every other docked panel, so on Pulsatrix Light
  the circles sit on the navy band (#5486).
- Type: 13px, the app's control type. Page tabs, the holder chip and Take
  control are the 36px labelled chip (`CIRCLE_LABEL`, `CIRCLE_LABEL_BUTTON`);
  a tab's own close is the app's icon button (`ui-icon-button`). The places
  are the app's tabs (`PillTabs`), each with its place's icon. A docked
  panel's title is 13.5px medium.
- The address is the app's field (`PLAIN_FIELD`).
- No control is removed or shrunk. Where a row cannot hold every label at
  these sizes (the default 480px panel cannot), it folds
  labels, never a size: `ScreenBar` measures the row and folds only while
  the address (or the place's title) would drop under its minimum, first the
  place tabs to their icons, then the holder chip and Take control to their
  36px circle, the holder keeping its glyph and accent; each label stays in
  the tooltip and the accessible name. This fold and its order are an
  implementation choice under #5478, not part of the owner's rule; the
  owner may set another order. Under about 400px the folded address row
  still runs past the panel's edge, as it did before #5478 (its last
  buttons are clipped); which control would then move into the menu is the
  owner's call.
- The folded chips draw the round controls' glyph (`CIRCLE_ICON`); a page
  tab's select button fills the whole chip, globe included.

Captures: `node scripts/capture/browser-panel-sizes.mjs --out DIR` (the
panel beside the real chat header, light and dark, fr and en). Tests:
`src/components/BrowserPanel.compact.test.ts`,
`src/components/ScreenPanel.dom.test.ts`,
`src/components/artifacts/ArtifactsHost.dom.test.ts`.

### 8.15 My profile: the shared page blocks (owner's mock-up version 12, D-20261202-016, #6131)

Every view of My profile draws from the same blocks, so the views stay sisters
and the native apps can match them pixel for pixel (D-20261129-061). The sizes
are the approved mock-up's; the colours are the skin's tokens. The look is
provided by `ProfileFrame` (`PageLookProvider` "profile"); a Tools page drawn
outside it keeps today's look until the switch turns on.

- Frame (`src/components/my-profile/ProfileFrame.tsx`): a main-column page like
  the bot page, one scroller, a centred 920px column with 32px gutters (16px
  on a phone). Its top bar is the chat's (`ChatHeaderBar`): a round back at
  the left (`CIRCLE_BUTTON`, 36px), the person's pill in the middle (the chat
  pill, `CHAT_PILL_CLASS`, 40px, a 24px face), the round close at the right
  (`WindowCloseButton`). The pill shows the photo and the name only, never the
  view's title (M-20261201-011, M-20261201-012), and opens the profile. Back
  goes up one view, close back to the chat; Escape and Cmd+[ follow
  `pageKeyAction`, an open "⋯" closing first. The profile itself draws its
  banner (`ProfileBanner`, shared with the bot page) in place of the bar.
- Title row (`PageHeader` in the frame): the title at 24px medium (22px under
  560px of column), a 14px grey subtitle, ONE primary action on the right,
  filled (`PAGE_PRIMARY_BUTTON`: the app's `ui-button-primary`, 34px, 14px
  medium; `PAGE_PRIMARY_SMALL_BUTTON`, 28px, in an empty state), M-20261201-013.
  No icon and no count; 24px under the bar.
- Toolbar, 18px under the title row, 12px above the content, 8px gaps: the
  segment (`PageSegment`) on a soft track (6% of the ink, 3px around), 14px
  words 14px inside, the chosen one on the page's ground with a hairline
  ring, its count and red badge kept; the search (`PageSearch`), 36px, at most
  260px, the whole row under 560px; the round "⋯" (`PageMenu`) at the right
  end. Its fields are `PageMenuField` (`PAGE_FIELD_LABEL`, `PAGE_SELECT`),
  its rows `PageMenuItem`, `PageMenuSeparator` and `PageMenuSwitch`. Every
  menu of a title row or toolbar is `PAGE_MENU_IN_PAGE`, never wider than the
  column, so it stays inside the page at 390px.
- A row's "⋯" (`RowMenu`): the round control; its menu is anchored
  (`AnchoredMenu`), drawn over the page, 8px inside the window.
- Section and card (`src/components/profile-card.tsx`): a 15px grey label 4px
  in, its "N · Open ›" pill on the right (`ProfileCardLink`), 8px over a card
  with a hairline and a hairline between rows; a row is a 32px icon tile, the
  name in medium, its state in grey, the row's figures (`meta`) then its "⋯";
  under 560px the figures move under the name. A row with `onOpen` opens what
  it shows. `PageSection` draws the same label; sections sit 24px apart.
- Empty state (`PageEmpty`): the dashed card, 18px corners, 22px inside, the
  words (`title` in the ink) and the action on one line.

Captures: `node scripts/capture/my-profile.mjs --out DIR` (the gallery
`src/gallery/my-profile-blocks.html` at 1280, 700 and 390 px, dark and light,
fr and en, with a check that no menu leaves the page). Tests:
`src/components/content-page.test.ts`, `src/lib/topbar-parity.test.ts`,
`src/components/my-profile/ProfileFrame.dom.test.ts`.

### 8.15.5 My profile: the profile page and Edit profile (owner's mock-up version 12, D-20261202-016, #6179)

The profile's own page (`src/components/my-profile/MyProfilePage.tsx`) is one
scrolling page of the frame, built from the shared blocks of 8.15.

Since My profile v2 (8.15.15) the pencil, the Settings button, the five
sections in one column and the Edit profile page below are replaced by the
gear, the tabs and the profile settings window; the colour, the empty states
and the sections' own rows stay as written here.

- Head: a 150px banner (`ProfileBanner`, the bot page's) with three round
  buttons at its top right (`CIRCLE_BUTTON`): Edit profile (the pencil, only
  where the server keeps achievements), Settings, Close. The photo, 88px, sits
  over the banner's lower edge; under it the name at 26px, one grey line
  ("Level 12 · Title: Automator · 4 bots") and, on the right, the person's own
  figures (points, streak, unlocked of total), then the level card (the level,
  its bar, what is left to the next one). Under 560px the figures go under the
  line and the bar under the level.
- Colour: a person has no colour of their own as a bot has, so the head takes
  one token of the skin they wear, `--color-primary-badge` (the mark of a
  person's Primary Bot: orange in the default skin, each skin's own elsewhere).
  The banner is that token at the strong wash's shares (82% at the top, 55% at
  the bottom, over the banner's pale base: `tokenBannerWash`), mixed by the
  browser so it follows the skin; the trophy and the level bar wear the same
  token. Never a colour written in the component.
- Sections, in this order, 24px apart: Achievements, Routines, My team, Memory,
  My computers (`src/lib/my-profile.ts`). Each is a grey label with its
  "N · Open" pill, then two or three lines; each line opens what it shows (the
  run logs, a routine, the Team map, a note, My computers). Achievements is a
  strip of the last three unlocks. My team is hidden on a remote client;
  Achievements where the server keeps none. Without an organization My
  computers lists the person's own computers and paired phones only
  (D-20261202-017), with a read-only count and rows until the reduced
  My computers view lands. Browse Bots stays in Connections
  (D-20261202-021).
- Empty: a section with nothing draws the dashed empty state under its label
  and pill (what is missing, then what to do, and the action where there is
  one); a figure the server cannot give leaves the pill alone ("Open").
- Edit profile (`EditProfilePage.tsx`, D-20261202-019): the title row with
  Done as its one primary action, a card that previews what a colleague sees
  (it follows the switches at once), then "Your card" (Title, Show my points,
  Show my title, Show my points to colleagues) and "When you unlock one"
  (Unlock banners, System notification in the background). The rows are the
  settings rows on the profile pages' plain surface, each with its grey line
  under its name. The profile's pencil, the Achievements view's "Card
  settings" (D-20261202-020) and `#achievements/settings` open it.

Captures: `node scripts/capture/my-profile.mjs --gallery page --out DIR` (the
gallery `src/gallery/my-profile-page.html`). The
[review captures](../../docs/screenshots/profile-review-6330) show both
Achievements entry points and the pinned note after navigation. Tests:
`src/lib/my-profile.test.ts`, `src/components/my-profile/MyProfilePage.dom.test.ts`,
`EditProfilePage.dom.test.ts` and `my-profile.inventory.dom.test.ts`.

### 8.15.15 My profile v2: the head, the tabs and the profile settings (lot 1, M-20261207-034, M-20261207-037, M-20261207-041, M-20261207-056)

The profile becomes a page like a bot's: its head, then tabs. The parts are
`src/components/my-profile/MyProfilePage.tsx-parts/` (banner bar, head, tabs,
each tab's body, settings window); the pure rules are `src/lib/my-profile.ts`.

- Banner buttons: the banner button, the gear, then Close (8.15.16). The
  pencil is gone. The gear opens the profile's own settings, never Sagax's
  settings, which stay in the account menu; it shows only where the server
  keeps the card settings it holds.
- Head: the name, then the chosen title beside it while "Show my title" is
  on, as the bot page's "Name · Label": the same size, regular weight, plain
  secondary grey, never a pill. The grey line keeps the level and the bots.
  A click on the photo opens the person's own-photo control: the account
  row's own control on an organization server (`OwnAvatarField` at 88px),
  Settings > Account for the operator of a personal server, nothing where the
  person cannot change it here.
- Tabs: the bot page's pill tabs (`PillTabs`), 16px under the head:
  General (the showcase, with the level card inside it, then My team and My computers), Achievements (the
  journal in 8.15.18), Routines (the week's digest), Knowledge.
  No Analytics tab before its lot. A tab switches in place and leaves the
  right panels open; a tab is a parameter of the `profile` view, and the
  `achievements` view is the Achievements tab, so the view table shared with
  the iPhone does not change. A view the profile opens remembers its tab:
  back lands on it.
- Knowledge: headed "What your bots know and follow", never "Memory"; Memory
  is its first row (what the bots know about the person, the note count),
  opening the Memory view, with the proposals waiting and the newest pinned
  note under it.
- Profile settings window: the bot page's dialog shell (`BotPageModal`,
  medium), titled "Profile settings" with "Only your profile. Sagax's
  settings stay in the account menu." under it; the card preview, then Your
  card and When you unlock one. It is the `profile-edit` view: the gear, the
  Achievements screen's "Card settings" and `#achievements/settings` open it
  over the profile; its close, Escape and a press outside go back to the tab
  it was opened from.

Captures: `node scripts/capture/my-profile.mjs --gallery page --out DIR`, and
`--gallery bot-page` for the bot page at the same widths, skins and languages.
Tests: `src/lib/my-profile.test.ts`, `src/state/store/reduce-profile.test.ts`,
`MyProfilePage.dom.test.ts`, `EditProfilePage.dom.test.ts` and
`my-profile.inventory.dom.test.ts`.

### 8.15.16 My profile v2: the person's banner (lot 3, M-20261207-034, M-20261207-048, M-20261207-056)

The banner button sits at the top right of My profile, before the gear. It is
the bot page's button: the same round control, the same Images icon, and the
same picker (`BotBannerEditPanel`). The picker takes a banner subject (the
fields, the write, and an optional generate). A person's subject writes
`card.banner` through `PUT /api/me/achievements/settings`, the same patch a
bot's banner sends. `PersonBanner` draws those fields on My profile and on
the person's own side panel. A colleague's bar stays Close alone.

Generate is not offered on a person's banner. The generate route belongs to
a bot, and a control that cannot work is not shown. A bot's picker is
unchanged, including the line that says generate is unavailable. The line
under the title stays the bot's sentence on a bot. On a person it says the
banner is theirs and that colleagues see it while the card is public.

The button shows only where the server keeps the card, the same condition as
the gear. There is no switch that turns the banner off: the default wash is
the banner with nothing stored.

Captures: `node scripts/capture/my-profile.mjs --gallery page --shot banner-default,banner-preset,banner-image,banner-panel`
and `--gallery bot-page --shot bot-page,bot-banner-panel` for the bot beside it.
Tests: `BotBannerEditPanel.dom.test.ts` (a bot, unchanged), `PersonBanner.dom.test.ts`,
`PersonPanel.test.ts`.

### 8.15.17 My profile v2: the Routines tab and the side panel (lot 10, M-20261207-047, M-20261207-056)

The Routines tab keeps the week's figure and the run-log row. Under them, up to two routines: the ones that ran, newest first, then any that never ran, soonest first. A row opens that bot's existing side panel on the routine's page (`openBotActivity` with `routine:<id>`). A room's routine opens the room's existing panel, the same component the room conversation uses (`GroupRoomSidePanel`), mounted beside the profile because the room view is not on screen. A bot in My team opens its panel on Activity. The "more bots" row and the Team map pill still open the Team map. The profile stays open behind. Escape closes Sagax's settings, then Connect apps, then the profile settings window, then the side panel, then whatever the tab has open, then leaves the profile.

Webhooks are a second section only when the person has one. The pill counts the enabled ones and opens the webhooks view. A row's figure is the webhook-triggered runs of the last 7 days. A row that starts a routine opens that routine's panel; one that does not opens the bot's panel on Activity. A row whose bot and room are both gone is not a button.

The full Routines page is unchanged (question 5 is still open).

Captures: `node scripts/capture/my-profile.mjs --gallery page --shot profile-routines,profile-panel-bot,profile-panel-routine`.
Tests: `src/lib/my-profile.test.ts`, `src/state/panel-owner.reducer.test.ts`, `src/state/store/reduce-profile.test.ts`, `MyProfilePage.dom.test.ts`.
### 8.15.18 My profile v2: the Analytics tab (lot 13, M-20261207-034)

The fifth tab, after Knowledge, like a bot page's. The piece is
`my-profile/MyProfilePage.tsx-parts/AnalyticsTab.tsx`; the pure rules are
`src/lib/my-analytics.ts`. It shows the person's own figures only: nothing of a
colleague's, as `GET /api/me/usage` answers the caller's own turns alone.

- A range switch of 7, 30 and 90 days at the right, the bot page's own segment
  control and labels; 30 days on screen. The range drives every figure.
- The tiles, in the mock-up's order, each one the profile's card box: Messages
  over the range, the hours the person's bots worked, the routines that
  succeeded over the range, and the streak in course. A tile whose figure has
  no real value is not drawn, never drawn as zero: the hours stay out while no
  turn carries a duration, the routines while nothing ran, the streak while
  none runs. "Tasks finished" from the mock-up has no source and is not drawn.
- "Activity over N days": one bar per day, the bot page's own chart, empty
  days at zero, its axis in the reader's own date format.
- "By bot": the bots with turns, most first, at most five; each row names the
  bot, its messages, its share of the person's turns in whole percent and its
  own hours. What those figures are is said once beside the heading, never
  repeated on every row.
- An empty range is one card saying so, with the range switch left in place. A
  read that failed says so with Try again, and is never shown as an empty
  range.
- Sources: `GET /api/me/usage?groupBy=day`, which now also answers
  `hoursSaved`, `turnsByBot` and `hoursByBot` over the caller's own turns
  (`ownTurnFigures`, `server/routes/usage.ts`), the routine runs the app holds
  under the Routines page's own success rule, and the achievements snapshot's
  streak.

Captures: `node scripts/capture/my-profile.mjs --gallery page --out DIR
--shot profile-analytics,profile-analytics-7,profile-analytics-90,
profile-analytics-empty`, and `--gallery bot-page` beside it.
Tests: `src/lib/my-analytics.test.ts`, `MyProfilePage.dom.test.ts`,
`my-profile.inventory.dom.test.ts` and `server/routes/usage.test.ts`.

### 8.15.19 My profile v2: the photo and the animated avatar (lot 8, M-20261207-034, M-20261207-056, D-20261207-033)

A click on the photo of My profile opens one menu, for every person on their
own profile. The account row keeps its own photo menu. The mascot is a later
lot and is not in this menu.

- Upload an image: PNG, JPG or WebP, cropped to a circle in the existing crop
  (Settings > Account, sub-page `account.crop`), then today's still route.
  On an organization server that is `PUT /api/me/avatar`. For the operator of
  a personal server it is `PUT /api/config` with a JPEG data URL, the same
  write Settings > Account already uses, so the name and email are sent with
  it. A plain image also clears a stored animation.
- Upload an animated avatar: GIF, animated WebP or APNG (never JPEG). The
  crop keeps the first frame as the still, and the file is a stored attachment
  named in `card.avatar.animatedUrl`.
- Back to my initials: shown only when a still or an animation is stored. It
  clears both. Confirm is the existing dialog, not a danger style.
- The animation plays on the profile and while the pointer is over the face.
  Every other surface draws the still. Reduced motion, or the Animated avatar
  switch off, draws the still everywhere. The switch is in Your card ("Moves
  on your profile and on hover"). Absent means on. It is hidden, with the
  animated upload, when the server keeps no card to write.
- `PersonAvatar` (`MessageAuthor.tsx`) chooses the source. The profile head
  passes `motion="profile"`. Other faces default to hover. A colleague's
  public card keeps only `avatar.animatedUrl` so hover can play it.

Captures: `node scripts/capture/my-profile.mjs --gallery page --shot avatar-menu,avatar-still,avatar-animated,avatar-initials`.
The animated shot also draws the real hover face (`data-avatar-elsewhere`) so
the still source is in the same picture; it is not part of the profile.
Tests: `src/lib/person-avatars.test.ts`, `src/lib/public-achievements.test.ts`,
`MessageAuthor.avatar.dom.test.ts`, `ProfileAvatar.dom.test.ts`,
`MyProfilePage.dom.test.ts`, `EditProfilePage.dom.test.ts`.

### 8.15.20 My profile v2: the showcase (lot 6, M-20261207-034, M-20261207-048, M-20261207-056, D-20261207-031, D-20261207-032, D-20261207-079)

General starts with the showcase (`src/components/my-profile/showcase/`).
The level card sits inside it. My team and My computers stay under it.

- The box uses the page panel. Its tiles and the level card use the existing
  card box. Edit showcase is the section pill (`ProfileCardLink`).
- Tiles, in the person's order: featured achievements (up to 6, unlocked),
  the current streak while one runs, one featured bot, one featured app.
  A streak of zero draws no streak tile. The head still shows its streak figure.
- A bot tile drops when that bot is gone or hidden. An app tile drops when
  the page is missing, a draft, revoked, or expired. The stored id stays, so
  a return shows the tile again.
- Edit showcase lists unlocked achievements, visible bots, and published apps
  that have not expired. None clears the bot or the app. Pin and remove save
  at once. A seventh achievement is refused, and the control says the showcase
  holds 6.
- Pin to showcase is on an unlocked achievement's window. A locked secret
  stays masked. Share stays out (D-20261207-079).
- The editor is the person's own. A colleague's page is a later lot.

Captures: `node scripts/capture/my-profile.mjs --gallery page --shot showcase-full,showcase-empty,showcase-editor`.
Tests: `src/components/my-profile/showcase/tiles.test.ts`, `showcase.dom.test.ts`.

### 8.15.18 My profile v2: the achievements journal (lot 5, M-20261207-035, M-20261207-037, M-20261207-039, M-20261207-040, D-20261207-046, M-20261207-043, M-20261207-044, M-20261207-045, M-20261207-046, M-20261207-048, M-20261207-056)

The Achievements tab is the journal (`src/components/achievements/journal/`).
The Tools page stays the grid in `AchievementsPage`.

- Summary: recent unlocks, with the description, the date and the points,
  and one bar per category. The head already shows the points, the streak
  and the overall count, so the journal does not repeat that total. There
  is no legend of the tiers.
- Filters come first. Results replace recent unlocks directly below the
  controls. With Filters open, the categories stand in a column beside the
  results from 640 px of page width. Narrower, the results stand under the
  controls after a filter and under the categories after a pick. A pick
  keeps the keyboard focus on its row, shows it with its sub-categories,
  and folds nothing.
  Recent unlocks keep their width. Below them, the Categories panel
  groups the counts and progress bars in one card (#11391). Customize
  can move or hide either section, each category and the filter controls.
- Filters opens and closes the inline controls. A pick leaves them open
  and preserves expanded subcategories. Summary returns to the start of the
  recent unlocks, with the keyboard focus on their heading. When Customize
  hides Filters, the categories stay beside the results with Summary; when
  it hides those too, Clear filters stands above the results.
  Search, All / Unlocked / Locked, the reward filter and Card and unlock
  settings stay together. The header keeps Card settings.
- A row keeps the existing achievement row. `data-tier` colours the badge
  and the points from the points tier already in `achievements.css` (common,
  rare, epic, legendary). A count still short of its target is that same
  thin bar. A rule with steps is a checklist. A locked secret stays masked
  and is not filed under a sub-category.
- A click opens the bot page's dialog: the state, the bar or the checklist,
  the share of people when the server sends one, and the rewards. Pin to
  showcase is in 8.15.20.

Captures: `node scripts/capture/my-profile.mjs --gallery achievements --shot journal-summary,journal-column,journal-subcategory,journal-tiers,journal-progress,journal-criteria,journal-window-unlocked,journal-window-locked,journal-window-secret`.
Tests: `achievements.inventory.dom.test.ts`, `journal/journal.dom.test.ts`,
`achievement-filters.test.ts`, `AchievementsScreen.filter.test.ts`.

### 8.15.11 My profile v2: Knowledge management (lot 11, M-20261207-056, D-20261207-047)

Knowledge stays headed "What your bots know and follow". Memory is the first
row. Its Search pill opens Memory with the search field focused. The proposals
waiting and the newest pinned note stay under Memory.

- Global rules opens one window (the bot page's dialog, large) that holds the
  existing custom-rules editor with no bot (every bot) and the existing
  approval list. Add, change and remove happen there. The row's count is the
  custom rules that follow every bot (an organization rule, or a rule saved
  for all bots, once) plus the approval rules saved for every bot. A rule for
  one bot still appears in the approval list and is not in that count.
- Skills opens Connect apps on Skills, view Yours, over the profile. Add,
  turn on per bot and remove stay in that window.
- A later lot (11b) mounts the bot page's written-instructions editor on a
  person-level file, as a row between Global rules and the Library
  (`KnowledgeTab.tsx`, the comment between those rows). Nothing opens until
  that file exists, so the row is not shown.
- Library is the person's own files (8.15.20). The row counts them and opens the list.

Captures: `node scripts/capture/my-profile.mjs --gallery page --shot profile-knowledge,profile-knowledge-rules,profile-knowledge-skills`.

### 8.15.20 My profile v2: the person's Library (lot 12, M-20261207-056)

The Library row of Knowledge sits after Global rules and before Skills. Its
label is the person's Library label already used on a colleague's panel. The
count is the files of the caller's own read: their bots' conversations and
the group chats they belong to. The row opens one window (the bot page's
dialog, large) that mounts the existing person Library list. Pin, download
and show in chat stay the ones that list already has. A colleague's read of
the same route is unchanged: only the rooms both people are in.

What "shared with the organization" would count, beside that one total, is
not decided here.

Captures: `node scripts/capture/my-profile.mjs --gallery page --shot profile-knowledge-library,profile-knowledge-library-open,profile-knowledge-library-empty`.

### 8.15.6 My profile: Achievements (#6180, D-20261202-016, D-20261202-020)

The Achievements tab of My profile is the journal in 8.15.18. The notes
below are the screen before that tab. The Tools page keeps its own header,
toolbar and grid. The desktop and web view uses the shared frame from 8.15.
The title row
has one primary action, "Card settings". Under it, the summary shows level
progress, points to the next level, the unlocked count, total points and
the current streak when there is one.

- The toolbar has All, Unlocked and Locked, search, and "⋯". The menu holds
  Categories with unlocked and total counts, Reward, Clear filters when a
  filter is active, and "Card and unlock settings ›". Both settings entries
  open Edit profile, where the card preview and the existing card and
  notification controls are grouped.
- Recent unlocks open their row. Category cards fold independently and show
  their progress and counts in their headers. The shared rows retain the
  badge, description, points, rarity, unlock share, locked progress and
  reward previews. The detail opens under its row. Locked secrets keep
  their hint and mask their name, points, progress and rewards.
- Escape dismisses an open menu. Escape and Cmd/Ctrl+[ close an open
  achievement before going back to My profile. The top bar follows 8.15.
- Search results can be reset from the empty state. Loading and an
  unsupported server each have their own message. The Tools page remains
  pixel-identical with the profile switch off.

The app supplies the icons, shared chrome and skin colors. The live
catalog determines category counts, rarity and rewards. The native
screens follow in their own lot.

Captures: `node scripts/capture/my-profile.mjs --gallery achievements --out DIR`.
Inventory: `src/components/achievements/achievements.inventory.dom.test.ts`.

### 8.15.7 My profile: Routines, the List and the Run logs (owner's mock-up version 12, D-20261202-016, #6181)

Routines inside the profile's frame is the Routines page's own model
(`useRoutinesPage`) drawn from the shared blocks of 8.15
(`src/components/routines/RoutinesProfileView.tsx`); outside the frame the
page is today's, pixel for pixel. Like every view whose page has landed, it
draws its frame with the one shared wrapper, `ProfileViewFrame`
(`src/components/my-profile/`, the recipe is its doc comment): the List and
the Run logs share one wrapper and one page, so moving between them keeps the
search and the filters.

- Title row: "Routines", a grey line ("Your bots' scheduled work", then how
  many runs are in flight in the accent), and the ONE primary action,
  "+ New routine": a menu of Scheduled task, Scheduled call and Webhook, each
  with one grey line. No close of the page's own: the frame's round close
  does what it did (back to the Team map when Routines opened from there,
  else the chat).
- Toolbar: the segment List, Calendar, Run logs (its red badge counts the
  unread problem runs and opens the log on them), the search, the round "⋯".
  Each segment is a view of the profile (`routines`, `routines-calendar`,
  `routines-logs`), opened through the store.
- The List's "⋯", top to bottom: the fields (Whose routines to show, Owner,
  Team, Status with Paused, Bot, Group by, Figures for), Clear filters while
  one narrows the list, a hairline, then Webhooks › (its own view,
  D-20261202-019), New folder…, Rename a folder…, Delete a folder…, Sort by
  prefix, Move to after reset (the engine at the row's end) and the keep-awake
  switch with what it does now in grey under it. A row that cannot apply is
  left out, never drawn disabled. A folder entry asks which bot or which
  folder inside the menu, then the name.
- The List: the away notice (a warm tinted card, Got it as a quiet pill, Run
  now as the small filled one), then three figures in one card (the runs of
  the period, the share that succeeded with "N of M runs", the failed ones in
  the danger ink with "View ›" to the Run logs; two columns under 560px), then
  the routines. Group by is Next run by default: Today (a run in flight, a
  next run before midnight or a run today) and Later; Bot and Folder are the
  Routines table's own groups (a section label with its fold, count, running
  and failing figures and its "⋯"); None is one section. Each section label
  carries its count at the right.
- A routine's row (`RoutineCardRow`): the card row of 8.15: the name opens the
  routine, one grey line (schedule, bot, folder), then its last 7 runs as the
  table's marks (hidden under 560px), what it is doing (Running in the accent,
  Waiting in the warning ink, "N failing" in the danger ink) and its next run
  or its state, then the round "⋯" (`RowMenu`) with every action of the
  routine. F2, the right click, Shift+F10, the drag onto a folder and Alt+Up /
  Alt+Down work as in the table. Scheduled calls keep their own card.
- Run logs: the runs by day (Today, Yesterday, a date), each day a card. A
  row: the state's icon in the tile, the routine, one grey line (a "new" badge
  while a problem is unread, the state in its ink, the bot, the time, what
  started it, how long), the first words of its result under it, its cost at
  the right and Stop on a run in flight. A run opens in place: the segment
  Result, Steps, Conversation, Configuration, then Run again (the small filled
  pill), Continue in the conversation (the bot's one conversation in the main
  chat area; a team goal opens its group chat), Routine and Check routine as
  quiet pills. The Result is the run's whole report, loaded as the run's
  window loads it, never the 2,000 characters its record keeps. Escape and
  Cmd+[ close the open run first, then leave the view. Its "⋯": Status,
  Routine, Bot, Period, whose routines, then Mark all as read and Clear logs
  (asked first); its count includes an owner or a team that narrows the log.
  "Show more runs" at the bottom.
- Empty states (`PageEmpty`): "No schedules yet." with New routine, "No
  routine matches.", "No runs recorded yet." and "No runs match these
  filters." with Show all routines when one routine narrows the log.

Captures: `node scripts/capture/my-profile.mjs --gallery routines --out DIR`
(the gallery `src/gallery/my-profile-routines.html`). Tests:
`src/components/routines/routines.inventory.dom.test.ts` (every action of
today's page, found where the mock-up puts it),
`src/components/my-profile/MyProfileHost.framed.dom.test.ts` (the contract of
every slot: a framed one draws one frame and no bar of the host),
`src/components/my-profile/ProfileViewFrame.dom.test.ts`.

### 8.15.8 My profile: Routines Calendar (#6355)

Calendar shares the Routines title, tabs, search and frame with List and Run
logs. The date bar has Previous, Today, Next, the selected range and its GMT
offset. The toolbar menu holds the day, three-day and week ranges, the bot
and available scope filters, the Upcoming toggle, eligible limit moves and
the desktop keep-awake switch.

The compact time grid keeps all 24 hours, the current-time line and the
engine reset targets. Clicking, dragging across or right-clicking an empty
time opens quick create. Dragging a card, resizing a call and dropping a bot
or a reset use the existing calendar handlers. Calls open the existing
details panel with Join group, Edit and Delete. Below 560px of profile
content the grid becomes a date-grouped list, with event times, bot names
and resets. The Upcoming card sits below the calendar when it cannot fit
alongside it. The mini month shows the entire month and keeps its previous
and next month controls.

The headless [capture set](../screenshots/my-profile/routines-calendar) in
`docs/screenshots/my-profile/routines-calendar` includes the profile view and
the flag-off comparison against main at 1280, 700 and 390 px, in both skins
and both languages. Regenerate the profile gallery with
`node scripts/capture/my-profile.mjs --gallery calendar --out DIR`.

Calendar inventory: `src/components/routines/routines.inventory.dom.test.ts`.

### 8.15.10 My profile: Team map (#6182)

With My profile enabled, the Team map opens in the shared profile frame from
the palette, the profile and direct links. The title row counts visible bots,
named teams and handoffs over seven days. Its Add menu brings together team
creation, plugin import and the existing computer actions. The menu offers the
actions the signed-in person can use.

- The toolbar groups state counts, bot search and the More menu. More holds the
  searchable team filter, the handoff panel toggle, minimap, image export,
  keyboard help and the legend. The chart keeps its existing team placement,
  links, drag ordering and move confirmation. Busiest pairs opens the handoff
  panel from the chart, with zoom and Fit in its lower corner.
- The bot popover keeps the current model and computer, the last handoff and
  shortcuts to the bot's handoffs, chat and page. A team's menu keeps shared
  instructions, memory and team management. The team's computer opens the
  computers view.
- Below 560 px of content width, the chart gives way to cards grouped by team.
  The bot's row menu has chat, page, and available ordering and move actions.
  The team menu and computer stay in the group heading and handoffs follow the
  groups. The shared frame handles back and close, including an open detail.
- The gallery uses the real profile host and reducer. Capture it with
  `node scripts/capture/my-profile.mjs --gallery team-map`. The gallery's
  regular Team map route also supplies the switch-off comparison. The
  screenshots use the shared profile bar, the active skin, and the app's bot
  avatars and org chart.

The reference captures in `docs/screenshots/my-profile/team-map` cover 1280,
700 and 390 px in English and French, dark and light. The switch-off gallery
matches the baseline pixel for pixel.
[Baseline](../screenshots/my-profile/team-map/before),
[switch off](../screenshots/my-profile/team-map/after-off),
[switch on](../screenshots/my-profile/team-map/after-on).

### 8.15.13 My profile: My computers (#6184)

Computers and Sessions share one frame and toolbar. The title row opens Add
computer at the OS choice. The existing enrollment dialog handles access and
installation. The toolbar's menu holds the filters for the selected view and
Refresh. The Unattended and My devices headings fold their cards independently.
Rows keep the OS, presence, access, sharing, tags and enrollment details.
Each computer's menu keeps the actions its owner or viewer can use. Remove for
a computer is unavailable while it is online. A phone listed for presence alone
has no management actions. A locally paired phone can be unpaired.

A live session has a Take control button where the existing control flow is
available. Logs unfold below the session with the redacted audit and the
existing End session and Revoke confirmations where offered. Cards replace
column headings. On a narrow column, actions and chips wrap under the name.
The title row, gutters, card and control sizes, and colours follow the shared
profile blocks. Fold controls sit above the cards. Logs start collapsed, and
session facts such as the account and expiry are written on the row.

Without an organization, the page shows this computer and the phones paired
through its desktop companion. A browser has no companion bridge and shows
this computer alone. Pair a phone opens the existing pairing flow when that
window can use it.

For the section 6 checks, the gallery exercises the shared frame, both tabs,
the menus, inline logs, empty views and personal views in both languages and
skins at 1280, 700 and 390 px. Switch-off captures compare the same Tools
fixture on the base and the branch. The
[switch-off capture index](../screenshots/my-profile/computers-6184/README.md)
links every pair. The inventory test covers the former actions, states and
permission-dependent controls.

### 8.15.9 My profile: One routine and Webhooks (D-20261202-019, #6351)

Both pages share the Routines frame. The round back from either page returns
to Routines. The profile pill opens My profile. The same frame handles the
back shortcuts. Escape first closes an open menu, editor or webhook detail.

- One routine opens from the List, Calendar, Run logs or a routine link.
  Run now is in the title row. Details shows the schedule and Change
  popover, Active switch, next run, week and skipped counts, instruction,
  and recent runs. Runs shows history grouped by day. A run opens its chat,
  and See all opens Run logs filtered to the routine. The toolbar's round
  menu contains Edit, Enable or Disable, Duplicate, Move to folder, Open
  group, Check routine, Clear run logs and Delete when each applies. A
  read-only routine shows its facts and history with the read-only notice.
- Webhooks opens from the Routines menu or New routine. Its title action
  opens the existing editor. The sentence builder carries the source,
  bot, instruction and any source-specific fields. Each trigger opens its
  setup and recent deliveries in its card. The switch and round menu hold
  the available actions for that source. The token hint uses the existing
  masked value and regeneration uses the existing confirmation.

Run `node scripts/capture/my-profile.mjs --gallery routine-and-webhooks --out DIR` for headless captures.
The comparison set in `docs/screenshots/my-profile/l9/` includes the
switch-off screens and profile pages at 1280, 700 and 390 px in English
and French under both skins. The profile uses the
shared chat bar, switch, cards and run summary. The source's extra setup
fields and details are kept with the trigger. Inventory coverage is in
`src/components/routines/routines.inventory.dom.test.ts`.

### 8.15.14 My profile: Browse Bots (#6361, D-20261204-013)

The desktop and web profile view uses the shared profile frame. The catalog's
existing sources and permission rules still drive the cards and their actions.
The Bots tab in Connections offers a link into the profile when both profile
and template features are on. The existing catalog window and embedded tab
keep their layout with the profile feature off.

- Import is the filled title action. Its file entry accepts backups, team
  manifests and bot zip files. The other entries open the folder scout,
  GitHub import or template link import. Share a team sits in the toolbar menu.
- The toolbar presents All, Mine, Organization and Templates, plus search.
  Featured, Shared with me, the marketplace, Category, Uses, Show archived
  and marketplace actions sit in the toolbar menu. Choices follow source
  availability and permissions. The template library link sits in View all.
- Featured and the other shelves use the same card grid. The column count
  follows the available width and drops to one at 390 px. The mascot and name open the
  read-only detail. The action and the anchored card menu use the existing
  catalog rules for the current person.
- Details and import tools use the existing content. Escape and Cmd+[ close
  their inner step before returning to the profile. The frame's close
  returns to the conversation.

Headless gallery at 1280, 700 and 390 px in English and Québec French, dark
and light. The capture sets are in `docs/screenshots/my-profile/browse-bots`.
[Main before](../screenshots/my-profile/browse-bots/before),
[branch with switch off](../screenshots/my-profile/browse-bots/after-off),
[branch with switch on](../screenshots/my-profile/browse-bots/after-on).

Run `node scripts/capture/my-profile.mjs --gallery browse-bots --out DIR`
for the page, import and filter menus, card menu and detail.

### 8.15.21 Outils d'un tableau long dans un message (#10175, #11005)

Dans la disposition Grok Bot, à la souris, les outils d'un tableau s'ouvrent
sous les titres de colonnes. Quand ils restent ouverts (filtre, ou focus au
clavier), une bande de 38 px leur est réservée. Au-delà de 80 lignes, le
tableau défile dans sa boîte et la bande reste accrochée à chaque titre
(`data-block-title`), avec la ligne des titres à son bord supérieur. Sa
hauteur ne change jamais : une rangée qui la dépasse reste visible et
cliquable sous elle. En mode personnalisation, les outils ont leur propre
rangée et aucune bande n'est réservée. Un lien atteint au clavier
s'arrête sous la bande. Au toucher, et dans les autres
dispositions, les outils gardent leur propre rangée. Code :
`src/components/RichTable.tsx`, `src/styles.css` (`data-reveal-tools`).

### 8.16 Recherche sur iPhone (#6012)

- La recherche reste une feuille SwiftUI plein écran, avec le clavier ouvert,
  le bouton de fermeture et le filtre de portées à côté du champ.
- Elle reprend de la palette iPad le champ plus grand, les libellés en casse de
  phrase, le filet entre sections et les avatars de 28 pt. Les titres sont à
  14 pt réguliers, sauf ceux des messages à 13 pt medium. Le rôle du bot est
  sous son nom. Le type se lit dans l'en-tête de section et dans VoiceOver.
  L'heure d'un message reste visible à côté de son titre.
- Une section apparaît si elle contient des résultats. Le bandeau arrondi de
  la palette marque l'appui et reste visible pendant l'ouverture d'un résultat
  asynchrone. La feuille Nouvelle discussion garde sa disposition.

### 8.17 Mon profil sur iPhone et iPad (#6133)

Le menu du compte iPad ouvre Mon profil dans la colonne principale. Sur
iPhone, le nom et la photo dans le menu du compte ouvrent la même page dans
une pile plein écran. La barre du profil présente un retour au parent, la
photo et le nom pour revenir à Mon profil, et un bouton pour fermer la page.
Le profil racine affiche seulement le bouton de fermeture dans cette barre.
Les boutons ronds font 36 pt, la capsule du nom fait 40 pt et leurs cibles
tactiles font 44 pt.

Les pages partagent la rangée de titre, l’action principale, la recherche
et les menus avec les composants du thème Desktop. La galerie
`my-profile-blocks` les expose aux captures de parité à 402x874, 1366x1024
et 834x1194. Les vues inscrites pour les lots suivants entrent dans la
capture quand leur page native est prête. Mon profil est pour tout le monde
(#6476, D-20261206-110) : aucun réglage du serveur ne le cache, et le menu du
compte n'a plus Équipe, Routines, Mémoire ni Succès comme rangées à part :
ce sont des sections de Mon profil.

### 8.18 Page et panneau d'un bot sur iPhone (#6323)

- La page du bot dessine sa propre barre, jamais la barre du système : le
  bouton rond de retour du panneau en haut à gauche, puis une seule capsule de
  verre pour Privé ou Partagé, Partager et le « … » en haut à droite. Un seul
  contour par contrôle : rien dans la capsule ne dessine son fond ou son anneau
  (M-20261204-031).
- La bannière passe sous cette barre jusqu'au haut de l'écran, au repos comme
  pendant le défilement ; tirer la page vers le bas étire la bannière, jamais
  une bande noire. La barre reste transparente jusqu'à ce que le nom passe
  dessous, puis prend un fond flou avec le titre réduit (M-20261204-031).
- « Nom ✎ · Titre ✎ » : les crayons à 13 pt et le point dessiné au milieu de
  la ligne, à la hauteur des majuscules, le même espace de chaque côté du point
  (M-20261204-031).
- Les rangées groupées du panneau (Bibliothèque, Ordinateur, Activité, Chat
  vocal, Routines, Notifications) et des pages qu'il ouvre ont la taille de
  l'app Réglages d'iOS (M-20261204-032) : texte de 17 pt, rangée de 44 pt,
  icône à 17 pt centrée à 28 pt du bord de la carte, texte et filet à 56 pt,
  chevron de 7 x 12 pt, filet arrêté à 16 pt du bord droit, interrupteur de
  63 x 28, marges de 16 pt, coin de carte de 26 pt (une carte d'une seule
  rangée devient une capsule). Mesures prises sur Réglages et sur une liste
  SwiftUI native en simulateur iOS 27, le 2026-12-04 ; la hauteur de 44 pt
  suit la consigne, Réglages d'iOS 26 et 27 dessinant 52 pt.

### Today inbox

The Inbox is the tray at the sidebar's bell and its full page (section 8.2). Keep
Waiting, History and Journal as its three text tabs. Waiting lists the
requests the person can answer; the Organization, Team and bot filters and
the Ignored view are in its Filters menu. Ignore is the eye-off control of
the open card and Restore the pill of an ignored row. Ignored requests stay
available in their view and leave the Waiting and bell counts.

### Créations du projet (#9670)

Sous le champ de départ, les onglets Conversations et Créations partagent la colonne principale.
Créations remplace la carte Livrables. La recherche par titre ou bot précède les filtres Tout,
Documents, Fichiers et Pages. Chaque titre reste entier et ouvre la création. Le lien vers
la conversation se place à droite ou, dans une colonne étroite, sous le titre et les détails.
Personnaliser règle les onglets, les blocs de la liste, les filtres et les deux actions de chaque ligne.
