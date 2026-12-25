package com.openmausbot.companion.core

import kotlinx.serialization.Serializable
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/**
 * Whatever name an outside writer chose, every reader of a room's line says where it comes from
 * before it, and never reads as the member of that name. The names are every platform's
 * (shared/outside-name.vectors.json).
 */
class OutsideLineTest {
    @Serializable
    private data class Name(val case: String, val name: String, val writer: String)

    @Serializable
    private data class Vectors(val about: String, val member: String, val names: List<Name>)

    private val vectors: Vectors by lazy {
        val file = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "shared/outside-name.vectors.json") }.first { it.exists() }
        CompanionJson.decodeFromString(Vectors.serializer(), file.readText())
    }

    private fun line(name: String, outside: Boolean) = Message(
        id = "m1", role = if (outside) Message.Role.OUTSIDE else Message.Role.USER, kind = Message.Kind.TEXT,
        at = 1.0, text = "ship it", sender = MessageAuthor(name, if (outside) null else "pr_sam"),
    )

    private fun hit(message: Message) = SearchHit(
        threadId = "t", messageId = "m1", at = 1.0, role = message.role, kind = Message.Kind.TEXT,
        snippet = "ship it", matchStart = 0, matchLength = 4, groupId = "g", name = "Design", onActivePath = true,
        from = message.authorName.takeIf { message.isOutsideLine },
    )

    @Test
    fun `names read as on every platform`() {
        for (item in vectors.names) {
            assertEquals(item.writer, OutsideLine.writer(item.name), item.case)
            assertEquals(item.writer, OutsideLine.writer(item.writer), "${item.case}, read twice")
        }
        assertEquals("Telegram", OutsideLine.writer(null))
    }

    @Test
    fun `every reader says the origin first and never reads as the member`() {
        val readers = mapOf<String, (Message) -> String>(
            "name over the bubble" to { if (it.isOutsideLine) it.authorName.orEmpty() else "" },
            "chat list" to { rosterPreview(listOf(it), ActivityDetail.FULL) },
            "search result" to { hit(it).title },
        )
        for ((reader, read) in readers) {
            val member = read(line(vectors.member, outside = false))
            for (item in vectors.names) for (name in listOf(item.writer, item.name)) {
                val shown = read(line(name, outside = true))
                assertTrue(shown.startsWith("Telegram") && shown.startsWith(item.writer), "$reader, ${item.case}: $shown")
                assertNotEquals(member, shown, "$reader, ${item.case}")
            }
        }
    }

    @Test
    fun `the writer is read off the wire`() {
        val message = CompanionJson.decodeFromString(
            Message.serializer(),
            """{"id":"m","role":"outside","kind":"text","at":1,"text":"hi","sender":{"name":"Telegram · Eve"}}""",
        )
        assertEquals("Telegram · Eve", message.authorName)
        assertEquals("Telegram · Eve: hi", rosterPreview(listOf(message), ActivityDetail.FULL))
    }

    @Test
    fun `a line stays outside through the wire and a copy, whatever field it loses`() {
        val fields = mapOf(
            "text" to "\"ship it\"", "sender" to """{"name":"Telegram · Eve"}""", "parentId" to "\"m0\"",
            "reactions" to """[{"emoji":"👍","by":"pr_sam","at":2}]""",
        )
        for (role in listOf("\"outside\"", "\"a role of a later server\"", null)) {
            for (lost in listOf(null) + fields.keys) {
                val about = "${role ?: "no role"}, without ${lost ?: "nothing"}"
                val body = (fields - setOfNotNull(lost) + (role?.let { mapOf("role" to it) } ?: emptyMap()))
                    .entries.joinToString(",") { "\"${it.key}\":${it.value}" }
                val received = CompanionJson.decodeFromString(Message.serializer(), """{"id":"m1","kind":"text","at":1,$body}""")
                val copied = CompanionJson.decodeFromString(
                    Message.serializer(), CompanionJson.encodeToString(Message.serializer(), received),
                )
                assertEquals(received, copied, about)
                assertTrue(copied.isOutsideLine, about)
                assertTrue(copied.authorName.orEmpty().startsWith("Telegram"), about)
                assertTrue(rosterPreview(listOf(copied), ActivityDetail.FULL).startsWith("Telegram"), about)
                assertTrue(hit(copied).title.startsWith("Telegram"), about)
                assertEquals("outside", copied.toCodingMessage().role, about)
            }
        }
    }

    @Test
    fun `a search result that lost its role is nobody's`() {
        val hit = CompanionJson.decodeFromString(
            SearchHit.serializer(),
            """{"threadId":"t","messageId":"m","at":1,"kind":"text","snippet":"hi","matchStart":0,"matchLength":2,"name":"Design","onActivePath":true}""",
        )
        assertEquals("Telegram · Design", hit.title)
    }
}
