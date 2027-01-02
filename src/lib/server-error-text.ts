// A refusal the server words in its own language (English sentences, a few
// French ones) is shown in the app's language instead. The server always
// sends a stable `code`; the app translates by code, as for `no_engine`
// (engine-error-text.ts). A code not listed keeps the server's sentence.
import { t, tFromServer } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";

const BY_CODE: Readonly<Record<string, LocaleKey>> = {
  not_group_owner: "serverError.notGroupOwner",
  sole_member: "serverError.soleMember",
  not_channel_editor: "serverError.notChannelEditor",
  last_room_thread: "serverError.lastRoomThread",
  thread_busy: "serverError.threadBusy",
  too_many_devices: "serverError.tooManyDevices",
  too_many_removed: "serverError.tooManyRemoved",
  thread_limit: "serverError.threadLimit",
  approval_desktop_required: "serverError.approvalDesktopRequired",
  misuse_blocked: "serverError.misuseBlocked",
  misuse_approval_required: "serverError.misuseApprovalRequired",
  misuse_locked: "serverError.misuseLocked",
  safety_blocked: "serverError.safetyBlocked",
  account_not_found: "serverError.accountNotFound",
  account_sign_in_again: "serverError.accountSignInAgain",
  acknowledge_required: "serverError.acknowledgeRequired",
  add_site_once: "serverError.addSiteOnce",
  admin_tier_admin_only: "serverError.adminTierAdminOnly",
  admin_only_field: "serverError.adminOnlyField",
  agent_archived: "serverError.agentArchived",
  already_installed: "serverError.alreadyInstalled",
  bcc_in_room: "serverError.bccInRoom",
  // server/harness/http.ts readBody: the body passed the route's ceiling. A
  // chat send carrying a pasted wall of text is how a person reaches it (#5954).
  body_too_large: "serverError.bodyTooLarge",
  bots_read_only: "serverError.botsReadOnly",
  bulk_mixed: "serverError.bulkMixed",
  callback_origin: "serverError.callbackOrigin",
  callback_unreachable: "serverError.callbackUnreachable",
  clipboard_failed: "serverError.clipboardFailed",
  computer_busy: "serverError.computerBusy",
  computer_updating: "serverError.computerUpdating",
  confidential_live_work: "serverError.confidentialLiveWork",
  confidential_shared_folder: "serverError.confidentialSharedFolder",
  confirm_running: "serverError.confirmRunning",
  control_lease: "serverError.controlLease",
  control_lost: "serverError.controlLost",
  cw_action_owner_only: "serverError.cwActionOwnerOnly",
  default_branch: "serverError.defaultBranch",
  email_draft_owner_only: "serverError.emailDraftOwnerOnly",
  email_drafts_off: "serverError.emailDraftsOff",
  exact_command_no_cwd: "serverError.exactCommandNoCwd",
  exact_command_one_bot: "serverError.exactCommandOneBot",
  export_blocked_by_org: "serverError.exportBlockedByOrg",
  export_unavailable: "serverError.exportUnavailable",
  folders_people_only: "serverError.foldersPeopleOnly",
  forbidden_owner: "serverError.forbiddenOwner",
  general_is_personal: "serverError.generalIsPersonal",
  github_not_connected: "serverError.githubNotConnected",
  headers_required: "serverError.headersRequired",
  hooks_owner_only: "serverError.hooksOwnerOnly",
  identity_perspicax: "serverError.identityPerspicax",
  idp_recheck_pending: "serverError.idpRecheckPending",
  idp_unreachable: "serverError.idpUnreachable",
  in_use: "serverError.inUse",
  setup_running: "serverError.setupRunning",
  // the folder shared with a private desktop (server/computer/desktop-shared-folder.ts)
  shared_folder_missing: "serverError.sharedFolderMissing",
  shared_folder_protected: "serverError.sharedFolderProtected",
  shared_folder_writable: "serverError.sharedFolderWritable",
  shared_folder_changed: "serverError.sharedFolderChanged",
  shared_folder_not_writable: "serverError.sharedFolderNotWritable",
  shared_folder_not_seen: "serverError.sharedFolderNotSeen",
  shared_folder_choose_again: "serverError.sharedFolderChooseAgain",
  input_failed: "serverError.inputFailed",
  interim_attach_closed: "serverError.interimAttachClosed",
  invalid_domains: "serverError.invalidDomains",
  invalid_token: "serverError.invalidToken",
  invalid_recipients: "serverError.invalidRecipients",
  link_sharing_off: "serverError.linkSharingOff",
  marketplace_org_admin_only: "serverError.marketplaceOrgAdminOnly",
  marketplace_token_admin_only: "serverError.marketplaceTokenAdminOnly",
  messages_not_on_this_mac: "serverError.messagesNotOnThisMac",
  needs_edit: "serverError.needsEdit",
  needs_run: "serverError.needsRun",
  no_author: "serverError.noAuthor",
  no_browser: "serverError.noBrowser",
  no_card: "serverError.noCard",
  no_computer: "serverError.noComputer",
  no_control: "serverError.noControl",
  no_mail_connector: "serverError.noMailConnector",
  no_person: "serverError.noPerson",
  no_rp: "serverError.noRp",
  no_version: "serverError.noVersion",
  nobody: "serverError.nobody",
  not_bot_owner: "serverError.notBotOwner",
  // #4471: the gate keeps a person off a bot that is not theirs
  bot_owner_only: "serverError.botOwnerOnly",
  shared_browser_profile: "serverError.sharedBrowserProfile",
  not_github: "serverError.notGithub",
  not_installed: "serverError.notInstalled",
  not_interim: "serverError.notInterim",
  not_listed: "serverError.notListed",
  not_member: "serverError.notMember",
  not_oauth: "serverError.notOauth",
  not_org_admin: "serverError.notOrgAdmin",
  not_organization: "serverError.notOrganization",
  not_owner: "serverError.notOwner",
  meetings_disabled: "chat.error.meetingsOff",
  not_paired: "serverError.notPaired",
  phone_calls_unavailable: "serverError.phoneCallsUnavailable",
  proposal_gone: "serverError.proposalGone",
  remote_session_not_open: "serverError.remoteSessionNotOpen",
  vault_unavailable: "serverError.vaultUnavailable",
  vault_answered: "serverError.vaultAnswered",
  vault_gone: "serverError.vaultGone",
  widget_gone: "serverError.widgetGone",
  not_person: "serverError.notPerson",
  not_published: "serverError.notPublished",
  not_pushed: "serverError.notPushed",
  not_recording: "serverError.notRecording",
  not_staged: "serverError.notStaged",
  not_yours: "serverError.notYours",
  onepassword_once_only: "serverError.onepasswordOnceOnly",
  onepassword_unavailable: "serverError.onepasswordUnavailable",
  operator_only: "serverError.operatorOnly",
  org_user_sandbox: "serverError.orgUserSandbox",
  owner_bot_settings: "serverError.ownerBotSettings",
  people_dm: "serverError.peopleDm",
  person_label_forbidden: "serverError.personLabelForbidden",
  person_only: "serverError.personOnly",
  personal_server: "serverError.personalServer",
  phone_required: "serverError.phoneRequired",
  plugins_owner_only: "serverError.pluginsOwnerOnly",
  principal_required: "serverError.principalRequired",
  profile_not_held: "serverError.profileNotHeld",
  profile_not_mounted: "serverError.profileNotMounted",
  reaction_actor: "serverError.reactionActor",
  reaction_call: "serverError.reactionCall",
  reaction_emoji: "serverError.reactionEmoji",
  reaction_full: "serverError.reactionFull",
  reaction_kind: "serverError.reactionKind",
  read_only: "serverError.readOnly",
  reader_comments_off: "serverError.readerCommentsOff",
  reauth_required: "serverError.reauthRequired",
  reauth_unavailable: "serverError.reauthUnavailable",
  return_not_allowed: "serverError.returnNotAllowed",
  rule_not_covering: "serverError.ruleNotCovering",
  run_as_not_allowed: "serverError.runAsNotAllowed",
  run_as_not_person: "serverError.runAsNotPerson",
  run_as_out_of_scope: "serverError.runAsOutOfScope",
  run_as_solo: "serverError.runAsSolo",
  run_in_flight: "serverError.runInFlight",
  run_now_not_allowed: "serverError.runNowNotAllowed",
  scope_exceeds_session: "serverError.scopeExceedsSession",
  sections_are_personal: "serverError.sectionsArePersonal",
  sensitive: "serverError.sensitive",
  session_cookie_only: "serverError.sessionCookieOnly",
  session_required: "serverError.sessionRequired",
  sign_in: "serverError.signIn",
  skills_owner_only: "serverError.skillsOwnerOnly",
  standing_grants_off: "serverError.standingGrantsOff",
  step_up_failed: "serverError.stepUpFailed",
  step_up_required: "serverError.stepUpRequired",
  target_is_admin: "serverError.targetIsAdmin",
  teach_rate: "serverError.teachRate",
  trust_required: "serverError.trustRequired",
  unknown_item: "serverError.unknownItem",
  unknown_person: "serverError.unknownPerson",
  unknown_region: "serverError.unknownRegion",
  unknown_team: "serverError.unknownTeam",
  computer_manage_owner_only: "serverError.computerManageOwnerOnly",
  import_bots_members_only: "serverError.importBotsMembersOnly",
  channel_delete_admin_only: "serverError.channelDeleteAdminOnly",
  create_bots_members_only: "serverError.createBotsMembersOnly",
  bot_picture_owner_only: "serverError.botPictureOwnerOnly",
  bot_profile_owner_only: "serverError.botProfileOwnerOnly",
  bot_look_owner_only: "serverError.botLookOwnerOnly",
  bot_delete_owner_only: "serverError.botDeleteOwnerOnly",
  skills_library_owner_only: "serverError.skillsLibraryOwnerOnly",
  bot_instructions_owner_only: "serverError.botInstructionsOwnerOnly",
  import_bot_person_only: "serverError.importBotPersonOnly",
  bot_documents_owner_only: "serverError.botDocumentsOwnerOnly",
  bot_computer_control_owner_only: "serverError.botComputerControlOwnerOnly",
  bot_computer_view_owner_only: "serverError.botComputerViewOwnerOnly",
  marketplaces_owner_only: "serverError.marketplacesOwnerOnly",
  bot_rules_owner_only: "serverError.botRulesOwnerOnly",
  voice_engine_owner_only: "serverError.voiceEngineOwnerOnly",
  bot_settings_owner_only: "serverError.botSettingsOwnerOnly",
  bot_tool_access_owner_only: "serverError.botToolAccessOwnerOnly",
  bot_memory_owner_only: "serverError.botMemoryOwnerOnly",
  temp_agent_person_only: "serverError.tempAgentPersonOnly",
  bot_settings_sign_in: "serverError.botSettingsSignIn",
  bot_settings_server_owner_only: "serverError.botSettingsServerOwnerOnly",
  catalog_person_only: "serverError.catalogPersonOnly",
  create_bots_not_allowed: "serverError.createBotsNotAllowed",
  bot_computer_teach_owner_only: "serverError.botComputerTeachOwnerOnly",
  plugins_install_owner_only: "serverError.pluginsInstallOwnerOnly",
  bot_share_owner_only: "serverError.botShareOwnerOnly",
  bot_prompt_owner_only: "serverError.botPromptOwnerOnly",
  bot_activity_owner_only: "serverError.botActivityOwnerOnly",
  bot_history_owner_only: "serverError.botHistoryOwnerOnly",
  bot_folders_owner_only: "serverError.botFoldersOwnerOnly",
  bot_computer_open_owner_only: "serverError.botComputerOpenOwnerOnly",
  bot_payer_owner_only: "serverError.botPayerOwnerOnly",
  bot_restore_owner_only: "serverError.botRestoreOwnerOnly",
  bot_place_owner_only: "serverError.botPlaceOwnerOnly",
  // Capabilities lot 4: Perspicax owns the organization's capabilities.
  // A validation or conflict keeps Perspicax's own sentence (it names the field).
  org_capabilities_sign_in: "serverError.orgCapabilitiesSignIn",
  org_capabilities_admin: "serverError.orgCapabilitiesAdmin",
  org_capabilities_link: "serverError.orgCapabilitiesLink",
  org_capabilities_unreachable: "serverError.orgCapabilitiesUnreachable",
  org_capabilities_unknown: "serverError.orgCapabilitiesUnknown",
  org_capabilities_local: "serverError.orgCapabilitiesLocal",
  org_capability_unknown: "serverError.orgCapabilityUnknown",
  org_capability_imposed: "serverError.orgCapabilityImposed",
  org_capability_off: "serverError.orgCapabilityOff",
  org_capability_not_member: "serverError.orgCapabilityNotMember",
  org_setting_in_perspicax: "serverError.orgSettingInPerspicax",
  // server/turns/unproven-turn.ts: the person's own line beside a card of a
  // turn an email or a phone message started, on an engine that cannot run one
  confined_card_engine: "serverError.confinedCardEngine",
};

/** One sentence per misuse category (shared/misuse-guardrails.ts
 * MISUSE_CATEGORIES): the reason, then what to do instead. */
const MISUSE_REASON: Readonly<Record<string, LocaleKey>> = {
  privilege_escalation: "serverError.misuseReason.privilegeEscalation",
  sandbox_escape: "serverError.misuseReason.sandboxEscape",
  security_evasion: "serverError.misuseReason.securityEvasion",
  offensive_hacking: "serverError.misuseReason.offensiveHacking",
  malware: "serverError.misuseReason.malware",
  platform_exfiltration: "serverError.misuseReason.platformFiles",
  destruction: "serverError.misuseReason.destruction",
  resource_abuse: "serverError.misuseReason.resourceAbuse",
};

const CONTAINER_ENGINES: Readonly<Record<string, string>> = { docker: "Docker", podman: "Podman", container: "Apple container" };

/** The container engines of a status or a refusal, by their product names. */
export const containerEngineNames = (engines: readonly string[]) => engines.map(engine => CONTAINER_ENGINES[engine] ?? engine).join(", ");

/** The sentence, in the app's language, for a refusal body that carries one
 * of the codes above, or null for any other body. */
export function serverErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const code = (body as { code?: unknown }).code;
  // 2026-11-02: a security block names the one reason that matched
  // (server/safety/misuse-guardrails.ts `reason`), never the whole list.
  const reason = (body as { reason?: unknown }).reason;
  if (code === "misuse_blocked" && typeof reason === "string" && Object.hasOwn(MISUSE_REASON, reason)) return t(MISUSE_REASON[reason]!);
  // #4471: the gate's refusal of a route that is truly an administrator's
  // (server/auth/admin-routes.ts) names why by key; an unknown key or none
  // keeps the plain sentence.
  if (code === "admin_route") {
    const reasonKey = (body as { reasonKey?: unknown }).reasonKey;
    const said = typeof reasonKey === "string" && reasonKey.startsWith("serverError.adminRoute.") ? tFromServer(reasonKey, undefined) : undefined;
    return said ?? t("serverError.adminRoute");
  }
  if (code === "local_vm_unconfirmed") {
    const engines = (body as { engines?: unknown }).engines;
    return Array.isArray(engines) && engines.length
      ? t("serverError.localVmUnconfirmed", { engines: containerEngineNames(engines.map(String)) })
      : t("serverError.localVmUnconfirmedAny");
  }
  const key = typeof code === "string" && Object.hasOwn(BY_CODE, code) ? BY_CODE[code] : undefined;
  return key ? t(key) : null;
}
