# Scope of the iOS license

The `ios/` directory is under the PolyForm Noncommercial License 1.0.0
([LICENSE](LICENSE)) with the Pulsatrix Additional Permission 1.0
([ADDITIONAL-PERMISSION.md](ADDITIONAL-PERMISSION.md)), from the first
Sagax release after 0.8.187. Two exceptions:

- **The [iOS widgets](Widgets/LICENSE) and the [share extension](ShareExtension/LICENSE)**
  stay under the Apache License 2.0, each with its own license file.
- **Lines that come from the original project** named in the repository's
  [NOTICE](../NOTICE) stay under the Apache License 2.0, wherever they are.
  The files below still carry such lines. In each of them, the lines
  written by Pulsatrix Technologies inc. are under this directory's license,
  and the lines from the original project keep the Apache License 2.0 and
  its notices. Apache License 2.0, section 4, lets Pulsatrix license its own
  modifications and the app as a whole under other terms while the original
  code keeps its license.

Every copy previously published under Apache 2.0 keeps that license,
including the copies in Sagax releases through 0.8.187. See
[LICENSING.md](../LICENSING.md) for the repository-wide cutover.

## How this list is made

`git blame` on every text file of `ios/` (whitespace changes ignored),
taken on 2026-12-03: a line counts when the commit that wrote it belongs to
the original project's history. A file leaves the list when its last such
line is rewritten; a fix later ported from the original project into
`ios/` adds its file here. `scripts/testing/ios-license-scope.guard.test.ts`
checks that every file listed here exists, the PolyForm license matches
the canonical text, and the additional permission matches the one in
`business/`.

204 files, 37,670 lines from the original project (line counts at the date above).

## ios/ (root files)

- `ios/.gitignore` (9 of 21 lines)
- `ios/ExportOptions.plist` (20 of 21 lines)
- `ios/Package.swift` (25 of 29 lines)
- `ios/README.md` (246 of 354 lines)
- `ios/TESTING.md` (310 of 495 lines)
- `ios/project.yml` (204 of 719 lines)

## ios/App/

- `ios/App/AppLanguage.swift` (43 of 55 lines)
- `ios/App/Assets.xcassets/AppIcon.appiconset/Contents.json` (14 of 38 lines)
- `ios/App/AttachmentViews.swift` (530 of 945 lines)
- `ios/App/BackDeployCompat.swift` (219 of 304 lines)
- `ios/App/BotOverviewView.swift` (124 of 238 lines)
- `ios/App/BotThreadRow.swift` (76 of 89 lines)
- `ios/App/BotThreadTree.swift` (154 of 214 lines)
- `ios/App/Cards/AgentThoughtChamberView.swift` (116 of 137 lines)
- `ios/App/Cards/DigestSheet.swift` (46 of 48 lines)
- `ios/App/Cards/GitPRDiffCardView.swift` (142 of 167 lines)
- `ios/App/Cards/QuestionCardView.swift` (127 of 370 lines)
- `ios/App/Cards/RoutineRunCardView.swift` (34 of 563 lines)
- `ios/App/Cards/SkillExecutionReceiptView.swift` (127 of 149 lines)
- `ios/App/ChatListView.swift` (791 of 2,006 lines)
- `ios/App/ChatPresentationPreview.json` (116 of 124 lines)
- `ios/App/ChatReasoningPreview.json` (9 of 9 lines)
- `ios/App/ChatUpdatePreview.json` (19 of 19 lines)
- `ios/App/ChatView.swift` (198 of 1,818 lines)
- `ios/App/ClaudeUpdateCard.swift` (139 of 155 lines)
- `ios/App/CloudDesktopBrowser.swift` (21 of 26 lines)
- `ios/App/CompactRoster.swift` (574 of 681 lines)
- `ios/App/CompanionApp.swift` (197 of 497 lines)
- `ios/App/CompanionLayout.swift` (20 of 30 lines)
- `ios/App/Composer/PredictiveActionChipsView.swift` (73 of 87 lines)
- `ios/App/Composer/TypingIndicatorView.swift` (22 of 51 lines)
- `ios/App/ComputerView.swift` (56 of 1,353 lines)
- `ios/App/Discovery.swift` (193 of 193 lines)
- `ios/App/Glass.swift` (78 of 131 lines)
- `ios/App/ImagePreview.json` (107 of 107 lines)
- `ios/App/ImagePreviewProtocol.swift` (41 of 41 lines)
- `ios/App/Island.swift` (126 of 228 lines)
- `ios/App/Keychain.swift` (28 of 50 lines)
- `ios/App/LiveActivities.swift` (60 of 411 lines)
- `ios/App/Localizable.xcstrings` (3,455 of 123,410 lines)
- `ios/App/MarkdownText.swift` (148 of 760 lines)
- `ios/App/MascotState.swift` (54 of 57 lines)
- `ios/App/NewGroupSheet.swift` (32 of 372 lines)
- `ios/App/NewSectionSheet.swift` (608 of 662 lines)
- `ios/App/Notifications.swift` (54 of 361 lines)
- `ios/App/OnboardingViews.swift` (22 of 44 lines)
- `ios/App/PairingScanner.swift` (170 of 176 lines)
- `ios/App/PairingView.swift` (255 of 431 lines)
- `ios/App/PlatformBridge.swift` (42 of 52 lines)
- `ios/App/Preferences.swift` (19 of 50 lines)
- `ios/App/PrivacyInfo.xcprivacy` (32 of 32 lines)
- `ios/App/QuickRepliesEditor.swift` (169 of 178 lines)
- `ios/App/RosterPreview.json` (311 of 311 lines)
- `ios/App/SelectableTextSheet.swift` (50 of 497 lines)
- `ios/App/Session.swift` (2,248 of 5,009 lines)
- `ios/App/SettingsView.swift` (172 of 565 lines)
- `ios/App/SpeechBubble.swift` (92 of 126 lines)
- `ios/App/SpeechDictation.swift` (250 of 465 lines)
- `ios/App/StorePreview.json` (105 of 108 lines)
- `ios/App/SwipeBackBridge.swift` (83 of 84 lines)
- `ios/App/TaskManagerView.swift` (516 of 635 lines)
- `ios/App/TasksRoutinesView.swift` (96 of 1,610 lines)
- `ios/App/ThreadPreview.json` (129 of 129 lines)
- `ios/App/ThreadPreviewPages.json` (36 of 36 lines)
- `ios/App/UpdatesSheet.swift` (154 of 282 lines)
- `ios/App/VoiceNoteBubble.swift` (307 of 432 lines)
- `ios/App/VoicePreviewProtocol.swift` (28 of 28 lines)
- `ios/App/WalkieVoiceSettings.swift` (163 of 177 lines)
- `ios/App/WebhookMessageBody.swift` (33 of 34 lines)
- `ios/App/WidgetSync.swift` (88 of 134 lines)

## ios/AppShared/

- `ios/AppShared/SagaxSharedConfiguration.swift` (39 of 44 lines)
- `ios/AppShared/SagaxSharedConnectionStore.swift` (105 of 117 lines)
- `ios/AppShared/SagaxSharedInbox.swift` (39 of 41 lines)
- `ios/AppShared/SagaxSharedKeychain.swift` (157 of 207 lines)

## ios/AppStore/

- `ios/AppStore/RELEASE.md` (20 of 44 lines)
- `ios/AppStore/en-US/description.txt` (23 of 29 lines)
- `ios/AppStore/en-US/keywords.txt` (1 of 1 lines)
- `ios/AppStore/en-US/release_notes.txt` (1 of 6 lines)
- `ios/AppStore/en-US/subtitle.txt` (1 of 1 lines)
- `ios/AppStore/privacy-answers.md` (1 of 97 lines)
- `ios/AppStore/screenshots/README.md` (3 of 3 lines)

## ios/Shared/

- `ios/Shared/BotActivity.swift` (49 of 56 lines)
- `ios/Shared/WidgetAnswerIntent.swift` (104 of 109 lines)
- `ios/Shared/WidgetSnapshotRefresh.swift` (108 of 109 lines)

## ios/Sources/CompanionCore/

- `ios/Sources/CompanionCore/AgentProfileVoiceState.swift` (25 of 25 lines)
- `ios/Sources/CompanionCore/AnimatedImage.swift` (148 of 148 lines)
- `ios/Sources/CompanionCore/AskQuestion.swift` (106 of 502 lines)
- `ios/Sources/CompanionCore/AttachedMessageContent.swift` (309 of 325 lines)
- `ios/Sources/CompanionCore/AttentionInbox.swift` (84 of 93 lines)
- `ios/Sources/CompanionCore/BotActivityContent.swift` (53 of 66 lines)
- `ios/Sources/CompanionCore/BotAvatarRendering.swift` (73 of 73 lines)
- `ios/Sources/CompanionCore/BotThreadSelection.swift` (30 of 30 lines)
- `ios/Sources/CompanionCore/Chat.swift` (124 of 127 lines)
- `ios/Sources/CompanionCore/ChatPreferences.swift` (181 of 540 lines)
- `ios/Sources/CompanionCore/Client.swift` (1,731 of 2,151 lines)
- `ios/Sources/CompanionCore/ConnectionRegistry.swift` (129 of 129 lines)
- `ios/Sources/CompanionCore/DeepLink.swift` (18 of 63 lines)
- `ios/Sources/CompanionCore/Dictation.swift` (97 of 97 lines)
- `ios/Sources/CompanionCore/DigestSummary.swift` (123 of 123 lines)
- `ios/Sources/CompanionCore/ElevenLabs.swift` (125 of 125 lines)
- `ios/Sources/CompanionCore/Endpoint.swift` (195 of 195 lines)
- `ios/Sources/CompanionCore/Failover.swift` (478 of 507 lines)
- `ios/Sources/CompanionCore/Frames.swift` (179 of 466 lines)
- `ios/Sources/CompanionCore/Markdown.swift` (436 of 734 lines)
- `ios/Sources/CompanionCore/MausBodies.swift` (223 of 223 lines)
- `ios/Sources/CompanionCore/MausSilhouette.swift` (144 of 144 lines)
- `ios/Sources/CompanionCore/MessageAttachments.swift` (235 of 337 lines)
- `ios/Sources/CompanionCore/Models.swift` (1,443 of 3,215 lines)
- `ios/Sources/CompanionCore/Onboarding.swift` (168 of 173 lines)
- `ios/Sources/CompanionCore/PhoneSecret.swift` (206 of 206 lines)
- `ios/Sources/CompanionCore/ReasoningWindow.swift` (34 of 34 lines)
- `ios/Sources/CompanionCore/RosterDensity.swift` (195 of 212 lines)
- `ios/Sources/CompanionCore/RoutineRunCard.swift` (154 of 374 lines)
- `ios/Sources/CompanionCore/SSE.swift` (179 of 195 lines)
- `ios/Sources/CompanionCore/SectionSelection.swift` (211 of 211 lines)
- `ios/Sources/CompanionCore/Store.swift` (712 of 795 lines)
- `ios/Sources/CompanionCore/ThreadNavigation.swift` (177 of 190 lines)
- `ios/Sources/CompanionCore/ThreadStamp.swift` (19 of 19 lines)
- `ios/Sources/CompanionCore/Updates.swift` (124 of 255 lines)
- `ios/Sources/CompanionCore/Walkie.swift` (178 of 193 lines)
- `ios/Sources/CompanionCore/WebhookMessageContent.swift` (30 of 40 lines)
- `ios/Sources/CompanionCore/WidgetSnapshot.swift` (227 of 231 lines)

## ios/Tests/

- `ios/Tests/CompanionCoreTests/AnimatedImageTests.swift` (142 of 142 lines)
- `ios/Tests/CompanionCoreTests/ApprovalClientTests.swift` (142 of 142 lines)
- `ios/Tests/CompanionCoreTests/ArchiveClientTests.swift` (85 of 85 lines)
- `ios/Tests/CompanionCoreTests/AskQuestionTests.swift` (161 of 219 lines)
- `ios/Tests/CompanionCoreTests/AttachedMessageContentTests.swift` (220 of 220 lines)
- `ios/Tests/CompanionCoreTests/AttentionInboxTests.swift` (123 of 136 lines)
- `ios/Tests/CompanionCoreTests/BotActivityContentTests.swift` (85 of 109 lines)
- `ios/Tests/CompanionCoreTests/BotAvatarRenderingTests.swift` (82 of 82 lines)
- `ios/Tests/CompanionCoreTests/BotModelClientTests.swift` (184 of 200 lines)
- `ios/Tests/CompanionCoreTests/BotTaskStatusTests.swift` (93 of 93 lines)
- `ios/Tests/CompanionCoreTests/BotThreadSelectionTests.swift` (58 of 58 lines)
- `ios/Tests/CompanionCoreTests/ChatDestinationTests.swift` (67 of 67 lines)
- `ios/Tests/CompanionCoreTests/ChatPreferencesTests.swift` (182 of 426 lines)
- `ios/Tests/CompanionCoreTests/ClaudeUpdateClientTests.swift` (136 of 136 lines)
- `ios/Tests/CompanionCoreTests/ConnectionRegistryTests.swift` (112 of 112 lines)
- `ios/Tests/CompanionCoreTests/ConnectionTests.swift` (232 of 251 lines)
- `ios/Tests/CompanionCoreTests/DecodingTests.swift` (801 of 867 lines)
- `ios/Tests/CompanionCoreTests/DeepLinkTests.swift` (44 of 86 lines)
- `ios/Tests/CompanionCoreTests/DictationTests.swift` (153 of 153 lines)
- `ios/Tests/CompanionCoreTests/ElevenLabsTests.swift` (59 of 59 lines)
- `ios/Tests/CompanionCoreTests/EndpointRefreshTests.swift` (276 of 302 lines)
- `ios/Tests/CompanionCoreTests/EventStreamTests.swift` (193 of 211 lines)
- `ios/Tests/CompanionCoreTests/FailoverTests.swift` (472 of 504 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/auth-pair-response.json` (18 of 18 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/bot-avatar-profile.json` (9 of 9 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/bot-overview-grants.json` (31 of 31 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/bot-overview.json` (26 of 26 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/bots-full.json` (55 of 55 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/bots-paged.json` (99 of 99 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/config.json` (37 of 37 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/environment.json` (7 of 7 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/forbidden.json` (3 of 3 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/instances.json` (21 of 21 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/options-card.json` (17 of 17 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/pair-rejected.json` (3 of 3 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/pair-response.json` (10 of 10 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/sse-frames.json` (111 of 111 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/sse-hello.json` (5 of 5 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/thread-page.json` (21 of 21 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/unauthorized.json` (2 of 3 lines)
- `ios/Tests/CompanionCoreTests/Fixtures/updates-fleet.json` (143 of 143 lines)
- `ios/Tests/CompanionCoreTests/GeneratedImageTests.swift` (30 of 40 lines)
- `ios/Tests/CompanionCoreTests/MarkdownTableTests.swift` (253 of 265 lines)
- `ios/Tests/CompanionCoreTests/MarkdownTests.swift` (194 of 201 lines)
- `ios/Tests/CompanionCoreTests/MausBodiesTests.swift` (96 of 96 lines)
- `ios/Tests/CompanionCoreTests/MessageAttachmentsTests.swift` (110 of 130 lines)
- `ios/Tests/CompanionCoreTests/OnboardingTests.swift` (261 of 274 lines)
- `ios/Tests/CompanionCoreTests/OverviewClientTests.swift` (88 of 88 lines)
- `ios/Tests/CompanionCoreTests/PairingTests.swift` (454 of 487 lines)
- `ios/Tests/CompanionCoreTests/PhoneSecretTests.swift` (150 of 150 lines)
- `ios/Tests/CompanionCoreTests/ProfileClientTests.swift` (138 of 183 lines)
- `ios/Tests/CompanionCoreTests/ProfileRoutinePolicyTests.swift` (170 of 170 lines)
- `ios/Tests/CompanionCoreTests/QueuedSendClientTests.swift` (140 of 141 lines)
- `ios/Tests/CompanionCoreTests/QueuedSendTests.swift` (200 of 200 lines)
- `ios/Tests/CompanionCoreTests/ReasoningWindowTests.swift` (24 of 24 lines)
- `ios/Tests/CompanionCoreTests/RosterDensityTests.swift` (432 of 450 lines)
- `ios/Tests/CompanionCoreTests/RosterPreviewTests.swift` (117 of 134 lines)
- `ios/Tests/CompanionCoreTests/RoutineClientTests.swift` (139 of 139 lines)
- `ios/Tests/CompanionCoreTests/RoutineRunDigestTests.swift` (215 of 215 lines)
- `ios/Tests/CompanionCoreTests/SSETests.swift` (85 of 85 lines)
- `ios/Tests/CompanionCoreTests/SectionSelectionTests.swift` (123 of 123 lines)
- `ios/Tests/CompanionCoreTests/ServerPairingTests.swift` (277 of 306 lines)
- `ios/Tests/CompanionCoreTests/ShareClientTests.swift` (399 of 415 lines)
- `ios/Tests/CompanionCoreTests/SidebarSectionsClientTests.swift` (95 of 95 lines)
- `ios/Tests/CompanionCoreTests/SnoozeClientTests.swift` (94 of 94 lines)
- `ios/Tests/CompanionCoreTests/StoreTests.swift` (774 of 853 lines)
- `ios/Tests/CompanionCoreTests/ThreadNavigationTests.swift` (545 of 549 lines)
- `ios/Tests/CompanionCoreTests/ThreadStampTests.swift` (22 of 22 lines)
- `ios/Tests/CompanionCoreTests/TranscriptPresentationTests.swift` (94 of 107 lines)
- `ios/Tests/CompanionCoreTests/UpdatesTests.swift` (162 of 163 lines)
- `ios/Tests/CompanionCoreTests/VoiceNoteTests.swift` (50 of 50 lines)
- `ios/Tests/CompanionCoreTests/VoiceProviderClientTests.swift` (142 of 142 lines)
- `ios/Tests/CompanionCoreTests/WaitingThreadHydrationTests.swift` (205 of 205 lines)
- `ios/Tests/CompanionCoreTests/WalkieTests.swift` (160 of 160 lines)
- `ios/Tests/CompanionCoreTests/WidgetSnapshotTests.swift` (348 of 348 lines)

## ios/UITests/

- `ios/UITests/ComposerReturnUITests.swift` (35 of 38 lines)
- `ios/UITests/GeneratedImageUITests.swift` (26 of 33 lines)
- `ios/UITests/RosterDensityUITests.swift` (228 of 325 lines)
- `ios/UITests/SwipeBackUITests.swift` (117 of 131 lines)
- `ios/UITests/ThreadNavigationUITests.swift` (283 of 411 lines)
- `ios/UITests/TranscriptPresentationUITests.swift` (111 of 122 lines)
- `ios/UITests/VoiceNoteUITests.swift` (55 of 57 lines)
