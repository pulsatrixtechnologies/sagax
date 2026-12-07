# Coding sessions on your computer

In **Settings > Computer > Coding sessions**, you can let your Sagax bots see and message coding sessions you run outside Sagax. Sagax turns this setting on by default on macOS, Windows and Linux and installs the supported engines' user-level hooks or extensions. Open or restart the coding client so it loads the integration. In Codex, open `/hooks` and trust the Sagax hook.

Ask your bot to find a coding session by its engine and folder, send it a question, or check the reply. For example, ask Nimbus Planner to find the Claude Code session in the `nimbus` folder and ask whether its tests passed. Your bot gets a message ID as soon as the desktop queues the question. The coding session sees it at the next event shown below. A bot can check later using that ID.

| Engine or client | How messages reach the session |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/hooks), [Codex](https://developers.openai.com/codex/hooks), [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/hooks/) | User-level hooks register the session and return addressed replies at turn end. A message reaches the session at its next prompt. If the session is working, it continues the turn with the message when that turn ends, so nobody needs to type in it. |
| [Kimi Code](https://moonshotai.github.io/kimi-code/en/customization/hooks) | User-level hooks register the session, add the message as context on the next prompt, and return addressed replies at turn end. |
| [Gemini CLI](https://geminicli.com/docs/hooks/reference/) | The next `BeforeAgent` hook adds the message as context. `AfterAgent` returns addressed replies. |
| Pi and [OpenCode](https://opencode.ai/docs/plugins/) | Sagax installs a local extension or plugin. The next prompt carries the message. The integration reads addressed reply lines from the engine's response event. |
| Cursor and [Grok Build Agents Window](https://docs.grok.com/build/agents-window/hooks) | Clients with the supported Cursor hook format receive a single follow-up at the next successful turn end. The response event returns addressed replies. These clients share one user hook file and appear under the Cursor hook adapter. |
| [Grok Build Terminal UI](https://github.com/xai-org/grok-build/blob/main/crates/codegen/xai-grok-pager/docs/user-guide/10-hooks.md), [Factory Droid](https://docs.factory.com/harness/hooks), [GitHub Copilot CLI](https://docs.github.com/en/copilot/reference/hooks-reference) | These clients have hooks. The relevant terminal hooks discard prompt context (Grok Terminal UI and Copilot CLI) or omit the final response from the stop payload (Droid). Sagax does not connect these surfaces. |
| Hermes, Cline, Muse Code, Antigravity, DeepSeek Harness, Mistral Vibe, Kiro, Command Code and custom ACP engines | Sagax has no coding-session adapter for these clients. Engine notifications and extensions vary by client. |
| API endpoints | API-only engines have no local coding session to discover. |

Sagax sends the session name, short folder name, engine and last activity to your bots. Messages and addressed replies are kept in the desktop app's memory while it runs. The hooks use an authenticated loopback channel. Only the bot that sent a message can read its reply. Existing device access and approval rules apply when your bots use a connected or self-shared computer. The integration sends conversation content to the coding client under that client's existing permissions.

Turn **Coding sessions** off to remove the Sagax-managed hooks and extensions and close the local channel. The Windows uninstaller also removes those entries. On macOS and Linux, turn the setting off before removing the app to clean the user configuration. If you delete the app directly, the managed hooks become inactive because the Sagax runtime and channel are gone.
