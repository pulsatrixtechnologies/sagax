import { describe, expect, it } from "vitest";

import { BACKOFF_BASE_MS, RETRY_MAX_ATTEMPTS, classifyError, computeBackoff, isGatewayWait, mayResendTurn } from "./retry.ts";

it.each([
  ["HTTP 429: queue position 404", "rate_limited"],
  ["API Error: 502: batch 402", "server_error"],
  ["(status 504): job 422", "server_error"],
])("ignores incidental numbers beside an explicit status in %s", (text, reason) => {
  for (const input of [new Error(text), { text }, { exitCode: 2, stderr: text }]) {
    expect(classifyError(input)).toEqual({ transient: true, reason });
  }
});

it("keeps a nested explicit refusal and a bare terminal status", () => {
  for (const text of ["HTTP 502: gateway received HTTP 403", "403 forbidden"]) {
    expect(classifyError({ text }).transient).toBe(false);
  }
});

describe("isGatewayWait: the answer a model server on this network clears by itself", () => {
  it("takes the three statuses a gateway or a queue writes, in the shape a driver throws them", () => {
    for (const line of ["upstream HTTP 502: upstream unreachable", "upstream HTTP 503: queue timeout", "upstream HTTP 504: gateway timeout"]) {
      expect(isGatewayWait(new Error(line)), line).toBe(true);
      expect(isGatewayWait({ text: line }), line).toBe(true);
    }
    expect(isGatewayWait({ text: "503 Service Unavailable" })).toBe(true);
  });

  it("leaves every other refusal to the person, including a busy server and a broken one", () => {
    for (const line of ["upstream HTTP 429: queue full", "upstream HTTP 500: internal error", "upstream HTTP 401: invalid api key",
      "fetch failed", "400 This model's maximum context length is 32768 tokens", "something odd happened (502 requests in the queue)"]) {
      expect(isGatewayWait(new Error(line)), line).toBe(false);
    }
    expect(isGatewayWait(null)).toBe(false);
  });
});

describe("classifyError", () => {
  // upstream #5273
  it.each([
    [429, "rate_limited"],
    [500, "server_error"],
    [502, "server_error"],
    [503, "server_error"],
    [504, "server_error"],
  ])("retries unexpected status %s from both streamed errors and CLI exits", (status, reason) => {
    const text = `unexpected status ${status}`;
    expect(classifyError(new Error(text))).toEqual({ transient: true, reason });
    expect(classifyError({ text })).toEqual({ transient: true, reason });
    expect(classifyError({ exitCode: 1, stderr: text })).toEqual({ transient: true, reason });
  });

  it.each([
    [400, "invalid_request"],
    [401, "auth"],
    [403, "auth"],
    [404, "not_found"],
    [422, "invalid_request"],
  ])("keeps unexpected status %s terminal", (status, reason) => {
    expect(classifyError({ text: `unexpected status ${status}` })).toEqual({ transient: false, reason });
  });

  it("does not retry a content-filter or length cut of a reply", () => {
    expect(classifyError({ text: "The reply was cut by the provider: content filter." })).toEqual({
      transient: false, reason: "provider_cut",
    });
    expect(classifyError({ text: "The reply was cut: maximum length reached. Ask for a continuation." })).toEqual({
      transient: false, reason: "provider_cut",
    });
    expect(classifyError({ text: "provider did not finish the response (content_filter)" })).toEqual({
      transient: false, reason: "provider_cut",
    });
  });

  it("does not retry a provider safety block even inside a 503 or rate-limit error", () => {
    for (const text of ["HTTP 503: blocked by our safety systems", "429: safety monitoring paused this task"]) {
      expect(classifyError({ text })).toEqual({ transient: false, reason: "provider_safety" });
      expect(classifyError({ exitCode: 1, stderr: text })).toEqual({ transient: false, reason: "provider_safety" });
    }
    expect(classifyError({ text: "503: checking deployment safety" }).reason).toBe("server_error");
  });
  it("calls provider rate limits transient", () => {
    expect(classifyError(new Error("xAI HTTP 429: Too Many Requests"))).toEqual({
      transient: true,
      reason: "rate_limited",
    });
    expect(classifyError({ text: "rate limit exceeded, slow down" })).toEqual({
      transient: true,
      reason: "rate_limited",
    });
  });

  it("calls 5xx and overloaded transient", () => {
    expect(classifyError(new Error("xAI HTTP 503: Service Unavailable"))).toEqual({
      transient: true,
      reason: "server_error",
    });
    expect(classifyError(new Error("Internal Server Error"))).toEqual({ transient: true, reason: "server_error" });
    expect(classifyError(new Error("The API is temporarily overloaded"))).toEqual({
      transient: true,
      reason: "overloaded",
    });
    expect(classifyError(new Error("upstream error (529 overloaded)"))).toEqual({
      transient: true,
      reason: "overloaded",
    });
  });

  it("calls Codex's failed workspace routing discovery transient, but not a refused sign-in", () => {
    expect(classifyError({ text: "stream error: workspace routing discovery failed: error sending request" })).toEqual({ transient: true, reason: "server_error" });
    expect(classifyError(new Error("workspace routing discovery timed out"))).toEqual({ transient: true, reason: "server_error" });
    expect(classifyError({ exitCode: 1, stderr: "Error: workspace routing discovery failed" })).toEqual({ transient: true, reason: "server_error" });
    expect(classifyError({ text: "workspace routing discovery unauthorized (401)" })).toEqual({ transient: false, reason: "auth" });
  });

  it("calls connection failures and timeouts transient", () => {
    expect(classifyError(new Error("fetch failed"))).toMatchObject({ transient: true });
    expect(classifyError(new Error("read ECONNRESET"))).toMatchObject({ transient: true, reason: "connection_reset" });
    expect(classifyError(new Error("request timed out after 120000ms"))).toMatchObject({
      transient: true,
      reason: "timeout",
    });
  });

  it.each([
    ["Internal error: Internal service failure (session/new, ServiceUnavailableError)", "server_error"],
    ["ServiceUnavailableError: upstream unavailable", "server_error"],
    ["Internal error: fetchAvailableModels failed: [SSL: UNEXPECTED_EOF_WHILE_READING] EOF occurred in violation of protocol (_ssl.c:1082) (session/new)", "connection_reset"],
  ])("recognizes provider startup failures without an HTTP status: %s", (text, reason) => {
    for (const error of [new Error(text), { text }, { exitCode: 1, stderr: text }]) {
      expect(classifyError(error)).toEqual({ transient: true, reason });
    }
  });

  it.each([
    ["Internal service failure: 401 Unauthorized", "auth"],
    ["ServiceUnavailableError: quota exceeded", "quota"],
    ["UNEXPECTED_EOF_WHILE_READING: cancelled by user", "interrupted"],
    ["Internal service failure: blocked by our safety systems", "provider_safety"],
    ["SSL: CERTIFICATE_VERIFY_FAILED", "unknown"],
    ["Internal error: OpenCode service failure", "unknown"],
  ])("does not make a permanent or unknown failure retryable: %s", (text, reason) => {
    expect(classifyError({ text })).toEqual({ transient: false, reason });
  });

  it.each([
    "ServiceUnavailableError: SSL: CERTIFICATE_VERIFY_FAILED",
    "Internal service failure: certificate verify failed",
    "UNEXPECTED_EOF_WHILE_READING: [SSL: CERTIFICATE_VERIFY_FAILED]",
  ])("keeps wrapped certificate-verification failures terminal: %s", (text) => {
    for (const error of [new Error(text), { text }, { exitCode: 1, stderr: text }]) {
      expect(classifyError(error)).toEqual({ transient: false, reason: "unknown" });
    }
    expect(classifyError(new Error("ServiceUnavailableError", { cause: new Error(text) })))
      .toEqual({ transient: false, reason: "unknown" });
  });

  it("never retries auth, quota, unknown model, or invalid request", () => {
    expect(classifyError(new Error("unexpected status 401 Unauthorized: Missing bearer"))).toEqual({
      transient: false,
      reason: "auth",
    });
    expect(classifyError(new Error("invalid api key"))).toEqual({ transient: false, reason: "auth" });
    expect(classifyError(new Error("quota exceeded for this plan"))).toEqual({ transient: false, reason: "quota" });
    expect(classifyError(new Error("model not found: grok-99"))).toEqual({
      transient: false,
      reason: "unknown_model",
    });
    expect(classifyError(new Error("400 invalid request body"))).toEqual({
      transient: false,
      reason: "invalid_request",
    });
  });

  it.each([
    "upstream HTTP 404: The model `gpt-5` does not exist or you do not have access to it. (model_not_found)",
    "upstream HTTP 400: Unknown model gpt-5 (model_not_found)",
  ])("classes a refusal that carries model_not_found on HTTP 400 or 404 as an unknown model: %s", (text) => {
    expect(classifyError({ text })).toEqual({ transient: false, reason: "unknown_model" });
  });

  it.each([
    ["upstream HTTP 503: No available channel for model gpt-5.6-sol under group default (model_not_found)", "server_error"],
    ["upstream HTTP 429: The upstream load is saturated (model_not_found)", "rate_limited"],
  ])("keeps retrying a gateway that sends model_not_found while its model is only busy: %s", (text, reason) => {
    expect(classifyError({ text })).toEqual({ transient: true, reason });
  });

  it("treats the shut-down sentence as final, the same as an unknown model", () => {
    expect(classifyError({ text: "OpenAI has shut down the model gpt-5, so this bot can't answer with it. OpenAI names gpt-6.2-sol as its replacement." }))
      .toEqual({ transient: false, reason: "unknown_model" });
  });

  it("never retries a model the engine has no route to (upstream #5460)", () => {
    const noRoute = "Internal error: Unsupported package for ollama-cloud/deepseek-v4.1-flash:1017: no package for this model "
      + "(session/prompt, service: session, provider.no-route)";
    expect(classifyError({ text: noRoute })).toEqual({ transient: false, reason: "unknown_model" });
    expect(classifyError(new Error("Internal error: provider.no-route (session/prompt)"))).toEqual({ transient: false, reason: "unknown_model" });
    // the plain sentence the person is shown stays as final as the raw one
    expect(classifyError(new Error("OpenCode can't use the model ollama-cloud/deepseek-v4.1-flash here, so choose another model for this bot.")))
      .toEqual({ transient: false, reason: "unknown_model" });
    expect(classifyError(new Error("OpenCode can't use this bot's model here, so choose another model for this bot.")))
      .toEqual({ transient: false, reason: "unknown_model" });
  });

  it("treats a bare nonzero CLI exit as terminal", () => {
    expect(classifyError({ exitCode: 3 })).toEqual({ transient: false, reason: "terminal_exit" });
  });

  it("does not call a tool's own words about authenticating or refreshing a sign-in", () => {
    for (const text of ["git: failed to authenticate with the remote, retrying", "the cache entry could not be refreshed", "Failed to authenticate to the proxy"]) {
      expect(classifyError({ text }).reason, text).not.toBe("auth");
    }
  });

  it("treats an OAuth session that could not be refreshed as terminal auth", () => {
    const text = "Failed to authenticate: OAuth session expired and could not be refreshed";
    expect(classifyError({ text })).toEqual({ transient: false, reason: "auth" });
    expect(classifyError({ exitCode: 1, stderr: `claude exited 1 before result: ${text}` })).toEqual({
      transient: false,
      reason: "auth",
    });
  });

  it("never retries a signal kill or interrupt", () => {
    expect(classifyError({ exitCode: -1 })).toEqual({ transient: false, reason: "interrupted" });
    expect(classifyError(new Error("interrupted"))).toEqual({ transient: false, reason: "interrupted" });
    expect(classifyError(new Error("turn cancelled by user"))).toEqual({ transient: false, reason: "interrupted" });
  });

  it("prefers the transient reading when stderr carries both shapes", () => {
    // a crash whose stderr mentions throttling is worth one more try
    expect(classifyError({ exitCode: 1, stderr: "error: 429 too many requests" })).toEqual({
      transient: true,
      reason: "rate_limited",
    });
  });

  it("classifies unrecognizable input as terminal", () => {
    expect(classifyError(null)).toEqual({ transient: false, reason: "unknown" });
    expect(classifyError(new Error(""))).toEqual({ transient: false, reason: "unknown" });
  });
});

describe("mayResendTurn", () => {
  const failed = { endedBeforeTurn: false, exitCode: 5, transient: true, streamed: false, answered: false, attempt: 0 };

  it("resends a launch that never took the prompt, and a transient failure before anything answered", () => {
    expect(mayResendTurn({ ...failed, endedBeforeTurn: true, answered: true, transient: false })).toBe(true);
    expect(mayResendTurn(failed)).toBe(true);
  });

  it("never resends once a model call answered or text streamed", () => {
    expect(mayResendTurn({ ...failed, answered: true })).toBe(false);
    expect(mayResendTurn({ ...failed, streamed: true })).toBe(false);
  });

  it("never resends a clean exit, a terminal failure, or past the attempt cap", () => {
    expect(mayResendTurn({ ...failed, exitCode: 0 })).toBe(false);
    expect(mayResendTurn({ ...failed, transient: false })).toBe(false);
    expect(mayResendTurn({ ...failed, attempt: RETRY_MAX_ATTEMPTS - 1 })).toBe(false);
  });

  it("spends the one free pre-init resume, and never resends a refused sign-in", () => {
    expect(mayResendTurn({ ...failed, endedBeforeTurn: true, transient: false, attempt: 1 })).toBe(false);
    // a warm process that exited cleanly before taking the turn still resumes once
    expect(mayResendTurn({ ...failed, endedBeforeTurn: true, exitCode: 0, transient: false, attempt: 0 })).toBe(true);
    expect(mayResendTurn({ ...failed, endedBeforeTurn: true, auth: true })).toBe(false);
    expect(mayResendTurn({ ...failed, endedBeforeTurn: true, answered: true, transient: false, auth: true })).toBe(false);
  });
});

describe("computeBackoff", () => {
  it("follows the capped exponential schedule", () => {
    expect(BACKOFF_BASE_MS).toHaveLength(RETRY_MAX_ATTEMPTS);
    for (const [attempt, base] of BACKOFF_BASE_MS.entries()) {
      const mid = computeBackoff(attempt, () => 0.5);
      expect(mid).toBe(base);
    }
  });

  it("jitter stays within ±25% of the schedule", () => {
    for (const attempt of [0, 1, 2, 5]) {
      const low = computeBackoff(attempt, () => 0);
      const high = computeBackoff(attempt, () => 1);
      const base = BACKOFF_BASE_MS[Math.min(attempt, BACKOFF_BASE_MS.length - 1)];
      expect(low).toBeGreaterThanOrEqual(base * 0.75);
      expect(high).toBeLessThanOrEqual(base * 1.25 + 1);
    }
  });
});

describe("classifyError — usage limits", () => {
  it("keeps a generic short-lived 429 transient in both transport shapes", () => {
    const text = "HTTP 429: rate limit reached; retry after 1s";
    expect(classifyError({ text })).toEqual({ transient: true, reason: "rate_limited" });
    expect(classifyError({ exitCode: 1, stderr: text })).toEqual({ transient: true, reason: "rate_limited" });
    expect(classifyError({ exitCode: 1, stderr: "API Error: 429 Rate limit reached: weekly limit reached" })).toEqual({ transient: false, reason: "quota" });
  });
  // A subscription's usage limit is not a 429 to retry through: the window
  // is hours away. It is terminal for this engine, and the harness may
  // carry the task to another account or engine instead.
  it("calls a subscription usage limit a quota problem, not a retry", () => {
    for (const text of [
      "You've hit your usage limit for this session. Try again at 7pm.",
      "Usage limit reached for Claude Max",
      "Rate limit reached: weekly limit reached",
      "You are out of credits",
      // Claude Code 2.1.295 names what ran out; the first matched no pattern
      "You've hit your weekly limit \u00b7 resets Oct 12 at 2:30pm (Asia/Calcutta)",
      "You've hit your session limit \u00b7 resets 3pm",
      "You've hit your Opus limit",
      "You've hit your org's monthly spend limit.",
      "You've hit your team's shared budget. /model to switch models.",
      "You're out of usage credits. Contact your admin to add more.",
      "You're out of extra usage",
    ]) {
      expect(classifyError({ text }), text).toEqual({ transient: false, reason: "quota" });
      expect(classifyError({ exitCode: 1, stderr: text }), text).toEqual({ transient: false, reason: "quota" });
    }
  });

  it("keeps a per-minute rate limit transient, however it is worded", () => {
    for (const text of ["You've hit your rate limit, retry in 5s", "You hit your API rate limit"]) {
      expect(classifyError({ text }), text).toEqual({ transient: true, reason: "rate_limited" });
    }
  });

  // #1758: Codex's provider_not_configured plan sentence ends with
  // "API billing will not be used." Bare billing/subscription words must not
  // read as a spent usage limit (that blocked the engine for 1 h).
  it("treats a Codex configuration refusal as auth, never as quota", () => {
    const phrase =
      "provider_not_configured: ChatGPT has not enabled this model for the selected account. Refresh models or reconnect ChatGPT plan in Settings. API billing will not be used.";
    expect(classifyError({ text: phrase })).toEqual({ transient: false, reason: "auth" });
    expect(classifyError({ exitCode: 1, stderr: phrase })).toEqual({ transient: false, reason: "auth" });
    expect(classifyError({ text: "provider_not_configured" })).toEqual({ transient: false, reason: "auth" });
    expect(classifyError({ text: "API billing will not be used." })).toEqual({ transient: false, reason: "auth" });
    expect(classifyError({ text: "Company model access is unavailable. Reconnect your organization; personal billing will not be used." }))
      .toEqual({ transient: false, reason: "auth" });
    expect(classifyError({ text: "The model gpt-5.2-codex requires a Pro subscription" }).reason).not.toBe("quota");
    expect(classifyError({ text: "Billing hard limit has been reached" })).toEqual({ transient: false, reason: "quota" });
  });
});

it("treats an unloaded model as a model refusal", () => {
  for (const text of ["No models loaded. Load a model first.", "No model is currently loaded", "no_model_loaded"]) {
    expect(classifyError(new Error(text))).toEqual({ transient: false, reason: "unknown_model" });
  }
});
