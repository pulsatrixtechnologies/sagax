package com.openmausbot.companion.audio

// Captions stay on the phone. Only the selected voice accompanies a new
// offer for the same chat, so completed requests cannot be submitted again.
internal fun LiveCallSnapshot.stopped(notice: String, canRetry: Boolean, code: String? = null): LiveCallSnapshot {
    val ended = copy(phase = LiveCallPhase.ENDED, notice = notice, canRetry = canRetry, noticeCode = code)
    return if (canRetry) ended else ended.copy(
        resumeVoice = null, caption = "", heard = "", muted = false, liveSince = null,
    )
}
