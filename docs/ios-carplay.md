# Sagax in the car (Siri, CallKit, CarPlay)

From the first Sagax release after 0.8.187, the iOS app is under the
[PolyForm Noncommercial License 1.0.0](../ios/LICENSE) with the
[Pulsatrix Additional Permission 1.0](../ios/ADDITIONAL-PERMISSION.md).
The widgets and share extension stay under Apache 2.0. See the
[repository license map](../LICENSING.md) for details.

What the phone app does in a car, within Apple's CarPlay rules (CarPlay
Developer Guide, October 2026), and what still waits for Apple.

## Without any CarPlay entitlement (every build)

| Feature | How | Where |
| --- | --- | --- |
| A call with a bot is a phone call | CallKit (`CallKitBridge`): the car shows it with mute and end, its audio goes to the car, the steering wheel button ends it | `ios/App/Call/CallKitBridge.swift` |
| The call names the bot | The CallKit handle is `sagax-bot:<id>` (`CarCallHandle`), the caller name is the bot's name: calling again from the call screen, the car or Siri reaches the same bot | `ios/Sources/CompanionCore/CarAssist.swift` |
| "Call Scout with Sagax" | `INStartCallIntent`, handled in the app's process (`application(_:handlerFor:)`), places the CallKit call even with the phone locked | `ios/App/CarAssist/SiriIntentHandlers.swift` |
| "Send a message to Scout with Sagax", a reply to an announced message | `INSendMessageIntent`: the reply goes back to the conversation the banner donated (`CommunicationNotification`), a new message to the bot Siri heard (`CarDirectory.route`) | same |
| Messages announced by Siri | Communication notifications already donate `INSendMessageIntent` with the bot as sender, which is what Announce Notifications reads | `ios/NotificationService/CommunicationNotification.swift` |
| Driving-safe call | When CarPlay is connected or the audio goes to a car (`CarRoute`), an approval is asked aloud and shorter, a learned skill waits until the person has stopped (a no is still heard), and nothing says to look at the screen (`DrivingSafety`) | `ios/App/Call/CallController.swift` |

Siri needs its permission: the app asks once, the first time the person
calls a bot (`SiriAccess.askOnce`). The Siri capability of the App ID is
turned on by automatic signing (`com.apple.developer.siri`); it is not a
request to Apple.

The main app includes `AppIntentVocabulary.plist` under
`ios/App/{Base,en,fr,pt-BR}.lproj/`. Each file supplies example phrases for
both `INSendMessageIntent` and `INStartCallIntent`. `en`, `fr` and `pt-BR`
are the app's supported catalog locales; Base supplies the development
language fallback. XcodeGen includes these localized resources through
the app's `App` source path, without adding them to an extension.
Apple requires examples for every supported intent and locale
([QA1950](https://developer.apple.com/library/archive/qa/qa1950/_index.html),
[Intent Phrases](https://developer.apple.com/documentation/sirikit/intent-phrases));
omitting them produces ITMS-90626 after a successful upload.
`node scripts/check-ios-app-intent-vocabulary.mjs` fails when a required
locale or intent example is missing from source (#1895). Clearing the
App Store Connect warnings still needs the next uploaded iOS binary.

Who a name is (`CarDirectory.resolve`): the same name first, then a name
that starts with what was said, then one that contains it; case, accents and
a leading article do not count. Two bots for one name make Siri ask which
one. Hidden bots and conversations with people are never reached.

## With the CarPlay entitlement (build flag)

Sagax fits Apple's **voice-based conversational** category
(`com.apple.developer.carplay-voice-based-conversation`, iOS 26.4): apps
that "enable conversations with voice assistants". One category per app.
The communication category (messaging and VoIP) is for conversations
between people and requires the three SiriKit messaging intents; it is not
the one for bots.

The CarPlay screen (`ios/App/CarAssist/CarPlaySceneDelegate.swift`):

1. the recent bots (a list: name and mascot, never a message), at most
   twelve;
2. choosing a bot calls it; CarPlay's voice screen shows the call
   (calling, listening, thinking, speaking, microphone off) with two action
   buttons, mute and hang up (iOS 26.4). A call started from Siri or the
   phone shows the same screen while it runs, as the category requires.

The voice screen is presented over the stack. It is not pushed: passing a
voice control template to `pushTemplate` raises `NSInvalidArgumentException`
("Unsupported object") and the app quits, completion block or not (#5989).
Presenting it leaves the stack at the list, or the list plus one ask.
Apple allows three templates for a voice-based conversation app and for a
driving task app on iOS 26.4, and two for a driving task app before that.
The audio session is the call's only (no recording outside the voice
screen). An approval is answered by voice or waits; a call that cannot
start shows its title, never "pick up the phone".

The car's stack (`CarScreen`, #5131). CarPlay raises an `NSGenericException`
(the app quits) for a template operation it refuses without a completion
block: a pop with only the root on screen ("No templates were available to
be popped."), a present over a presented template, a dismiss with nothing
presented. Past three templates, root included, it ends a voice-based
conversation or driving task app. So every operation passes a completion
that logs a refusal, and each step reads the car's own stack
(`CPInterfaceController.templates`, `presentedTemplate`), never what the app
remembers pushing: the car's Back control closes the voice screen without
asking the app. The call then goes on with the list on screen; opening the
bot on the call shows its voice screen again, and the end of the call pops
nothing.

One operation at a time (`CarScreen.Line`, #5989). The car applies an
operation after the app asked for it and says so in the completion block; a
stack read in between does not hold a template still on its way. Past the
depth limit CarPlay raises "Application exceeded the hierarchy depth limit"
whatever the completion block, so a step decided on such a read (an ask
tapped several times, a voice screen pushed on top of an ask) could end the
app. The voice screen is no longer a stack entry: it is presented, and a
modal already up is dismissed first, because a second present, or a push
while one is up, is the same quit. The scene waits for the completion or for
the requested change to appear in the car's stack. It checks every four
seconds if a completion is missing. A refused pop leaves the screen in place.
Before presenting the voice screen the scene checks the current call again.
Opening a bot whose call is active reopens its voice screen even if a
call-state update is already queued. An ask sits directly above the list,
after the voice screen has been dismissed, so the ask can be read. A call
that ends while its voice screen is on the way dismisses it when it lands.
The tab bar keeps only as many tabs as `CPTabBarTemplate.maximumTabCount`
allows. Past that count the initializer throws. Bots stays; To answer stays
ahead of Recent when one tab has to go.

When the WebSocket request cannot be constructed, the call controller skips
the call-start POST and the presence timer. Once the WebSocket task starts,
registration can precede an asynchronous handshake refusal or network failure.
On the phone the call screen retains the failure reason. With CarPlay
connected the call ends and the current scene receives the reason once. Its
bot can be called again immediately.

The entitlements and the CarPlay scene (`UIApplicationSceneManifest`) are in
`ios/project.yml`, so every build carries them: automatic signing needs the
App ID to have both CarPlay entitlements assigned by Apple (it has, checked
2026-11-18: the Xcode-managed profile carries both keys). The manifest keeps
`UIApplicationSupportsMultipleScenes` true, which the iPad computer window needs.

## Tabs and To answer (#4666 follow-up)

Apple assigned two CarPlay entitlements to the App ID: voice-based
conversation (the call) and driving task (`com.apple.developer.carplay-driving-task`,
lists and information screens for simple tasks). `project.yml` declares both.
Whether Apple lets one app keep both categories in review is not confirmed;
if it does not, drop the driving task key and the To answer tab with it.

The root is a tab bar:

1. Bots: every bot by name (up to twelve).
2. Recent: the bots used last, with when (never a message).
3. To answer: the tool approvals waiting for the person, by bot and title. A
   learned skill, a question and a phone-call consent wait for the phone
   (`CarApprovals`). An ask opens an information screen with Approve (allow
   once), Deny and Talk by voice (a call with that bot, which asks aloud). A
   new ask, while no call runs, shows the tab and is read aloud
   (`CarSpeaker`); a notification tapped while connected opens the tab.

## Testing

- `swift test --filter CarAssistTests`: names, replies, handles, the car's
  list, the driving rules, the voice screen states.
- `swift test --filter 'CarScreenTests|RealtimeCallTests'` exercises stack
  decisions, socket failure and hangup during connection.
- Generate the project with `xcodegen generate` in `ios`. Run the hosted
  tests on an isolated iOS simulator with `xcodebuild test -scheme Sagax
  -destination 'platform=iOS Simulator,id=<simulator-id>'
  -only-testing:SagaxAppTests/CarPlaySceneTests
  -only-testing:SagaxAppTests/CarCallStartTests`. They exercise the actual
  scene delegate with delayed and refused template operations, and the
  call controller with an opener that cannot construct the WebSocket request
  and an intercepted HTTP client.
- The next TestFlight build and the reproduction on a parked vehicle are
  tracked in #5989. Record the build, the gesture and the matching crash
  report to identify what ended the app.
- CarPlay screen: CarPlay Simulator (Xcode 27 Device Hub, an iPhone on USB)
  or a car, with a normal build and its CarPlay profile.
  The iOS Simulator's CarPlay window needs Simulator's I/O menu: there is no
  headless `simctl` path to it.
- Siri: on a device, "Call <bot> with Sagax", "Send a message to <bot> with
  Sagax", then a reply to an announced message (Settings > Notifications >
  Announce Notifications).

## Not done

- A bot calling the person (an incoming call) needs PushKit VoIP pushes
  from the server; the call is always placed from the phone today.
