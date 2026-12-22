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
    fun `no stored value or an unknown one is not a choice`() {
        assertNull(AppearanceSkin.fromWire(null))
        assertNull(AppearanceSkin.fromWire("retired-skin"))
        assertEquals(AppearanceSkin.SAGAX_DARK, AppearanceSkin.fromWire("sagax-dark"))
    }
}
