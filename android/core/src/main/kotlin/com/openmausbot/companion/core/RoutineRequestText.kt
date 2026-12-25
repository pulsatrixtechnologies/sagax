package com.openmausbot.companion.core

/**
 * The text of a routine card, read back into its fields: the server writes one
 * field a line, then a blank line and the instructions
 * (`server/routines/routine-card-text.ts`). The port of
 * `ios/Sources/CompanionCore/RoutineRequestText.swift`.
 */
data class RoutineRequestText(
    val fields: List<Field>,
    val instructionsLabel: String = "",
    /** The instructions as written, whatever lines they hold; null on a card without them. */
    val instructions: String? = null,
) {
    /** [label] is "Name", or null for a line that is a sentence. */
    data class Field(val label: String?, val value: String)

    companion object {
        private val MARKS = listOf("Instructions:", "Instructions :")
        private const val LONGEST_LABEL = 60

        fun parse(text: String): RoutineRequestText {
            // the first blank line ends the fields: no field holds a line break
            val blank = text.indexOf("\n\n")
            val mark = MARKS.firstOrNull { blank >= 0 && text.startsWith("$it\n", blank + 2) }
                ?: return RoutineRequestText(fields(text))
            return RoutineRequestText(
                fields = fields(text.substring(0, blank)),
                instructionsLabel = mark,
                instructions = text.substring(blank + 2 + mark.length + 1),
            )
        }

        private fun fields(head: String): List<Field> = head.split("\n").filter { it.isNotEmpty() }.map { line ->
            val colon = line.indexOf(": ")
            if (colon < 0 || colon > LONGEST_LABEL) Field(null, line)
            else Field(line.substring(0, colon).trim(), line.substring(colon + 2))
        }
    }
}
