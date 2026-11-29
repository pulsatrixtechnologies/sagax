# Écarts voix : Sagax vs Grok Bot (par plateforme)

- Date : 2026-11-28 (Phase B.1, mesure seulement, **aucune correction UI ici**)
- Référence mesurée : `docs/design/ux-reference-grokbot-voice.md` (Grok Bot **1.3.0**)
- État Sagax lu dans ce worktree : `RealtimeCall` / `server/voice/realtime-call.ts`,
  `VoiceModeBar` / `LiveCall`, `ios/App/Call/*` (`CallController`, `CallViews`),
  `WatchTalk` / `WatchTalkModel`
- Légende : **OK** aligné, **ÉCART** à corriger dans une PR ultérieure, **n/a** hors
  portée de la plateforme, **PARTIEL** proche mais pas 1:1

Décision propriétaire (M-20261128-315) : l'expérience doit être 1:1. Ce tableau
liste les écarts ; il ne les corrige pas.

---

## 1. Synthèse transversale

| Domaine | Grok Bot (mesure) | Sagax aujourd'hui | Écart |
|---|---|---|---|
| Nature de l'appel | Realtime parole à parole (`wss://api.x.ai/`) | Desktop/Web : realtime (`realtime-call.ts`). iPhone/iPad : `CallController` + `LiveCallEngine` (STT/TTS / reconnaissance appareil). Watch : PTT STT puis TTS | **ÉCART** fort sur iPhone/iPad/Watch |
| VAD | `server_vad` sans seuils client (défauts fournisseur) | Realtime force `silence_duration_ms: 500`, `prefix_padding_ms: 300`, `threshold: 0.5` | **ÉCART** (Sagax plus explicite ; à trancher pour coller à la référence : omettre les seuils ou les garder documentés) |
| PCM | 24 kHz `audio/pcm`, mono, AEC+NS | Realtime 24 kHz PCM16 mono | **OK** (desktop/web). iOS pipeline local : autre chemin |
| Resumption | `resumption.enabled: true` | Non vu dans `realtimeSessionUpdate` | **ÉCART** |
| Transcription modèle | `grok-transcribe` + `language_hint` si pas auto | Realtime : transcripts via événements, modèle non posé comme Grok Bot dans le `session.update` | **ÉCART** |
| Voix défaut | `ara` | `voice: ""` (choix fournisseur / bot) ; tests utilisent souvent `ara` | **PARTIEL** |
| Vitesses | `0.75, 1, 1.25, 1.5, 2` | `VOICE_MODE_SPEEDS = [0.75, 1, 1.25, 1.5]` (pas de **2x**) | **ÉCART** |
| Libellés | `Hang up`, `Mute`, `Voice chat settings`, `View transcript` | `End voice mode`, `Mute microphone`, `Voice settings`, `Transcript` | **ÉCART** de vocabulaire |
| Waveform pilule | 4 barres, 2×3, gap 2, radius 9999 | Waveform pointillée dans `VoiceModeBar` (barre 64 / contrôles 40) | **PARTIEL** (même famille pilule, mesures barres différentes) |
| Status chimes | Task Sent / Result Arrives / Needs Decision / Error, défaut ON | Earcons iOS/desktop (`connected`, `ended`, `thinking`, …) ; pas le même catalogue status | **ÉCART** |
| Connect / disconnect | 659.25+987.77 Hz (connect), inverse (disconnect), gain 0.16 | iOS `connected` 660+880, `ended` 880+660+440, volume 0.08 | **ÉCART** (proche mais pas identique) |
| Reconnect | 20 essais, dial 15 s, backoff 1.2, 1–10 s | Speech session : reconnect avec backoff ; politique realtime page à aligner sur les chiffres ci-dessus | **ÉCART** / à vérifier chiffre par chiffre |
| Outils en appel | nudge/sendTask, silent, hangup, recall texts, search, transfer | Realtime : `work`, `answer_permission`, `end_call` | **PARTIEL** (même idée cerveau=bot, catalogue d'outils différent) |
| Transcript post-appel | Carte résumé + durée + feedback pouces | `VoiceCallCard` / lignes `voiceCall` dans le fil | **PARTIEL** |
| Speaker / route | Ports audio listés (receiver, speaker, BT, car, …) | Contrôles micro/fin ; route speaker système selon OS | **PARTIEL** |

---

## 2. Tableau par plateforme

Colonnes : ce que Grok Bot offre sur cette famille de surfaces, ce que Sagax fait
aujourd'hui, verdict.

### 2.1 Mac (Electron)

| Critère | Grok Bot | Sagax | Verdict |
|---|---|---|---|
| Realtime voice call | Oui | Oui (`RealtimeCall` + `/voice/realtime`) | **OK** chemin |
| Pilule Mute / Hang up / Settings / Transcript | Oui (libellés Voice chat) | Oui (`VoiceModeBar`) libellés voice mode | **ÉCART** libellés |
| Waveform live | 4 barres mesures ci-dessus | Waveform pilule | **PARTIEL** |
| Voice / Speed / Language | ara / 1 / auto ; speeds jusqu'à 2x | speed max 1.5 ; voice "" | **ÉCART** |
| Barge-in | Oui (server_vad + interrupt) | Oui | **OK** |
| Status chimes | Catalogue 4 kinds, ON | Earcons locaux, autre set | **ÉCART** |
| Reconnect UI `Reconnecting` | Oui + politique chiffrée | Présent côté sockets ; UI/policy à aligner | **ÉCART** |
| Carte transcript après appel | Oui + feedback | Carte appel dans le fil | **PARTIEL** |
| Outils pendant l'appel | nudge + silent + transfer… | `work` / `end_call` / permission | **PARTIEL** |

### 2.2 Windows (Electron)

| Critère | Grok Bot | Sagax | Verdict |
|---|---|---|---|
| Même shell bureau que Mac | Oui (même asar) | Oui (même renderer) | même ligne que Mac |
| Realtime | Oui | Oui (desktop) | **OK** chemin |
| Écarts UI / chimes / speeds / libellés | comme Mac | comme Mac | **ÉCART** (mêmes tickets que Mac) |

### 2.3 Web

| Critère | Grok Bot | Sagax | Verdict |
|---|---|---|---|
| Appel realtime dans le navigateur | Surface web Grok Bot (hors asar desktop ; non mesurée ici en détail) | Même code `RealtimeCall` / `VoiceModeBar` que le desktop | **PARTIEL** (Sagax web = desktop ; référence web Grok Bot à confirmer si distincte) |
| Micro navigateur AEC/NS | getUserMedia AEC+NS | Capture page + worklet | **PARTIEL** |
| Reconnect / drop | Politique chiffrée | À aligner | **ÉCART** |

### 2.4 iPhone

| Critère | Grok Bot | Sagax | Verdict |
|---|---|---|---|
| Appel = realtime (pas TTS après chat) | Oui (surfaces `phone`, CallKit-like) | `CallController` documenté comme STT appareil + lecture TTS du texte bot (`LiveCallEngine`, `CallRecognition`, `CallSpeech`) | **ÉCART** critique (régression notée M-20261128 / VOICE.md) |
| Pilule sous le header | n/a (call screen / island / live activity) | `CallViews` / `CallBar` calquée sur `VoiceModeBar` (64/40/8/420) | **PARTIEL** (bonne famille, pas call screen plein) |
| Mute / Hang up | Oui | Oui (CallKit + barre) | **OK** actions / **ÉCART** libellés si non Voice chat |
| Barge-in | Oui | Oui (`CallMachine` + earcon interrupted) | **OK** mécanique locale |
| Voix / vitesse | Catalogue ara… | `VoiceModeSettings` partagé | **PARTIEL** |
| Transcript dans le fil | Carte post-appel | `VoiceCallCard` | **PARTIEL** |
| Status chimes | 4 kinds | Earcons `connected`/`ended`/`thinking`… | **ÉCART** |
| Realtime credentials / refus clair | Oui | Doit afficher la surface d'erreur existante, jamais basculer en silence vers TTS (décision 2026-11-02) | **ÉCART** si bascule TTS (Phase A) |

### 2.5 iPad

| Critère | Grok Bot | Sagax | Verdict |
|---|---|---|---|
| Même stack que iPhone | Oui (famille phone) | Oui (`CallController` partagé) | mêmes écarts qu'iPhone |
| Layout | call screen / multitâche | Barre type bureau sous header (pas full-screen, décision 2026-10-09) | **PARTIEL** (volontaire Sagax ; à confronter à la référence phone si call screen plein est exigé 1:1) |

### 2.6 Apple Watch

| Critère | Grok Bot | Sagax | Verdict |
|---|---|---|---|
| Surface `watch` dans les call surfaces | Oui | `WatchTalk` : **push-to-talk** (hold mic → `/voice/transcribe` → tour `voiceCall` → TTS `MessageSpeaker`) | **ÉCART** (pas de session realtime hold ouverte comme un appel) |
| Realtime duplex | Attendu sur surface watch Grok Bot | Explicitement hors realtime (`offersHold` = STT disponible, `realtime` ignoré) | **ÉCART** |
| Timeout réponse | n/a mesure fine | `answerWait` 180 s, poll 1.5 s | propre Sagax |
| Transcript / chat | Fil + carte | Messages watch + lecture | **PARTIEL** |

---

## 3. Lots de correction proposés (PRs futures, pas cette PR)

1. **iPhone/iPad realtime path** : ouvrir la même session `/voice/realtime` que le
   desktop ; interdire toute bascule silencieuse vers TTS (Phase A + suite B).
2. **Libellés 1:1** : Voice chat / Hang up / Mute / View transcript / Status chimes
   (EN+FR Québec).
3. **Sélecteur** : ajouter **2x** ; défaut voix **`ara`** quand le catalogue xAI
   s'applique ; aligner VAD `session.update` (seuils omis comme la référence, ou
   documenter l'écart volontaire avec id M-/D-).
4. **Chimes** : connect/disconnect aux Hz/ms/gain mesurés ; status chimes 4 kinds
   défaut ON.
5. **Reconnect** : porter les chiffres 20 / 15 s / 1.2 / 1–10 s + UI Reconnecting.
6. **Watch** : décider le 1:1 (realtime court vs PTT enrichi) avec une carte si deux
   lectures ; aujourd'hui PTT ≠ appel Grok Bot.
7. **Carte post-appel** : résumé + durée + feedback au niveau de la référence.
8. **Preuve** : `scripts/voice-probe` + captures headless sous
   `/Users/Workspace/artifacts/backlog-run-2026-11-28/voice/`.

---

## 4. Hors scope de cette mesure

- Lancer Grok Bot.app ou capturer l'UI live (interdit aux agents).
- Copier code/assets de l'asar dans le dépôt.
- Corriger les écarts UI (autre PR).
- Fusionner cette branche.
