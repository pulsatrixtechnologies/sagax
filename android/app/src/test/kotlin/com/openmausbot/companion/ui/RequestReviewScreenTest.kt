package com.openmausbot.companion.ui

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.platform.ViewRootForTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.openmausbot.companion.core.Chat
import com.openmausbot.companion.core.CompanionJson
import com.openmausbot.companion.core.Connection
import com.openmausbot.companion.core.Fleet
import com.openmausbot.companion.core.Frame
import com.openmausbot.companion.core.Message
import com.openmausbot.companion.core.RuntimeEvent
import com.openmausbot.companion.core.StreamFrame
import com.openmausbot.companion.core.target
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.receiveAsFlow
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlinx.serialization.json.add
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * A routine that will use its bot's saved logins and keys is confirmed only
 * once its whole request was on screen: the chat's card offers "View the
 * request", never Confirm, and only the sheet it opens sends the card's print
 * back. The real chat and session, on a synthetic fleet and a loopback server.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@OptIn(ExperimentalTestApi::class)
class RequestReviewScreenTest {
    @get:Rule
    val compose = createAndroidComposeRule<ComponentActivity>(
        effectContext = object : MotionDurationScale { override val scaleFactor = 0f },
    )
    private lateinit var server: MockWebServer
    private lateinit var scene: WiringScene
    private val answers = CopyOnWriteArrayList<Map<String, String>>()
    private val frames = Channel<Frame>(Channel.UNLIMITED)
    private val chatThread = "thread-bot-1"
    private var whenAnswered: () -> Unit = {}

    @Before
    fun start() {
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path.orEmpty().endsWith("/respond")) {
                    whenAnswered()
                    answers += CompanionJson.parseToJsonElement(request.body.readUtf8()).jsonObject.mapValues { it.value.jsonPrimitive.content }
                }
                return MockResponse().setHeader("Content-Type", "application/json").setBody("{}")
            }
        }
        server.start()
    }

    @After
    fun stop() {
        compose.runOnIdle { scene.session.disconnect() }
        server.shutdown()
    }

    @Test
    fun theClosedCardOffersTheRequestAndNoConfirm() {
        mount(card())
        screenshot("closed-en-light")
        compose.onNodeWithText("View the request").assertIsDisplayed()
        compose.onNodeWithText("Confirm").assertDoesNotExist()
        compose.onNodeWithText("Always allow this tool").assertDoesNotExist()
        compose.onNodeWithText("Cancel").performClick()
        compose.waitUntil(5_000) { answers.isNotEmpty() }
        assertEquals(listOf(mapOf("requestId" to "r1", "behavior" to "deny")), answers.toList())
    }

    @Test
    fun confirmStandsAfterTheLastLineAndSendsThePrintBack() {
        mount(card())
        compose.onNodeWithText("View the request").performClick()
        // from the top, each field and the instructions apart
        compose.onNodeWithText("Confirm this routine").assertIsDisplayed()
        compose.onNodeWithText("Create routine").assertIsDisplayed()
        compose.onNodeWithText("Confirm").assertIsNotDisplayed()
        compose.onNodeWithText(INSTRUCTIONS).assertExists()
        assertEquals(emptyList(), answers.toList())
        screenshot("open-top-en-light", "Confirm this routine")
        compose.onNodeWithText("Confirm").performScrollTo().assertIsDisplayed()
        screenshot("open-end-en-light", "Confirm this routine")
        compose.onNodeWithText("Confirm").performClick()
        compose.waitUntil(5_000) { answers.isNotEmpty() }
        assertEquals(listOf(mapOf("requestId" to "r1", "behavior" to "allow", "reviewedSha256" to PRINT)), answers.toList())
        compose.onNodeWithText("Confirm this routine").assertDoesNotExist()
    }

    @Test
    fun theSheetClosingOnTheAnsweredCardDoesNotCutTheAnswerShort() {
        mount(card())
        // the stream says the card is answered before the answer's own response is in
        val received = CountDownLatch(1)
        val respond = CountDownLatch(1)
        whenAnswered = { received.countDown(); respond.await(5, TimeUnit.SECONDS) }
        compose.onNodeWithText("View the request").performClick()
        compose.onNodeWithText("Confirm").performScrollTo().performClick()
        compose.waitUntil(5_000) { received.count == 0L }
        frames.trySend(Frame.MessagePatch(chatThread, card().let { it.copy(card = it.card!!.copy(answered = "Confirm")) }))
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Confirm this routine").fetchSemanticsNodes().isEmpty() }
        respond.countDown()
        compose.waitUntil(5_000) { answers.isNotEmpty() }
        compose.waitForIdle()
        assertEquals(null, scene.session.actionError)
    }

    @Test
    fun cancelInTheSheetSendsNoPrintAndClosingItAnswersNothing() {
        mount(card())
        compose.onNodeWithText("View the request").performClick()
        compose.onNodeWithContentDescription("Close").performClick()
        compose.onNodeWithText("Confirm this routine").assertDoesNotExist()
        compose.onNodeWithText("Confirm").assertDoesNotExist()
        assertEquals(emptyList(), answers.toList())
        compose.onNodeWithText("View the request").performClick()
        compose.onNodeWithText("Cancel", inSheet = true).performScrollTo().performClick()
        compose.waitUntil(5_000) { answers.isNotEmpty() }
        assertEquals(listOf(mapOf("requestId" to "r1", "behavior" to "deny")), answers.toList())
    }

    @Test
    fun theSheetStaysWhileTheChatMovesOnAndClosesWhenTheCardChanges() {
        mount(card())
        compose.onNodeWithText("View the request").performClick()
        repeat(12) { frames.trySend(Frame.Message(chatThread, reply(it))) }
        frames.trySend(Frame.Runtime(RuntimeEvent("content.delta", chatThread, "Still at work. ".repeat(80), "assistant_text")))
        compose.waitUntil(5_000) { scene.session.state.value.visibleTranscript(chatThread).size == 14 }
        compose.waitForIdle()
        compose.onNodeWithText("Create routine").assertIsDisplayed()
        // another request under the same card is read from its top again
        frames.trySend(Frame.MessagePatch(chatThread, card(shown = "b2".repeat(32))))
        compose.waitUntil(5_000) { compose.onAllNodesWithText("Confirm this routine").fetchSemanticsNodes().isEmpty() }
        assertEquals(emptyList(), answers.toList())
    }

    @Test
    fun aRequestThatNeedsNoReadingKeepsConfirmAndSendsNoPrint() {
        mount(card(reviewFirst = false, text = "Action: Pause routine"))
        compose.onNodeWithText("View the request").assertDoesNotExist()
        compose.onNodeWithText("Confirm").performClick()
        compose.waitUntil(5_000) { answers.isNotEmpty() }
        assertEquals(listOf(mapOf("requestId" to "r1", "behavior" to "allow")), answers.toList())
    }

    @Test
    fun aCardWithNoPrintIsStillNotConfirmedClosed() {
        mount(card(shown = null))
        compose.onNodeWithText("View the request").assertIsDisplayed()
        compose.onNodeWithText("Confirm").assertDoesNotExist()
    }

    @Test
    @Config(qualifiers = "fr-rCA-w411dp-h891dp-mdpi")
    fun inFrenchOnADarkScreen() {
        mount(card(text = FRENCH), dark = true)
        screenshot("closed-fr-dark")
        compose.onNodeWithText("Annuler").assertIsDisplayed()
        compose.onNodeWithText("Voir la demande").assertIsDisplayed()
        compose.onNodeWithText("Voir la demande").performClick()
        compose.onNodeWithText("Confirmer cette routine").assertIsDisplayed()
        screenshot("open-top-fr-dark", "Confirmer cette routine")
        compose.onNodeWithText("Confirmer").performScrollTo().assertIsDisplayed()
        screenshot("open-end-fr-dark", "Confirmer cette routine")
    }

    @Test
    @Config(qualifiers = "zh-rCN-w411dp-h891dp-mdpi")
    fun inSimplifiedChinese() = inChinese("查看请求", "确认这个例行任务", "确认")

    @Test
    @Config(qualifiers = "zh-rTW-w411dp-h891dp-mdpi")
    fun inTraditionalChinese() = inChinese("查看請求", "確認這項例行工作", "確認")

    private fun inChinese(view: String, title: String, confirm: String) {
        mount(card())
        compose.onNodeWithText(confirm).assertDoesNotExist()
        compose.onNodeWithText(view).performClick()
        compose.onNodeWithText(title).assertIsDisplayed()
        compose.onNodeWithText(confirm).performScrollTo().assertIsDisplayed()
    }

    private fun androidx.compose.ui.test.SemanticsNodeInteractionsProvider.onNodeWithText(text: String, inSheet: Boolean) =
        onAllNodes(hasText(text))[if (inSheet) 1 else 0]

    private fun reply(n: Int) = Message(
        "later-$n", Message.Role.BOT, Message.Kind.TEXT, 3000.0 + n,
        text = "Later reply $n. ".repeat(12), parentId = if (n == 0) "card" else "later-${n - 1}",
    )

    private fun card(reviewFirst: Boolean = true, shown: String? = PRINT, text: String = TEXT): Message =
        CompanionJson.decodeFromJsonElement(Message.serializer(), buildJsonObject {
            put("id", "card"); put("role", "bot"); put("kind", "options"); put("at", 2000); put("parentId", "before")
            putJsonObject("card") {
                put("title", "Schedule “Invoices”?"); put("subtitle", text); put("requestId", "r1"); put("tool", "schedule_routine")
                put("allowKey", "schedule_routine")
                putJsonArray("options") { add("Confirm"); add("Cancel") }
                putJsonObject("routineRequest") {
                    put("version", 1)
                    putJsonObject("operation") { put("action", "create"); putJsonObject("routine") { put("name", "Invoices") } }
                    if (reviewFirst) put("reviewFirst", true)
                    shown?.let { put("shown", it) }
                }
            }
        })

    private fun mount(card: Message, dark: Boolean = false) {
        val before = Message("before", Message.Role.USER, Message.Kind.TEXT, 1000.0, text = "File the invoices that arrive by email.")
        val fixture = bot(name = "Scout").copy(messages = listOf(before, card), activeLeafId = "card")
        scene = WiringScene(
            connection = Connection(id = "review-fixture", name = "Offline fixture", host = "127.0.0.1", port = server.port),
            fleet = Fleet(listOf(fixture), emptyList()),
        ) {
            flow {
                emit(StreamFrame(Frame.Hello(cursor = "fixture:1", resumed = false), seq = 1))
                var seq = 1
                emitAll(flow { frames.receiveAsFlow().collect { emit(StreamFrame(it, seq = ++seq)) } })
            }
        }
        compose.setContent {
            CompositionLocalProvider(LocalCompanion provides scene.environment) {
                CompanionTheme(darkTheme = dark) {
                    val state by scene.session.state.collectAsState()
                    if (state.bot(fixture.id) != null) androidx.compose.material3.Surface {
                        ChatScreen(
                            Destination.Chat(Chat.BotChat(fixture).target),
                            onResolved = {}, onBack = {}, onOpenComputer = {}, onOpenOverview = {},
                        )
                    }
                }
            }
        }
        compose.runOnIdle { scene.session.connect() }
        compose.waitUntil(5_000) { scene.session.state.value.bot(fixture.id) != null }
        compose.waitForIdle()
    }

    /** The window that draws [within], or the chat's. */
    private fun screenshot(name: String, within: String? = null) {
        val sheet = within?.let { (compose.onNodeWithText(it).fetchSemanticsNode().root as ViewRootForTest).view.rootView }
        compose.runOnIdle {
            val view = sheet ?: compose.activity.window.decorView
            val bitmap = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
            view.draw(android.graphics.Canvas(bitmap))
            val file = File("build/outputs/request-review-screenshots/$name.png")
            file.parentFile?.mkdirs()
            file.outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    private companion object {
        val PRINT = "a1".repeat(32)
        val INSTRUCTIONS = (1..14).joinToString("\n\n") { "Step $it. Read the message, find the invoice number and the amount, and file the document under its supplier." } +
            "\n\nInstructions:\nA line of the instructions."
        val TEXT = "Action: Create routine\nName: \"Invoices\\nSchedule: never\"\nSchedule: Trigger: incoming email\nRuns on: This bot's computer · 30 min limit\n" +
            "Continuity: Each run starts a new conversation\nWhile busy: Waits its turn\nModel: Automatic\nPlanned length: 30 minutes\n" +
            "Saved logins and keys: once this bot's owner confirms this card in the app, this routine can use the bot's saved logins and keys on the runs its own trigger starts, an email included.\n\nInstructions:\n$INSTRUCTIONS"
        val FRENCH = "Action : Créer une routine\nNom : Factures\nHoraire : Déclencheur : courriel reçu\nS'exécute sur : L'ordinateur de ce bot · limite de 30 min\n" +
            "Continuité : Chaque exécution ouvre une nouvelle conversation\nModèle : Automatique\nDurée prévue : 30 minutes\n" +
            "Mots de passe et clés enregistrés : une fois cette carte confirmée dans l'app par le propriétaire de ce bot, cette routine peut utiliser les mots de passe et les clés du bot dans les exécutions que son propre déclencheur lance, un courriel compris.\n\nInstructions :\n" +
            (1..14).joinToString("\n\n") { "Étape $it. Lis le message, trouve le numéro de la facture et le montant, puis classe le document sous son fournisseur." }
    }
}
