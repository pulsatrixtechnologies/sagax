import importlib.util, json, os, subprocess, sys, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("leak_guard", os.path.join(HERE, "leak-guard.py"))
lg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(lg)

ENV = {"FORBIDDEN_TERMS": "Widgetco\nwidget\n# comment\n", "LEAK_GUARD_TERMS": "myhost-01\nre:-p\\s*2222\\b\nre:(?P<bad\n"}
TERMS = lg.load_all_terms(ENV)


class Mask(unittest.TestCase):
    def check(self, text, gone, placeholder):
        out = lg.mask(text, TERMS)
        self.assertNotIn(gone, out, text)
        self.assertIn(placeholder, out, text)

    def test_generic_details(self):
        self.check("served at 10.9.8.7:80", "10.9.8.7", "[address]")
        self.check("host 192.168.1.50/24 here", "192.168.1.50", "[address]")
        self.check("node 100.101.102.103 up", "100.101.102.103", "[address]")
        self.check("v6 fd7a:115c:a1e0::1234:abcd", "1234:abcd", "[address]")
        self.check("http://box.my-tailnet.ts.net:81/mcp", "my-tailnet", "[tailnet-host]")
        self.check("tailnet my-net.ts.net", "my-net", "[tailnet-host]")
        self.check("log at /Users/alice/code/x.ts", "alice", "[home]")
        self.check("log at /home/bob/x", "bob", "[home]")
        self.check(r"log at C:\Users\carol\x", "carol", "[home]")
        self.check("Reported by Ann (ann.lee@corp-mail.ca) via a bot", "ann.lee@corp-mail.ca", "[email]")

    def test_secret_terms_longest_first_and_bad_pattern_skipped(self):
        self.check("ticket for WIDGETCO now", "WIDGETCO", "[redacted]")
        self.assertEqual(lg.mask("for widgetco", TERMS), "for [redacted]")  # not "[redacted]co"
        self.check("runs on myhost-01", "myhost-01", "[redacted]")
        self.check("ssh -p 2222 x", "-p 2222", "[redacted]")

    def test_generic_text_is_untouched(self):
        for text in ("ranges 100.64.0.0/10 and 10.0.0.0/8, 192.168.0.0/16", "loopback 127.0.0.1",
                     "see /home/runner/work", "src/pages/home/index.tsx", "[host].[tailnet].ts.net:[port]",
                     "a.example.ts.net", "mail noreply@anthropic.com and no-reply@corp.ca", "user@users.noreply.github.com",
                     "contact someone@example.com", "git@github.com:org/repo.git", "AppIcon@2x.png",
                     "pkg@1.0.0-rc.next", "version 1.10.2", "/Users/[name]/x"):
            self.assertEqual(lg.mask(text, TERMS), text, text)

    def test_known_failures_markers_stay_exact(self):
        text = "test on 10.9.8.7 <!-- known-failures: a.test.ts > refuses 10.1.2.3 --> <!-- known-failures-run -->"
        out = lg.mask(text, TERMS)
        self.assertIn("<!-- known-failures: a.test.ts > refuses 10.1.2.3 -->", out)
        self.assertIn("<!-- known-failures-run -->", out)
        self.assertTrue(out.startswith("test on [address]"))


class Api:
    def __init__(self, statuses=None):
        self.calls, self.statuses = [], statuses or {}

    def __call__(self, method, path, body=None, ok=(200, 201, 204)):
        self.calls.append((method, path, body))
        return self.statuses.get((method, path), 201)


class Events(unittest.TestCase):
    def base(self):
        return {"repository": {"full_name": "o/r"}, "sender": {"login": "someone"}}

    def test_issue_body_masked_and_labelled(self):
        api = Api()
        lg.handle("issues", self.base() | {"issue": {"number": 7, "title": "ok", "body": "on myhost-01"}}, api, TERMS)
        self.assertEqual(api.calls[0], ("PATCH", "/repos/o/r/issues/7", {"body": "on [redacted]"}))
        self.assertEqual(api.calls[1][:2], ("POST", "/repos/o/r/labels"))
        self.assertEqual(api.calls[2], ("POST", "/repos/o/r/issues/7/labels", {"labels": ["leak-masked"]}))

    def test_comment_deleted_and_reposted(self):
        api = Api()
        lg.handle("issue_comment", self.base() | {"issue": {"number": 7}, "comment": {"id": 99, "body": "ip 10.1.2.3", "user": {"login": "ann"}}}, api, TERMS)
        self.assertEqual(api.calls[0], ("DELETE", "/repos/o/r/issues/comments/99", None))
        self.assertIn("@ann", api.calls[1][2]["body"])
        self.assertIn("[address]", api.calls[1][2]["body"])

    def test_review_comment_reposted_on_its_line(self):
        api = Api()
        c = {"id": 5, "body": "/Users/alice/x", "path": "a.ts", "line": 12, "side": "RIGHT", "commit_id": "abc", "user": {"login": "z"}}
        lg.handle("pull_request_review_comment", self.base() | {"pull_request": {"number": 8}, "comment": c}, api, TERMS)
        self.assertEqual(api.calls[0], ("DELETE", "/repos/o/r/pulls/comments/5", None))
        method, path, body = api.calls[1]
        self.assertEqual((method, path), ("POST", "/repos/o/r/pulls/8/comments"))
        self.assertEqual((body["path"], body["line"], body["commit_id"]), ("a.ts", 12, "abc"))
        self.assertEqual(len(api.calls), 2)

    def test_review_comment_falls_back_to_a_comment(self):
        api = Api({("POST", "/repos/o/r/pulls/8/comments"): 422})
        c = {"id": 5, "body": "/Users/alice/x", "path": "a.ts", "line": 12, "commit_id": "abc", "user": {"login": "z"}}
        lg.handle("pull_request_review_comment", self.base() | {"pull_request": {"number": 8}, "comment": c}, api, TERMS)
        self.assertEqual(api.calls[-1][:2], ("POST", "/repos/o/r/issues/8/comments"))

    def test_reply_stays_in_its_thread(self):
        api = Api()
        c = {"id": 6, "body": "on myhost-01", "in_reply_to_id": 5, "path": "a.ts", "user": {"login": "z"}}
        lg.handle("pull_request_review_comment", self.base() | {"pull_request": {"number": 8}, "comment": c}, api, TERMS)
        self.assertEqual(api.calls[1][:2], ("POST", "/repos/o/r/pulls/8/comments/5/replies"))

    def test_pull_request_and_review(self):
        api = Api()
        lg.handle("pull_request_target", self.base() | {"pull_request": {"number": 8, "title": "Widgetco fix", "body": "clean"}}, api, TERMS)
        self.assertEqual(api.calls[0], ("PATCH", "/repos/o/r/pulls/8", {"title": "[redacted] fix"}))
        api = Api()
        lg.handle("pull_request_review", self.base() | {"pull_request": {"number": 9}, "review": {"id": 3, "body": "tested on myhost-01"}}, api, TERMS)
        self.assertEqual(api.calls[0], ("PUT", "/repos/o/r/pulls/9/reviews/3", {"body": "tested on [redacted]"}))

    def test_clean_text_and_own_events_make_no_call(self):
        api = Api()
        self.assertEqual(lg.handle("issues", self.base() | {"issue": {"number": 7, "title": "ok", "body": "generic"}}, api, TERMS), "clean")
        own = self.base() | {"sender": {"login": "github-actions[bot]"}, "issue": {"number": 7, "title": "x", "body": "on myhost-01"}}
        self.assertEqual(lg.handle("issues", own, api, TERMS), "skip: own event")
        self.assertEqual(api.calls, [])

    def test_sweep_fixes_what_events_missed(self):
        pages = {
            "issues": [{"number": 1, "title": "t", "body": "ok", "user": {"login": "a"}},
                       {"number": 2, "title": "t", "body": "on myhost-01", "user": {"login": "a"}, "pull_request": {}}],
            "issues/comments": [{"id": 10, "body": "ip 10.1.2.3", "user": {"login": "b"}, "issue_url": "https://x/repos/o/r/issues/1"}],
            "pulls/comments": [{"id": 20, "body": "clean", "user": {"login": "c"}, "pull_request_url": "https://x/repos/o/r/pulls/2"}],
        }

        def get(path):
            key = path.split("/repos/o/r/")[1].split("?")[0]
            return pages[key]

        api = Api()
        result = lg.sweep(get, api, TERMS, "o/r")
        self.assertIn("pull request #2 masked", result)
        self.assertIn("comment on #1 reposted", result)
        self.assertNotIn("#20", json.dumps(api.calls))


class Cli(unittest.TestCase):
    def test_mask_mode_for_parity_tests(self):
        env = dict(os.environ, **ENV)
        out = subprocess.run([sys.executable, os.path.join(HERE, "leak-guard.py"), "--mask"], input=json.dumps(["on 10.9.8.7", "clean"]),
                             capture_output=True, text=True, env=env, check=True).stdout
        self.assertEqual(json.loads(out.strip().splitlines()[-1]), ["on [address]", "clean"])


if __name__ == "__main__":
    unittest.main()
