package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

/** Who sent a user line, as the computer names them (`WireMessage.sender`). */
@Serializable
data class MessageAuthor(val name: String, val id: String? = null)

/**
 * A line written outside (shared/outside-line.ts, `OutsideLine.swift`): a message of a linked
 * Telegram group. Nobody of this server wrote it, and its writer chose the name it carries, so
 * every reader of a line's writer goes through [authorName]: where the line comes from is said
 * first, before anything the writer chose and before any cut.
 * shared/outside-name.vectors.json holds the same cases for every platform.
 */
object OutsideLine {
    internal const val VIA = "telegram"
    private const val ORIGIN = "Telegram"
    private const val AFTER_ORIGIN = " · "
    private const val NAME_MAX = 40

    /** "Telegram · Eve", or "Telegram" alone. Given its own answer, it gives it back. */
    fun writer(name: String?): String {
        val own = withoutOrigin(clean(withoutOrigin(name.orEmpty().trim())))
        return if (own.isEmpty()) ORIGIN else ORIGIN + AFTER_ORIGIN + own
    }

    private tailrec fun withoutOrigin(name: String): String =
        if (name == ORIGIN || name.startsWith(ORIGIN + AFTER_ORIGIN)) {
            withoutOrigin(name.drop(ORIGIN.length + AFTER_ORIGIN.length).trim())
        } else {
            name
        }

    private fun clean(raw: String): String {
        val shown = mutableListOf<Int>()
        var marks = 0
        for (point in raw.codePoints().toArray()) {
            val next = when {
                point == 0x2019 -> '\''.code
                point == '@'.code -> 0xFF20
                isSpace(point) || isDelimiter(point) -> SPACE
                isDrawn(point) -> point
                else -> continue
            }
            // no mark without a letter to sit on, and no pile of them
            marks = if (isMark(next)) marks + 1 else 0
            if (marks > 3 || (marks > 0 && shown.isEmpty())) continue
            if (next == SPACE && (shown.isEmpty() || shown.last() == SPACE)) continue
            shown += next
        }
        while (shown.lastOrNull() == SPACE) shown.removeAt(shown.lastIndex)
        if (shown.none(::isReadable)) return ""
        if (shown.size <= NAME_MAX) return text(shown)
        return text(shown.take(NAME_MAX - 1).dropLastWhile { it == SPACE }) + "…"
    }

    private const val SPACE = ' '.code

    private fun text(points: List<Int>) = buildString { points.forEach { appendCodePoint(it) } }

    private fun isSpace(point: Int) =
        Character.isSpaceChar(point) || point in 0x09..0x0D || point == 0x85

    private fun isMark(point: Int) = when (Character.getType(point).toByte()) {
        Character.NON_SPACING_MARK, Character.COMBINING_SPACING_MARK, Character.ENCLOSING_MARK -> true
        else -> false
    }

    private fun isReadable(point: Int) = Character.isLetter(point) || isEmoji(point) ||
        when (Character.getType(point).toByte()) {
            Character.DECIMAL_DIGIT_NUMBER, Character.LETTER_NUMBER, Character.OTHER_NUMBER -> true
            else -> false
        }

    /** The JVM has no emoji property: the blocks that hold them, and the keycap signs. */
    private fun isEmoji(point: Int) = point in 0x1F000..0x1FAFF || point in 0x2600..0x27BF ||
        point == '#'.code || point == '*'.code

    /** What a name may hold, by Unicode class: symbols are left out, some draw nothing. */
    private fun isDrawn(point: Int): Boolean {
        if (isBlank(point)) return false
        if (isReadable(point) || isMark(point)) return true
        return when (Character.getType(point).toByte()) {
            Character.CONNECTOR_PUNCTUATION, Character.DASH_PUNCTUATION,
            Character.OTHER_PUNCTUATION, Character.CURRENCY_SYMBOL,
            -> true
            else -> false
        }
    }

    /**
     * The letters and marks of Default_Ignorable_Code_Point, a property the JVM does not have:
     * the joiner, the Hangul fillers, the Khmer inherent vowels and the variation selectors.
     */
    private fun isBlank(point: Int) = point == 0x034F || point == 0x115F || point == 0x1160 ||
        point == 0x17B4 || point == 0x17B5 || point in 0x180B..0x180F || point == 0x3164 ||
        point in 0xFE00..0xFE0F || point == 0xFFA0 || point in 0xE0000..0xE0FFF

    /** Quotes, brackets, the colon in each of its widths, and the signs used as brackets. */
    private fun isDelimiter(point: Int) = when (Character.getType(point).toByte()) {
        Character.INITIAL_QUOTE_PUNCTUATION, Character.FINAL_QUOTE_PUNCTUATION,
        Character.START_PUNCTUATION, Character.END_PUNCTUATION, Character.MATH_SYMBOL,
        -> true
        else -> point == '"'.code || point == ':'.code || point == 0xFE13 || point == 0xFE55 ||
            point == 0xFF02 || point == 0xFF1A
    }
}

/** A message of a linked Telegram group: nobody of this server wrote it. */
val Message.isOutsideLine: Boolean get() = role == Message.Role.USER && via == OutsideLine.VIA

/** The one way to read who a user line names as its writer. */
val Message.authorName: String?
    get() = if (isOutsideLine) OutsideLine.writer(sender?.name) else sender?.name

/** The line's words where no name stands beside them: an outside line opens with its writer. */
fun Message.withOutsideWriter(words: String): String =
    if (isOutsideLine) "${OutsideLine.writer(sender?.name)}: $words" else words

/** What a search result is named by: its conversation, behind the writer of an outside line. */
val SearchHit.title: String
    get() = if (outside == true) "${OutsideLine.writer(from)} · $name" else name
