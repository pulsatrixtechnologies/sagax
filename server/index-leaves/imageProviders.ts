import { basename, dirname } from "node:path";
import { ATTACHMENTS_DIR, readAttachment } from "../attachments/attachments.ts";
import { isPrincipalId } from "../auth/principals.ts";
import { messageAttachmentTags } from "../messages/message-file.ts";
import { avatarImageStatus, type AvatarImageConfig } from "../media/avatar-image.ts";
import { personImageCredentials, type ImagePeople, type ChatImageCredential } from "../media/chat-image.ts";
import { imageProviderLabel, imageWord, type ImageLanguage } from "../media/image-words.ts";
import { carryKey, createMediaSourcesFor } from "../media/provider-sources.ts";
import { setDeciderLocalSources } from "../decider/sources.ts";
import { ownModelServerConnections } from "../pi-own-model-servers-access.ts";
import { personLanguageCode } from "../people/person-words.ts";
import { createImageInternalRoutes } from "../routes/image-internal.ts";
import { VoiceKeyRefusals } from "../voice/voice-keys.ts";
import type { ProviderInstance } from "../contracts.ts";
import type { CatalogInstance } from "../../shared/provider-catalog.ts";
import { visibleProviderInstances } from "./instancesForViewer.ts";
import { voiceRefusalText, type VoiceSpeaker } from "../voice/voice-mode.ts";

export function createImageProviders(getHost: () => Record<string, any>) {
  const host = getHost();
  /** The person an image is made for, as the voice sees them (the same
   * `disabled`), and their connected Grok account by the voice's own rule
   * (#5223): one answer for both aspects. The token is never logged. */
  function imagePersonOf(principalId: string | null): VoiceSpeaker {
    return principalId && (host.IDENTITY.kind !== "perspicax" || isPrincipalId(principalId)) ? host.voiceSpeakerOf(principalId) : { principalId: "" };
  }
  /** What an image credential refused lately, per person (the voice's memory, D-20261123-053). */
  const imageKeyRefusals = new VoiceKeyRefusals();
  const orgMeansForMembers = () => host.voiceModeDeps.orgMeansForMembers?.() === true;
  const mediaSourcesFor = createMediaSourcesFor({
    organization: host.IDENTITY.kind === "perspicax",
    instances: (person, use) => {
      const rows = (host.registry.instances() as ProviderInstance[])
        .filter((instance) => instance.enabled && instance.mediaEndpoint && instance.models.uses?.[use]?.length)
        .map((instance) => ({
          instanceId: instance.instanceId, driverKind: instance.driverKind, displayName: instance.displayName ?? instance.driverKind,
          models: instance.models, snapshot: host.registry.lastSnapshot(instance.instanceId) ?? { state: "available" },
        }));
      const visible = visibleProviderInstances(host, person, rows);
      return host.IDENTITY.kind === "perspicax" ? host.orgOfferedEngines(visible, person) as CatalogInstance[] : visible as CatalogInstance[];
    },
    computer: (person) => host.desktopLocalModels.mediaEndpoints(person),
    server: (id) => host.registry.get(id),
    ownSpeechServers: (person) => ownModelServerConnections(host.IDENTITY.kind === "perspicax", person),
    orgMeansForMembers,
  });
  // #8129: the decision model's local sources are the installation's, read
  // from the same list: its declared model servers and, on a solo
  // installation, this computer's. In an organization nobody in particular
  // asks, so no member's computer and no member's own server is listed.
  setDeciderLocalSources((list) => {
    const organization = host.IDENTITY.kind === "perspicax";
    const person = organization ? null : host.localPrincipalId() ?? "solo";
    return mediaSourcesFor.announced(person, "decision", undefined, { list, everyModel: true, installation: true })
      .map((source) => carryKey({ id: source.id, model: source.model, server: source.server ?? (source.payer === "computer" ? "" : source.label), baseUrl: source.baseUrl, ...(source.payer === "computer" ? { grant: true } : {}) }, source));
  });
  const imagePeople: ImagePeople = {
    organization: host.IDENTITY.kind === "perspicax",
    person: imagePersonOf,
    ownKey: (principalId, provider) => {
      const owner = host.IDENTITY.kind === "perspicax" ? host.providerAccountOwner(principalId) : undefined;
      return owner ? host.providerAccounts.resolve(owner, provider) : Promise.resolve({ ok: false as const, error: "no_key" as const });
    },
    soloKey: (provider) => host.providerAccounts.key(undefined, provider),
    account: (person) => host.grokAccountTokenOf(person),
    // #5200: the organization's Grok account on the image chain, after the
    // person's keys and before the organization's key (same consent as the key)
    orgAccount: async () => {
      if (host.IDENTITY.kind !== "perspicax") return undefined;
      const access = await host.orgGrokAccountAccess();
      return access.ok ? access.accessToken : undefined;
    },
    imageGen: () => host.cfg.imageGen,
    mediaSources: (person, context) => mediaSourcesFor(person, "images", context),
    organizationMediaAllowed: orgMeansForMembers,
    organizationXaiGiven: (principalId) => host.orgXaiMediaGiven("image", principalId),
    organizationXaiKey: () => host.cfg.xai?.key,
  };
  const notice = (threadId: string, used: ChatImageCredential, language?: ImageLanguage) =>
    host.publishVoiceNotice(threadId, imageWord(language, "computerFallback", { provider: imageProviderLabel(used, language) }));
  /** The avatar, banner and profile preview use the same person's image chain as the chat. */
  async function orgAvatarImageConfig(principalId: string | null, threadId?: string): Promise<AvatarImageConfig | null> {
    const given = host.IDENTITY.kind !== "perspicax" || (orgMeansForMembers() && host.orgXaiMediaGiven("image", principalId));
    const credentials = await personImageCredentials(imagePeople, principalId);
    if (!given && Array.isArray(credentials) && !credentials.length && avatarImageStatus(host.cfg).provider === "xai") return null;
    return {
      imageGen: host.cfg.imageGen, ...(given ? { xai: host.cfg.xai } : {}), credentials, refusalText: voiceRefusalText,
      language: personLanguageCode(host.languageOfPerson(principalId)),
      chain: { who: principalId ?? "solo", refusals: imageKeyRefusals, organization: host.IDENTITY.kind === "perspicax", log: (line) => console.warn(line),
        ...(threadId ? { notice: (used) => notice(threadId, used, personLanguageCode(host.languageOfPerson(principalId))) } : {}) },
    };
  }

  const imageRoute = createImageInternalRoutes({
    owner: (capability) => {
      if (!host.connectorThread(capability.botId, capability.threadId)) return null;
      return host.turnMediaPrincipal(capability.threadId) ?? (host.IDENTITY.kind !== "perspicax" ? host.localPrincipalId() ?? "solo" : null);
    },
    refusals: imageKeyRefusals,
    refusalText: voiceRefusalText,
    // #5223: a refusal is said in the language of the person the turn is for
    language: (capability) => personLanguageCode(host.languageOfPerson(host.turnMediaPrincipal(capability.threadId))),
    log: (line) => console.warn(line),
    notice,
    credentials: ({ botId, threadId }, owner) => personImageCredentials(imagePeople, owner, { botId, threadId }),
    image: async (capability, reference) => {
      const message: { text?: string; attachments?: Array<{ kind: string; path: string }> } | null = host.videoInputMessage(capability);
      const candidates = [
        ...(message?.attachments?.filter(item => item.kind === "image").map(item => item.path) ?? []),
        ...messageAttachmentTags(message?.text ?? "").filter(item => item.kind === "image").map(item => item.path),
      ];
      const path = reference === undefined ? candidates.at(-1) : candidates.find(path => path === reference || `/api/attachments/${basename(path)}` === reference);
      if (!path || dirname(path) !== ATTACHMENTS_DIR) return null;
      const image = readAttachment(basename(path));
      if (!image || !["image/png", "image/jpeg", "image/webp"].includes(image.mime)) return null;
      return { bytes: image.bytes, mime: image.mime };
    },
    append: (capability, attachment) => {
      const from = host.store.bot(capability.botId);
      const source = host.connectorThread(capability.botId, capability.threadId);
      if (!from || !source) return;
      host.store.appendMessage(capability.threadId, {
        role: "bot", kind: "text", text: "", attachments: [attachment],
        ...(source.group ? { from: { botId: from.id, name: from.name, color: from.color } } : {}),
      });
    },
  });
  return { mediaSourcesFor, imagePeople, imageKeyRefusals, orgAvatarImageConfig, imageRoute };
}
