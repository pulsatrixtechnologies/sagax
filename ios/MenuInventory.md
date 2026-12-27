# Native menu inventory

The table records the presentation sites in the app and its extensions. Each number is a source line relative to this directory. A shared presenter counts once even when its rows change by account, layout or selection. Menu content builders such as `MessageMenu`, `ThreadMenu` and `DesktopMenuItems` inherit the component of their presenter.

- SwiftUI `Menu` handles pull-downs and submenus. The system owns anchoring, animation and keyboard navigation. The chat attachment menu groups attachments and puts destructive actions last. Sidebar actions share their data with context menus and pass the destructive role through to the system.
- SwiftUI `contextMenu` handles a long press or secondary click. The message reaction strip uses a compact control group where available. The picker column covers explicit menu-style pickers.
- UIKit `UIMenu` extends system commands and text selection. Suggested editing actions remain available.

## Other presentations

| Surface | Component and reason |
| --- | --- |
| Desktop guided tour and debug captures | DesktopMenuLayer and DesktopMenuPanel open programmatically and keep tour anchors visible. A system menu requires user interaction. The user-facing sidebar uses DesktopSidebarPullDown and context menus. |
| Profile toolbar gallery | ProfileChrome uses a popover with fields and DesktopMenuPanel. MyProfileParityGallery is a debug preview. ProfileRowMenu uses Menu. |
| Usage | DesktopUsageMenuItems supplies system rows. DesktopUsageMenuFlyout renders live usage figures in the programmatic panel. |
| Composer slash commands and mentions | ComposerCommandMenuView and SuggestionStrip filter as the person types. The text field needs to keep focus. |
| Model selection | ModelMenuSheet and DesktopModelMenu load provider state and allow repeated changes to favorites and effort. The mode surface stays open during edits. |
| Duet and Grok attachment cards | Layout-specific launchers include custom controls. They retain their own opening behavior from the native layout branches. Their context actions use the system. Review these cards separately before claiming full system parity. |

## Presentation sites

| Swift file | Menu | contextMenu | Picker | UIMenu |
| --- | --- | --- | --- | --- |
| App/AppearanceSettingsView.swift | 354, 389 | - | - | - |
| App/BotWizard/WizardSteps.swift | 149 | - | 373 | - |
| App/Cards/OutboundCardView.swift | 855, 879 | - | - | - |
| App/ChatListView.swift | 579 | 733, 846, 1954, 2012, 2065 | - | - |
| App/CompactRoster.swift | - | 147 | - | - |
| App/CompanionApp.swift | - | - | - | 475 |
| App/ComputerChooser.swift | 211 | 176 | - | - |
| App/ComputerMaintenanceSection.swift | - | - | 92 | - |
| App/ComputerView.swift | 477, 612 | - | - | - |
| App/CreateBotSheet.swift | 621, 652 | - | - | - |
| App/Desktop/BotPanel.swift | - | 115, 213 | - | - |
| App/Desktop/BotPanelDetails.swift | 708 | - | - | - |
| App/Desktop/BotPanelFallback.swift | 83 | - | - | - |
| App/Desktop/BotPanelFiles.swift | - | 202 | - | - |
| App/Desktop/BotPanelSettings.swift | 237, 296, 341 | - | - | - |
| App/Desktop/BotPanelVoiceChat.swift | 111 | - | - | - |
| App/Desktop/DesktopBulkEdit.swift | 221, 241, 250 | - | - | - |
| App/Desktop/DesktopChat.swift | 723 | - | - | - |
| App/Desktop/DesktopComposer.swift | 218 | 270 | - | - |
| App/Desktop/DesktopMemoryImportSheet.swift | 364 | - | - | - |
| App/Desktop/DesktopMemoryPage.swift | 176, 537, 575 | 319, 412, 645 | - | - |
| App/Desktop/DesktopMemoryViews.swift | 231 | - | - | - |
| App/Desktop/DesktopMenu.swift | 407 | - | - | - |
| App/Desktop/DesktopReleaseNotes.swift | 173 | - | - | - |
| App/Desktop/DesktopSelectionBar.swift | 99 | - | - | - |
| App/Desktop/DesktopSettingsKit.swift | 903, 953 | - | - | - |
| App/Desktop/DesktopSettingsPages2.swift | 331, 379, 1008 | - | - | - |
| App/Desktop/DesktopSidebar.swift | 732, 786 | 519 | - | - |
| App/Desktop/DesktopSidebarRows.swift | 553, 873 | 174, 284 | - | - |
| App/Desktop/DesktopTeamComputers.swift | 192 | - | - | - |
| App/Desktop/DesktopTeamMapPage.swift | 109, 283, 436 | 420 | - | - |
| App/Desktop/DesktopTranscript.swift | 333 | - | - | - |
| App/Desktop/GroupPanel.swift | 1351, 1492 | 1372 | - | - |
| App/Desktop/GroupPanelActivity.swift | 296 | 311 | - | - |
| App/Desktop/GroupPanelLibrary.swift | 197 | 212 | - | - |
| App/Desktop/PersonaPagesFolder.swift | 353, 772 | - | - | - |
| App/Desktop/PersonaPagesInstructions.swift | 1047 | - | - | - |
| App/Desktop/PersonaPagesModelTools.swift | 374, 449 | - | - | - |
| App/Desktop/PersonaPagesModelToolsParts.swift | 38, 144, 297 | - | - | - |
| App/Duet/DuetBar.swift | - | 186, 201, 419 | - | - |
| App/Duet/DuetHeader.swift | 145 | 100 | - | - |
| App/Duet/DuetVoice.swift | 208 | - | - | - |
| App/Features/Achievements/AchievementsPage.swift | 103 | - | - | - |
| App/Features/Automations/AutomationsCalendarView.swift | - | 274 | - | - |
| App/Features/Automations/AutomationsWeekView.swift | - | 315 | - | - |
| App/Features/BotActivity/BotActivityViews.swift | - | 632 | - | - |
| App/Features/BotAdvanced/BotPayerSetting.swift | - | - | 72 | - |
| App/Features/BotAdvanced/SharingSection.swift | 142 | 170 | - | - |
| App/Features/BotAdvanced/SkillsSection.swift | 491 | 343 | - | - |
| App/Features/Chat/ChatComposer.swift | 425 | - | - | - |
| App/Features/Chat/ChatHeader.swift | 61, 144 | 56 | - | - |
| App/Features/Chat/MessageMenu.swift | 106 | - | - | - |
| App/Features/Chat/MessageRow.swift | - | 135 | - | - |
| App/Features/Chat/ModelMenuChrome.swift | 179, 208, 240, 248, 250 | - | - | - |
| App/Features/Chat/PlusActions.swift | - | 71 | - | - |
| App/Features/Chat/QueuedSendList.swift | - | 148 | - | - |
| App/Features/Chat/ReactionChips.swift | - | 46 | - | - |
| App/Features/Chat/RichBlocks/CodeBlockView.swift | - | 151 | - | - |
| App/Features/Chat/RichBlocks/RichTableView.swift | - | 141, 255 | - | - |
| App/Features/Chat/SeenBy.swift | - | 118 | - | - |
| App/Features/Chat/Widget/ChatWidgetFields.swift | 94 | - | - | - |
| App/Features/CodingChat/CodingChatPanel.swift | 536 | 547 | - | - |
| App/Features/DevPods/DevPodsView.swift | 435 | 444 | - | - |
| App/Features/MarkdownEditor/BotWorkspaceDocsPages.swift | 116 | 209 | - | - |
| App/Features/MyProfile/ProfileChrome.swift | 218 | - | - | - |
| App/Features/Organization/OrganizationSettingsPage.swift | 338 | - | - | - |
| App/Features/Pages/PageSelectionAsk.swift | - | - | - | 47 |
| App/Features/Pages/PageShareSheet.swift | 318 | - | - | - |
| App/Features/Pages/PageSurfaceView.swift | 313 | - | - | - |
| App/Features/People/PersonLibraryView.swift | 121 | - | - | - |
| App/Features/Plugins/ConnectAppsPage.swift | 1034, 1077, 1125, 1205, 1750, 1830 | - | - | - |
| App/Features/Room/RoomActions.swift | 186 | - | - | - |
| App/Features/Room/RoomInfoView.swift | - | - | 272, 415 | - |
| App/Features/Routines/RoutineEditorView.swift | 520 | 511 | - | - |
| App/Features/Routines/RoutineFolderViews.swift | 173 | - | - | - |
| App/Features/Routines/RoutineProductTriggerFields.swift | 28 | - | - | - |
| App/Features/Settings/ApprovalGrantsPage.swift | 382 | - | - | - |
| App/Features/Settings/GeneralSettingsPages.swift | 348, 581 | - | - | - |
| App/Features/Settings/NotificationSounds.swift | 103 | - | - | - |
| App/Features/Settings/NotificationsSettings.swift | 283 | - | - | - |
| App/Features/Settings/ProactiveReceiveSettings.swift | 130 | - | - | - |
| App/Features/Settings/ReachMeSettingsPage.swift | 166 | - | - | - |
| App/Features/Settings/VaultSettingsView.swift | 144 | - | - | - |
| App/Features/Sidebar/BulkEditBotsSheet.swift | 571, 738 | - | - | - |
| App/Features/Sidebar/HomeMenus.swift | 291 | - | - | - |
| App/Features/Sidebar/HomeSelection.swift | 67 | - | - | - |
| App/Features/Sidebar/SidebarHiddenViews.swift | 90 | - | - | - |
| App/Features/Sidebar/SidebarSectionActions.swift | 203 | - | - | - |
| App/Features/TeamMap/TeamMapView.swift | 149 | 89 | - | - |
| App/Features/Threads/ThreadMenu.swift | 39, 67, 89 | - | - | - |
| App/GrokLook/GrokBlocks.swift | - | 191 | - | - |
| App/GrokLook/GrokLook.swift | 147 | 77 | - | - |
| App/HomeRoster.swift | 658 | 169 | - | - |
| App/PluginsView.swift | 307 | - | - | - |
| App/Profile/BotPanelActivityCards.swift | 250 | - | - | - |
| App/Profile/BotPanelPhone.swift | 313 | 334, 493, 894 | - | - |
| App/Profile/BotPanelPhoneEdit.swift | 327 | - | - | - |
| App/Profile/BotPanelPhoneLibrary.swift | - | 253 | - | - |
| App/Profile/BotProfileCards.swift | 50 | 368 | - | - |
| App/Profile/BotProfileHero.swift | - | 152 | - | - |
| App/Profile/BotProfilePage.swift | 467, 508 | - | - | - |
| App/Profile/BotRuleSetsPage.swift | 176 | - | - | - |
| App/Profile/BotTaskListCard.swift | 270, 492 | 290 | - | - |
| App/Profile/ProfileLibraryTabs.swift | - | 105 | - | - |
| App/Profile/RoutineDetailView.swift | - | 100, 293 | - | - |
| App/Profile/ThreadFilesView.swift | - | 280 | - | - |
| App/SearchSheet.swift | 334 | - | - | - |
| App/SelectableTextSheet.swift | - | - | - | 246 |
| App/SettingsPages.swift | - | 63 | - | - |
| App/TaskManagerView.swift | 121, 409 | 351 | - | - |
| App/TasksRoutinesView.swift | 322, 344, 476, 721, 766, 1006 | 1207, 1343 | 327, 334, 732, 864, 873, 881 | - |
| ShareExtension/ShareRootView.swift | 144, 193 | - | - | - |
