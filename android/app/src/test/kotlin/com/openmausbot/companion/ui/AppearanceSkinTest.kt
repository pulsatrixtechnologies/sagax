package com.openmausbot.companion.ui

import kotlin.test.assertEquals
import kotlin.test.assertNull
import org.junit.Test

class AppearanceSkinTest {
    @Test
    fun `a phone that never chose follows its own light or dark setting`() {
        assertEquals(AppearanceSkin.SAGAX_LIGHT, AppearanceSkin.resolve(null, phoneDark = false))
        assertEquals(AppearanceSkin.SAGAX_DARK, AppearanceSkin.resolve(null, phoneDark = true))
    }

    @Test
    fun `a chosen skin stays whatever the phone is set to`() {
        for (skin in AppearanceSkin.entries) {
            assertEquals(skin, AppearanceSkin.resolve(skin, phoneDark = false))
            assertEquals(skin, AppearanceSkin.resolve(skin, phoneDark = true))
        }
    }

    @Test
    fun `the picker offers following the phone first, then every skin once`() {
        assertNull(AppearanceSkin.choices.first())
        assertEquals(AppearanceSkin.entries.toList(), AppearanceSkin.choices.drop(1))
    }

    @Test
    fun `no stored value or an unknown one is not a choice`() {
        assertNull(AppearanceSkin.fromWire(null))
        assertNull(AppearanceSkin.fromWire("retired-skin"))
        assertEquals(AppearanceSkin.SAGAX_DARK, AppearanceSkin.fromWire("sagax-dark"))
    }
}
