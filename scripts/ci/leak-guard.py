#!/usr/bin/env python3
"""Mask private details in issue, pull request, review and comment text (#5911).

Runs from .github/workflows/leak-guard.yml on every new or edited issue, pull
request, review and comment, whoever wrote it (a person, a bot, an app). It masks
concrete private and tailnet addresses, tailnet host names, home directory paths,
email addresses, and the private words and patterns of the FORBIDDEN_TERMS and
LEAK_GUARD_TERMS Actions secrets. Their format is term-guard's (one term per
line, `re:` for a pattern) and they are loaded by term-guard's own loader:
nothing private is stored in this repository.

- A comment (issue, pull request or review line) that carries a detail is
  deleted and posted again without it, so no edit history keeps it.
- An issue or pull request title or body, or a review body, is rewritten in place
  and the issue or pull request gets the `leak-masked` label, so a maintainer can
  purge its edit history.

It never prints the text or the terms. Events made by this workflow itself
(github-actions) do not trigger it again.
"""
import importlib.util
import json
import os
import re
import sys
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("term_guard", os.path.join(HERE, "term-guard.py"))
term_guard = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(term_guard)

LABEL = "leak-masked"
_IP = r"(?<![\w.])(?:{})(?![\w]|\.\d|/\d)"
GENERIC = [
    (re.compile(_IP.format(
        r"10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}"
        r"|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}")), "<address>"),
    (re.compile(r"\bfd7a:115c:a1e0:[0-9a-f:]{4,}", re.I), "<address>"),
    (re.compile(r"\b(?!example\b)[a-z0-9-]+\.(?!example\b)[a-z0-9-]+\.ts\.net\b", re.I), "<host>.<tailnet>.ts.net"),
    (re.compile(r"/(?:Users|home)/(?!Shared\b|runner\b|<)[A-Za-z0-9._-]+"), "<home>"),
    (re.compile(r"\b(?!(?:no-?reply|noreply\+[\w.-]+)@)[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com\b|example\.(?:com|org|net)\b)"
                r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b"), "<email>"),
]


def load_all_terms(env=os.environ):
    raw = "\n".join([env.get("FORBIDDEN_TERMS", ""), env.get("LEAK_GUARD_TERMS", "")])
    return term_guard.load_terms(raw)


def mask(text, terms):
    """`text` without the private details (placeholders in their place)."""
    if not text:
        return text
    out = text
    for rx, place in GENERIC:
        out = rx.sub(place, out)
    for t in terms:
        if isinstance(t, str):
            out = re.sub(re.escape(t), "<redacted>", out, flags=re.IGNORECASE)
        else:
            out = t.sub("<redacted>", out)
    return out


def notice(user, where=""):
    who = f"@{user}" if user else "someone"
    return (f"_This comment by {who} was posted again by leak-guard without the private details it carried"
            f"{where}._\n\n")


def handle(name, event, api, terms):
    """Mask the event's text. Returns what was done (no text, no term)."""
    if (event.get("sender") or {}).get("login") == "github-actions[bot]":
        return "skip: own event"
    repo = event["repository"]["full_name"]
    done = []

    def fix_fields(obj, fields):
        return {f: mask(obj.get(f), terms) for f in fields if obj.get(f) and mask(obj.get(f), terms) != obj.get(f)}

    if name == "issues":
        issue = event["issue"]
        changes = fix_fields(issue, ("title", "body"))
        if changes:
            api("PATCH", f"/repos/{repo}/issues/{issue['number']}", changes)
            api("POST", f"/repos/{repo}/issues/{issue['number']}/labels", {"labels": [LABEL]})
            done.append(f"issue #{issue['number']} masked")
    elif name == "pull_request_target":
        pr = event["pull_request"]
        changes = fix_fields(pr, ("title", "body"))
        if changes:
            api("PATCH", f"/repos/{repo}/pulls/{pr['number']}", changes)
            api("POST", f"/repos/{repo}/issues/{pr['number']}/labels", {"labels": [LABEL]})
            done.append(f"pull request #{pr['number']} masked")
    elif name == "issue_comment":
        c, number = event["comment"], event["issue"]["number"]
        clean = mask(c.get("body"), terms)
        if clean != c.get("body"):
            api("DELETE", f"/repos/{repo}/issues/comments/{c['id']}")
            api("POST", f"/repos/{repo}/issues/{number}/comments", {"body": notice((c.get("user") or {}).get("login")) + clean})
            done.append(f"comment on #{number} reposted")
    elif name == "pull_request_review":
        r, number = event["review"], event["pull_request"]["number"]
        clean = mask(r.get("body"), terms)
        if r.get("body") and clean != r.get("body"):
            api("PUT", f"/repos/{repo}/pulls/{number}/reviews/{r['id']}", {"body": clean})
            api("POST", f"/repos/{repo}/issues/{number}/labels", {"labels": [LABEL]})
            done.append(f"review on #{number} masked")
    elif name == "pull_request_review_comment":
        c, number = event["comment"], event["pull_request"]["number"]
        clean = mask(c.get("body"), terms)
        if clean != c.get("body"):
            api("DELETE", f"/repos/{repo}/pulls/comments/{c['id']}")
            where = f" on `{c.get('path', '')}`" if c.get("path") else ""
            api("POST", f"/repos/{repo}/issues/{number}/comments", {"body": notice((c.get("user") or {}).get("login"), where) + clean})
            done.append(f"review comment on #{number} reposted")
    return "; ".join(done) or "clean"


def github_api(token, base="https://api.github.com"):
    def call(method, path, body=None):
        req = urllib.request.Request(base + path, method=method, data=json.dumps(body).encode() if body is not None else None,
                                     headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
                                              "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status
    return call


def main():
    name = os.environ.get("GITHUB_EVENT_NAME", "")
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as fh:
        event = json.load(fh)
    terms = load_all_terms()
    if not os.environ.get("LEAK_GUARD_TERMS", "").strip():
        print("::warning::LEAK_GUARD_TERMS is empty: only the generic patterns and FORBIDDEN_TERMS apply.")
    api = github_api(os.environ["GH_TOKEN"], os.environ.get("GITHUB_API_URL", "https://api.github.com"))
    print(handle(name, event, api, terms))
    return 0


if __name__ == "__main__":
    sys.exit(main())
