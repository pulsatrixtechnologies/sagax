package com.openmausbot.companion.core

/**
 * Whether a picture sent to a bot or to a channel is read.
 *
 * The computer decides with its one picture test and publishes the answer:
 * `picturesAccepted` on a bot and on each of its threads (the model the
 * conversation runs on, or the bot's photo model), and `memberImageSupport`
 * on a channel (each member bot, on the model it runs on). The phone only
 * reads that answer here; it never judges a model itself. An older computer
 * publishes none: each caller then keeps the engine's own flag
 * ([CompanionClient.imageCapableInstanceIds]), as before.
 */
object PictureSupport {
    /**
     * The published answer for a message to [bot] in [threadId] (the bot's
     * open thread when null), or null when the computer sent none.
     */
    fun published(bot: Bot, threadId: String? = null): Boolean? {
        val thread = threadId ?: bot.threadId
        return bot.tasks?.firstOrNull { it.threadId == thread }?.picturesAccepted ?: bot.picturesAccepted
    }

    /**
     * The published answer for one member bot of [room], or null when the
     * computer sent none for it.
     */
    fun published(room: Room, memberId: String): Boolean? = room.memberImageSupport?.get(memberId)
}
