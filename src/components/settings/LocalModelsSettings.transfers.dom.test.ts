// @vitest-environment happy-dom
// GAP-5a (#9211): the Local models page shows this computer's downloads with
// the server's own phase, and an Ollama server carries the pull form.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { LocalModelsSettings, transferLine } from "./LocalModelsSettings";
import type { ModelDownload } from "../../../shared/model-download";

const transferring: ModelDownload = {
  targetId: "", endpointId: "ollama", operationId: "op-1", model: "demo-chat", capability: "pull", phase: "transferring",
};

it("shows a running download under its server and a pull form on Ollama", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input) === "/api/me/local-models/pull") return Response.json({ transfers: [transferring] });
    return Response.json({
      expose: true, share: false, shareWith: { people: [], teams: [] },
      endpoints: [{ id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434" }],
      published: [], probes: [], connected: true, transport: "server",
    });
  });
  vi.stubGlobal("fetch", fetchImpl);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(LocalModelsSettings, {})));
    const line = host.querySelector<HTMLElement>('[data-local-model-transfer="transferring"]');
    expect(line?.textContent).toBe(t("localModels.transfer.transferring", { model: "demo-chat" }));
    expect(host.querySelector('[data-local-model-pull="ollama"] button')).toBeTruthy();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("closing the page cancels nothing and only stops asking", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const sent: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push(`${init?.method ?? "GET"} ${String(input)}`);
    if (String(input) === "/api/me/local-models/pull") return Response.json({ transfers: [transferring] });
    return Response.json({
      expose: true, share: false, shareWith: { people: [], teams: [] },
      endpoints: [{ id: "ollama", label: "Ollama", baseUrl: "http://127.0.0.1:11434" }],
      published: [], probes: [], connected: true, transport: "server",
    });
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(LocalModelsSettings, {})));
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    act(() => root.unmount());
    const atClose = sent.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(sent).toHaveLength(atClose);
    expect(sent.every((request) => request.startsWith("GET "))).toBe(true);
  } finally {
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("never reads a lost or failed download as ready or cancelled", () => {
  expect(transferLine({ ...transferring, phase: "unobserved" })).toBe(t("localModels.transfer.transferring", { model: "demo-chat" }));
  expect(transferLine({ ...transferring, phase: "failed", reason: "diskFull" })).toBe(t("localModels.transfer.diskFull", { model: "demo-chat" }));
  expect(transferLine({ ...transferring, phase: "failed", reason: "other" })).toBe(t("localModels.transfer.failed", { model: "demo-chat" }));
  expect(transferLine({ ...transferring, phase: "verifying" })).toBe(t("localModels.transfer.checking", { model: "demo-chat" }));
});