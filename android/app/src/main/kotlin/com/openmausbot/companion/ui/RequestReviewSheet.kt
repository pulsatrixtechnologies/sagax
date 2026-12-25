package com.openmausbot.companion.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.openmausbot.companion.R
import com.openmausbot.companion.core.OptionCard
import com.openmausbot.companion.core.RoutineRequestText

/**
 * The whole of a request that is confirmed only once it was read: a routine
 * that will use its bot's saved logins and keys. It opens at its top, nothing
 * in it is cut, and Confirm stands after its last line, so this is the one
 * screen that sends the card's print back
 * (`ios/App/Cards/ApprovalDetailSheet.swift`).
 *
 * [onAnswer] runs in the caller's scope: the card's own update may close this
 * sheet before the computer's response to the answer is in.
 */
@Composable
internal fun RequestReviewSheet(card: OptionCard, onDismiss: () -> Unit, onAnswer: (String) -> Unit) {
    val haptics = rememberHaptics()
    var answering by remember { mutableStateOf(false) }
    val request = remember(card.subtitle) { RoutineRequestText.parse(card.subtitle) }
    val answer: (String) -> Unit = { choice ->
        haptics.play(TactileAction.CHOOSE_APPROVAL)
        answering = true
        onAnswer(choice)
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .systemBarsPadding()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp)
                    .padding(top = 12.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                ChromeButton(
                    icon = Icons.Filled.Close,
                    contentDescription = stringResource(R.string.mobile_a11y_close),
                    onClick = onDismiss,
                )
                Text(
                    stringResource(
                        if (card.routineRequest?.operation?.action == "create") R.string.mobile_confirm_this_routine
                        else R.string.mobile_confirm_this_routine_change,
                    ),
                    fontSize = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.semantics { heading() },
                )
                RequestBlock { request.fields.forEach { RequestField(it.label, it.value) } }
                request.instructions?.let { instructions ->
                    RequestBlock { RequestField(request.instructionsLabel, instructions) }
                }
                Row(
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val button = Modifier.weight(1f).heightIn(min = MIN_TOUCH_TARGET)
                    card.options.firstOrNull(ApprovalChoices::isRefusal)?.let { refusal ->
                        Button(
                            onClick = { answer(refusal) },
                            enabled = !answering,
                            colors = ButtonDefaults.filledTonalButtonColors(),
                            modifier = button,
                        ) { Text(stringResource(R.string.mobile_cancel_77dfd213)) }
                    }
                    ApprovalChoices.allowChoice(card.options)?.let { confirm ->
                        Button(onClick = { answer(confirm) }, enabled = !answering, modifier = button) {
                            Text(stringResource(R.string.mobile_confirm_the_request))
                        }
                    }
                }
            }
        }
    }
}

/** The fields in one block and the instructions in another, so nothing written in one reads as the other. */
@Composable
private fun RequestBlock(content: @Composable () -> Unit) {
    SelectionContainer {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(secondaryTint.copy(alpha = 0.13f), RoundedCornerShape(22.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) { content() }
    }
}

@Composable
private fun RequestField(label: String?, value: String) {
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        label?.let { Text(it, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = secondaryTint) }
        Text(value, fontSize = 16.sp)
    }
}
