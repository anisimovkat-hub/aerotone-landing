"""Small, bounded API transport. Tokens never enter the public website."""
import json
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def secret_file(path):
    file = Path(path)
    if file.stat().st_mode & 0o077:
        raise ValueError('Secret file permissions must be 0600 or stricter')
    token = file.read_text().strip()
    if not token or len(token) > 8192 or re.search(r'\s', token):
        raise ValueError('Invalid secret file')
    return token


class AmoClient:
    def __init__(self, domain, token_provider):
        if not re.fullmatch(r'[a-z0-9-]+\.amocrm\.ru', domain):
            raise ValueError('Use the confirmed client amoCRM account host')
        self.domain, self.token_provider = domain, token_provider
        self.opener = build_opener(NoRedirect())
        self.lock = threading.Lock()
        self.last_request = 0.0

    def request(self, method, path, body=None, query=None):
        if not path.startswith('/api/v4/') or '?' in path or '#' in path:
            raise ValueError('Invalid API path')
        with self.lock:
            time.sleep(max(0, self.last_request + 0.5 - time.monotonic()))
            self.last_request = time.monotonic()
        url = 'https://' + self.domain + path
        if query:
            url += '?' + urlencode(query, doseq=True)
        payload = json.dumps(body, ensure_ascii=False).encode() if body is not None else None
        req = Request(url, data=payload, method=method, headers={
            'Authorization': 'Bearer ' + self.token_provider(),
            'Content-Type': 'application/json', 'Accept': 'application/json',
        })
        with self.opener.open(req, timeout=12) as response:
            if response.status == 204:
                return {}
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError('CRM response too large')
            return json.loads(raw)

    def collection(self, path, key, query=None, max_pages=100):
        for page in range(1, max_pages + 1):
            data = self.request('GET', path, query={**(query or {}), 'limit': 100, 'page': page})
            yield from data.get('_embedded', {}).get(key, [])
            if not data.get('_links', {}).get('next'):
                return
        raise ValueError('CRM pagination limit exceeded; no checkpoint advanced')


def client_from_environment():
    path = os.environ.get('AMO_ACCESS_TOKEN_FILE')
    if not path:
        raise ValueError('Configure AMO_ACCESS_TOKEN_FILE outside the repository')
    secret_file(path)  # Fail at startup, before any form is enabled.
    return AmoClient(os.environ['AMO_DOMAIN'], lambda: secret_file(path))
