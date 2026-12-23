package com.openmausbot.companion.core

import kotlinx.serialization.Serializable

/** Who sent a user line, as the computer names them (`WireMessage.sender`). */
@Serializable
data class MessageAuthor(val name: String, val id: String? = null)

/**
 * A line written outside (shared/outside-line.ts, `OutsideLine.swift`): a message of a linked
 * Telegram group. Nobody of this server wrote it: it has a role of its own, [Message.Role.OUTSIDE],
 * which a role that is missing or unknown decodes to. Its writer chose the name it carries, so
 * every reader of a line's writer goes through [authorName]: where the line comes from is said
 * first, before anything the writer chose and before any cut.
 * shared/outside-name.vectors.json holds the same cases for every platform.
 */
object OutsideLine {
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

    /** Unicode's Emoji property (emoji-data.txt), which the JVM of a phone does not have. */
    private val EMOJI: List<IntRange> = (
        "23 2a 30-39 a9 ae 203c 2049 2122 2139 2194-2199 21a9-21aa 231a-231b 2328 23cf " +
        "23e9-23f3 23f8-23fa 24c2 25aa-25ab 25b6 25c0 25fb-25fe 2600-2604 260e 2611 2614-2615 " +
        "2618 261d 2620 2622-2623 2626 262a 262e-262f 2638-263a 2640 2642 2648-2653 265f-2660 " +
        "2663 2665-2666 2668 267b 267e-267f 2692-2697 2699 269b-269c 26a0-26a1 26a7 26aa-26ab " +
        "26b0-26b1 26bd-26be 26c4-26c5 26c8 26ce-26cf 26d1 26d3-26d4 26e9-26ea 26f0-26f5 " +
        "26f7-26fa 26fd 2702 2705 2708-270d 270f 2712 2714 2716 271d 2721 2728 2733-2734 2744 " +
        "2747 274c 274e 2753-2755 2757 2763-2764 2795-2797 27a1 27b0 27bf 2934-2935 2b05-2b07 " +
        "2b1b-2b1c 2b50 2b55 3030 303d 3297 3299 1f004 1f0cf 1f170-1f171 1f17e-1f17f 1f18e " +
        "1f191-1f19a 1f1e6-1f1ff 1f201-1f202 1f21a 1f22f 1f232-1f23a 1f250-1f251 1f300-1f321 " +
        "1f324-1f393 1f396-1f397 1f399-1f39b 1f39e-1f3f0 1f3f3-1f3f5 1f3f7-1f4fd 1f4ff-1f53d " +
        "1f549-1f54e 1f550-1f567 1f56f-1f570 1f573-1f57a 1f587 1f58a-1f58d 1f590 1f595-1f596 " +
        "1f5a4-1f5a5 1f5a8 1f5b1-1f5b2 1f5bc 1f5c2-1f5c4 1f5d1-1f5d3 1f5dc-1f5de 1f5e1 1f5e3 " +
        "1f5e8 1f5ef 1f5f3 1f5fa-1f64f 1f680-1f6c5 1f6cb-1f6d2 1f6d5-1f6d9 1f6dc-1f6e5 1f6e9 " +
        "1f6eb-1f6ec 1f6f0 1f6f3-1f6fc 1f7e0-1f7eb 1f7f0 1f90c-1f93a 1f93c-1f945 1f947-1f9ff " +
        "1fa70-1fa7c 1fa80-1fac6 1fac8 1facc-1fadd 1fadf-1faeb 1faef-1fafa"
        ).split(' ').map { it.split('-') }.map { it.first().toInt(16)..it.last().toInt(16) }

    private fun isEmoji(point: Int): Boolean {
        val at = EMOJI.binarySearch { if (it.last < point) -1 else if (it.first > point) 1 else 0 }
        return at >= 0
    }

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
val Message.isOutsideLine: Boolean get() = role == Message.Role.OUTSIDE

/** The one way to read who a line names as its writer. */
val Message.authorName: String?
    get() = if (isOutsideLine) OutsideLine.writer(sender?.name) else sender?.name

/** The line's words where no name stands beside them: an outside line opens with its writer. */
fun Message.withOutsideWriter(words: String): String =
    if (isOutsideLine) "${OutsideLine.writer(sender?.name)}: $words" else words

/** What a search result is named by: its conversation, behind the writer of an outside line. */
val SearchHit.title: String
    get() = if (role == Message.Role.OUTSIDE) "${OutsideLine.writer(from)} · $name" else name
