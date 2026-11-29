# Référence UX : voix de Grok Bot

> **Règle de JC (2026-11-01), prioritaire :** « Si t'as un doute, valide comme Grok Bot
> le fait. » Pour l'appel vocal (M-20261128-315) : l'expérience Sagax doit être 1:1
> identique à Grok Bot sur toutes les plateformes. Quand une surface n'est pas décrite
> ici, la mesurer une fois dans l'app installée et l'ajouter (valeurs seulement).

- Statut : en vigueur, Phase B.1 (mesure)
- Date de mesure : 2026-11-28
- App mesurée : `/Applications/Grok Bot.app`, produit **1.3.0**, bâti
  `2026-11-20T18:15:27.752Z` (`sandBuiltAt`)
- Méthode : copie extraite de `Contents/Resources/app.asar` hors dépôt
  (`/tmp/grokbot-voice-measure-phaseb1/`), lecture seule, **valeurs seulement**.
  Aucun code ni asset de Grok Bot n'est copié dans ce dépôt. L'app n'a pas été lancée.
- Style : même contrat que `docs/design/ux-reference-grokbot-cursor.md`
- Écarts par plateforme : `docs/design/ux-gaps-voice-platforms.md`

**Ce qu'on garde à nous.** Les mascottes Sagax, le bot principal et son étoile orange,
plusieurs moteurs, l'auto-hébergement, les fils, l'autonomie de la personne. On copie
une façon d'appeler et de ranger l'appel, jamais une fonction en moins.

---

## 1. Principes de l'appel

1. **Un appel est une session voix temps réel** (parole à parole), jamais une synthèse
   après un tour de chat. L'endpoint autorisé côté référence est
   `wss://api.x.ai/` (realtime).
2. **Le bot reste le cerveau pour le vrai travail.** La voix répond au chit-chat tout
   de suite. Le travail (outils, fichiers, mail, etc.) part via des outils de la
   session d'appel, avec un court battement parlé avant l'envoi.
3. **Barge-in.** Quand la personne parle par-dessus, la voix s'arrête et écoute. Le
   reste non entendu reste disponible pour une reprise si on le demande.
4. **Une surface d'appel calme.** Pilule / barre flottante, waveform live, contrôles
   Mute / Hang up / Settings / Transcript. Pas de décoration qui ne porte pas
   d'information.
5. **Le transcript vit dans le fil** après l'appel (carte résumé + durée + feedback),
   pas seulement pendant.

---

## 2. Écran d'appel (valeurs)

### 2.1 Vocabulaire UI (anglais de référence)

| Clé | Libellé |
|---|---|
| Démarrer | `Start voice chat` |
| En cours | `Voice chat in progress` / `Voice chat with {name}` |
| Retour | `Return` / `Return to the voice chat with {name}` |
| Connexion | `Connecting` / `Connecting…` |
| En cours (état) | `Ongoing` |
| Terminé | `Ended` |
| Micro | `Mute` / `Unmute` |
| Raccrocher | `Hang up` |
| Réglages | `Settings` / menu `Voice chat settings` |
| Transcript | `View transcript` / `Show transcript` / `Hide transcript` |
| Titre transcript | `Voice chat transcript` |
| Vide | `Nothing was said in this voice chat.` / `No speech transcribed yet` |
| Indisponible | `Transcript unavailable` |
| Phase | `Listening` / `Reconnecting` |
| Confirmation | `End the current voice chat?` |

Réglages dans le menu d'appel : **Voice**, **Speed**, **Language**. Voix par défaut
affichée comme `Default`. Recherche dans le sélecteur : `Search {setting}`,
`No matches`. Préécoute : `Play the {voice} preview` / `Stop the {voice} preview`.

### 2.2 Visuel (pilule / waveform, pas un orbe plein écran sur le bureau)

Sur le bureau mesuré, l'appel n'est pas un orbe plein écran : c'est une **pilule /
carte d'appel** avec :

- Avatar du bot (forme + couleur du bot)
- Waveform live : attribut `data-voice-call-waveform`
  - `barCount` **4**, `barGap` **2**, `barHeight` **3**, `barWidth` **2**,
    `barRadius` **9999** (pilules très rondes), `fadeEdges` faux sur cette instance
- Composant générique `ui-voice-waveform` (canvas) aussi présent pour d'autres
  hauteurs
- Carte / pilule : variable CSS `--voice-call-pill-inset` (clip-path arrondi **12px**)
- Transcript pendant l'appel : fondu haut/bas via
  `--voice-call-transcript-fade-top` / `--voice-call-transcript-fade-bottom`
- Carte post-appel dans le fil : résumé tronqué (constante UI **210**), pastille
  durée, état « nothing said », feedback pouces + carte commentaire

Hairline d'appel : `--voice-call-hairline` (clair `#1c1c1c14`, sombre `#f5f5f50f`).

### 2.3 Surfaces d'appel (où l'appel peut vivre)

Valeurs relevées : `phone`, `carplay`, `headphones`, `watch`.

Chemins pour raccrocher (`hang_up` via) : `call_screen`, `island`,
`assist_overlay`, `live_activity`, `relay`, `chat_toggle`, `replace_call`.

Phases où on peut raccrocher : `connecting`, `live`, `reconnecting`.

### 2.4 Ports audio (route)

`none`, `built_in_mic`, `built_in_receiver`, `built_in_speaker`, `bluetooth_hfp`,
`bluetooth_a2dp`, `bluetooth_le`, `car`, `wired`, `usb`, `airplay`, `other`.

---

## 3. Session realtime et détection de tour (VAD)

### 3.1 Transport et format

| Paramètre | Valeur |
|---|---|
| Endpoint | `wss://api.x.ai/` (realtime) |
| Format | `audio/pcm` |
| Rate | **24000** Hz (entrée et sortie) |
| Canaux micro | **1** |
| Echo cancellation | **true** |
| Noise suppression | **true** |
| Buffer processeur (ohi) | **2048** |
| Transcription entrée | modèle **`grok-transcribe`** |
| Language hint | envoyé seulement si la langue n'est pas `auto` |
| Reprise de session | `resumption.enabled` **true** |

### 3.2 Turn detection

Le client envoie :

```text
turn_detection: { type: "server_vad" }
```

**Aucun** `silence_duration_ms`, `prefix_padding_ms` ni `threshold` n'est forcé dans
le `session.update` mesuré : la référence s'en remet aux défauts du fournisseur pour
`server_vad`.

Barge-in : événements `caller-interrupted` / chevauchement mesuré
(`barge_in_overlap_ms_median`, `barge_in_overlap_ms_max`). Ratio « entendu » d'une
réponse coupée : **0.85**.

### 3.3 Heartbeat et délais annexes

| Constante | Valeur |
|---|---|
| Heartbeat appel | **10000** ms |
| Timeout invite micro | **30000** ms |
| Timeout goodbye non joué | **15000** ms |
| Tick durée affichée (aw) | **50** ms |
| Budget texte restant post-appel (Zl) | **2000** caractères |
| Journal appel max | **10080** minutes (7 j) |
| Wake journal max | **1440** minutes (1 j) |

---

## 4. Voix, vitesse, langue

### 4.1 Défauts

| Champ | Défaut |
|---|---|
| `voiceId` | **`ara`** |
| `speed` | **1** |
| `language` | **`auto`** (libellé `Auto-detect`) |

### 4.2 Vitesses du sélecteur (liste discrète)

`0.75x`, `1x`, `1.25x`, `1.5x`, `2x`.

(Une grille fine `0.5` … `2.0` par pas de `0.1` existe aussi dans le catalogue UI ;
le défaut et la liste du menu d'appel sont la grille discrète ci-dessus.)

### 4.3 Catalogue de voix (ids + labels)

`altair` Altair, `ara` Ara, `atlas` Atlas, `aurora` Aurora, `carina` Carina,
`castor` Castor, `celeste` Celeste, `cosmo` Cosmo, `eve` Eve, `helios` Helios,
`helix` Helix, `iris` Iris, `kepler` Kepler, `leo` Leo, `liora` Liora,
`lumen` Lumen, `luna` Luna, `lux` Lux, `naksh` Naksh, `orion` Orion,
`perseus` Perseus, `rex` Rex, `rigel` Rigel, `sal` Sal, `sirius` Sirius,
`ursa` Ursa, `zagan` Zagan, `zenith` Zenith.

Ordre de répartition / assignation (moins utilisées d'abord) :
`liora`, `helix`, `helios`, `carina`, `luna`, `orion`, `zagan`, `kepler`,
`rigel`, `atlas`, `eve`, `ara`, `leo`, `rex`, `sal`, `altair`, `aurora`,
`castor`, `celeste`, `cosmo`, `iris`, `lumen`, `lux`, `naksh`, `perseus`,
`sirius`, `ursa`, `zenith`.

---

## 5. Sons (ouverture, fin, status chimes)

### 5.1 Tons de connexion / déconnexion (synthèse locale)

| Événement | Notes (Hz, ms, gain) |
|---|---|
| `connect` | 659.25 / 90 / 0.16 puis 987.77 / 150 / 0.16 |
| `disconnect` | 987.77 / 90 / 0.16 puis 659.25 / 150 / 0.16 |

### 5.2 Status chimes (réglage **Status chimes**, défaut **ON**)

| Kind | Label | Notes |
|---|---|---|
| `task_sent` | Task Sent | 523.25 / 60 / 0.10 |
| `result_arriving` | Result Arrives | 523.25 / 45 / 0.12 puis 783.99 / 55 / 0.12 |
| `needs_decision` | Needs Decision | 587.33 / 70 / 0.14 puis 587.33 / 90 / 0.14 |
| `error` | Error | 440 / 80 / 0.12 puis 329.63 / 120 / 0.12 |

Fichiers wav bundlés (noms de build, pour identification seulement, **non copiés**
ici) : open-blip, tick, double-tick, chime-a, chime-b.

---

## 6. Latence et reprise réseau

### 6.1 Métriques suivies (noms)

Entre autres : `mic_send_latency_ms`, `mic_tap_latency_ms`,
`barge_in_overlap_ms_median` / `_max`, `audio_interruptions`,
`audio_route_recoveries`, `reconnects`, `wire_errors`.

Le network debugger inclut une sonde id `voice-realtime`.

### 6.2 Politique de reconnect (valeurs)

| Paramètre | Valeur |
|---|---|
| `maxAttempts` | **20** |
| `maxConnectingAttempts` | **3** |
| `maxSilentPathRedials` | **3** |
| `dialTimeoutMs` | **15000** |
| `initialDelayMs` | **1000** |
| `maxDelayMs` | **10000** |
| `backoffFactor` | **1.2** |

Pendant `reconnecting`, un timer `dialTimeoutMs` peut forcer un
`dropForReconnect`. L'UI montre `Reconnecting`.

### 6.3 Raisons de fin d'appel

`hang_up`, `voice_goodbye`, `agent_archived`, `window_closed`, `account_changed`,
`idle`, `voice_chat_off`, `interrupted`, `far_end`, `mint`, `agent`,
`line_refused`, `line_error`, `microphone`, `system_audio`, `network_blocked`.

Message canal fermé (post-appel) : le travail encore dû va dans le chat écrit.

---

## 7. Outils pendant l'appel

Outils exposés à la voix (noms de contrat, pas le code) :

- Envoi de tâche au bot / nudge principal (battement parlé court, puis envoi ;
  jamais commencer par une confirmation verbale du tool)
- `silent` : ne rien dire ce tour (seulement dans des cas stricts de travail déjà
  landé, sans nouvelle parole de la personne)
- Hangup tool (raccrocher après goodbye)
- Recall des messages texte récents de l'appel
- Recherche dans les conversations
- `transfer_the_call` : bascule vers un autre bot nommé, avec résumé

Le vrai travail applicatif passe par l'outil d'envoi de tâche ; la voix ne
prétend pas que c'est fait avant le résultat.

---

## 8. Transcript dans le fil après l'appel

- Carte dans le fil : résumé (`data-voice-call-summary`), durée
  (`data-voice-call-duration`), outils / nudges, état « nothing said »
- Feedback : pouces + carte commentaire (`voice-call-feedback-card`)
- Actions transcript : copier l'id de transcript
- Si le transcript n'est plus disponible : titre + corps dédiés
- Ce qui n'a pas été entendu après barge-in peut être repris à la demande
  (« Unheard remainder »)

---

## 9. Comment étendre cette référence

1. Extraire `app.asar` hors dépôt (jamais dans le repo public).
2. Relever seulement des **valeurs** (nombres, libellés, listes, seuils).
3. Mettre à jour ce fichier dans la même PR docs.
4. Mettre à jour le tableau d'écarts `ux-gaps-voice-platforms.md`.
5. Ne jamais lancer Grok Bot.app depuis un agent, ne jamais copier code/assets.

Mesure initiale : backlog 2026-11-28 Phase B.1, worktree `sagax-voice-phase-b`.
