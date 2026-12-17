package com.openmausbot.companion.ui

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import kotlin.test.assertEquals
import org.junit.Test

/** The launcher labels in the app and preview flavors must stay the product name (see android/README.md). */
class AppNameResourceTest {
    @Test
    fun appFlavorLauncherLabelIsTheProductName() {
        assertEquals("Sagax", appName(moduleRoot("src/main/res/values")))
    }

    @Test
    fun previewFlavorLauncherLabelIsTheProductName() {
        assertEquals("Sagax Preview", appName(moduleRoot("src/preview/res/values")))
    }

    private fun moduleRoot(relative: String): File = when {
        File(relative).isDirectory -> File(relative)
        File("app/$relative").isDirectory -> File("app/$relative")
        else -> error("$relative not found under the app module")
    }

    private fun appName(folder: File): String {
        val entries = DocumentBuilderFactory.newInstance().newDocumentBuilder()
            .parse(File(folder, "strings.xml")).getElementsByTagName("string")
        for (index in 0 until entries.length) {
            val entry = entries.item(index)
            if (entry.attributes.getNamedItem("name").nodeValue == "app_name") {
                return entry.textContent
            }
        }
        error("app_name missing from ${folder.path}/strings.xml")
    }
}