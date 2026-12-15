import json
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ddotmail import DdotMail, DdotMailError  # noqa: E402

SEEN = []
REPLIES = []


class Handler(BaseHTTPRequestHandler):
    def _go(self):
        n = int(self.headers.get("content-length") or 0)
        SEEN.append((self.command, self.path, {k.lower(): v for k, v in self.headers.items()}, self.rfile.read(n)))
        status, body = REPLIES.pop(0) if REPLIES else (200, {"data": {}})
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    do_GET = do_POST = do_DELETE = _go

    def log_message(self, *a):  # keep test output clean
        pass


class Smoke(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = "http://127.0.0.1:%d" % cls.server.server_port

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        SEEN.clear()
        REPLIES.clear()
        self.c = DdotMail("ddm_test", base_url=self.url, max_retries=2)

    def test_send_has_auth_body_and_idempotency_key(self):
        REPLIES.append((202, {"data": {"id": "m1"}}))
        r = self.c.send_email({"from": "a@b.dev", "to": ["c@d.com"], "text": "t", "subject": "s"})
        self.assertEqual(r["data"]["id"], "m1")
        method, path, headers, body = SEEN[0]
        self.assertEqual((method, path), ("POST", "/v1/emails"))
        self.assertEqual(headers["authorization"], "Bearer ddm_test")
        self.assertTrue(headers["idempotency-key"])
        self.assertEqual(json.loads(body)["to"], ["c@d.com"])

    def test_send_retries_with_same_key(self):
        REPLIES.extend([(503, {}), (202, {"data": {"id": "m2"}})])
        self.c.send_email({"from": "a@b.dev", "to": ["c@d.com"], "text": "t", "subject": "s"}, idempotency_key="k1")
        self.assertEqual([s[2]["idempotency-key"] for s in SEEN], ["k1", "k1"])

    def test_create_is_not_retried(self):
        REPLIES.extend([(500, {}), (200, {})])
        with self.assertRaises(DdotMailError) as cm:
            self.c.create_domain({"name": "acme.dev"})
        self.assertEqual(cm.exception.status, 500)
        self.assertEqual(len(SEEN), 1)

    def test_error_carries_code_and_message(self):
        REPLIES.append((422, {"code": "validation_error", "message": "bad from"}))
        with self.assertRaises(DdotMailError) as cm:
            self.c.get_email("x/y")
        self.assertEqual((cm.exception.status, cm.exception.code, str(cm.exception)), (422, "validation_error", "bad from"))
        self.assertEqual(SEEN[0][1], "/v1/emails/x%2Fy")

    def test_query_and_keyword_param(self):
        self.c.get_usage(from_="2026-01-01", group_by="day")
        self.assertEqual(SEEN[0][1], "/v1/usage?from=2026-01-01&group_by=day")
        self.c.list_emails(limit=5)
        self.assertEqual(SEEN[1][1], "/v1/emails?limit=5")

    def test_template_routes(self):
        self.c.publish_template_version("t1", 2)
        self.c.render_template_version("t1", 2, {"variables": {"name": "Ann"}})
        self.assertEqual([s[1] for s in SEEN], ["/v1/templates/t1/versions/2/publish", "/v1/templates/t1/versions/2/render"])

    def test_requires_key(self):
        with self.assertRaises(ValueError):
            DdotMail("")


if __name__ == "__main__":
    unittest.main()
