"""HTTP runtime shared by the generated operations. Standard library only."""
import json
import time
import urllib.error
import urllib.parse
import urllib.request


class DdotMailError(Exception):
    def __init__(self, message, status=0, code="error", body=None):
        super().__init__(message)
        self.status = status
        self.code = code
        self.body = body


def _default_transport(method, url, headers, body, timeout):
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:  # noqa: S310 (caller-chosen base URL)
            return res.status, {k.lower(): v for k, v in res.headers.items()}, res.read()
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read()


class Runtime:
    def __init__(self, api_key, base_url="https://api.ddotsmail.com", timeout=30, max_retries=2, transport=None):
        if not api_key:
            raise ValueError("DdotMail: an API key is required")
        self._key = api_key
        self._base = base_url.rstrip("/") + "/v1"
        self._timeout = timeout
        self._retries = max_retries
        self._transport = transport or _default_transport

    @staticmethod
    def _p(value):
        return urllib.parse.quote(str(value), safe="")

    def _request(self, method, path, query=None, body=None, headers=None, retry_safe=False):
        qs = urllib.parse.urlencode({k: v for k, v in (query or {}).items() if v is not None})
        url = self._base + path + ("?" + qs if qs else "")
        hdrs = {"authorization": "Bearer " + self._key, "accept": "application/json", **(headers or {})}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            hdrs["content-type"] = "application/json"
        attempts = self._retries + 1 if retry_safe else 1
        for i in range(1, attempts + 1):
            try:
                status, rh, raw = self._transport(method, url, hdrs, data, self._timeout)
            except OSError:
                if i < attempts:
                    time.sleep(0.2 * 2 ** (i - 1))
                    continue
                raise DdotMailError("network error", 0, "network_error")
            try:
                parsed = json.loads(raw) if raw else {}
            except ValueError:
                parsed = {}
            if 200 <= status < 300:
                return parsed
            if i < attempts and (status in (409, 429) or status >= 500):
                try:
                    wait = min(float(rh.get("retry-after", "")), 10)
                except ValueError:
                    wait = 0.2 * 2 ** (i - 1)
                time.sleep(wait if wait > 0 else 0.2 * 2 ** (i - 1))
                continue
            msg = parsed.get("message") or parsed.get("title") or "HTTP %d" % status
            raise DdotMailError(msg, status, parsed.get("code") or "http_%d" % status, parsed)
