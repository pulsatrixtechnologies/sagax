// The SSE event framer both chat APIs read through (upstream #9412).
import { expect, it } from "vitest";
import { SseFrames, sseFrameData } from "./sse-frames.ts";

it.each(["\n", "\r\n", "\r"])("keeps an event of several data lines whole across single-byte reads with %j line ends", (newline) => {
  const input = "﻿: keepalive" + newline + "event: message" + newline + "data: {" + newline
    + 'data:"text":"bonjour été"}' + newline.repeat(2) + "data: [DONE]" + newline.repeat(2);
  const decoder = new TextDecoder(), frames = new SseFrames(1_000);
  const values: string[] = [];
  for (const byte of new TextEncoder().encode(input)) {
    for (const frame of frames.push(decoder.decode(Uint8Array.of(byte), { stream: true }))) {
      const data = sseFrameData(frame);
      if (data !== undefined) values.push(data);
    }
  }
  expect(values.map((value) => value === "[DONE]" ? value : JSON.parse(value))).toEqual([{ text: "bonjour été" }, "[DONE]"]);
  expect(frames.tail).toBe("");
});

it("keeps the last event for the reader's own end-of-stream rule", () => {
  const frames = new SseFrames(100);
  expect(frames.push("data: {\r\n")).toEqual([]);
  expect(frames.push('data:"done":true}')).toEqual([]);
  expect(JSON.parse(sseFrameData(frames.tail)!)).toEqual({ done: true });
  expect(frames.end().map(sseFrameData)).toEqual(['{\n"done":true}']);
});

it("bounds an unfinished event of several lines across reads", () => {
  const frames = new SseFrames(20);
  expect(frames.push("data: {\ndata: ")).toEqual([]);
  expect(() => frames.push("longer than the remaining budget")).toThrow("provider stream frame exceeded the size limit");
});

it("refuses an event over the limit even when its last line completes it in the same read", () => {
  expect(() => new SseFrames(20).push(`data: {"text":"${"x".repeat(40)}"}\n`)).toThrow("provider stream frame exceeded the size limit");
});

it("reads no data in comments and event metadata, and keeps an empty data field inside an event", () => {
  expect(sseFrameData(": keepalive\nevent: message\nid: 1")).toBeUndefined();
  expect(sseFrameData('data: {\ndata\ndata: "ok": true\ndata: }')).toBe('{\n\n"ok": true\n}');
});

it.each(["\n", "\r\n", "\r"])("gives out each %j-ended data line at once when a stream never sends a blank line", (newline) => {
  const frames = new SseFrames(1_000);
  expect(frames.push(`data: {"n":1}${newline}`)).toEqual(['data: {"n":1}']);
  expect(frames.push(`: keepalive${newline}event: message${newline}data: {"n":2}${newline}`)).toEqual([': keepalive\nevent: message\ndata: {"n":2}']);
  expect(frames.push(`data:${newline}data: {"n":3}${newline}`)).toEqual(['data: {"n":3}']);
  expect(frames.push(`data: [DONE]${newline}`)).toEqual(["data: [DONE]"]);
  expect(frames.tail).toBe("");
});

it("gives out at once a line that cannot open a JSON value", () => {
  expect(new SseFrames(100).push("data: ping\n")).toEqual(["data: ping"]);
});

it("keeps a value of several lines whole even when one of its lines is JSON by itself", () => {
  const frames = new SseFrames(1_000);
  expect(frames.push('data: [\ndata: {"a":1},\ndata: {"b":2}\n')).toEqual([]);
  expect(frames.push("data: ]\n").map(sseFrameData)).toEqual(['[\n{"a":1},\n{"b":2}\n]']);
});

it("takes data lines one at a time when they do not join into one JSON value", () => {
  expect(new SseFrames(1_000).push('data: {"cut\ndata: {"n":2}\n\n')).toEqual(['data: {"cut', 'data: {"n":2}']);
  expect(new SseFrames(1_000).push('data: {"cut\ndata: [DONE]\n')).toEqual(['data: {"cut', "data: [DONE]"]);
  const atEnd = new SseFrames(1_000);
  expect(atEnd.push('data: {"cut\ndata: {"n":2')).toEqual([]);
  expect(atEnd.end()).toEqual(['data: {"cut', 'data: {"n":2']);
});
