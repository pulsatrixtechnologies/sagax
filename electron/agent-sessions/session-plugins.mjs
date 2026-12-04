function lastText(messages) {
  const last = messages.findLast(message => message.role === "assistant");
  return last?.content.filter(part => part.type === "text").map(part => part.text).join("\n") ?? "";
}

function piPlugin(pi, hook) {
  const event = (name, ctx, text) => hook({
    hook_event_name: name, session_id: ctx.sessionManager.getSessionId(), cwd: ctx.cwd,
    session_name: ctx.sessionManager.getSessionName?.(), last_assistant_message: text,
  });
  pi.on("session_start", async (_event, ctx) => { await event("SessionStart", ctx); });
  pi.on("session_shutdown", async (_event, ctx) => { await event("SessionEnd", ctx); });
  pi.on("agent_end", async (input, ctx) => { await event("Stop", ctx, lastText(input.messages)); });
  pi.on("before_agent_start", async (_event, ctx) => {
    const output = await event("UserPromptSubmit", ctx);
    const content = output.hookSpecificOutput?.additionalContext;
    return content ? { message: { customType: "sagax-coding-sessions", content, display: true } } : undefined;
  });
}

function openCodePlugin(directory, hook) {
  const send = (event, id, text, title) => hook({
    hook_event_name: event, session_id: id, cwd: directory, session_name: title, last_assistant_message: text,
  });
  const authors = new Map();
  return {
    "chat.message": async (input, output) => {
      const result = await send("UserPromptSubmit", input.sessionID);
      const text = result.hookSpecificOutput?.additionalContext;
      if (text) output.parts.push({ type: "text", id: "prt_" + crypto.randomUUID().replaceAll("-", ""), messageID: output.message.id, sessionID: input.sessionID, text, synthetic: true });
    },
    event: async ({ event: entry }) => {
      const { type, properties: p } = entry;
      if (type === "session.created" && !p.info.parentID) await send("SessionStart", p.info.id, undefined, p.info.title);
      if (type === "session.deleted") await send("SessionEnd", p.info.id);
      if (type === "message.updated") {
        authors.set(p.info.id, p.info.role);
        if (authors.size > 500) authors.delete(authors.keys().next().value);
      }
      if (type === "message.part.updated" && p.part.type === "text" && p.part.time?.end && authors.get(p.part.messageID) === "assistant") {
        await send("Stop", p.part.sessionID, p.part.text);
      }
    },
  };
}

export function installPlugin(engine, api, hook) {
  return engine === "pi" ? piPlugin(api, hook) : openCodePlugin(api.directory, hook);
}
