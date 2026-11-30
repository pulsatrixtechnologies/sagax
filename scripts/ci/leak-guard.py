#!/usr/bin/env python3
"""Mask private details in issue, pull request, review and comment text (#5911).

Runs from .github/workflows/leak-guard.yml:
- on each new or edited issue, pull request, review and comment made by a person,
  a bot or an app (events made with a workflow's own GITHUB_TOKEN start no
  workflow: scripts/testing/known-failures.mjs masks its regression issues itself);
- every 30 minutes (`--sweep`), over what changed in the last hours: it catches
  what the events cannot fix (a review or review comment on a pull request from a
  fork gets a read-only token) and anything a missed run left.

It masks concrete private and tailnet addresses, tailnet host names, home
directory paths, email addresses, and the private words and patterns of the
FORBIDDEN_TERMS and LEAK_GUARD_TERMS Actions secrets. Their format is
term-guard's (one term per line, `re:` for a pattern) and each line goes through
term-guard's own loader: nothing private is stored in this repository.
The `<!-- known-failures... -->` markers of regression issues are kept as they
are (they only carry a test identity from this repository and must stay exact).

- A comment (issue, pull request or review line) that carries a detail is
  deleted and posted again without it, so no edit history keeps it.
- An issue or pull request title or body, or a review body, is rewritten in place
  and the issue or pull request gets the `leak-masked` label, so a maintainer can
  purge its edit history.

It never prints the text or the terms.
"""
import importlib.util
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

sys.dont_write_bytecode = True  # nothing left in the checkout or the worktree
HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("term_guard", os.path.join(HERE, "term-guard.py"))
term_guard = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(term_guard)

LABEL = "leak-masked"
OWN = "github-actions[bot]"
KEEP = re.compile(r"<!-- known-failures(?:-run|: (?:(?!<!-- known-failures).)*?) -->")
# The placeholders this file writes: never masked again, so a private word that a
# placeholder contains cannot make each pass rewrite the text once more.
KEEP_ALL = re.compile(KEEP.pattern + r"|\[(?:address|tailnet-host|home|email|redacted)\]")

_PRIVATE_V4 = (r"10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}"
               r"|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}")
_A = re.ASCII  # \w and \d as in JavaScript: the two maskers give the same result
_V4 = re.compile(r"(?<![\w.])(?:" + _PRIVATE_V4 + r")(?:/\d{1,2})?(?![\w]|\.\d)", _A)
_V6 = re.compile(r"\bfd7a:115c:a1e0:[0-9a-f:]{4,}", re.I | _A)
_TS = re.compile(r"(?<![\w.-])(?![\w.-]*example)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b", re.I | _A)
# A home directory, wherever the path starts (file:///Users/..., /@fs/home/..., -I/Users/...,
# /var/home/..., /mnt/c/Users/...), JSON-escaped (\/Users\/...) or URL-encoded (%2FUsers%2F...):
# /Users/<name>, /home/<name>; C:\Users\<name>, C:/Users/<name>, \\server\Users\<name>, any case,
# any number of backslashes, and a Windows name with spaces up to the end of the path:
# a separator or a quote, bracket or comma; a `:` (never in a Windows name) unless it
# starts a second drive path (c:/...) right after; the space before a second drive path
# (the name never takes its drive letter); the end of the text.
# The whitespace is spelled out: JavaScript's \s, so the two maskers stop at the same place.
_WS = r"\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_NOT_A_NAME = r"(?![Ss]hared\b|[Rr][Uu][Nn][Nn][Ee][Rr](?:~\d+)?\b|\[)"
_NAME = r"[^" + _WS + r"/\\:*?\"<>|\[\]`'(),;]+"
_HOME = re.compile(r"(?:\\?/|%2[Ff])(?:Users|home)(?:\\?/|%2[Ff])" + _NOT_A_NAME + _NAME
                   + r"|(?:[A-Za-z]:(?:\\+|/)|(?<!\\)\\+)[Uu][Ss][Ee][Rr][Ss](?:\\+|/)" + _NOT_A_NAME
                   + r"(?:[^\\/:*?\"<>|\r\n]{1,40}(?=[\\/*?\"<>|'`),;\]}\r\n]|:(?![\\/])|(?<![^A-Za-z0-9\u00c0-\u024f][A-Za-z]):|[^A-Za-z0-9\u00c0-\u024f\ud800-\udfff\\/:*?\"<>|\r\n]+[A-Za-z]:[\\/]|$)|" + _NAME + r")", _A)
_FILE_EXT = r"(?:png|jpe?g|gif|svg|webp|pdf|ico|icns|txt|md|json|tsx?|m?js|swift|rs|py|zip)"
_EMAIL = re.compile(r"(?<![\w.+%\u00c0-\u024f-])(?!no-?reply(?:\+[\w.-]+)?@)(?!git@)[A-Za-z0-9._%+\u00c0-\u024f-]+@"
                    r"(?!users\.noreply\.github\.com\b|example\.(?:com|org|net)\b)"
                    r"[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.(?!" + _FILE_EXT + r"\b)[A-Za-z]{2,}\b", _A)


def _v4(m):
    text = m.group(0)
    if "/" in text and text.split("/")[0].endswith(".0"):
        return text  # a range (network address with a prefix), not a host
    return "[address]"


GENERIC = [(_V4, _v4), (_V6, "[address]"), (_TS, "[tailnet-host]"), (_HOME, "[home]"), (_EMAIL, "[email]")]


def load_all_terms(env=os.environ):
    """FORBIDDEN_TERMS and LEAK_GUARD_TERMS through term-guard's loader, one line at
    a time so a pattern that does not compile is skipped (and said) instead of
    stopping all masking. Longest plain term first, as term-guard sorts them."""
    terms, bad = [], 0
    for line in "\n".join([env.get("FORBIDDEN_TERMS", ""), env.get("LEAK_GUARD_TERMS", "")]).splitlines():
        try:
            terms += term_guard.load_terms(line)
        except re.error:
            bad += 1
    if bad:
        print(f"::warning::{bad} pattern(s) of the term secrets could not be compiled and were skipped.")
    plain = sorted({t for t in terms if isinstance(t, str)}, key=lambda t: (-len(t), t.lower()))
    return plain + [v for t in terms if not isinstance(t, str) for v in _both(t)]


def _both(rx):
    """A `re:` pattern as Python reads it (\\s, \\b, \\w, \\d in Unicode) and as
    JavaScript does (\\b, \\w, \\d in ASCII): whatever one of them finds is masked."""
    try:
        return [rx, re.compile(rx.pattern, (rx.flags & ~re.UNICODE) | re.ASCII)]
    except (re.error, ValueError):
        return [rx]


def _outside(keep, text, fix):
    """`fix` applied to the text between the matches of `keep`, which stay as they are."""
    out, last = [], 0
    for m in keep.finditer(text):
        out.append(fix(text[last:m.start()]))
        out.append(m.group(0))
        last = m.end()
    out.append(fix(text[last:]))
    return "".join(out)


def _generic(text):
    for rx, place in GENERIC:
        text = rx.sub(place, text)
    return text


def _terms(text, terms):
    for t in terms:
        rx = re.compile(re.escape(t), re.IGNORECASE) if isinstance(t, str) else t
        text = _outside(KEEP_ALL, text, lambda part, rx=rx: rx.sub("[redacted]", part))
    return text


def mask(text, terms):
    """`text` without the private details (placeholders in their place). Masking
    the result again changes nothing."""
    if not text:
        return text
    for _ in range(4):  # a detail glued to a term (10.1.2.3widget) shows once the term is masked
        out = _terms(_outside(KEEP, text, _generic), terms)
        if out == text:
            break
        text = out
    return text


def notice(user, where=""):
    who = f"@{user}" if user else "someone"
    return f"_This comment by {who} was posted again by leak-guard without the private details it carried{where}._\n\n"


def _label(api, repo, number):
    api("POST", f"/repos/{repo}/labels", {"name": LABEL, "color": "b60205",
                                          "description": "Private details were masked by leak-guard"}, ok=(201, 422))
    api("POST", f"/repos/{repo}/issues/{number}/labels", {"labels": [LABEL]})


def handle(name, event, api, terms):
    """Mask the event's text. Returns what was done (no text, no term)."""
    if (event.get("sender") or {}).get("login") == OWN:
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
            _label(api, repo, issue["number"])
            done.append(f"issue #{issue['number']} masked")
    elif name == "pull_request_target":
        pr = event["pull_request"]
        changes = fix_fields(pr, ("title", "body"))
        if changes:
            api("PATCH", f"/repos/{repo}/pulls/{pr['number']}", changes)
            _label(api, repo, pr["number"])
            done.append(f"pull request #{pr['number']} masked")
    elif name == "issue_comment":
        c, number = event["comment"], event["issue"]["number"]
        clean = mask(c.get("body"), terms)
        if clean != c.get("body"):
            if api("DELETE", f"/repos/{repo}/issues/comments/{c['id']}", ok=(204, 404)) == 204:
                api("POST", f"/repos/{repo}/issues/{number}/comments", {"body": notice((c.get("user") or {}).get("login")) + clean})
                done.append(f"comment on #{number} reposted")
    elif name == "pull_request_review":
        r, number = event["review"], event["pull_request"]["number"]
        clean = mask(r.get("body"), terms)
        if r.get("body") and clean != r.get("body"):
            api("PUT", f"/repos/{repo}/pulls/{number}/reviews/{r['id']}", {"body": clean})
            _label(api, repo, number)
            done.append(f"review on #{number} masked")
    elif name == "pull_request_review_comment":
        c, number = event["comment"], event["pull_request"]["number"]
        clean = mask(c.get("body"), terms)
        if clean != c.get("body"):
            path = mask(c.get("path") or "", terms)
            body = notice((c.get("user") or {}).get("login"), f" on `{path}`" if path else "") + clean
            if api("DELETE", f"/repos/{repo}/pulls/comments/{c['id']}", ok=(204, 404)) != 204:
                return "gone already"  # another run removed it: posting again would make a copy
            if c.get("in_reply_to_id"):
                st = api("POST", f"/repos/{repo}/pulls/{number}/comments/{c['in_reply_to_id']}/replies", {"body": body}, ok=None)
            else:
                line = c.get("line") or c.get("original_line")
                st = api("POST", f"/repos/{repo}/pulls/{number}/comments",
                         {"body": body, "commit_id": c.get("commit_id") or c.get("original_commit_id"), "path": c.get("path"),
                          "line": line, "side": c.get("side") or "RIGHT"}, ok=None) if line and c.get("path") else 0
            if not st or st >= 400:
                api("POST", f"/repos/{repo}/issues/{number}/comments", {"body": body})
            done.append(f"review comment on #{number} reposted")
    return "; ".join(done) or "clean"


def sweep(api_get, api, terms, repo, hours=2, max_pages=20):
    """Everything updated in the last `hours`: issue and pull request bodies, the
    reviews of those pull requests, issue comments, review comments. Every page is
    read (up to `max_pages` of 100). One item that fails does not stop the others.
    Returns what was done and the number of failures."""
    since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(time.time() - hours * 3600))
    base = {"repository": {"full_name": repo}}
    done, failed = [], 0

    def pages(path):
        """Every row of a listing. A listing that cannot be read is counted as
        failed and said; the other listings are still read."""
        nonlocal failed
        try:
            for page in range(1, max_pages + 1):
                rows = api_get(f"{path}&per_page=100&page={page}")
                yield from rows
                if len(rows) < 100:
                    return
            print(f"::warning::{path.split('?')[0]}: stopped after {max_pages} pages of 100.")
        except Exception as err:  # noqa: BLE001 - one listing never stops the sweep
            failed += 1
            print(f"::warning::reading {path.split('?')[0]} failed: {type(err).__name__}")

    def run(name, event):
        nonlocal failed
        try:
            r = handle(name, base | event, api, terms)
        except Exception as err:  # noqa: BLE001 - one item never stops the sweep
            failed += 1
            print(f"::warning::{name} failed: {type(err).__name__}: {str(err)[:120]}")
            return
        if r not in ("clean", "skip: own event", "gone already"):
            done.append(r)

    for issue in pages(f"/repos/{repo}/issues?state=all&sort=updated&direction=desc&since={since}"):
        sender = {"login": (issue.get("user") or {}).get("login")}
        if "pull_request" in issue:  # the issues listing returns pull requests too
            run("pull_request_target", {"sender": sender, "pull_request": issue})
            for review in list(pages(f"/repos/{repo}/pulls/{issue['number']}/reviews?")):
                if review.get("body"):
                    run("pull_request_review", {"sender": review.get("user") or {}, "pull_request": {"number": issue["number"]}, "review": review})
        else:
            run("issues", {"sender": sender, "issue": issue})
    for c in pages(f"/repos/{repo}/issues/comments?sort=updated&direction=desc&since={since}"):
        number = int(str(c.get("issue_url", "")).rstrip("/").rsplit("/", 1)[-1] or 0)
        run("issue_comment", {"sender": c.get("user") or {}, "issue": {"number": number}, "comment": c})
    for c in pages(f"/repos/{repo}/pulls/comments?sort=updated&direction=desc&since={since}"):
        number = int(str(c.get("pull_request_url", "")).rstrip("/").rsplit("/", 1)[-1] or 0)
        run("pull_request_review_comment", {"sender": c.get("user") or {}, "pull_request": {"number": number}, "comment": c})
    return ("; ".join(done) or "clean"), failed


def github_api(token, base="https://api.github.com"):
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
               "X-GitHub-Api-Version": "2022-11-28", "Content-Type": "application/json"}

    def call(method, path, body=None, ok=(200, 201, 204)):
        req = urllib.request.Request(base + path, method=method, headers=headers,
                                     data=json.dumps(body).encode() if body is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                status = resp.status
        except urllib.error.HTTPError as err:
            status = err.code
        if ok is not None and status not in ok:
            raise RuntimeError(f"{method} {path.split('?')[0]} answered {status}")
        return status

    def get(path):
        req = urllib.request.Request(base + path, headers=headers)
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.load(resp)

    return call, get


def main(argv):
    if "--mask" in argv:  # parity tests: JSON list of strings in, JSON list out
        terms = load_all_terms()
        print(json.dumps([mask(t, terms) for t in json.load(sys.stdin)]))
        return 0
    terms = load_all_terms()
    if not os.environ.get("LEAK_GUARD_TERMS", "").strip():
        print("::warning::LEAK_GUARD_TERMS is empty: only the generic patterns and FORBIDDEN_TERMS apply.")
    api, get = github_api(os.environ["GH_TOKEN"], os.environ.get("GITHUB_API_URL", "https://api.github.com"))
    if "--sweep" in argv:
        result, failed = sweep(get, api, terms, os.environ["GITHUB_REPOSITORY"])
        print(result + (f" ({failed} failed)" if failed else ""))
        return 1 if failed else 0
    with open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8") as fh:
        event = json.load(fh)
    print(handle(os.environ.get("GITHUB_EVENT_NAME", ""), event, api, terms))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
