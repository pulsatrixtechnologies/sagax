#!/usr/bin/env python3
"""Writes App/HandoffOutcomePreview.json: the store preview chats of
M-20261210-002 / D-20261210-007, a teammate's work that expired because
nobody answered its question. Sample names only (public repository). Per
language:

    preview-handoff-worker-<fr|en>   Nimbus's conversation: Wren asked it for
                                     work, which expired on its question
    preview-handoff-asker-<fr|en>    Wren's conversation: the result only, its
                                     request on an older page ("Answer from")
    preview-handoff-running-<fr|en>  Orbit's conversation: Wren's request, running

`threads` holds each work thread's page, served by
HandoffOutcomePreviewProtocol as `GET /api/threads/:id/messages`.

Launched with -store-preview -handoff-outcome-preview -previewOpenBot <id>;
-previewOpenIncoming <row id> -previewAnswerNow YES opens Answer now.

    python3 ios/parity/handoff-outcome-preview.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "App", "HandoffOutcomePreview.json")

BASE = 1787028000000
MIN = 60_000
WAIT = 4 * 60 * MIN

WORDS = {
    "en": {
        "hello": "Can you keep an eye on the stock this week?",
        "helloAnswer": "Sure, I will tell you when something runs low.",
        "brief": "Count the boxes in the main storage room and report the total.",
        "question": "I counted 40 boxes in the main room. Should I count the back room too?",
        "work": "Count the stock",
        "running": "Check the delivery schedule for Friday.",
        "earlier": "The supplier confirmed Thursday's delivery.",
    },
    "fr": {
        "hello": "Peux-tu surveiller l'inventaire cette semaine ?",
        "helloAnswer": "Bien sûr, je te préviens dès qu'il manque quelque chose.",
        "brief": "Compte les boîtes de l'entrepôt principal et donne le total.",
        "question": "J'ai compté 40 boîtes dans l'entrepôt principal. Est-ce que je compte aussi l'arrière-boutique ?",
        "work": "Compter l'inventaire",
        "running": "Vérifie l'horaire de livraison de vendredi.",
        "earlier": "Le fournisseur a confirmé la livraison de jeudi.",
    },
}


def bot(id, name, color, messages):
    return {
        "id": id, "threadId": f"{id}-thread", "name": name, "title": "Assistant", "description": "",
        "notifications": True, "color": color, "unread": False,
        "modelSelection": {"instanceId": "preview", "model": "preview"}, "createdAt": 1787000000000,
        "activeLeafId": messages[-1]["id"],
        "tasks": [{"threadId": f"{id}-thread", "title": name, "createdAt": 1787000000000}],
        "messages": messages,
    }


def chained(rows):
    for index, row in enumerate(rows):
        if index:
            row["parentId"] = rows[index - 1]["id"]
    return rows


bots = []
threads = {}
for lang, words in WORDS.items():
    worker = {"id": f"preview-handoff-worker-{lang}", "name": "Nimbus", "color": "green"}
    asker = {"id": f"preview-handoff-asker-{lang}", "name": "Wren", "color": "blue"}
    running = {"id": f"preview-handoff-running-{lang}", "name": "Orbit", "color": "orange"}
    work = f"preview-work-{lang}"
    question = f"preview-q-{lang}"
    asked_at = BASE + 10 * MIN
    expired_at = asked_at + 2 * MIN + WAIT
    outcome = {
        "status": "expired", "reason": "no_answer", "waitMs": WAIT, "threadId": work,
        "questionMessageId": question, "askedBy": {"botId": asker["id"], "name": asker["name"]},
    }
    ref = {"botId": worker["id"], "threadId": work, "title": words["work"]}
    # the stored English name an older app reads; never what this app shows
    stored = "Nimbus - expired: the person did not answer within 240m"
    result = {
        "role": "bot", "kind": "activity", "at": expired_at,
        "roomRequest": {"id": f"preview-handoff-{lang}", "phase": "result"},
        "from": {"botId": worker["id"], "name": worker["name"], "color": worker["color"]},
        "tool": {"name": stored, "ok": False, "outcome": outcome}, "threadRef": ref,
    }
    bots.append(bot(worker["id"], worker["name"], worker["color"], chained([
        {"id": f"w-{lang}-1", "role": "user", "kind": "text", "at": BASE, "text": words["hello"]},
        {"id": f"w-{lang}-2", "role": "bot", "kind": "text", "at": BASE + 5000, "text": words["helloAnswer"],
         "turnId": f"w-{lang}-t1", "turnTerminal": True, "turnSucceeded": True},
        {"id": f"w-{lang}-asked", "role": "bot", "kind": "activity", "at": asked_at,
         "from": {"botId": asker["id"], "name": asker["name"], "color": asker["color"]},
         "tool": {"name": "Asked by Wren", "ok": True, "input": words["brief"], "handoffId": f"preview-handoff-{lang}"},
         "threadRef": ref},
        {"id": f"w-{lang}-result", **result},
    ])))
    bots.append(bot(asker["id"], asker["name"], asker["color"], chained([
        {"id": f"a-{lang}-1", "role": "bot", "kind": "text", "at": asked_at - MIN, "text": words["earlier"],
         "turnId": f"a-{lang}-t1", "turnTerminal": True, "turnSucceeded": True},
        {"id": f"a-{lang}-result", **result},
    ])))
    bots.append(bot(running["id"], running["name"], running["color"], chained([
        {"id": f"o-{lang}-asked", "role": "bot", "kind": "activity", "at": expired_at - 3 * MIN,
         "from": {"botId": asker["id"], "name": asker["name"], "color": asker["color"]},
         "tool": {"name": "Asked by Wren", "ok": True, "input": words["running"], "handoffId": f"preview-running-{lang}"},
         "threadRef": {"botId": running["id"], "threadId": f"preview-running-work-{lang}", "title": words["running"]}},
    ])))
    threads[work] = {"messages": [
        {"id": f"{work}-brief", "role": "user", "kind": "text", "at": asked_at, "text": words["brief"],
         "from": {"botId": asker["id"], "name": asker["name"], "color": asker["color"]}},
        {"id": question, "role": "bot", "kind": "text", "at": asked_at + 2 * MIN,
         "text": f"NEEDS INPUT: {words['question']}"},
    ], "hasMore": False}

with open(OUT, "w", encoding="utf-8") as handle:
    json.dump({"bots": bots, "groups": [], "threads": threads}, handle, ensure_ascii=False, indent=1)
    handle.write("\n")
print(OUT)
