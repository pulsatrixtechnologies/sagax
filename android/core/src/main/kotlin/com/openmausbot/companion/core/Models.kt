package com.openmausbot.companion.core

import java.net.URI
import java.util.Base64
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.descriptors.element
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put

/** The one JSON configuration used for every sidecar payload. */
val CompanionJson = Json {
    ignoreUnknownKeys = true
}

@Serializable
data class SkillRequestCardData(
    val version: Int,
    val requestId: String,
    val botId: String,
    val threadId: String,
    val stagedId: String,
    val action: String,
    val name: String,
    val gist: String,
    /** Optional so approval cards persisted by older desktop builds still decode. */
    val source: String? = null,
    /** The exact, secret-scrubbed instructions the approval enables. */
    val preview: String? = null,
    val sha256: String? = null,
    val warnings: List<String> = emptyList(),
    val createdAt: Long,
) {
    /**
     * A current client echoes this hash only after it can show the complete proposal. Legacy or
     * malformed cards remain visible but deny-only.
     */
    val reviewedSha256: String?
        get() = sha256?.takeIf { hash ->
            !preview.isNullOrEmpty() && hash.length == 64 && hash.all { character ->
                character in '0'..'9' || character in 'a'..'f' || character in 'A'..'F'
            }
        }
}

/** What the phone reads of a routine card (shared/routine-request.ts). */
@Serializable
data class RoutineRequestCardData(
    /** The print of what the card shows, sent back by a screen that had the whole request in view. */
    val shown: String? = null,
    /** Confirmed only once the whole request was read: the routine gets its bot's saved logins and keys. */
    val reviewFirst: Boolean? = null,
    val operation: Operation? = null,
) {
    @Serializable
    data class Operation(val action: String? = null)
}

@Serializable
data class OptionCard(
    val title: String,
    val subtitle: String,
    val options: List<String>,
    val answered: String? = null,
    val dismissed: Boolean? = null,
    val requestId: String? = null,
    val tool: String? = null,
    val held: String? = null,
    val allowKey: String? = null,
    /** Learned skills require a complete, hash-bound review before approval. */
    val skillRequest: SkillRequestCardData? = null,
    val routineRequest: RoutineRequestCardData? = null,
    /**
     * The model's own questions and options (Claude's `AskUserQuestion`).
     * Present only on a structured ask; every other card leaves it null.
     */
    val questionRequest: QuestionRequestCardData? = null,
    /**
     * What an answered question was answered WITH. `answered` only records the
     * behavior once the harness settles a live ask, so without this a settled
     * question card would read "answer" instead of the reply.
     */
    val answeredText: String? = null,
    /**
     * Terminal: the proposal went stale while open. The computer clears its
     * options and nothing can answer it; a fresh proposal is needed.
     */
    val expired: Boolean? = null,
    /**
     * On a card whose words become the person's with their yes: how many characters of its text that
     * yes covers. The answer says it showed them (`shown`), else the computer takes it for none of them.
     */
    val wholeText: Int? = null,
) {
    val isPending: Boolean get() =
        requestId != null && answered == null && dismissed != true && expired != true
    val isPermission: Boolean get() = tool != null

    /**
     * What this card needs read whole before it is confirmed: its print, empty when the computer
     * sent none (it then refuses the answer). Null on every other card.
     */
    val reviewPrint: String?
        get() = routineRequest?.takeIf { it.reviewFirst == true }?.let { it.shown.orEmpty() }

    /** A surface that cannot show the whole request opens the chat instead of answering. */
    val readBeforeAnswer: Boolean get() = readBeforeAnswer(draws = null)

    /** The same for a surface that [draws] some text whole: it answers when that holds all that a yes covers. */
    fun readBeforeAnswer(draws: String?): Boolean =
        skillRequest != null || reviewPrint != null ||
            (wholeText != null && (draws == null || !draws.onOneLine().contains(subtitle.onOneLine())))

    private fun String.onOneLine(): String = trim().replace(Regex("\\s+"), " ")

    /**
     * A structured ask draws its own card: the model posed real questions with
     * real options, and a flat row of buttons cannot say which question a tap
     * answered.
     */
    val questions: List<AskQuestion> get() = questionRequest?.questions.orEmpty()

    fun responseBehavior(choice: String): String = responseBehavior(choice, isPermission)

    fun shouldRememberPermission(choice: String): Boolean =
        isPermission && allowKey != null && choice.trim().equals("Always allow", ignoreCase = true)

    companion object {
        fun responseBehavior(choice: String, isPermission: Boolean): String = when {
            !isPermission -> "answer"
            isRefusal(choice) -> "deny"
            else -> "allow"
        }

        fun isRefusal(choice: String): Boolean = choice.trim().lowercase() in
            setOf("deny", "cancel", "dismiss")
    }
}

@ConsistentCopyVisibility
data class NotificationTarget private constructor(
    val botId: String,
    val threadId: String,
) {
    fun requiresTaskSwitch(activeThreadId: String): Boolean = threadId != activeThreadId

    companion object {
        fun from(botId: String?, threadId: String?): NotificationTarget? {
            if (botId.isNullOrBlank() || threadId.isNullOrBlank()) return null
            return NotificationTarget(botId, threadId)
        }

        fun from(payload: Map<String, String>): NotificationTarget? =
            from(payload["botId"], payload["threadId"])
    }
}

@Serializable
data class ToolActivity(
    val name: String,
    val ok: Boolean? = null,
    val spoken: String? = null,
    val setup: Boolean? = null,
    /**
     * The failed turn's Claude Code CLI is too old for the chosen model.
     * The phone offers to run Claude's updater on the computer, or shows
     * the command to run by hand. Older computers omit it.
     */
    val claudeUpdate: Boolean? = null,
    /**
     * What the call produced, where the computer chose to send it: today a
     * finished teammate's report on its "… replied" chip, at most 2000
     * characters and already redacted. Older computers omit it.
     */
    val output: String? = null,
    /** Short command or title the chat shows on the chip. Older computers omit it. */
    val summary: String? = null,
    /** Bounded, redacted arguments preview. Older computers omit it. */
    val input: String? = null,
    /** How long the call ran, in milliseconds. Older computers omit it. */
    val durationMs: Double? = null,
    /** Files the call wrote or touched. Older computers omit it. */
    val files: List<String>? = null,
)

/**
 * A compaction record: from this message on, rebuilds of the thread's
 * context carry [summary] instead of the earlier messages.
 */
@Serializable
data class Compaction(
    val summary: String,
    val tokensBefore: Int,
) {
    val chipText: String
        get() = "Context compacted · ${"%,d".format(tokensBefore)} tokens summarised"
}

/**
 * The thread an activity chip opened — "Opened thread #Title on Scout" — so
 * the phone can go there. Newer computers only; a chip without one is just a
 * receipt.
 */
@Serializable
data class ThreadRef(
    val botId: String,
    val threadId: String,
    val title: String,
)

@Serializable
data class Sender(
    val botId: String,
    val name: String,
    val color: String,
)

@Serializable
data class Reaction(val emoji: String, val by: String)

@Serializable
data class CommChip(
    val groupId: String,
    val withBotId: String,
    val withName: String,
    val withColor: String,
)

@Serializable
data class Message(
    val id: String,
    /** A line that lost its role is nobody's of this server. */
    val role: Role = Role.OUTSIDE,
    val kind: Kind,
    val at: Double,
    val text: String? = null,
    val card: OptionCard? = null,
    val tool: ToolActivity? = null,
    val threadRef: ThreadRef? = null,
    /** `kind == COMPACTION`: the record itself. */
    val compaction: Compaction? = null,
    /** `kind == ROUTINE_RUN`: the run, patched in place as it moves. */
    val routineRun: RoutineRunCard? = null,
    val parentId: String? = null,
    val from: Sender? = null,
    val reactions: List<Reaction>? = null,
    val comm: CommChip? = null,
    val hasImage: Boolean? = null,
    /** screen messages: a finished session's last frame (#9883). */
    val finalCapture: Boolean? = null,
    val png: String? = null,
    val mime: String? = null,
    /** Agent-generated images on text replies, including late message patches. */
    val attachments: List<MessageImageAttachment>? = null,
    /**
     * A user line the engine took INTO the turn that was already running,
     * rather than one that started a turn of its own.
     */
    val steered: Boolean? = null,
    /**
     * The steer-queue entry this user line drained from. It is how a client
     * showing the held message knows which row to retire when the real line
     * finally lands.
     */
    val queueId: String? = null,
    /** Completed provider turns can fold narration without guessing which reply is final. */
    val turnId: String? = null,
    val turnTerminal: Boolean? = null,
    /**
     * "api" for a user line that arrived through the computer's HTTP API,
     * "call" for a request the person spoke on a Live call. Last positional
     * field on purpose: tests build messages positionally. `attention` stays
     * after it, with a default, so those calls keep their meaning.
     */
    val via: String? = null,
    /** Items only the person can do. Present: a routine row stays (#3990). */
    val attention: JsonElement? = null,
    /** Who sent a user line. Read its name through [authorName]. */
    val sender: MessageAuthor? = null,
    val application: String? = null,
) {
    @Serializable(with = MessageKindSerializer::class)
    enum class Kind { TEXT, OPTIONS, ACTIVITY, SCREEN, DIGEST, COMPACTION, ROUTINE_RUN, UNKNOWN }

    @Serializable(with = MessageRoleSerializer::class)
    enum class Role {
        BOT, USER,

        /** Nobody of this server wrote it ([OutsideLine]). */
        OUTSIDE,
    }
}

object MessageKindSerializer : KSerializer<Message.Kind> {
    override val descriptor = PrimitiveSerialDescriptor("Message.Kind", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): Message.Kind = when (decoder.decodeString()) {
        "text" -> Message.Kind.TEXT
        "options" -> Message.Kind.OPTIONS
        "activity" -> Message.Kind.ACTIVITY
        "screen" -> Message.Kind.SCREEN
        "digest" -> Message.Kind.DIGEST
        "compaction" -> Message.Kind.COMPACTION
        "routine.run" -> Message.Kind.ROUTINE_RUN
        else -> Message.Kind.UNKNOWN
    }

    override fun serialize(encoder: Encoder, value: Message.Kind) {
        encoder.encodeString(if (value == Message.Kind.ROUTINE_RUN) "routine.run" else value.name.lowercase())
    }
}

object MessageRoleSerializer : KSerializer<Message.Role> {
    override val descriptor = PrimitiveSerialDescriptor("Message.Role", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): Message.Role = when (decoder.decodeString()) {
        "user" -> Message.Role.USER
        "bot" -> Message.Role.BOT
        // one this app cannot place is neither yours nor the bot's
        else -> Message.Role.OUTSIDE
    }

    override fun serialize(encoder: Encoder, value: Message.Role) {
        encoder.encodeString(value.name.lowercase())
    }
}

@Serializable
data class ModelSelection(
    val instanceId: String,
    val model: String,
    /**
     * Optional reasoning effort passed through to engines that support it.
     * Older computers omit this field, which means the engine default — and a
     * null here is *omitted* on the wire, never sent as `null`, so an old
     * server's validator does not see a field it does not know.
     */
    val effort: String? = null,
)

/**
 * The bot that opened a thread, on itself or on a teammate. Absent — which is
 * every thread from an older computer — means the person opened it.
 */
@Serializable
data class ThreadOpener(
    val botId: String,
    val name: String,
    val delegationId: String? = null,
    val at: Double,
)

/**
 * The bot that closed a thread with close_thread, once its result was read.
 * Absent means the thread is open; the computer clears it the moment a new
 * turn starts there, so a reopened thread simply loses the stamp.
 */
@Serializable
data class ThreadCloser(
    val botId: String,
    val name: String,
    val at: Double,
)

/** A folder within one bot, in the order saved on the computer. */
@Serializable
data class BotProject(val id: String, val name: String, val emoji: String? = null)

@Serializable
data class BotTask(
    val threadId: String,
    val title: String,
    val createdAt: Double,
    val modelSelection: ModelSelection? = null,
    val activity: String? = null,
    val busy: Boolean? = null,
    /** This thread's own turn is done and a dispatched teammate has not
     * settled yet (#1223): a wait, never work. Newer harnesses only. */
    val waitingOnTeammate: Boolean? = null,
    val unread: Boolean? = null,
    val approvalMode: String? = null,
    val autoApprove: Boolean? = null,
    val alwaysAllow: List<String>? = null,
    val projectId: String? = null,
    val openedBy: ThreadOpener? = null,
    val closedBy: ThreadCloser? = null,
    /** The person put this thread away. Present means archived — a stamp of
     * 0 is still archived, because the task API accepts any epoch number. */
    val archivedAt: Double? = null,
    /** Bot-only internal execution. Keep it addressable, but out of thread pickers. */
    val routineRunId: String? = null,
    /** The person pinned this thread above the update-ordered list. */
    val pinned: Boolean? = null,
    /** Newest message time. Absent on older computers; the list uses createdAt. */
    val updatedAt: Double? = null,
    /**
     * Asleep until: 0 is the "until new activity" sentinel and never ticks,
     * while a future epoch-milliseconds timestamp sleeps only until it
     * passes. The server drops expired snoozes from snapshots; the phone
     * still checks the clock, because a live stream never refreshes one.
     */
    val snoozedUntil: Double? = null,
    /**
     * The computer's answer: a picture sent to this thread is read, by the
     * model it runs on or by its bot's photo model. Absent on an older
     * computer ([PictureSupport]).
     */
    val picturesAccepted: Boolean? = null,
)

/** The time the thread list sorts and stamps by. */
val BotTask.listStamp: Double
    get() = updatedAt ?: createdAt

/** The thread list's quiet second line, worded as the desktop words it. */
val BotTask.openedByLabel: String?
    get() = openedBy?.let { "opened by ${it.name}" }

/** A bot closed this thread and nothing has happened there since. */
val BotTask.isClosed: Boolean
    get() = closedBy != null

/** Archived is the presence of the stamp, not its value: archivedAt 0 counts. */
val BotTask.isArchived: Boolean
    get() = archivedAt != null

/**
 * Snoozed means asleep right now: 0 is the "until new activity" sentinel and
 * sleeps until woken, while a timestamp sleeps only until it passes
 * (`isSnoozed` in `SidebarThreadRow.tsx`).
 */
fun BotTask.isSnoozed(now: Long = System.currentTimeMillis()): Boolean =
    snoozedUntil != null && (snoozedUntil == 0.0 || snoozedUntil > now)

/**
 * The one line under a title: who closed it once a bot has, "Archived" while
 * it stays filed away, "Snoozed" while it sleeps, otherwise who opened it,
 * otherwise nothing. Closed wins because it is the newer fact; archived and
 * snoozed win over the opener because they explain why the row sits where
 * it does.
 */
fun BotTask.bylineLabel(now: Long = System.currentTimeMillis()): String? =
    when {
        closedBy != null -> "closed by ${closedBy.name}"
        isArchived -> "Archived"
        isSnoozed(now) -> "Snoozed"
        else -> openedByLabel
    }

@Serializable
data class Bot(
    val id: String,
    val threadId: String,
    val name: String,
    val title: String,
    val description: String,
    val notifications: Boolean,
    val color: String,
    val unread: Boolean,
    val modelSelection: ModelSelection,
    val createdAt: Double,
    val avatarUrl: String? = null,
    val avatarCrop: AvatarCrop? = null,
    val busy: Boolean? = null,
    val activity: String? = null,
    /** A dispatched teammate has not settled; the bot waits, it does not work. */
    val waitingOnTeammate: Boolean? = null,
    val pinned: Boolean? = null,
    val hidden: Boolean? = null,
    /** Desktop sidebar section. Missing or blank means the built-in Bots area. */
    val section: String? = null,
    val chiefOfStaff: Boolean? = null,
    /** ask, auto, full, or custom; null when paired to an older harness. */
    val approvalMode: String? = null,
    val autoApprove: Boolean? = null,
    val alwaysAllow: List<String>? = null,
    val computer: String? = null,
    val cloudBackend: String? = null,
    val speakReplies: Boolean? = null,
    val voice: String? = null,
    val mascotExpression: String? = null,
    /**
     * Which body from the mascot body catalog this bot wears. Absent (an older
     * harness included) means the shipped `cursor` silhouette.
     */
    val mascotBody: String? = null,
    val tasks: List<BotTask>? = null,
    val messages: List<Message>? = null,
    val activeLeafId: String? = null,
    val hasMore: Boolean? = null,
    val projects: List<BotProject>? = null,
    /** Organization server: whose bot this is. Absent on a solo server. */
    val ownerUserId: String? = null,
    /**
     * The computer's answer: a picture sent to this bot's conversation is
     * read, by the model it runs on or by its photo model. Absent on an
     * older computer ([PictureSupport]).
     */
    val picturesAccepted: Boolean? = null,
)

/** Project only task-local controls; the original fleet record stays profile-global. */
fun Bot.forTask(requestedThreadId: String): Bot? {
    val task = tasks?.firstOrNull { it.threadId == requestedThreadId }
    if (task == null) return takeIf { threadId == requestedThreadId }
    val selected = threadId == requestedThreadId
    return copy(
        threadId = requestedThreadId,
        modelSelection = task.modelSelection ?: modelSelection,
        busy = task.busy ?: if (selected) busy else false,
        activity = task.activity ?: if (selected) activity else null,
        waitingOnTeammate = task.waitingOnTeammate ?: if (selected) waitingOnTeammate else null,
        unread = task.unread ?: if (selected) unread else false,
        approvalMode = task.approvalMode ?: task.autoApprove?.let { if (it) "auto" else "ask" } ?: approvalMode,
        autoApprove = task.autoApprove ?: autoApprove,
        alwaysAllow = task.alwaysAllow ?: alwaysAllow,
        messages = if (selected) messages else null,
        activeLeafId = if (selected) activeLeafId else null,
        hasMore = if (selected) hasMore else null,
    )
}

@Serializable(with = AvatarCropSerializer::class)
enum class AvatarCrop { MASCOT, CIRCLE, ROUNDED, SQUARE }

object AvatarCropSerializer : KSerializer<AvatarCrop> {
    override val descriptor = PrimitiveSerialDescriptor("AvatarCrop", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): AvatarCrop {
        val raw = decoder.decodeString()
        return AvatarCrop.entries.firstOrNull { it.name.lowercase() == raw }
            ?: AvatarCrop.MASCOT
    }

    override fun serialize(encoder: Encoder, value: AvatarCrop) {
        encoder.encodeString(value.name.lowercase())
    }
}

@Serializable
data class GroupResponder(
    val kind: String,
    val botId: String? = null,
    /** An Auto room's fallback: the lead it had. */
    val fallbackBotId: String? = null,
)

@Serializable
data class Room(
    val id: String,
    val threadId: String,
    val name: String,
    val memberIds: List<String>,
    val defaultResponder: GroupResponder,
    val bulletin: String,
    val unread: Boolean,
    val createdAt: Double,
    val dm: Boolean? = null,
    /** Desktop sidebar section. Missing or blank means the built-in Channels area. */
    val section: String? = null,
    val busyBotId: String? = null,
    /**
     * True for the whole orchestrated run — routing, members queued behind a
     * busy speaker, hand-offs — not just while [busyBotId] names a speaker.
     */
    val working: Boolean? = null,
    /** Independent user conversations in this channel. DMs omit this field. */
    val tasks: List<BotTask>? = null,
    val messages: List<Message>? = null,
    val hasMore: Boolean? = null,
    /** Organization server: who owns the room's settings. */
    val ownerId: String? = null,
    /** People in this room, beside the bots. Absent on a bot-to-bot room. */
    val humanIds: List<String>? = null,
    /** A room: @all notifies every person in it. */
    val mentionAll: Boolean? = null,
    /** Shared working folder for every member's shell and file tools. */
    val cwd: String? = null,
    /** Organization server: a direct conversation between two people. */
    val peopleDm: Boolean? = null,
    /**
     * The computer's answer per member bot: it reads a picture with the
     * model it runs on. Only the boolean is sent. Absent on an older
     * computer ([PictureSupport]).
     */
    val memberImageSupport: Map<String, Boolean>? = null,
)

@Serializable(with = FleetSerializer::class)
data class Fleet(
    val bots: List<Bot>,
    val groups: List<Room>,
    /**
     * Held sends for every bot thread, the same snapshot the bot.queued
     * frames carry. Older computers omit it; a missing or unreadable field
     * reads as absent, never as an empty queue.
     */
    val botQueuedMessages: Map<String, List<QueuedSend>>? = null,
)

object FleetSerializer : KSerializer<Fleet> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("Fleet")

    override fun deserialize(decoder: Decoder): Fleet {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("Fleet can only be decoded from JSON")
        val objectValue = input.decodeJsonElement().jsonObject

        fun <T> lossyArray(name: String, decode: (kotlinx.serialization.json.JsonElement) -> T): List<T> {
            val element = objectValue[name] ?: return emptyList()
            if (element is JsonNull) return emptyList()
            val array = element as? JsonArray
                ?: throw SerializationException("Fleet.$name must be an array")
            return array.mapNotNull { runCatching { decode(it) }.getOrNull() }
        }

        return Fleet(
            bots = lossyArray("bots") { input.json.decodeFromJsonElement(Bot.serializer(), it) },
            groups = lossyArray("groups") { input.json.decodeFromJsonElement(Room.serializer(), it) },
            // One malformed entry must not cost the whole fleet: the roster
            // is worth more than the queue note beside it.
            botQueuedMessages = runCatching {
                objectValue["botQueuedMessages"]?.jsonObject?.mapValues { (_, entries) ->
                    entries.jsonArray.mapNotNull { element ->
                        runCatching { element.jsonObject.queuedSendOrNull() }.getOrNull()
                    }
                }
            }.getOrNull(),
        )
    }

    override fun serialize(encoder: Encoder, value: Fleet) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("Fleet can only be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            put("bots", JsonArray(value.bots.map { output.json.encodeToJsonElement(Bot.serializer(), it) }))
            put("groups", JsonArray(value.groups.map { output.json.encodeToJsonElement(Room.serializer(), it) }))
            value.botQueuedMessages?.let { queues ->
                put("botQueuedMessages", buildJsonObject {
                    queues.forEach { (threadId, sends) ->
                        put(threadId, JsonArray(sends.map { it.toJsonObject() }))
                    }
                })
            }
        })
    }
}

@Serializable
data class ThreadPage(val messages: List<Message>, val hasMore: Boolean? = null, val activeLeafId: String? = null)

@Serializable
data class SearchHit(
    val threadId: String,
    val messageId: String,
    val at: Double,
    val role: Message.Role = Message.Role.OUTSIDE,
    val kind: Message.Kind,
    val snippet: String,
    val matchStart: Int,
    val matchLength: Int,
    val botId: String? = null,
    val groupId: String? = null,
    val name: String,
    val task: String? = null,
    val onActivePath: Boolean,
    /** Who said it, when the computer names them. */
    val from: String? = null,
) {
    val id: String get() = "$threadId:$messageId"
}

data class TranscriptExport(val data: ByteArray, val filename: String, val contentType: String)

@Serializable
data class PairedDevice(
    val id: String,
    val name: String,
    val createdAt: Double,
    val lastSeenAt: Double,
)

@Serializable(with = PairResponseSerializer::class)
data class PairResponse(
    val token: String,
    val device: PairedDevice,
    val serverName: String,
    val hosts: List<String>? = null,
    val endpoints: List<CompanionEndpoint>? = null,
)

/**
 * Pairing has already minted the durable token by the time this body arrives. Endpoint metadata
 * is therefore lossy per element: a future kind or malformed advisory route cannot discard the
 * usable token and legacy host fields beside it.
 */
object PairResponseSerializer : KSerializer<PairResponse> {
    override val descriptor: SerialDescriptor = JsonObject.serializer().descriptor

    override fun deserialize(decoder: Decoder): PairResponse {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("PairResponse must be decoded from JSON")
        val value = input.decodeJsonElement() as? JsonObject
            ?: throw SerializationException("PairResponse must be a JSON object")
        val json = input.json
        val token = json.decodeFromJsonElement<String>(
            value["token"] ?: throw SerializationException("PairResponse.token is required"),
        )
        val device = json.decodeFromJsonElement<PairedDevice>(
            value["device"] ?: throw SerializationException("PairResponse.device is required"),
        )
        val serverName = json.decodeFromJsonElement<String>(
            value["serverName"] ?: throw SerializationException("PairResponse.serverName is required"),
        )
        val hosts = value["hosts"]?.takeUnless { it is JsonNull }?.let {
            json.decodeFromJsonElement<List<String>>(it)
        }
        val endpoints = when (val element = value["endpoints"]) {
            null -> null
            is JsonArray -> element.mapNotNull { candidate ->
                runCatching { json.decodeFromJsonElement<CompanionEndpoint>(candidate) }.getOrNull()
            }
            // The field is advisory and the token already exists. A malformed container is
            // discarded just like malformed entries, but is handled explicitly rather than
            // becoming an empty array through a nullable cast.
            else -> emptyList()
        }
        return PairResponse(token, device, serverName, hosts, endpoints)
    }

    override fun serialize(encoder: Encoder, value: PairResponse) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("PairResponse must be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            put("token", value.token)
            put("device", output.json.encodeToJsonElement(value.device))
            put("serverName", value.serverName)
            value.hosts?.let { put("hosts", output.json.encodeToJsonElement(it)) }
            value.endpoints?.let { put("endpoints", output.json.encodeToJsonElement(it)) }
        })
    }
}

/** Non-secret connection snapshot returned by GET /api/companion/endpoints. */
@Serializable(with = CompanionConnectionMetadataSerializer::class)
data class CompanionConnectionMetadata(
    val serverName: String,
    val hosts: List<String>? = null,
    val endpoints: List<CompanionEndpoint>,
)

/**
 * Refresh metadata also drops malformed individual routes, but unlike PairResponse it is a
 * replacement snapshot. With no usable route the whole response is rejected so callers retain
 * their last known-good connection.
 */
object CompanionConnectionMetadataSerializer : KSerializer<CompanionConnectionMetadata> {
    override val descriptor: SerialDescriptor = JsonObject.serializer().descriptor

    override fun deserialize(decoder: Decoder): CompanionConnectionMetadata {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("Companion connection metadata must be JSON")
        val value = input.decodeJsonElement() as? JsonObject
            ?: throw SerializationException("Companion connection metadata must be a JSON object")
        val json = input.json
        val serverName = json.decodeFromJsonElement<String>(
            value["serverName"]
                ?: throw SerializationException("Companion connection metadata needs serverName"),
        )
        val hosts = value["hosts"]?.takeUnless { it is JsonNull }?.let {
            json.decodeFromJsonElement<List<String>>(it)
        }
        val decoded = (value["endpoints"] as? JsonArray).orEmpty().mapNotNull { element ->
            runCatching { json.decodeFromJsonElement<CompanionEndpoint>(element) }.getOrNull()
        }
        val endpoints = decoded.withIndex()
            .sortedWith(compareBy<IndexedValue<CompanionEndpoint>> { it.value.priority }.thenBy { it.index })
            .map { it.value }
            .distinctBy { it.url }
            .take(8)
        if (endpoints.isEmpty()) {
            throw SerializationException(
                "Companion endpoint metadata must contain at least one valid route.",
            )
        }
        return CompanionConnectionMetadata(serverName, hosts, endpoints)
    }

    override fun serialize(encoder: Encoder, value: CompanionConnectionMetadata) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("Companion connection metadata must be JSON")
        output.encodeJsonElement(buildJsonObject {
            put("serverName", value.serverName)
            value.hosts?.let { put("hosts", output.json.encodeToJsonElement(it)) }
            put("endpoints", output.json.encodeToJsonElement(value.endpoints))
        })
    }
}

@Serializable(with = CloudDesktopSessionSerializer::class)
data class CloudDesktopSession(val url: URI)

object CloudDesktopSessionSerializer : KSerializer<CloudDesktopSession> {
    @Serializable
    private data class Wire(@SerialName("joinUrl") val joinUrl: String)

    override val descriptor: SerialDescriptor = Wire.serializer().descriptor

    override fun deserialize(decoder: Decoder): CloudDesktopSession {
        val raw = Wire.serializer().deserialize(decoder).joinUrl
        val parsed = runCatching { URI(raw) }.getOrNull()
        if (parsed == null || !parsed.scheme.equals("https", ignoreCase = true) || parsed.host.isNullOrEmpty()) {
            throw SerializationException("Cloud desktop URL must be HTTPS with a host")
        }
        return CloudDesktopSession(parsed)
    }

    override fun serialize(encoder: Encoder, value: CloudDesktopSession) {
        Wire.serializer().serialize(encoder, Wire(value.url.toASCIIString()))
    }
}

@Serializable
data class ProviderSnapshot(
    val state: String,
    val reason: String? = null,
    val authenticated: Boolean? = null,
    val version: String? = null,
) {
    val isAvailable: Boolean get() = state == "available"
}

@Serializable
data class ModelOption(val id: String, val label: String)

@Serializable
data class ModelCatalog(
    @SerialName("default") val defaultModel: String,
    val options: List<ModelOption>,
)

@Serializable
data class Instance(
    val instanceId: String,
    val driverKind: String,
    val displayName: String? = null,
    val snapshot: ProviderSnapshot,
    val models: ModelCatalog,
    /** Older computers omit capabilities; omission is intentionally not permission. */
    val capabilities: InstanceCapabilities? = null,
) {
    val id: String get() = instanceId
}

/**
 * The small, phone-safe part of an engine's capabilities. Missing capabilities
 * or effort levels mean the engine offers no reasoning control.
 */
@Serializable
data class InstanceCapabilities(
    val images: Boolean? = null,
    val effortLevels: List<String>? = null,
    /**
     * The engine can take a message into a turn that is already running.
     * Engines without it hold mid-turn sends until the turn settles, which is
     * a different promise and deserves different words in the composer.
     */
    val queueing: Boolean? = null,
)

@Serializable
data class InstanceList(val instances: List<Instance>)

/**
 * Which engine actually speaks. `VoiceProvider` in `server/tts/index.ts`;
 * [wire] is the exact string the config write carries, and [fromWire] applies
 * the server's own fallback: a missing field — an older desktop that predates
 * the choice — and a provider this build has never heard of both mean
 * ElevenLabs, keeping an unrecognised engine from being explained with copy
 * written for a different one.
 */
enum class VoiceProvider(val wire: String) {
    ELEVENLABS("elevenlabs"),
    FISH("fish"),
    SYSTEM("system"),
    CHATTERBOX("chatterbox");

    companion object {
        fun fromWire(value: String?): VoiceProvider = entries.firstOrNull { it.wire == value } ?: ELEVENLABS
    }
}

@Serializable
data class ConfigFlag(
    val configured: Boolean,
    val apiKeyConfigured: Boolean? = null,
    val ready: Boolean? = null,
    val voice: String? = null,
    /**
     * The voice engine, absent on desktops older than the built-in provider.
     * Read it through `ConfigStatus.voiceProvider`, which applies the
     * server's own fallback; nothing should compare this string directly.
     */
    val provider: String? = null,
)

@Serializable
data class Profile(val name: String, val email: String)

/**
 * The one Live call a paired computer runs — `LiveCallState` in
 * `shared/wire.ts`, as `GET /api/live/call`, the `live.call` frame and the
 * 409 `activeCall` body carry it. Never carries the key or any speech.
 */
@Serializable
data class LiveCallState(
    val callId: String,
    val botId: String,
    val threadId: String,
    /** "desktop", "ios" or "android": which app holds the microphone. Display only. */
    val client: String,
    val voice: String = "",
    /** Epoch milliseconds, the harness's `Date.now()`; a Double like [Message.at]. */
    val startedAt: Double,
    val status: LiveCallStatus,
    val endReason: String? = null,
    /** Short and user-facing; present when the call ended on a problem. */
    val error: String? = null,
) {
    /**
     * Anything but `ended`, a status this build has never heard of included:
     * the harness says `ended` when a call is over, and guessing that early
     * would hide the bar, and its Hang up, for a call still on the line (the
     * iPhone's rule too).
     */
    val isRunning: Boolean
        get() = status != LiveCallStatus.ENDED
}

/** The same fallback rule as [MessageKindSerializer]: a status this build has never seen must not break a frame. */
@Serializable(with = LiveCallStatusSerializer::class)
enum class LiveCallStatus { CONNECTING, LIVE, ENDING, ENDED, UNKNOWN }

object LiveCallStatusSerializer : KSerializer<LiveCallStatus> {
    override val descriptor = PrimitiveSerialDescriptor("LiveCallStatus", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): LiveCallStatus = when (decoder.decodeString()) {
        "connecting" -> LiveCallStatus.CONNECTING
        "live" -> LiveCallStatus.LIVE
        "ending" -> LiveCallStatus.ENDING
        "ended" -> LiveCallStatus.ENDED
        else -> LiveCallStatus.UNKNOWN
    }

    override fun serialize(encoder: Encoder, value: LiveCallStatus) {
        encoder.encodeString(value.name.lowercase())
    }
}

/** Non-secret Live settings (`LiveSettings` in `shared/wire.ts`). The key never appears here. */
@Serializable
data class LiveSettings(
    /**
     * Sagax: upstream Live calls are off unless the computer runs with
     * SAGAX_LIVE_CALLS=1 (its /api/live routes answer 404 otherwise). Absent on
     * an older harness, which reads as off: the phone offers no Live call.
     */
    val enabled: Boolean = false,
    val configured: Boolean = false,
    val voice: String = "",
    val readTypedReplies: Boolean = true,
    val idleMinutes: Int = 5,
)

/**
 * `PATCH /api/live/settings` body. [CompanionJson] leaves default-valued
 * fields out, so an unset field is absent rather than `null` — the route is
 * strict and would refuse a null.
 */
@Serializable
data class LiveSettingsPatch(
    val voice: String? = null,
    val readTypedReplies: Boolean? = null,
    val idleMinutes: Int? = null,
)

/** The outcome of asking the computer for a Live session. Every other failure throws [APIError]. */
sealed interface LiveCallStart {
    data class Started(val call: LiveCallState, val answerSdp: String) : LiveCallStart

    /** The Mac has no OpenAI key; the phone cannot set one. */
    data class NeedsKey(val message: String) : LiveCallStart

    /** Someone is already on the line, from the device [activeCall] names. */
    data class Busy(val activeCall: LiveCallState, val message: String) : LiveCallStart

    data class NonRetryable(val message: String, val code: String?) : LiveCallStart
}

@Serializable
data class ConfigStatus(
    val box: ConfigFlag? = null,
    val tts: ConfigFlag? = null,
    val imageGen: ConfigFlag? = null,
    val profile: Profile? = null,
    /** Live-call settings; absent on a harness older than Live calls. */
    val live: LiveSettings? = null,
) {
    /**
     * "This engine can speak", not "a key is on file" — under the built-in
     * provider `providerConfigured` in `server/tts/index.ts` reports whether
     * the computer has usable voices, and no credential exists at all. The
     * flag stays provider-neutral; only the reason behind it changes.
     */
    val isTTSConfigured: Boolean
        get() = tts?.configured == true || tts?.apiKeyConfigured == true

    val hasWorkspaceDefaultVoice: Boolean
        get() = !tts?.voice.isNullOrBlank()

    fun canSpeak(agentVoice: String?): Boolean =
        isTTSConfigured && (!agentVoice.isNullOrBlank() || hasWorkspaceDefaultVoice)

    /**
     * `voiceProvider(cfg)` in `server/tts/index.ts`: only a known, exact wire
     * value selects its engine. Everything else falls back to ElevenLabs
     * through [VoiceProvider.fromWire], which is the server's own rule.
     */
    val voiceProvider: VoiceProvider
        get() = VoiceProvider.fromWire(tts?.provider)
}

@Serializable(with = BotProfilePatchSerializer::class)
data class BotProfilePatch(
    val name: String? = null,
    val title: String? = null,
    val description: String? = null,
    val notifications: Boolean? = null,
    val avatarUrl: AvatarURL? = null,
    val avatarCrop: AvatarCrop? = null,
    val voice: String? = null,
    val speakReplies: Boolean? = null,
) {
    sealed interface AvatarURL {
        data class Set(val path: String) : AvatarURL
        data object Clear : AvatarURL
    }
}

object BotProfilePatchSerializer : KSerializer<BotProfilePatch> {
    private val fieldNames = setOf(
        "name",
        "title",
        "description",
        "notifications",
        "avatarUrl",
        "avatarCrop",
        "voice",
        "speakReplies",
    )

    override val descriptor = buildClassSerialDescriptor("BotProfilePatch") {
        element<String>("name", isOptional = true)
        element<String>("title", isOptional = true)
        element<String>("description", isOptional = true)
        element<Boolean>("notifications", isOptional = true)
        element<JsonElement>("avatarUrl", isOptional = true)
        element<String>("avatarCrop", isOptional = true)
        element<String>("voice", isOptional = true)
        element<Boolean>("speakReplies", isOptional = true)
    }

    override fun serialize(encoder: Encoder, value: BotProfilePatch) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("BotProfilePatch can only be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            value.name?.let { put("name", it) }
            value.title?.let { put("title", it) }
            value.description?.let { put("description", it) }
            value.notifications?.let { put("notifications", it) }
            when (val avatarUrl = value.avatarUrl) {
                is BotProfilePatch.AvatarURL.Set -> put("avatarUrl", avatarUrl.path)
                BotProfilePatch.AvatarURL.Clear -> put("avatarUrl", JsonNull)
                null -> Unit
            }
            value.avatarCrop?.let { put("avatarCrop", it.name.lowercase()) }
            value.voice?.let { put("voice", it) }
            value.speakReplies?.let { put("speakReplies", it) }
        })
    }

    override fun deserialize(decoder: Decoder): BotProfilePatch {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("BotProfilePatch can only be decoded from JSON")
        val value = input.decodeJsonElement().jsonObject
        val unknown = value.keys - fieldNames
        if (unknown.isNotEmpty()) {
            throw SerializationException("Unsupported profile field: ${unknown.first()}")
        }

        fun string(name: String): String? {
            val element = value[name] ?: return null
            if (element is JsonNull) throw SerializationException("$name must be a string")
            val primitive = element as? JsonPrimitive
                ?: throw SerializationException("$name must be a string")
            if (!primitive.isString) throw SerializationException("$name must be a string")
            return primitive.content
        }

        fun boolean(name: String): Boolean? {
            val element = value[name] ?: return null
            val primitive = element as? JsonPrimitive
                ?: throw SerializationException("$name must be true or false")
            return primitive.booleanOrNull
                ?: throw SerializationException("$name must be true or false")
        }

        val avatarUrl = when (val element = value["avatarUrl"]) {
            null -> null
            JsonNull -> BotProfilePatch.AvatarURL.Clear
            else -> BotProfilePatch.AvatarURL.Set(string("avatarUrl")!!)
        }
        val crop = string("avatarCrop")?.let { raw ->
            AvatarCrop.entries.firstOrNull { it.name.lowercase() == raw }
                ?: AvatarCrop.MASCOT
        }
        return BotProfilePatch(
            name = string("name"),
            title = string("title"),
            description = string("description"),
            notifications = boolean("notifications"),
            avatarUrl = avatarUrl,
            avatarCrop = crop,
            voice = string("voice"),
            speakReplies = boolean("speakReplies"),
        )
    }
}

@Serializable
data class Voice(
    val id: String,
    val label: String,
    val description: String? = null,
)

@Serializable
data class RoutineSchedule(
    val type: Kind,
    val at: Double? = null,
    val time: String? = null,
    val weekdays: List<Int>? = null,
    val everyMinutes: Int? = null,
    val anchorAt: Long? = null,
) {
    @Serializable(with = RoutineScheduleKindSerializer::class)
    enum class Kind { ONCE, DAILY, INTERVAL, UNKNOWN }

    companion object {
        fun once(atMillis: Double): RoutineSchedule = RoutineSchedule(Kind.ONCE, at = atMillis)

        fun daily(time: String, weekdays: List<Int>): RoutineSchedule =
            RoutineSchedule(Kind.DAILY, time = time, weekdays = weekdays)

        fun interval(everyMinutes: Int, anchorAtMillis: Long): RoutineSchedule =
            RoutineSchedule(
                Kind.INTERVAL,
                everyMinutes = everyMinutes,
                anchorAt = anchorAtMillis,
            )
    }
}

object RoutineScheduleKindSerializer : KSerializer<RoutineSchedule.Kind> {
    override val descriptor = PrimitiveSerialDescriptor("RoutineSchedule.Kind", PrimitiveKind.STRING)

    override fun deserialize(decoder: Decoder): RoutineSchedule.Kind = when (decoder.decodeString()) {
        "once" -> RoutineSchedule.Kind.ONCE
        "daily" -> RoutineSchedule.Kind.DAILY
        "interval" -> RoutineSchedule.Kind.INTERVAL
        else -> RoutineSchedule.Kind.UNKNOWN
    }

    override fun serialize(encoder: Encoder, value: RoutineSchedule.Kind) {
        encoder.encodeString(value.name.lowercase())
    }
}

@Serializable
data class Routine(
    val id: String,
    val name: String,
    val prompt: String,
    val botId: String,
    val runOn: String,
    val enabled: Boolean,
    val schedule: RoutineSchedule,
    /** Legacy calendar/display length retained for older desktop compatibility. */
    val durationMinutes: Int,
    /** Optional execution guard. Missing means the routine has no time limit. */
    val timeoutMinutes: Int? = null,
    val nextRunAt: Double? = null,
    val createdAt: Double,
    val updatedAt: Double,
    /** Team goal: the room this routine belongs to. */
    val groupId: String? = null,
    /** Conversation where completed results are posted. */
    val resultsThreadId: String? = null,
) {
    val runLocation: RoutineRunLocation
        get() = RoutineRunLocation.entries.firstOrNull { it.wireValue == runOn }
            ?: RoutineRunLocation.MAUS

    fun canToggle(atMillis: Double = System.currentTimeMillis().toDouble()): Boolean = when (schedule.type) {
        RoutineSchedule.Kind.DAILY -> true
        RoutineSchedule.Kind.INTERVAL ->
            (schedule.everyMinutes ?: 0) in 5..1_440 && schedule.anchorAt != null
        RoutineSchedule.Kind.ONCE -> (schedule.at ?: Double.NEGATIVE_INFINITY) > atMillis
        RoutineSchedule.Kind.UNKNOWN -> false
    }
}

@Serializable
data class RoutineRun(
    val id: String,
    val routineId: String,
    val routineName: String,
    val prompt: String? = null,
    /** Legacy calendar/display length snapshot. */
    val durationMinutes: Int? = null,
    /** Optional execution-guard snapshot. */
    val timeoutMinutes: Int? = null,
    val botId: String,
    val runOn: String,
    val scheduledFor: Double,
    val status: String,
    val manual: Boolean,
    val triggerSource: String? = null,
    val threadId: String? = null,
    val startedAt: Double? = null,
    val finishedAt: Double? = null,
    val output: String? = null,
    val error: String? = null,
    val createdAt: Double,
    val seenAt: Double? = null,
)

@Serializable
data class RoutineInput(
    val name: String,
    val prompt: String,
    val botId: String,
    val runOn: String = "maus",
    val enabled: Boolean? = null,
    val schedule: RoutineSchedule,
    /** Still required by older paired desktops; it is not the execution timeout. */
    val durationMinutes: Int = 30,
    /** A value replaces the stored limit; null leaves it unchanged on PATCH. */
    val timeoutMinutes: Int? = null,
    /** Interpreted by CompanionClient as an explicit JSON null. */
    @kotlinx.serialization.Transient val clearTimeout: Boolean = false,
    /** Team goal: the room this routine belongs to. */
    val groupId: String? = null,
)

@Serializable
enum class RoutineRunLocation(val wireValue: String) {
    @SerialName("maus")
    MAUS("maus"),

    @SerialName("cloud")
    CLOUD("cloud"),
}

data class RoutineRunAvailability(
    val cloudConfigured: Boolean,
    val cloudInstanceAvailable: Boolean,
) {
    constructor(config: ConfigStatus?, instances: List<Instance>) : this(
        cloudConfigured = config?.box?.configured == true,
        cloudInstanceAvailable = instances.any {
            it.driverKind == "boxAgent" && it.snapshot.isAvailable
        },
    )

    val cloudReady: Boolean get() = cloudConfigured && cloudInstanceAvailable

    fun canSelect(location: RoutineRunLocation, preserving: RoutineRunLocation): Boolean =
        location == RoutineRunLocation.MAUS || cloudReady || preserving == RoutineRunLocation.CLOUD
}

@Serializable
data class APIErrorBody(val error: String)

data class ScreenFrame(val png: String, val mime: String) {
    val data: ByteArray?
        get() = try {
            Base64.getDecoder().decode(png)
        } catch (_: IllegalArgumentException) {
            null
        }
}

@Serializable
data class CreatedBot(val bot: Bot)

@Serializable
data class CreatedRoom(val group: Room)

@Serializable
internal data class SearchResponse(val hits: List<SearchHit>)

@Serializable
internal data class MessageResponse(val message: Message)

@Serializable
internal data class EditResponse(val message: Message? = null)

@Serializable
internal data class ActiveBranchResponse(val activeLeafId: String)

@Serializable
internal data class BotResponse(val bot: Bot)

/** What `POST /api/live/session` says on 201. Refusals decode through [LiveRefusalBody]. */
@Serializable
internal data class LiveSessionResponse(val call: LiveCallState, val transport: LiveTransportAnswer)

@Serializable
internal data class LiveTransportAnswer(val type: String, val sdp: String)

@Serializable
internal data class LiveCallResponse(val call: LiveCallState? = null)

@Serializable
internal data class LiveSettingsResponse(val live: LiveSettings)

/** A structured start-call refusal from the harness. */
@Serializable
internal data class LiveRefusalBody(
    val error: String,
    val needsKey: Boolean? = null,
    val activeCall: LiveCallState? = null,
    val retryable: Boolean? = null,
    val code: String? = null,
)

@Serializable
internal data class RoomResponse(val group: Room)

/** The narrow sidebar organizer route returns just the affected bots. */
@Serializable
internal data class SidebarSectionResponse(val section: String, val bots: List<Bot>)

@Serializable
internal data class VoiceListResponse(val voices: List<Voice>, val error: String? = null)

@Serializable
internal data class AttachmentResponse(val path: String, val mime: String, val bytes: Int)

@Serializable
internal data class FileUploadResponse(val path: String, val name: String, val mime: String, val bytes: Int)

@Serializable
internal data class GeneratedAvatarResponse(val avatarUrl: String, val bot: Bot)

@Serializable
internal data class ClaudeUpdateResponse(val version: String)

@Serializable
data class RoutinesResponse(val routines: List<Routine>, val runs: List<RoutineRun>)

@Serializable
internal data class RoutineResponse(val routine: Routine)

@Serializable
internal data class RoutineRunResponse(val run: RoutineRun)

@Serializable
data class BotOverviewWho(val name: String, val title: String, val blurb: String, val soulLead: String)

@Serializable
data class BotOverviewRecent(val at: Double, val summary: String)

@Serializable(with = BotOverviewSerializer::class)
data class BotOverview(
    val who: BotOverviewWho,
    val does: List<String> = emptyList(),
    val reaches: List<String> = emptyList(),
    val wont: List<String> = emptyList(),
    val recent: List<BotOverviewRecent> = emptyList(),
)

object BotOverviewSerializer : KSerializer<BotOverview> {
    override val descriptor: SerialDescriptor = JsonObject.serializer().descriptor

    override fun deserialize(decoder: Decoder): BotOverview {
        val input = decoder as? JsonDecoder
            ?: throw SerializationException("BotOverview can only be decoded from JSON")
        val value = input.decodeJsonElement() as? JsonObject
            ?: throw SerializationException("BotOverview must be a JSON object")
        val json = input.json

        fun strings(name: String): List<String> =
            runCatching { value[name]?.jsonArray?.map { it.jsonPrimitive.content } ?: emptyList() }
                .getOrDefault(emptyList())

        return BotOverview(
            who = json.decodeFromJsonElement(
                value["who"] ?: throw SerializationException("BotOverview.who is required"),
            ),
            does = strings("does"),
            reaches = strings("reaches"),
            wont = strings("wont"),
            recent = runCatching {
                value["recent"]?.jsonArray?.mapNotNull { entry ->
                    runCatching { json.decodeFromJsonElement<BotOverviewRecent>(entry) }.getOrNull()
                } ?: emptyList()
            }.getOrDefault(emptyList()),
        )
    }

    override fun serialize(encoder: Encoder, value: BotOverview) {
        val output = encoder as? JsonEncoder
            ?: throw SerializationException("BotOverview can only be encoded as JSON")
        output.encodeJsonElement(buildJsonObject {
            put("who", output.json.encodeToJsonElement(BotOverviewWho.serializer(), value.who))
            put("does", JsonArray(value.does.map(::JsonPrimitive)))
            put("reaches", JsonArray(value.reaches.map(::JsonPrimitive)))
            put("wont", JsonArray(value.wont.map(::JsonPrimitive)))
            put(
                "recent",
                JsonArray(value.recent.map { output.json.encodeToJsonElement(BotOverviewRecent.serializer(), it) }),
            )
        })
    }
}

/** Native server sessions returned by POST /api/auth/pair. */
@Serializable
data class ServerPairResponse(
    val token: String,
    val session: ServerSession,
    val environment: ServerEnvironment,
)

@Serializable
data class ServerSession(val id: String, val label: String, val scopes: List<String>)

@Serializable
data class ServerEnvironment(
    val environmentId: String,
    val label: String,
    /** Present on an organization server that signs people in with Pulsatrix. */
    val identity: ServerIdentity? = null,
) {
    /** The server signs people in with Pulsatrix and returns to native apps
     * (`/auth/oidc/start?client=phone` ends on a `sagax://pair` link). */
    val offersPulsatrixSignIn: Boolean
        get() = identity?.kind == "perspicax" && identity.nativeReturn == true
}

/** How an organization server signs people in (the descriptor's `identity`). */
@Serializable
data class ServerIdentity(
    val kind: String,
    val protocol: String? = null,
    val issuer: String? = null,
    val loginPath: String? = null,
    /** The server ends a native sign-in on a `sagax://` link. */
    val nativeReturn: Boolean? = null,
)

/**
 * "Sign in with Pulsatrix" from the phone: a Custom Tab opens this address on
 * the server, and the server's answer is the pairing invite link the app
 * already accepts from a QR code
 * (`sagax://pair?address=...&token=omb_pair_...&name=...`), which comes
 * back through the existing intent filter.
 */
object PulsatrixSignIn {
    /** `<server origin>/auth/oidc/start?client=phone`, or null for an address that is not http(s). */
    fun startUrl(base: java.net.URI): java.net.URI? {
        val scheme = base.scheme?.lowercase() ?: return null
        if (scheme != "https" && scheme != "http") return null
        val host = base.host ?: return null
        return runCatching { java.net.URI(scheme, null, host, base.port, "/auth/oidc/start", "client=phone", null) }.getOrNull()
    }

    /** The invite a sign-in came back with, when it names the expected server
     * and carries a sign-in credential; else null. */
    fun invite(callback: java.net.URI, expectedOrigin: java.net.URI): PairingInvite? {
        val invite = PairingInvite.parse(callback) ?: return null
        if (!invite.credential.startsWith("omb_pair_")) return null
        val address = invite.connection.baseUrl ?: return null
        return invite.takeIf { sameOrigin(address, expectedOrigin) }
    }

    internal fun sameOrigin(a: java.net.URI, b: java.net.URI): Boolean {
        fun key(url: java.net.URI): String? {
            val scheme = url.scheme?.lowercase() ?: return null
            val host = url.host?.lowercase() ?: return null
            val port = if (url.port >= 0) url.port else if (scheme == "https") 443 else 80
            return "$scheme://$host:$port"
        }
        val left = key(a) ?: return false
        return left == key(b)
    }
}

/** Unknown attachment kinds remain decodable and are not rendered. */
@Serializable
data class MessageImageAttachment(
    val kind: String,
    val path: String? = null,
    val mime: String? = null,
    /** `kind == "audio"`: the server's duration estimate, used until the player loads metadata. */
    val durationMs: Double? = null,
)
