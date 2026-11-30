import importlib.util, os, unittest

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location("leak_guard", os.path.join(HERE, "leak-guard.py"))
lg = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(lg)

TERMS = lg.load_all_terms({"FORBIDDEN_TERMS": "Widgetco\n# comment\n", "LEAK_GUARD_TERMS": "myhost-01\nre:-p\\s*2222\\b\n"})


class Mask(unittest.TestCase):
    def check(self, text, must_not_contain, placeholder):
        out = lg.mask(text, TERMS)
        self.assertNotIn(must_not_contain, out)
        self.assertIn(placeholder, out)

    def test_generic_details(self):
        self.check("served at 10.9.8.7:80", "10.9.8.7", "<address>")
        self.check("node 100.101.102.103 up", "100.101.102.103", "<address>")
        self.check("http://box.my-tailnet.ts.net:81/mcp", "my-tailnet", "<host>.<tailnet>.ts.net")
        self.check("log at /Users/alice/code/x.ts", "alice", "<home>")
        self.check("log at /home/bob/x", "bob", "<home>")
        self.check("Reported by Ann (ann.lee@corp-mail.ca) via a bot", "ann.lee@corp-mail.ca", "<email>")

    def test_secret_terms(self):
        self.check("ticket for WIDGETCO", "WIDGETCO", "<redacted>")
        self.check("runs on myhost-01", "myhost-01", "<redacted>")
        self.check("ssh -p 2222 x", "-p 2222", "<redacted>")

    def test_generic_text_is_untouched(self):
        for text in ("ranges 100.64.0.0/10 and 10.0.0.0/8", "loopback 127.0.0.1", "see /home/runner/work",
                     "http://<host>.<tailnet>.ts.net:<port>/mcp", "a.example.ts.net", "mail noreply@anthropic.com",
                     "user@users.noreply.github.com", "contact someone@example.com", "version 1.10.2", "/Users/<name>/x"):
            self.assertEqual(lg.mask(text, TERMS), text, text)


class Events(unittest.TestCase):
    def run_event(self, name, event):
        calls = []
        result = lg.handle(name, event, lambda method, path, body=None: calls.append((method, path, body)), TERMS)
        return result, calls

    def base(self):
        return {"repository": {"full_name": "o/r"}, "sender": {"login": "someone"}}

    def test_issue_body_masked_and_labelled(self):
        e = self.base() | {"issue": {"number": 7, "title": "ok", "body": "on myhost-01"}}
        result, calls = self.run_event("issues", e)
        self.assertEqual(calls[0][:2], ("PATCH", "/repos/o/r/issues/7"))
        self.assertEqual(calls[0][2], {"body": "on <redacted>"})
        self.assertEqual(calls[1], ("POST", "/repos/o/r/issues/7/labels", {"labels": ["leak-masked"]}))

    def test_comment_deleted_and_reposted(self):
        e = self.base() | {"issue": {"number": 7}, "comment": {"id": 99, "body": "ip 10.1.2.3", "user": {"login": "ann"}}}
        result, calls = self.run_event("issue_comment", e)
        self.assertEqual(calls[0], ("DELETE", "/repos/o/r/issues/comments/99", None))
        self.assertEqual(calls[1][:2], ("POST", "/repos/o/r/issues/7/comments"))
        self.assertIn("@ann", calls[1][2]["body"])
        self.assertIn("<address>", calls[1][2]["body"])
        self.assertNotIn("10.1.2.3", calls[1][2]["body"])

    def test_pull_request_and_review_comment(self):
        e = self.base() | {"pull_request": {"number": 8, "title": "Widgetco fix", "body": "clean"}}
        _, calls = self.run_event("pull_request_target", e)
        self.assertEqual(calls[0], ("PATCH", "/repos/o/r/pulls/8", {"title": "<redacted> fix"}))
        e = self.base() | {"pull_request": {"number": 8}, "comment": {"id": 5, "body": "/Users/alice/x", "path": "a.ts", "user": {"login": "z"}}}
        _, calls = self.run_event("pull_request_review_comment", e)
        self.assertEqual(calls[0], ("DELETE", "/repos/o/r/pulls/comments/5", None))
        self.assertIn("`a.ts`", calls[1][2]["body"])

    def test_review_body(self):
        e = self.base() | {"pull_request": {"number": 9}, "review": {"id": 3, "body": "tested on myhost-01"}}
        _, calls = self.run_event("pull_request_review", e)
        self.assertEqual(calls[0], ("PUT", "/repos/o/r/pulls/9/reviews/3", {"body": "tested on <redacted>"}))

    def test_clean_text_makes_no_call(self):
        e = self.base() | {"issue": {"number": 7, "title": "ok", "body": "a generic report"}}
        self.assertEqual(self.run_event("issues", e), ("clean", []))

    def test_own_events_are_skipped(self):
        e = self.base() | {"sender": {"login": "github-actions[bot]"}, "issue": {"number": 7, "title": "x", "body": "on myhost-01"}}
        self.assertEqual(self.run_event("issues", e), ("skip: own event", []))


if __name__ == "__main__":
    unittest.main()
