// Settings pages that open only when their nav row is selected. Keeping them
// out of the SettingsModal chunk means opening Settings downloads the shell
// first; each heavy page arrives on demand (or via idle preload of Settings).
import { lazyScreen } from "./lazy-screen";

export const AppearanceSettings = lazyScreen("AppearanceSettings", async () => (await import("./settings/AppearanceSettings")).AppearanceSettings);
export const CredentialsSettings = lazyScreen("CredentialsSettings", async () => (await import("./settings/CredentialsSettings")).CredentialsSettings);
export const DecisionModelSettings = lazyScreen("DecisionModelSettings", async () => (await import("./DecisionModelSettings")).DecisionModelSettings);
export const DeveloperSettings = lazyScreen("DeveloperSettings", async () => (await import("./settings/DeveloperSettings")).DeveloperSettings);
export const DevicesSettings = lazyScreen("DevicesSettings", async () => (await import("./settings/DevicesSettings")).DevicesSettings);
export const EnginesSettings = lazyScreen("EnginesSettings", async () => (await import("./EnginesSettings")).EnginesSettings);
export const LocalComputerSection = lazyScreen("LocalComputerSection", async () => (await import("./LocalComputerSection")).LocalComputerSection);
export const MascotsPage = lazyScreen("MascotsPage", async () => (await import("./settings/AppearanceSettings")).MascotsPage);
export const NotificationQuickRows = lazyScreen("NotificationQuickRows", async () => (await import("./NotificationSettings")).NotificationQuickRows);
export const PrivacyRows = lazyScreen("PrivacyRows", async () => (await import("./NotificationSettings")).PrivacyRows);
export const NotificationSettings = lazyScreen("NotificationSettings", async () => (await import("./NotificationSettings")).NotificationSettings);
export const OrganizationSettings = lazyScreen("OrganizationSettings", async () => (await import("./OrganizationSettings")).OrganizationSettings);
export const OrgMemorySettings = lazyScreen("OrgMemorySettings", async () => (await import("./OrgMemorySettings")).OrgMemorySettings);
export const ProviderPage = lazyScreen("ProviderPage", async () => (await import("./settings/ProviderPage")).ProviderPage);
export const ProvidersModelsVoice = lazyScreen("ProvidersModelsVoice", async () => (await import("./settings/ProvidersModelsVoice")).ProvidersModelsVoice);
export const ProvidersSettings = lazyScreen("ProvidersSettings", async () => (await import("./settings/ProvidersSettings")).ProvidersSettings);
export const SecurityKeySettings = lazyScreen("SecurityKeySettings", async () => (await import("./SecurityKeySettings")).SecurityKeySettings);
export const UsageSection = lazyScreen("UsageSection", async () => (await import("./UsageSection")).UsageSection);
export const VoiceSettingsPage = lazyScreen("VoiceSettingsPage", async () => (await import("./EnginesSettings")).VoiceSettingsPage);
export const WorkspaceBackupSettings = lazyScreen("WorkspaceBackupSettings", async () => (await import("./WorkspaceBackupSettings")).WorkspaceBackupSettings);
// M-20261211-002, D-20261211-004: the reference's Account, Bot and Permissions pages.
export const AccountPage = lazyScreen("AccountPage", async () => (await import("./settings/SettingsSixPages")).AccountPage);
export const BotPage = lazyScreen("BotPage", async () => (await import("./settings/SettingsSixPages")).BotPage);
export const PermissionsPage = lazyScreen("PermissionsPage", async () => (await import("./settings/SettingsSixPages")).PermissionsPage);
