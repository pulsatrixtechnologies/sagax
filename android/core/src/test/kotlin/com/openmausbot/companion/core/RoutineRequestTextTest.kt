package com.openmausbot.companion.core

import com.openmausbot.companion.core.RoutineRequestText.Field
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The same card texts as `CardActionsTests.testARoutineRequestReadsBackIntoItsFields` (iPhone). */
class RoutineRequestTextTest {
    @Test
    fun `a request reads back into its fields and its instructions`() {
        val text = RoutineRequestText.parse(
            "Action: Create routine\nName: \"Mail\\nSchedule: never\"\nRuns when email arrives.\n\nInstructions:\nFile it.\n\nInstructions:\nStill the instructions.",
        )
        assertEquals(
            listOf(Field("Action", "Create routine"), Field("Name", "\"Mail\\nSchedule: never\""), Field(null, "Runs when email arrives.")),
            text.fields,
        )
        assertEquals("Instructions:", text.instructionsLabel)
        assertEquals("File it.\n\nInstructions:\nStill the instructions.", text.instructions)
        val french = RoutineRequestText.parse("Nom : Courriels\n\nInstructions :\nClasse-le.")
        assertEquals(listOf(Field("Nom", "Courriels")), french.fields)
        assertEquals("Classe-le.", french.instructions)
    }

    @Test
    fun `nothing of a request is dropped when it holds no instructions`() {
        val text = RoutineRequestText.parse("Name: Mail\n\nA last line.")
        assertEquals(listOf(Field("Name", "Mail"), Field(null, "A last line.")), text.fields)
        assertNull(text.instructions)
    }
}
