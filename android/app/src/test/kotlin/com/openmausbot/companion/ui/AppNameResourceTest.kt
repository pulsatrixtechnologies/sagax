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

    /** No visible copy may bring back a former name: strings.xml values and Kotlin string literals. */
    @Test
    fun visibleCopyNeverUsesAForenerName() {
        val formerNames = listOf("SagaxMobile", "MausBot", "OpenMausMobile")
        val offenders = mutableListOf<String>()
        for (folder in listOf("src/main/res", "src/preview/res")) {
            val root = moduleFolderOrNull(folder) ?: continue
            root.walkTopDown().filter { it.name == "strings.xml" }.forEach { file ->
                file.forEachLine { line ->
                    if (formerNames.any { line.contains(it) }) offenders += "${file.path}: $line"
                }
            }
        }
        val literal = Regex("\"[^\"]*\"")
        moduleFolderOrNull("src/main/kotlin")?.walkTopDown()
            ?.filter { it.extension == "kt" }?.forEach { file ->
                file.forEachLine { line ->
                    literal.findAll(line).forEach { match ->
                        if (formerNames.any { match.value.contains(it) }) offenders += "${file.path}: $line"
                    }
                }
            }
        assertEquals(emptyList(), offenders, "visible copy still uses a former name")
    }

    private fun moduleFolderOrNull(relative: String): File? = when {
        File(relative).isDirectory -> File(relative)
        File("app/$relative").isDirectory -> File("app/$relative")
        else -> null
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