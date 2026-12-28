# Voice, calls and meetings

Descriptions of the code: how it works today, its files and its tests.
Moved out of `AGENTS.md` (#3292), which keeps the rules only. When a
description here and a rule in `AGENTS.md` disagree, the rule wins and this
text is fixed. A pointer such as `AGENTS.md, "<section>"` in an older comment
now means the section of that title in one of the files of `docs/code/`.

## Quick bar on macOS

The quick panel sends gestures to its owning page. `useQuickVoice` runs
`useComposerDictation` there and returns partial words to the panel's draft.
The call uses the same bot, call store, provider choices and settings as the
chat. Escape reduces the same window to a pill. Closing the pill by hanging
up ends the call. The keyboard shortcut expands it again during a call.

A press on the panel grabs the bar, except on a control, a chip, the answer's
text or an area that scrolls. The page only says that the pointer took the
bar and moves (`grab`, then `move`); the shell reads where the pointer is and
moves the window, whole inside the work area of the screen under the pointer.
The field keeps the keyboard.
What shows under a moved bar resizes from that place. The folded pill keeps
the top of the bar's screen and the call returns to where the bar was. The
place is never stored: a new bar always opens at the centre.

Writing in a realtime call sends one `text` frame on the call socket.
`RealtimeCallBridge` feeds it to the same turn handler as a final transcript.
On a local call the chat's normal send already triggers speech.
The panel, host and window tests live in `src/components/quick-bar/` and
`electron/quick-bar.node-test.mjs`. Both realtime call test files cover typing.

## Local and realtime calls

Live and the call brain read the active conversation path through
`server/voice/call-context.ts`. A personal server is one account
(`oneAccount`): a line typed at the computer or from any paired device is
the caller's own, whichever key that device stored on it, so no line is
left out for its author. An organization server matches attributed
messages by the person's chat key, the same on each of their devices: a
line attributed to any other key is left out with the replies linked to
it, and a caller whose key is unknown keeps unattributed text only. Call
summaries require a verified account, bot and thread. Only a Live title or
the points and commitments of a completed phone call can enter history.

“Messages at call start” counts eligible lines after filtering and
deduplication. If none qualify, the call starts with no history even
when the count is positive. The current spoken request still reaches
the call brain when the count is zero.

A desktop or web call follows the bot's effective speech choice for the
person. A selected computer or compatible speech server speaks the bot's
own reply on the call's speech socket (`GET /voice/speech`, "Streaming
voice", on by default): the answer is one utterance, begun on its first
words and grown clause by clause while the bot writes it, as on a hosted
voice. `POST /voice/stream` says one sentence a request when the setting is
off, when the socket gives up, and for the call's own short lines
(`src/lib/voice-mode/local-call.ts` wires both for the page and for the
parity bench). Both carry `localCall=1` on a computer or model server, so no
other provider takes its call over. The call hears with the
transcription provider it resolved, through the listen socket
(`GET /voice/listen`, with `localCall=1` on a computer or model server so no
other provider takes its call over), and sends the words as an ordinary bot
turn. A source that provides both roles can serve the entire call. A
speech-only source uses the available transcription provider. The call
settings save the voice for the selected provider, effective on the next
reply.

Shopping uses the ordinary thread in both call engines. The widget writer
(`server/widgets/call-products.ts`) associates Product cards with the spoken
request and skips offers already shown for that request. A new request can
show the same offers again. The local speech fence and realtime work host
use `shared/spoken-products.ts` to read the title, price, currency and known
stock from the stored cards. The realtime host follows queued sends by
their send id. Fixtures in `server/voice/spoken-shopping.test.ts` cover
both paths, including replay and delivery after a thread switch.

A model server says how its hearing and its speaking model can stream in
the same `capabilities` list as its uses (`LOCAL_MODEL_STREAMS` in
`shared/local-model-engines.ts`): `stt.stream` is the streaming shape of
xAI's socket (`WS <api>/stt`: interim words with an estimate that the
speaker is done, the final words on `finalize`), `realtime.transcription`
the Realtime transcription session (`WS <api>/realtime?intent=transcription`),
`tts.stream` the streaming voice (`WS <api>/tts`: the text as it is written,
the voice from its first words, `text.clear` to cut it). The driver keeps
those words with each model's media endpoint
(`server/drivers/openai-compat.ts`; a person's own speech server is read by
`readLocalSpeech`), the source carries them (`MediaProviderSource.streams`),
and its adapter opens the first one with the same client a hosted provider
uses (`server/tts/openai-stt.ts` and `server/tts/openai-voice.ts`:
`openTranscriptionStream` and `openSpeechStream` of `server/tts/grok.ts`, or
the Realtime session, with the server's model, its key when it has one, and
the catalog's words for a failure). The listen and speech routes, their
sessions and the page's transcriber and speech socket are the hosted
providers' own: nothing is written twice for a local source. A hearing model
that announces no stream, and a computer reached through the desktop bridge,
answer the listen socket with 426: the page then uploads each finished
phrase to `POST /voice/transcribe`. A speaking model that announces none is
spoken over HTTP behind the same speech socket
(`server/tts/http-speech-stream.ts`): a sentence a request, the first one as
soon as it ends. A computer reached through the desktop bridge sends each
request's audio back as its speech server makes it (docs/code/engines.md),
and a call checks its voice on a compatible server's list once, not before
each sentence (#6652).

The end of a turn follows what the call hears. While words stream in
(`LiveTranscriber.streaming`), the call uses the person's pause preference
and "Faster end of turn", the unfinished-clause wait, the continuation of a
phrase cut by a pause and the barge-in on words, as every streamed call
does. When each phrase is uploaded there are no words to judge by: one
steady silence ends it (`STEADY_ENDPOINT` in `src/lib/voice-mode/turns.ts`,
the half second a realtime call waits; about 850 ms for a person who chose
Patient) and the voice's contour never ends it early, because every
ended turn is a whole answer from the bot, and a quarter second of quiet
inside "Hello, hello. This is a test." used to make three turns and three
answers. A turn whose final words are already there when it ends (the
silence's probe brought them) is sent with those words as the recognizer
wrote them, question mark included.

A person who goes on after a turn has ended is joined back to it
(`CONTINUATION_MS`): the fragment's turn is stopped and the whole phrase is
sent. The same holds past that pause while the bot is still on the line and
none of its answer was heard (D-20261207-030): `VoiceCall.dropUnheard` drops
that answer, the `interrupt-bot` event says `continues` so the page drops its
waiting end and stops its turn, and words that are no turn send the line
again alone. What each answer gave the voice is kept in
`src/lib/voice-mode/said-ledger.ts` (one text once per message, the answers
a new line left open). That pause is also learned (`TurnDetector.learnPause`): when the
range of the pause preference can hold it, the person's next pause of that
length stays inside the phrase, so the bot is started once, not twice.
Turns that end cleanly bring the wait back down.

The realtime voice uses `GET /voice/realtime` to bridge the call to xAI's
Voice Agent API. Every completed utterance enters the bot's conversation
through `server/voice/realtime-call-host.ts`. The voice provider speaks the
engine's reply in the selected voice. When the selected local source is
unreachable, the desktop call shows the existing unreachable notice and
switches to realtime if available. Audio of a cut realtime response is
dropped by response ID.

`scripts/voice-parity-bench.ts` plays the same phrases through the local call
and through the realtime bridge, with no microphone, and times each stage:
the end of the turn, the words, the first token, the first sound, silences
inside the answer, the cut of an interrupted answer, and how many turns and
answers one phrase made. Alone it runs on loopback stand-ins with fixed
timings (`scripts/voice-parity-stand-ins.ts`: the same run gives the same
numbers); with `BENCH_SPEECH_API` it uses a real compatible speech server.
The speech stand-in announces `stt.stream` and `tts.stream` and serves
both sockets (`BENCH_STT_STREAMS`, `BENCH_TTS_STREAMS`; empty, it only takes
a recording, or says one request at a time), so a call that streams and one
that does not are timed alike. The call's voice is wired by the tree's own
`src/lib/voice-mode/local-call.ts` when it has one, so the bench times what
the page runs. `BENCH_RUNS` plays each phrase several times: the table then
gives the median, and the worst trial in brackets.

## iOS composer dictation streams over /voice/listen (2026-10-31, #1695)

The iOS grey mic used to record the whole clip and upload it after the stop
(`SpeechDictation` `.xai`, `POST /voice/transcribe`), so the field stayed
empty while speaking and the wait grew with the recording. It now matches
desktop/web (#1673): audio goes over `GET /voice/listen` (`LiveDictation`),
partials join the field as they come, and the stop only waits for finalize
(at most `DICTATION_FINAL_TIMEOUT_MS`). The whole-clip upload remains the
fallback when the socket cannot open. Apple on-device stays the announced
fallback when no xAI key serves. Tests: `ios/Tests/CompanionCoreTests/LiveDictationTests.swift`.

## Voice recognition: short answers and committed transcript identity (2026-10-30)

Calls accept names, weekdays, commands, single letters and non-Latin words
regardless of length. `isNoiseFragment` (desktop) and `CallNoise.isFragment`
(iOS) reject empty text, explicit hesitation sounds and low-confidence short
transcripts, never words absent from an allowlist. Acoustic noise detection
still belongs to the VAD/echo/speaker checks.

The page tags every listen `finalize` with a bounded `requestId`. OpenAI's
`input_audio_buffer.committed` maps each provider `item_id` to that request;
transcript frames keep the id through `voice-listen-session.ts`. The page
reconciles by request, replacing each segment's partial and assembling probe
segments in audio order, exposing only a contiguous prefix. A timeout with
an incomplete segment uploads the whole audio, never just a prefix/suffix.
OpenAI deltas received before commit are held by item id until the ack
identifies their owner. Late results of retired turns are ignored. xAI and
older clients retain their ordered untagged chunk protocol. A failed OpenAI
transcription closes its socket so the existing reconnect/upload path runs.
Tests: `src/lib/voice-mode/stt-stream.e2e.test.ts`, `server/tts/openai-stt.test.ts`,
`server/voice/voice-listen-session.test.ts`, `src/lib/voice-mode/stt-stream.test.ts`,
`src/lib/voice-mode/call.test.ts`, iOS `VoiceCallTests.swift`.

## Voice turns share the chat engine (M-20261204-046)

A spoken turn runs on the conversation's model and uses its session,
SOUL, rules, memory recall, and file and tool permissions. On the person's
computer, a bot on Auto answers a spoken line with their local model
instead (no reasoning first unless the person chose an effort,
D-20261207-035), and gives it back to this path when that model is late,
the line is not its, or its answer needs the person's data, after one short
sentence (D-20261207-027, D-20261207-036; `docs/voice-mode-xai.md`, "The
call's brain"). The engine
receives the usual voice formatting instructions for the spoken reply.
Speech recognition supplies the person's message. The conversation
stores that message and the engine's answer, so the next turn can use
both whether the person speaks or types.

## Voice providers: OpenAI and ElevenLabs beside xAI (2026-10-29)

Voice mode (calls, read aloud, dictation) is no longer xAI only. A person
picks who speaks (xAI, OpenAI, ElevenLabs) and who listens (xAI, OpenAI:
Realtime transcription `gpt-live-transcribe` for a call and the dictation,
16 kHz resampled to 24 kHz, a commit per turn; `gpt-transcribe` for a whole
recording, `server/tts/openai-stt.ts`) in Settings > Voice (`VoiceProviderSettings`) and, per bot, in
Edit bot > Voice ("Same as my settings" by default). The choice lives in
the synced `omb.voiceMode.v1` (`tts`, `stt`, `voices`, `bots[botId]`,
`shared/voice-providers.ts`); every request sends it (`src/lib/voice-mode/api.ts`
`voiceBody`), and a client that does not (an older page) gets the person's
stored choice on the server (`requestedChoice`). The iPhone keeps the other
fields as they are and speaks with the bot's provider (`VoiceModeSettings.forBot`).
The settings offer eligible providers for each role (`status.providers`). A computer or
OpenAI-compatible server joins the choices when its catalog advertises speech or
transcription. A personal or bot choice uses the announced model and the
requester's media transport. Auto keeps its established order. A computer costs
zero, and a hosted fallback is booked under the provider that served it. A
recordings-only provider returns 426 for the listening socket so the same
provider hears the uploaded turn. Each meeting clip resolves the current grant with the bot
and thread. Declining the device-use card stops that clip. A solo meeting reads the chosen
transcriber from the person’s open app using the device settings channel.

A backup voice (D-20261215-007): a person's or a bot's choice can name a
backup for speech and for listening (`ttsBackup`, `sttBackup` in
`omb.voiceMode.v1`, per bot too), any provider offered for that role, this
computer included. It is tried right after the primary (`providerOrder`;
under Auto, right after Auto's first provider), from the same provider list
(`voiceProviderRoutes` reads a computer or a server chosen as the backup as
it reads a chosen one). A local call falls to it and to nothing else. A
desktop or web call the realtime voice refuses for its credentials or its
reach goes on with it through the bot conversation (`callBackupRoute`), and
starts on it when the status already names it first. A phone call is taken
by it when the realtime vendor serves nothing for the person or refuses
every credential (`engineFor` in `server/voice/phone-call-voice.ts`). A
backup that cannot be reached says so with the provider's unreachable
sentence. The person or their bot sets it through `sagax_settings`
(`models.voiceMode`); a Backup row in Settings > Voice and Edit bot > Voice
waits for its mockups (D-20261212-122). Tests: `shared/voice-mode.test.ts`,
`server/voice/voice-mode.test.ts`, `server/voice/phone-call-voice.test.ts`,
`src/components/voice-mode/VoiceModeCallButton.test.ts`.

A call runs on the provider the person chose, on every app (D-20261130-012).
One rule decides, `voiceCallRoute` in `shared/voice-call-route.ts`: the web
and the desktop apply it to their own settings (`callVoiceRoute`), and the
bot's status answers it as `call` (with `chosen`, what was picked) for the
iPhone, the iPad and the car, which keep no rule of their own (#10208). A
native call on a source uploads each turn (`POST /voice/transcribe`) and
speaks the bot's reply a sentence at a time (`POST /voice/stream`), both with
`localCall`; the source going away moves the call to the realtime voice with
a notice that names the source, and a `refused` frame with `backupTakes`
moves it to the backup. The choice reaches the phone through
`VoicePreferenceSync.swift`: the person's record on an organization server,
`/api/me/appearance` on a personal computer (the desktop keeps
`omb.voiceMode.v1` there beside its look). Tests:
`CallVoiceRouteTests.swift`, `CallVoiceProviderUITests.swift` with
`PARITY_VOICE=1` (`ios/parity/voice-lab.mjs`).
`GET /api/voice/status` reports the person's choices.
`GET /api/bots/<id>/voice/status` applies that person's bot override. The
`providers.tts` and `providers.stt` lists contain the connections offered for
each role. Named servers expose their display name through `providers.labels`.
The top-level `tts` and `stt` give the resolved choices when both roles can be
served. The call control reads `realtime` for the existing live session.
When only speech and transcription are available, both routes explicitly
send `realtime: false`. Older native clients treat an absent flag as a call.
Compatible servers can return JSON, verbose JSON, or plain text for a
transcription. Read aloud plays MP3 or WAV and wraps mono s16le PCM in WAV.
The PCM player receives native 24 kHz mono samples as the server sends them.
For an unlabelled response, WAV, ID3, Ogg, FLAC, WebM and MP4 headers identify
the container. The PCM route checks for a complete final 16-bit sample.
The floating mascot uses the same realtime check as the call button.

Credentials include the person’s own (My voice keys, OpenAI added), their Perspicax OpenAI key, the
organization's (`openai.key`, `tts.key`, same grant as its xAI voice), a solo
server's. Adapters: `server/tts/openai-voice.ts`, `server/tts/elevenlabs-voice.ts`
(the person's voices, cloned first); a live call's voice over HTTP streams
behind the same session (`server/tts/http-speech-stream.ts`). A provider that
fails or reaches its limit gives way to the next one silently
(`nextCandidateIndex`, remembered a minute), with a line in Events
(`providerFallbackNotice`), first audio times too. Usage: `openai-tts`,
`elevenlabs-tts` (`voice-cost.ts`). Bot-less routes `/api/voice/(status|voices|speak)`
serve Settings. Telephony (Perspicax Voice) is untouched. Gallery
`src/gallery/voice-providers.html`, captures `node scripts/capture/voice-providers.mjs`.

## Conversation phone calls (2026-10-28)

Decision: a bot can call someone, talk with them in real time and report
back (`place_phone_call` mode `conversation`). Spec: section 10 of
`docs/specs/bot-telephony.md`.

- The call leaves from the speaking person's own Perspicax Voice line and
  Twilio key (`voice_call` with the turn's Perspicax access), after the same
  one-call approval card (number, objective, maximum length, the AI
  disclosure as it is said). The line says the disclosure first; the
  realtime voice is Perspicax Voice's, the same as inbound calls.
- The result comes back as `call_result` on `/api/org/telephony/inbound`,
  accepted only for the person whose line placed that call sid, once. The
  card becomes the result card; the bot gets the result in a new turn with
  the other party's words wrapped as untrusted data.
- The transcript lives on the conversation's message only (sealed with the
  person's content key) and is dropped 30 days after the call; the records
  file keeps metadata, never a word said. A callee who asks to stop goes on
  the person's own stop list for good.
- Tests: `business/server/outbound/outbound-conversation.test.ts`.
- Every placed call is a live conversation, never a spoken message (#4193):
  the one-way call Sagax built (inline TwiML through `twilio_api_write`) and
  the line's message mode are gone. `place_phone_call` takes `objective`,
  `instructions`, `max_minutes`, `voicemail` and `language` (an older
  `purpose` is the objective; `from`, `account` and `message` are not used),
  always goes through `voice_call` in mode `conversation`, and the card
  shows the goal, never a text to read. When the live voice cannot take the
  call, Perspicax refuses `no_realtime_voice` before dialing with the reason
  in words (`sidecar_state` off, not_live or out_of_credits, and what fixes
  it), which the bot is given as it is said. Tests:
  `business/server/outbound/outbound-calls.test.ts`.
- Before dialing, the call card explains an organization exclusion or a
  recipient's request to stop. A line preview that rules out voicemail
  replaces the message preview with a warning. Failed placements and failed
  results offer the same conversation ID as the sidebar (`threadId`).
  Fixtures cover these states in `business/server/outbound/outbound-calls.test.ts`
  and `src/components/OutboundCard.conversation.dom.test.ts`.
- Every call goes through `place_phone_call` (decision of 2026-10-28): a
  bot's own Perspicax `voice_call`, by its name, a server-prefixed name,
  `call_tool` or `use_tool`, is turned into the `place_phone_call` with its
  arguments on the Perspicax relay (`server/perspicax/perspicax-mcp.ts`,
  `voiceToolCall` in `server/telephony-guard.ts`, `placeArgsFromVoiceCall`
  in `shared/outbound-call.ts`): the same card, AI disclosure, pilot and
  do-not-call list. In a turn that something from outside woke, a call that
  would leave with no card of its own asks first, once whichever tool asked
  (`docs/code/reach.md`). A dry run and the harness's own call go as they are.
  `voice_sms` is a text like a Twilio Messages create
  (`shared/outbound.ts`): the same card and allowed recipients. Tests:
  `business/server/outbound/outbound-voice-call-parity.test.ts`.

## A phone call speaks with its bot's own voice: the audio bridge (2026-12-13)

- A bot's voice settings decide how a call on its person's phone line is
  heard and spoken, as they decide an in-app call. The service that owns
  the line carries the audio of a call of that person with their bot here,
  and this server listens, runs the bot's own turn and speaks:
  `server/voice/phone-call-voice.ts`. Two voices are spoken for
  (`engineFor`): a provider this server reaches itself (the person's
  computer through the desktop bridge, a declared speech server at its
  address), and the realtime vendor that speaks on the line today (the
  bot's explicit choice, or Auto while that vendor serves the person, as
  the app's call on Auto), on the line's own order of that person's
  credentials (`resolveVoiceKeys` with `phoneLine`) and with the bot's
  voice of that vendor. In both the bot's own turn writes every reply. A
  bot on another vendor is refused without a word (`not_selected`) and the
  line speaks as before.
- The socket is `GET /api/org/link/call-voice` (`CALL_VOICE_PATH`, one copy
  in `server/voice/voice-keys.ts`; `isVoiceSocketPath` lets it through the
  upgrade gate). Its credential is a short ticket (`offer`, two minutes,
  signed with a secret of this process) that the phone line's voice keys
  answer carries as `bridge` for every person who can act here (none for a
  person who is turned off). The offer does not read what answered a moment
  before: a chain that came late or a computer asleep would hide the
  bridge, and the socket decides anyway. The ticket names one person; the
  socket acts as that person, on a bot the app's own `target` check lets
  them use.
- The socket takes a proven caller only: its `start` says how the line
  recognized the person (`identifiedBy`, `docs/code/reach.md`); without a
  proof it answers `caller_unproven` and the line goes on with its own voice,
  whose requests are confined.
- The socket is answered in time: a `ready` or a refusal within
  `ANSWER_MS` of its `start`, under the wait of the service that owns the
  line. A voice slow to show (sources that do not list, a greeting that
  does not start) is refused `voice_unreachable` and noted, never left to
  the line's own wait.
- The line keeps its own checks. When its `start` says `checks`, `ready`
  says it too, and every request of the person is shown to the line
  (`{"type":"request","id","text"}`) before the bot gets it
  (`RealtimeBridgeDeps.check`, asked in `runTurn` before `work`; a card's
  spoken answer is not a new request). While the line has not answered, no
  audio of the line is heard, one request at a time. The line answers
  `{"type":"request","id","run","say"}`: `run` false keeps the request
  from the bot, `say` is said word for word in either case; a line that
  never answers (`CHECK_MS`) or that went away keeps the request. The line
  may also have words said at any time (`{"type":"say","text"}`). What the
  line checks is its own business (a code typed on its keypad before each
  action, a call it passes to another bot): this server holds none of it.
  The phone socket refuses a start without explicit checks. In-app calls
  keep their existing path. Phone transcripts mask long digit sequences
  before a request enters the conversation. Both speech and transcription
  use the selected credential's transport, budget and usage attribution.
- A line that says `v` 2 in its `start` checks before an operation, not
  before every sentence, and `ready` says `v` 2 back. The person's words
  are still shown to it, said to be words
  (`{"type":"request","id","text","about":"words"}`: it reads a call to pass
  from them). Each operation of the work a request of the call started is
  shown to it before it runs
  (`{"type":"request","id","about":"action","kind","name","summary","request","sensitive"}`,
  never the person's words), and its answer says when the person is
  confirmed for that whole request (`covers`). `{"type":"request_done","request"}`
  tells the line a request's turn is over.
- The check belongs to the call and to the request, never to the
  conversation (`server/voice/call-line-check.ts`, `turnCall`): the origin
  of a request names the call it was said on and the line that asked
  (`WorkOrigin.call`, `server/peers/peer-provenance.ts`), and work handed on
  keeps it. A routine or a typed turn of the same conversation asks nothing.
  Three places ask the line first: the answer this server gives by itself
  to a permission request (`server/runtime-events/request-opened-present.ts`;
  kept by the line, the request is refused and a decision row `call-line`
  is written), the person's spoken yes to a card
  (`RealtimeBridgeDeps.checkCard`), and a route of this server's own tools
  (`server/request-pipeline/run-internal.ts`: handing work to another bot,
  a routine, a memory, a setting; the tools' proxy names the tool and one
  id per call, `shared/agent-tool-headers.ts`). Once the line is gone, only
  the operations of a request it had confirmed still run.
- A turn that works for such a call runs its engine at Ask
  (`server/index-leaves/rulesHoldTurn.ts`), so the engine asks before each
  operation it runs itself. Such a turn is marked for its engine
  (`SendTurnInput.callLine`, set in `server/turns/start-turn-dispatch.ts`):
  the Claude driver then pre-allows no mount that runs operations at every
  level (the isolated computer, the phone, Messages, the dweb daemon) nor
  the instance's standing allow rules, and asks for each built-in that runs
  a command or reads a file (`CLAUDE_HOST_TOOLS` as ask rules: a read in its
  own folder and a read-only shell line, unasked at Ask, ask too); the chat
  family asks for Messages too, so each of those reaches the line first.
  Such an engine counts as showing every operation for a bot at Full access
  or at its own Ask (`operationsShown` in `server/voice/phone-line-voice.ts`):
  a read it runs unasked at Ask (its read tools in its launch folder, a shell
  line that only reads there: `launchFolderRead` in `server/own-file-reads.ts`,
  marked on the ask by the Claude driver) is answered with no card, as the
  engine would at Ask, once the line let it run (`launch-folder-read`). At
  any other level, and for words that would be steered into a turn already
  running there that is not the call's (a routine, a typed message), which
  runs at its own level, the line checks each request whole, as before. `engineOperationsShown`
  (`server/runtime/capabilities.ts`) says which engines show every
  operation; a request that goes to any other engine is shown whole
  (`about: request`) and checked by the line before the bot gets it, as
  before. A line that does not say `v` 2 is shown the words alone and checks
  each one, as before.
- `kind` is `read` when the app's own rules read the call as nothing but a
  read (`callFacts`), `act` otherwise. `sensitive` is said for a read only
  where this server classes what is read: the public web (false), a file by
  the sensitive path rule (`server/safety/sensitive-path.ts`). A read
  nothing here classes says nothing, and the line checks it as an action.
  What needs the line's check is the line's own rule. Tests:
  `server/voice/call-line-check.test.ts`,
  `server/runtime-events/request-opened-call-line.test.ts`,
  `server/request-pipeline/run-internal.call-line.test.ts`,
  `server/index-leaves/rulesHoldTurn.call-line.test.ts`,
  `server/voice/realtime-call.test.ts`, `server/voice/phone-call-voice.test.ts`.
- The summary of such a call is written by the model the call ran on. The
  line asks on the same path and ticket with a first frame
  `{"type":"summary","bot","calls","instruction","text"}` (`calls`: the ids
  of the call's parts, from each `ready.callId`) and gets
  `{"type":"summary","text"}` or `{"type":"refused","code"}`
  (`server/voice/phone-call-summary.ts`). It is written only from what the
  call kept when it started (its caller, its conversation, its engine and
  model), signed in as a turn of the caller is, on an account the voice
  rule allows (`voiceRuleServes`), usage booked as `call-summary`. A model
  the server serves with no account recorded is the organization's means
  when it is the organization's model server or the server's own local host
  (`isPiOrgServedModel` in `server/models/pi-local-model.ts`), used only as
  the administrator allows them; the caller's own computer or own model
  server is the caller's own. No call
  kept, an engine with no one-off text call, an account the rule does not
  allow, a model that gives nothing or does not answer within `SUMMARY_MS`
  is a refusal (`no_summary`); no other model is asked.
- The audio: mu-law at 8 kHz both ways on the socket
  (`server/voice/phone-audio.ts`: mu-law, a resampler that keeps its state
  across frames, a WAV wrapper). The bridge resamples to the 24 kHz PCM the
  call bridge of the app works in and back.
- The call itself is the app's: `RealtimeCallBridge` (the bridge of an
  in-app realtime call) with `realtime.session` as its `work`, so the turn,
  the cards asked by voice and the end of the call are the same code. Its
  upstream is `createLocalRealtimeSocket`
  (`server/voice/local-realtime-socket.ts`) for a computer or a declared
  server: the same socket protocol built over one recording to hear and one
  text to say, with its own turn detection (a silence ends the turn, speech
  over the voice stops it). For the realtime vendor the upstream is that
  vendor's own socket (`realtime.openUpstream`), one credential after the
  other; a voice name it does not know is asked back once on its default
  voice, and nothing of a try that gave way reaches the line. The greeting
  is the first audio: said by the provider before `ready` for a computer
  or a server, by `RealtimeCallBridge.say` for the realtime vendor.
- The providers come from `voiceProviderRoutes` with the bot's own choice
  (`effectiveVoiceChoice`): speech from the chosen source alone, hearing
  from the bot's hearing choice, else the route's order, else the voice's
  own source. At the spending cap a computer still speaks
  (`withinVoiceBudget`), and the realtime vendor is not taken here (the
  line speaks as before). Usage is booked as `computer-*`, `server-*` or
  `grok-realtime`.
- The person on the call: `phonePersonAuth`
  (`server/voice/phone-line-voice.ts`) acts as them with the app's act-as
  session, renewed while the call lasts, revoked when it ends.
- A voice that cannot be reached is refused before any audio
  (`voice_unreachable`: the greeting's first audio is the proof), or ends
  the socket later in the call. The line then answers as before, and it is
  noted once per state in the thread's Events lens (`tellOnce`), until that
  voice serves again: the note says what this server saw (the call was left
  to the line's own voice after that provider did not answer), with the
  app's own sentence when nothing of that provider answers for the person
  at all. The realtime vendor giving way is not noted: the line's own voice
  is that same vendor, on its own order.
- Not on the bridge: a public reception call (no bot), a conversation call
  the bot places with a third party (the other party is not the person), a
  call from another number listed on the line (the socket acts as the
  line's owner alone) and a call that is not verified. They stay on the
  line's own realtime voice, where that voice's model writes the replies.
- Tests, without a phone: `server/voice/phone-call-voice.test.ts` (generated
  mu-law frames in, two speech servers on loopback ports and the realtime
  vendor's socket, one bot per provider),
  `server/voice/local-realtime-socket.test.ts`,
  `server/voice/phone-audio.test.ts`, `server/voice/phone-line-voice.test.ts`.

## Meetings: the bot takes notes (2026-10-16)

`join_meeting` (`server/meetings/`, card `meetingRequest`, UI
`src/components/MeetingCard.tsx`, spec
`docs/superpowers/specs/2026-10-16-meetings-and-maintenance.md`). Rules,
covered by `server/meetings/*.test.ts` and `server/routes/meetings.test.ts`:

- Experimental, **off by default**: Settings > Developer > Experimental > Meeting
  notetaker (Google Meet), config `features.meetingNotetaker`
  (`meetingNotetakerEnabled`, server/config.ts). The server enforces it:
  while off, `join_meeting` is not in the agents catalog (`SAGAX_MEETINGS`,
  `agents-catalog-meetings.test.ts`), and the internal route, `/api/meetings/*`
  and the card's answer refuse with 403 `meetings_disabled`. Turning it (or
  the built-in browser) off makes every running meeting leave.

- Every join starts from the consent card in the chat (not the composer's
  approval stepper). Full access never joins on its own (isolation hold).
  Always allow for that provider (#3367) does, once the person saved it on
  a prior card. A Live call may answer the open card (`liveCardKind` is
  `approval`). Direct conversations only. The consent announcement in the
  meeting chat still runs.
- Nothing is recorded before the consent announcement ("<bot> (transcription)",
  for whom, xAI outside Québec, audio not kept, type "stop") is visible in
  the meeting chat and the chat can be read; otherwise the bot leaves without
  recording (fail closed). It is posted again when someone joins and at least
  every 10 minutes.
- Every poll reads the new chat lines: an objection (the bot's name, a bare
  no, stop, arrête, quitte, leave, recording, consent...; when in doubt,
  leave) makes it leave at once, dropping the audio not yet transcribed.
  Lines written while it announces itself count too. Own lines are left
  out by exact match (what it posted, its own author label), never by
  substring. After an objection nothing is kept: no summary turn, the
  in-memory transcript is dropped and the card shows no lines. After a
  normal end the card's live lines go once the summary turn is asked for.
  Three unreadable polls in a row end the meeting.
- The Perspicax console and `sagax_approve` never answer the card
  (`server/approvals/approval-type.ts` types it `other`).
- One meeting per bot, reserved before any await; at most
  `MEETING_MAX_CONCURRENT` (2) meeting browsers on a server.
- The meeting runs in a private guest browser session per meeting, never in
  the bot's own browser profile. No audio and no transcript file is written:
  the text lives in memory, then in the bot's summary turn. Only
  `DATA_DIR/meetings/live.json` (ids of running meetings, 0600) is kept.
- The transcript reaches the bot's summary turn behind `wrapUntrusted`. Nothing
  tells whose voice each line is, so that turn asks before each action
  (D-20261226-008, `docs/code/reach.md`).
- Speech to text follows the person's Settings > Voice `stt` choice (and the
  bot's own), with the same key order and fallback as dictation
  (`resolveMeetingTranscriber` in `server/voice/voice-mode.ts`, #5416): xAI,
  OpenAI and a connected Grok account. A refusal names the provider that was
  missing. Tests: `server/voice/meeting-notetaker-stt.test.ts`.

## Voice mode (xAI)

The call button on a bot opens the voice call pill
(`src/components/voice-mode/`), a compact pill centered at the top of the
chat column under the name chip (`VoiceCallDock`, first in ChatView's banner
stack: collapsed it keeps its own 48px row, never covering a message;
Settings or Transcript expand it into a card over the thread that closes on
Escape or a click outside; hold lives in the settings card; states pinned
by `VoiceModeBar.layout.test.ts`; on the desktop this pill is the whole call
UI, no folded row and no full-column stage, restored from 0.4.8 on
2026-10-08 at the maintainer's request; the iPhone keeps its own call screen and the
call card in the conversation, under `ios/`), when `GET /api/bots/<id>/voice/status` says
xAI voice mode serves the person; otherwise a solo Mac keeps the older call
(macOS dictation helper). Keep these rules, each covered by
`server/voice/voice-mode.test.ts`, `src/lib/voice-mode/voice-mode.test.ts`,
`src/components/voice-mode/VoiceModeSettingsPanel.test.ts` or
`electron/app-permissions.node-test.mjs`; real Electron in server mode with a
fake xAI: `scripts/verify/dev/verify-voice-mode.ts`. Details: `docs/voice-mode-xai.md`.

- Desktop and web message read aloud uses the window's existing `Speaker` and the
  bot's speech settings. Opt-in `readAloud` preparation confirms that the server
  can keep the clips bound to the same account. The first clip establishes the
  binding. Each seek and prefetch keeps it. Status, preparation and synthesis
  use the shared speech provider order for replies and short summaries.
  Personal accounts precede keys. Organization credentials require admin
  authorization. A paid fallback can be offered for a new reading, but the
  current reading stops if its credential fails or changes. ElevenLabs and
  xAI supply character starts and Fish Audio supplies segment timestamps.
  Other clips use word lengths and measured duration. Browser voices use
  word boundary events when available.
  The `message-actions` gallery's `scene=read-aloud` uses a silent fixture.
- The composer reads a draft aloud with the same `Speaker`, readiness rule and
  player as a message (`Composer.tsx-parts/DraftReadAloud.tsx`). A room uses its
  first bot's voice. Leaving the draft stops the reading.
- The xAI key never reaches a client: the server proxies speech to text
  (`/voice/transcribe`) and text to speech (`/voice/speak`, `/voice/voices`);
  no route answers a key or a part of one.
- Hang up: the person ends with `POST /api/bots/<id>/voice/call`
  `{state:"end"}` for that call id. The bot ends with `end_call`, offered
  only on a live call (`SAGAX_VOICE_CALL`). The session stays until that
  turn finishes, so the goodbye is spoken, then the idle warm process is
  released and that person's devices get `voice.call.ended`. A goodbye
  that fails or is interrupted drops the request (`settleEnding`) and
  keeps the call: the next turn is still on it. The next written turn
  after a finished hang-up gets `voiceCallEndedNote`. An old turn cannot
  end a newer call. Tests: `server/voice/voice-call-session.test.ts`,
  `src/lib/voice-mode/call-end.test.ts`,
  `server/voice/voice-call-reliability.e2e.test.ts`.
- Who pays (`resolveVoiceKey`): on an organization server the speaker's own
  `xai` key in Perspicax, else the organization's (Settings > Connections),
  else an access card in that person's bar only (the audience rule of every
  access card, `accessCardAudience`: the speaker; the organization's key hint
  only for an admin; never stored in a thread or sent as a live frame); a
  disabled person is refused. Solo: the server's key. Each request is booked
  with its `access`.
- One order for every voice (2026-11-19): `resolveVoiceKeys` is the only
  place the order of a person's xAI credentials is written. The app's routes
  call it, and so does a phone line of Perspicax Voice, through
  `POST /api/org/link/grok-sign-in` with `voice_keys`
  (`server/org/org-link-routes.ts`): never write that order a second time.
  #5180 runs that list through `shared/credential-resolver.ts` when a policy
  is set: a connected Grok account and an API key can each serve, Act as
  needs the person's consent for a personal credential, and a fallback onto
  a paid key asks first. A phone line (`resolveVoiceKeys` with `phoneLine`)
  keeps that person's accounts for call fallback. A paid key enters the
  line's order only when the person permitted the paid fallback
  (`paidKeyConfirmed`), the same setting as the in-app voice. Other
  providers are asked through that same chain (`phoneVoiceChains`): they
  ride in `providers`, never inside the xAI `voice_keys`. Who is served
  is the app route's own rule (`voiceProviderRoutes`), a computer and a
  declared server are named without a key, and a declared speech server
  that does not answer within `PHONE_SOURCE_WAIT_MS` is left out alone.
  The wiring is `server/voice/phone-line-voice.ts`. An empty
  `tts.voice` uses xAI's built-in voice (`ara`). A key that is out of
  credits is `out_of_credits`, not a network error.
- The organization's Grok account (#5200, `server/voice/org-grok-account.ts`):
  the fourth form of that one order, source `org-account`, after everything
  of the person's and before `org-key`, under the same grant
  (`serverKeyAllowed`), presented like the person's account
  (`voiceKeyAuth`). It is the Grok sign-in of the one person the
  organization named in Perspicax (`voice_org_account` of the directory),
  read through that person's own `grokLiveAccess`, so it renews like any
  sign-in and no token is stored anywhere else. It serves whatever its
  kind, a team's account or a personal one; the kind is told by the test
  (`account_kind`), never a refusal. The organization pays
  (`via: "org-key"`) and it shows no last four. For what names no person,
  the link route answers it with `{"org_account": true}`, and its state
  alone with `{"org_account": "test"}` (`docs/org-admin-api.md`).
- A connected Grok account (`grok-account`, `org-account`) speaks on
  `api.x.ai` with its session token and the Grok CLI token header
  (`withVoiceAuth` in `server/tts/grok.ts`), the root the official Grok
  client sends its own voice to (its `voice.api_base` inherits
  `[endpoints].xai_api_base_url`). The chat proxy
  (`cli-chat-proxy.grok.com`) serves no voice route: its 404 was read as an
  unknown voice (#5424, #5179). Tests point `SAGAX_GROK_ACCOUNT_VOICE_API`
  and `SAGAX_GROK_ACCOUNT_REALTIME_URL` at a loopback fake.
- A 404 is an unknown voice only when the request named one, or xAI's body
  says so; a voice list, a transcription and a realtime handshake (the voice
  goes in `session.update`) name none, so their 404 is `key` (the
  credential is not served there, the next one may be). A saved voice a
  credential does not know is asked back on its own default voice, for
  speech (`speakOnKnownVoice`, the speech socket) as for a call, and the next
  sentences go there at once (`VoiceKeyRefusals.voiceUnknown`).
- A chain where no credential served names its first real cause: `tried`
  is put back in the person's order (`inPersonOrder`; the refusal memory may
  have tried their account last). With two or more identities,
  `chainCallReason` leads with the closest credential's own cause (and a
  provider-aware action: an OpenAI or ElevenLabs key never points at xAI or
  the Grok page), then says the others in one line, org keys named as the
  organization's; the body's `key` and `failure` are that first cause, so
  the bar and the phone name it, never only the last refusal (#5424).
- A refused realtime handshake keeps xAI's reason (`openRealtimeSocket` in
  `server/tts/grok.ts`): 402 is `quota`, 401, 403 and xAI's 400 are `key`,
  only a failure of xAI is `down`. A key refused for itself is remembered,
  gives way to the next key, and is said to the person once
  (`VoiceKeyRefusals.untold`, the `ready` frame's `skipped`, the pill's
  `voiceMode.keyFallback`). Test:
  `server/voice/realtime-key-fallback.e2e.test.ts`.
- Every route names a bot the person may use (and a thread they may post
  to); the spoken text goes through the normal send route, never a voice
  route, so attribution and private threads stay those of a typed message.
- The microphone is the window's own (`getUserMedia`), never the macOS
  helper in voice mode, so Windows and server mode work. Electron grants the
  organization server's bundled origin the microphone only
  (`microphoneOrigins`). The bundled page has no dictation bridge: call
  `window.ogb?.speechStop?.()`, never assume it.
- A saved server at a plain http address on a network the person runs is an
  insecure origin to Chromium, which hides `navigator.mediaDevices` from its
  page, so a Live call there never starts. The desktop vouches for those origins
  on the Chromium command line while `main.mjs` still runs, before Electron is
  ready (`electron/plain-http-servers.mjs`), which is why a server saved later
  counts from the next launch. Loopback needs no vouch, and a plain http address
  on the open internet never gets one.
- Voice, Speed and Language live in `omb.voiceMode.v1` and travel with the
  person (`shared/user-preferences.ts`). The call's settings and the "Only my
  voice" voiceprint stay on the computer (`omb.voiceCall.v1`,
  `omb.voiceCall.voiceprint.v1`); never add them to the keys that travel.
- A call is a live, full-duplex call (`LiveCall.tsx`, `src/lib/voice-mode/call.ts`,
  states in `call-machine.ts`): Silero VAD and CAM++ speaker verification run
  on the computer (onnxruntime-web, models in `src/lib/voice-mode/models/`,
  served from the app's bundle, never a CDN); a turn streams over
  `GET /voice/listen` (WebSocket, same origin only, bridged to xAI streaming
  speech to text) and the answer is spoken clause by clause over one
  `GET /voice/speech` socket for the call (`speech-stream.ts`,
  `server/voice/voice-speech-session.ts`, xAI's `wss://api.x.ai/v1/tts` with
  `optimize_streaming_latency=2`, no 36 character wait for the first clause,
  `text.clear` on a cancel). When the socket fails, the call speaks sentence
  by sentence through `POST /voice/stream` (raw PCM). A readiness timeout
  of 1.5 s, two errors in a call, a close or the server's `fallback` (after 3 reconnects with a 250, 750, 2000 ms
  backoff) switch the call to POST for good, logged once; a clause failed
  before any audio is spoken over POST, one cut mid-way is never said twice.
  Barge-in ducks then cancels the bot's voice and interrupts its running
  turn: about -6 dB on the first voiced frame, silent once the sound is
  taken for speech (128 ms, `DUCK_LEVEL` in `player.ts`), cut once the
  person's words confirm it or after 400 ms of speech; a cough or a
  "mm-hmm" gives the answer back. The server advertises `duplex: true`
  unless `SAGAX_VOICE_FULL_DUPLEX=0`. A compatible call sends
  `voiceCall.duplex`. A confirmed interruption can cancel the active turn,
  discard the steer queue, and start only the latest utterance (issue #292).
  A new topic during background tool work can still steer. Without the
  capability, clients omit the duplex marker and desktop and web
  also suppress speculative sends. Clients that omit the marker keep the
  steer path, even on a server that supports duplex. Stored off values are
  ignored. The call skips canned tool filler and tool-chip narration.
  While the bot works in silence the call says a short progress line built from the turn's real
  tool events (`src/lib/voice-mode/progress.ts`, the iPhone's
  `CallProgress`): only the tool's category ("Je vérifie.", "I'm making the
  change.") or the count of finished steps, never its name, arguments or an
  identifier, in the call's language (`tIn`, `voiceMode.progress.*`; a
  language without those words gets none); the first once a tool has run
  1.5 s with nothing said, later ones after 7 s of silence and
  9 s apart, five a turn; never over the bot's voice, the person's words,
  an open approval or question; a barge-in stops them until the next turn.
  The Mac's older dictation call (`CallView`) and room call
  (`GroupCallView`) use the same planner, never the chip's `spoken` text;
  a room line is in a member's voice only when all the turn's tools are
  that member's (`turnToolAuthor`). The iPhone picks the words of the
  call's language (`CallProgress.language`), not the app's.
  Covered by `progress.test.ts`, `VoiceModeBar.test.ts` and the iPhone's
  `CallConversationTests`. Tests:
  `call-logic.test.ts`, `call-settings.test.ts`,
  `call.test.ts`, `duplex-policy.test.ts`, `speech-fence.test.ts`,
  `speech-stream.test.ts`,
  `models.test.ts`, `server/voice/voice-speech-session.test.ts`,
  `server/voice-call.e2e.test.ts`, `server/voice/voice-call-duplex.test.ts`,
  `scripts/voice-duplex-harness.test.ts`.
- Intonation can end a turn sooner. It is skipped in Patient, push to talk,
  and calls that upload each phrase. `prosody.ts` reads the pitch and energy of the last 400 ms
  before a silence on the computer; a falling, fading or clearly rising
  contour ends the turn on the short confident window (352 ms in Normal)
  without punctuation, a flat contour on a filler keeps the long delay, a
  French linking word on a finished contour waits half of `incompleteMs`.
  Keep the nets: every frame of the short window under Silero 0.15 (never
  mid-word), and a person who speaks again within 600 ms of a turn ended on
  its contour continues it (`EARLY_CUT_CONTINUATION_MS`), even over the bot's
  first words. Tests: `prosody.test.ts`, `call.test.ts` ("faster end of
  turn").
- Call turns carry `voiceCall` (Message.voiceCall), on every call view: the
  live call and the older macOS call mark them the same way
  (`useVoiceCallMark`, `src/lib/voice-mode/call-mark.ts`, test
  `call-mark.test.ts`); the server adds the
  hidden "Phone call" volatile section (`server/voice/voice-call-prompt.ts`), never
  stored as the person's text. The room call (`GroupCallView`) does not mark
  its turns, on purpose (2026-10-17): one spoken turn there can reach
  several bots (`@everyone`, "everyone, ...", the room's default responder),
  each answering in turn, while a call mark is one bot's: its call session
  (`POST /voice/call` per bot and thread), the `end_call` tool that would
  let one member hang up the whole room, the warm engine and the unanswered
  call recovery that restarts that one bot. Marking room turns needs a room
  call session on the server first (one per room thread, ended only by the
  person), not the bot hook. The call speaks only `spokenPart` of an answer,
  cleaned by `src/lib/voice-mode/spoken.ts`. Tests:
  `server/voice/voice-call-prompt.test.ts`, `server/voice/voice-call-prompt.e2e.test.ts`.
- xAI is only ears and a voice: never its realtime agent, responses, chat or
  function calling. Every turn goes to the bot through the normal send route,
  and only the bot's text is synthesized. The e2e test and
  `scripts/verify/dev/verify-voice-mode.ts` fail on any other xAI path.
- On an organization server (the status says `organization: true`, or the
  viewer is managed by Perspicax) the call button is
  `VoiceModeCallButton`: the server decides (`/voice/status`, asked again at
  every click while unavailable), and the legacy call gate ("Choose This
  computer", macOS dictation) never shows. Unavailable shows the speaker's
  access card (admin: the organization's key hint and "Open Settings >
  Connections"), or the server's error with a retry; a room says voice mode
  talks with one bot at a time. Tests: `VoiceModeCallButton.test.ts`,
  `scripts/verify/dev/verify-voice-mode.ts` (no key, then the admin's key).

- Latency (`docs/voice-mode-xai.md`, "Latency"): every call turn is timed
  under its `utteranceId` on the page (`latency.ts`) and on the server
  (`server/voice/voice-latency.ts`, `[voice-latency]` lines). A thread on a call
  passes `keepWarm` to the engine: the Claude driver keeps one process for
  the call, and Grok (ACP) keeps one process and one native session, the
  per-turn comms token in a file (`SAGAX_COMMS_TOKEN_FILE`,
  `server/drivers/spawn-contract.ts` `warmCommsEnv`), never in the spawn
  contract nor in the ACP `sessionKey`: a Grok call turn is a bare
  `session/prompt`, no `session/load`, no MCP reconnect, and reports
  `reused`. Claude and Grok (`AcpSupport.warmSession`) start that process
  when the call is accepted (`POST /voice/call`; Grok pays initialize,
  authenticate and `session/load` or `session/new`, no prompt); the first
  spoken turn reuses it. If that process exits or fails to spawn during
  the warm, reject its pending ACP requests immediately, without turn
  events; the next spoken turn starts a fresh process (#1717).
  A hangup closes the idle process
  (`releaseWarmSession`). Codex and the API drivers are not warmed (no
  hidden prompt is sent). A call turn and its warm run at the engine's low
  effort when nobody chose an effort for the bot (`server/turns/turn-effort.ts`,
  kind `call`: "low", never "none"; an effort the person chose stays); the
  model is unchanged (the call's model tier belongs to Auto, PR #153). The
  call's start and each heartbeat mark the person's server environment
  used (`UserSandboxManager.markUsed`, sandboxd `POST .../used`, starts
  nothing) so its 10 minute idle stop never hits mid-call. Do not put a
  per-turn value in a pooled process's contract or session inputs: it
  relaunches or re-establishes the engine on every turn. Tests:
  `server/voice-call-latency.e2e.test.ts` (Claude and Grok),
  `server/drivers/acp/acp.test.ts` (call session, warm),
  `server/voice/voice-call-effort.test.ts`, `server/voice/voice-call-warmup.test.ts`,
  `server/sandbox/user-sandbox-manager.test.ts`, `call.test.ts` ("latency"), bench
  `scripts/voice-latency-bench.ts` (Claude and Grok).

A change to `server/voice/voice-mode.ts` needs the server image redeployed.

## The realtime probe runs as its own bot (2026-11-29, #5688)

`scripts/voice-probe` (`pnpm voice:probe`) opens the same socket the page opens
(`GET /api/bots/<id>/voice/realtime`, `scripts/voice-probe/url.ts` mirrors
`voiceModeRealtimeUrl`), feeds PCM16 at 24 kHz and reads `ready`, the binary
reply, `first-audio`, and with `--interrupt` the `clear` frame. It never calls
`speak` or `stream`, so it proves the realtime path and nothing else. `--dry-run`
runs it against `scripts/voice-probe/fake-ws.ts` (loopback fake of the protocol).

The exit code is the verdict, and the same verdict is written in the JSON
report (`--out`) as `outcome`, `proven` and `unprovenReason`: `0` the realtime
path was seen, `1` it was reached and did not hold (a `refused` frame, no reply
audio, an interrupt with no `clear`), `2` nothing was proven, printed as
`NON PROUVÉ : <raison>`. Nothing proven is never `0`: a remote base with no
credential, no probe bot, a missing keychain item, a socket that never opened
and a bad flag all exit 2 (2026-11-29, #5688).

Without the owner at the keyboard it runs as a probe bot of its own on the
hosted organization server: that bot has its own session bearer (`sgx_sess_`,
legacy `omb_sess_`), stored once in the login keychain by
`security add-generic-password -a sagax-voice-probe -s sagax-voice-probe -w`
(asks the value twice, never echoes it). `security find-generic-password -s
<service> -a <account> -w` is the only reader (`keychainToken` in
`scripts/voice-probe/auth.ts`): the value never rides in the command line,
never prints, never enters the report, and the command runs with stdin ignored
and a 10 s timeout. `--keychain <service>[/<account>]`, `--keychain-account`,
`SAGAX_VOICE_PROBE_KEYCHAIN` and `SAGAX_VOICE_PROBE_KEYCHAIN_ACCOUNT` choose the
item (account default `sagax-voice-probe`); an explicit token wins over the
keychain, a cookie file wins over both. The run is
`pnpm voice:probe -- --base https://<host> --bot <probe bot id> --keychain
sagax-voice-probe` (`SAGAX_VOICE_PROBE_BOT` can hold the bot id).
`requiredScope` keeps `GET /voice/realtime` a `client` route, so a probe bot
needs no admin right. Before the socket, a real run reads
`GET /api/bots/<id>/voice/status` with the same credential (2026-12-18, #6421):
the route hides an unknown or invisible bot as 404 on both paths, so the plain
request names it in the report ("le bot de sonde ... est inconnu de cette
session") where the refused upgrade could only say "upgrade refused HTTP 404".
A bot of its own created by a bot's tools is a temporary agent: it expires
after its idle hours and is deleted, and a probe session then gets that 404
forever. Fix: recreate the probe bot (or pin one) and point the runner's
config at its new id. Tests: `scripts/voice-probe/probe.test.ts`.

## Voice notes, microphone choice, logs and feedback (2026-10-16)

- Whole 16 kHz mono PCM turns for `/voice/transcribe` travel as 64 kbit/s
  IMA ADPCM on the web and Apple clients. The server checks the decoded
  size before expanding to WAV for the selected provider. HTTP 415 from an
  older server prompts one retry with the original WAV. Later turns to that
  server use WAV directly for the rest of the session. Streaming audio,
  local playback and the attached recording keep their original formats.
- Voice notes (+ > Record a voice note, `src/components/useVoiceNoteRecorder.ts`,
  `src/lib/voice-note.ts`): a 16 kHz WAV from the window's own microphone,
  uploaded through `/api/files` like any audio file (`<attached-file>`, name
  `voice-note-<date>.wav`), its words through the dictation route
  (`/voice/transcribe`, cut in clips under `VOICE_MODE_MAX_AUDIO_BYTES`) as
  the message text, then the ordinary send. Five minutes at most. No new
  server route. The transcript shows a recorded note with `VoiceNoteBubble`
  (speed 1x, 1.5x, 2x; jump to a word only when word timings are given,
  which no speech to text of ours returns yet). iOS (`App/Composer/VoiceNoteRecorder.swift`,
  rules in `CompanionCore/VoiceNoteRecording.swift`): touch and hold the
  composer mic to record (release sends, slide left past 80 pt cancels; a
  tap stays dictation), or + > Record a voice note (Cancel and Send). The
  same 16 kHz WAV, name, upload and `/voice/transcribe` clips as the
  desktop; the first microphone prompt turns a hold into a toggle. A sent
  `voice-note-*.wav` plays in the person's bubble through the message file
  route. Tests: `VoiceNoteRecordingTests.swift`.
- Microphone (Settings > Models and voice > Audio, `src/lib/audio-input.ts`):
  one choice on this computer (`sagax.audioInput.v1`, never in the
  preferences that travel) for dictation, voice notes, Live calls and voice
  mode calls; a missing device falls back to the default, a refusal never
  retries. The macOS dictation helper keeps the system input.
- Download logs (General > Advanced > Diagnostics, desktop): one text file
  saved where the person picks (`desktop:export-logs`, local page only):
  the server log window on disk, server.log, this window's console
  (`src/lib/console-ring.ts`, redacted when kept with `shared/redact.ts`),
  the updater log and crash events, every line redacted again by
  `electron/log-bundle.mjs`. Nothing is sent. Send feedback is a mail draft
  to hello@pulsatrix.ca with the version and the system, nothing attached.
  Tests: `electron/log-bundle.test.mjs`, `src/lib/console-ring.test.ts`,
  `src/lib/feedback.test.ts`, `src/lib/audio-input.test.ts`,
  `src/lib/voice-note.test.ts`, `src/components/Composer.voiceNote.test.ts`.

## Sagax in the car: Siri, CallKit, CarPlay (2026-10-30)

Every build: a bot call is a CallKit call whose handle names the bot
(`CarCallHandle`, `sagax-bot:<id>`), Siri handles `INStartCallIntent` and
`INSendMessageIntent` in the app's process (`SagaxAppDelegate.application(_:handlerFor:)`,
`ios/App/CarAssist/SiriIntentHandlers.swift`, `INIntentsSupported`,
`com.apple.developer.siri`), a reply to an announced message goes back to
the conversation the banner donated (`CarDirectory.route`), and a call in a
car (`CarRoute`: CarPlay connected or car audio) asks approvals aloud and
short, a skill waits, nothing says to look at the screen (`DrivingSafety`).
The app, Siri and the car share one Session (`SessionHub.session`). The
CarPlay screen (`CarPlaySceneDelegate`: tabs Bots, Recent and To answer, then
the voice screen with mute and hang up) uses Apple's voice-based conversation
(`com.apple.developer.carplay-voice-based-conversation`, iOS 26.4) and driving
task (`com.apple.developer.carplay-driving-task`) entitlements, both in
`ios/project.yml` with the CarPlay scene (assigned to the App ID by Apple).
Never show
a message's content on the car's screen. Tests:
`ios/Tests/CompanionCoreTests/CarAssistTests.swift`. See `docs/ios-carplay.md`.

The main app's localized `ios/App/{Base,en,fr,pt-BR}.lproj/AppIntentVocabulary.plist`
files supply example phrases for both supported Siri intents. Keep each
locale aligned with `App/Localizable.xcstrings`; Base is the English fallback.

## Apple Watch push-to-talk (2026-11-20, #5129)

D-20261120-004. In a bot's chat on the watch (`ios/WatchApp/WatchChat.swift`),
a tap on the mic is the system's dictation; held past `VoiceNoteHold`'s
threshold it records, and letting go sends (`WatchTalkModel`):

- the recording is the phone's `VoiceNoteRecorder` (16 kHz mono WAV), shared
  with the watch target with `MicrophonePermission`;
- its words come from `/voice/transcribe` through
  `CompanionClient.transcribeRecording`, the same clip loop the phone's voice
  notes use (`Session.transcribeVoiceNote`);
- the words go as a call turn (`voiceCall`, call id `watch-...`, never
  `ptt-`, which the server answers as a phone PTT push), so the bot answers
  in its spoken register;
- the answer is complete by `Walkie.settledReply` and `WatchTalk.turnRuns`;
  it lands in the chat and is read by `MessageSpeaker` in the bot's voice,
  fed by `ReadAloudVoices` (`Session` on the phone, `WatchVoices` on the
  watch, which reads the person's `omb.voiceMode.v1` preference from the
  server).

Holding to talk shows as soon as one speech to text engine hears the person
for that bot, xAI or OpenAI (`WatchTalk.offersHold`: `available` of
`/voice/status`, the phone's voice notes' verdict), never xAI alone;
`/voice/transcribe` falls over to the next engine when one fails (empty
credits included). The watch has no speech recognizer of its own (no Speech
framework on watchOS). Tests: `ios/Tests/CompanionCoreTests/WatchTalkTests.swift`.
Debug captures: `-watch-demo chat -watch-demo-talk <step>`.

## Apple Watch cards (2026-12-08, #6826)

The watch draws what a bot or the phone fills, in a stack in front of the
kept bot's hub, in that bot's accent. An unknown template still shows its
title.

## Apple Watch: the inbox is a card stack, the wait shows typing (2026-12-08, #6915)

The watch inbox (`ios/WatchCards/WatchWaitingInbox.swift`) shows one pending
card at a time. `WatchWaitingStack`
(`ios/Sources/CompanionCore/WatchWaitingStack.swift`) orders the entries the
server list gave (`PinnedWaiting.entries`, unchanged); browsing never
answers, dismisses or reorders a card on the server. A horizontal swipe past
16 pt or the Later button moves to the next card, wrapping at the end; with
one card left, Later closes the inbox. VoiceOver's adjust actions move the
same way. The selected card survives a refresh, and one a notification named
(`WatchNotificationHandler.focusedCard`) is focused when it arrives
(`WatchWaitingStack.focusedEntry`). Each card is a `WatchWaitingPreview`
(glance at the title and text, tilted when more cards wait); Reply opens
`WatchWaitingDetail`, the full `WatchWaitingCard` with its existing answer
controls. The inbox reloads every 12 s while active; a slow answer to an
older reload is dropped (`reloadID`). Tests:
`ios/Tests/CompanionCoreTests/PinnedWaitingTests.swift`.

In a bot's chat, the phase moved to `WatchTalk.Phase` with
`showsTypingIndicator` (only `waiting`) and `showsListeningDisk`
(`listening`, `hearing`, `sending`): during the push-to-talk wait
`WatchTypingIndicator` (the typing dots) draws in the conversation, and while
the listening disk shows the transcript steps aside. The words transcribed so
far ride the phase model (`WatchTalkModel.transcribedWords`) and display
beside the disk. The quick reply under a bot's message is one chip
(`suggestion`, "Thanks!"), sent as a normal draft. Tests:
`ios/Tests/CompanionCoreTests/WatchTalkTests.swift`. Debug captures:
`-watch-demo inbox|inbox-reply`, `-watch-demo-talk waiting` (see
`ios/TESTING.md`).

## Apple Watch: an in-person meeting (2026-11-20, #5130)

D-20261120-005. From a bot's chat on the watch, Meeting opens
`WatchMeetingView`; Listen to the meeting starts the watch's microphone
(`WatchMeetingRecorder`: one `AVAudioEngine` input, 16 kHz mono, cut every
30 s into a WAV on disk, no gap between chunks). The app's `audio` background
mode keeps it recording with the wrist down once started in front; watchOS
shows its own microphone indicator, and the app's red pill
(`WatchMeetingPill`) leads the bot list and the meeting screen while it
listens.

`WatchMeeting` carries the chunks in order through `MeetingQueue`
(`ios/Sources/CompanionCore/MeetingListening.swift`, kept on disk): open a
listening session of purpose `meeting` (`POST /api/bots/:id/listening`), hear
each chunk with `/voice/transcribe` (`transcribeRecording`), send it as one
line (`seq` = the chunk's order, speaker `room`), delete its audio; an empty
batch every 60 s while nothing else goes; a failure waits 2 s to 2 min and
tries again; a relaunch picks the queue up. The stop goes once every chunk the
recorder cut is sent; after a relaunch, once what is on disk is sent
(`MeetingQueue.relaunched`: a chunk the app lost is not waited for). One path:
the watch's URLSession, which watchOS routes through the paired iPhone when it
is near. Meeting shows where holding to talk does (`WatchTalk.offersHold`: a
speech to text engine of the person, xAI or OpenAI).

Server: a session's `purpose` (`shared/listening.ts`) is kept on its record;
at the person's stop a meeting gets `inPersonMeetingPrompt`
(`server/listening/listening-turn.ts`): the online notetaker's
`MEETING_NOTES_STEPS` and `MEETING_NOTES_RULES`
(`server/meetings/meeting-summary.ts`, the notetaker's prompt is word for
word unchanged), then `MEETING_MEMORY_STEP` (memory_log for the summary,
memory_update for decisions and follow ups). A meeting the server ended for
silence (the watch offline over `LISTENING_IDLE_END_MS`) still gets its notes
at the person's late stop, once; a conversation does not.

Tests: `server/listening/listening-turn.test.ts`,
`server/listening/listening-sessions.test.ts`,
`server/routes/listening.e2e.test.ts`, `server/meetings/meeting-summary.test.ts`,
`ios/Tests/CompanionCoreTests/MeetingListeningTests.swift`. Debug captures:
`-watch-demo meeting|meeting-list|meeting-chat|meeting-start`.


## Listening says why nothing is transcribed (2026-11-25, #5377)

Listening in a bot's chat (`src/lib/listening/listening-session.ts`) hears
through `LiveTranscriber` (`src/lib/voice-mode/stt-stream.ts`), the same
speech to text as the call and the dictation: the `/voice/listen` socket
with `purpose=listening`, else each utterance whole to `POST
/voice/transcribe`. An utterance the voice service refuses comes back
`failed`; `ListeningChannel.end` (`listening-channel.ts`) used to drop it,
so the card kept "nobody has spoken yet" while the person spoke. It now
calls `onFailed` with the transcriber's `uploadError`, and the session puts
the reason on the card (`live.error`) through `voiceFailureKind` and
`voiceErrorNote("transcribe-failed", …)` (`voice-mode/failure.ts`): the
sentences the call and the dictation already say, no sentence of its own.
The reason stays until words are heard again; a heartbeat the server takes
does not clear it (the sending's own error is kept apart). With a reason
and no line yet, `ListeningCard` shows the reason alone. Tests:
`src/lib/listening/listening-session.refusal.test.ts` (a stand-in voice
service: no socket, a 503 `out_of_credits`, a 502), and
`src/components/ListeningCard.dom.test.ts`.


## Who transcribes a Listening session (2026-11-26, #5377)

The Sagax server transcribes, with the person's own speech to text choice.
The page cuts the microphone (and the computer's sound, a channel of its
own) into utterances and sends their audio to `GET /voice/listen` with
`purpose=listening`, else each one whole to `POST /voice/transcribe`
(`src/lib/voice-mode/stt-stream.ts`); the page then posts the lines
(`POST /api/listening/:id/lines`). Both routes are the call's and the
dictation's (`server/voice/voice-mode.ts`): `requestedChoice` reads `stt`
(Settings > Voice, or the bot's own), `voiceKeysFor` orders the keys (the
chosen provider first, then the catalog transcription vendors the
person has a key for), and a key refused for credits or for itself gives way
to the next, another provider included. The phone line's voice service of
Perspicax is not on this path.

A provider that took the listening socket and then stopped serving it (the
session closes the page with 1011 after its reopens failed) is now
remembered like one whose socket never opened (`giveWay` in
`createListenAction`): the page's next socket starts with the next key or
provider, with the same line in the Events lens. Before, the next socket
went back to the provider that had just given up. A bare close with no
error frame still gives way as "not reachable" (#5416). An in-stream
error frame that names credits (or a refused key, or a rate limit) is
sorted by `sttErrorMessage` in `server/tts/grok.ts`, so a dry account is
held 5 minutes and yields to another key of the same provider (#5416).

What the card says when no key can transcribe: the key refused last is named
by its own provider (`voiceKeyLabel` and `voiceErrorNote` in
`src/lib/voice-mode/failure.ts`; an OpenAI or ElevenLabs key was called an
xAI key, on the call and the dictation too), and Listening adds
`listening.otherProvider` when a catalog transcription vendor was not
tried: a key of that provider, added in Settings > Providers, transcribes
without anything else to change.

Tests: `server/voice/listening-stt-provider.e2e.test.ts` (loopback xAI and
OpenAI: credits refused at the socket, at the upload, after the socket
opened, on every key), `src/lib/listening/listening-session.refusal.test.ts`,
`src/lib/voice-mode/failure.test.ts`. `server/testing/fake-xai-voice.ts`
has the `stt` switches (`refuse`, `failOnAudio`).

## A call's components read the store by slice (2026-12-12)

`LiveCallBar`, `LiveCallHost` and the pills of `LiveCallPill.tsx` read
`useStoreSelector` slices (the call's state, the connection, the one bot a
pill names), so a change elsewhere in the store renders none of them while
a call runs. `src/components/LiveCall.store.test.ts` renders them under a
tree that has only the store's source, where a whole-store read throws.

### Recovering a dropped call

Desktop, web and Android retry on the original bot and thread. The session
route resolves that target again before accepting an optional `resumeVoice`.
Normal starts still use the configured voice. The thread supplies the bot's
history. The client keeps mute, the clock and the last captions in memory,
including unfinished words. It never submits those words as another request.

The realtime engine replaces its socket on retry. Its existing transcript
stays mounted. A transport generation separates transcript IDs and late
status checks. Hanging up, signing out or losing access ends recovery.
