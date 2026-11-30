import io
import json
import os
import tempfile
import threading
import unittest
import uuid
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from amo import AmoClient, secret_file, NoRedirect
from lead_server import LeadService, make_handler


class TransportTests(unittest.TestCase):
    def test_tokens_require_private_files_and_host_is_pinned(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'token'
            path.write_text('test-secret')
            os.chmod(path, 0o644)
            with self.assertRaises(ValueError): secret_file(path)
            os.chmod(path, 0o600)
            self.assertEqual(secret_file(path), 'test-secret')
        with self.assertRaises(ValueError): AmoClient('outside.example.com', lambda: 'test')
        with self.assertRaises(ValueError): AmoClient('example.amocrm.ru', lambda: 'test').request('GET', 'https://outside.test')
        self.assertIsNone(NoRedirect().redirect_request(None, None, 302, '', {}, 'https://outside.test'))

    def test_old_database_schema_is_migrated_without_deleting_records(self):
        import sqlite3
        with tempfile.TemporaryDirectory() as temp:
            path = temp + '/leads.sqlite'
            with sqlite3.connect(path) as db:
                db.execute('CREATE TABLE requests (id TEXT PRIMARY KEY,fingerprint TEXT,state TEXT,created INTEGER,consent TEXT,receipt TEXT)')
                db.execute('INSERT INTO requests VALUES (?,?,?,?,?,?)', ('old', 'hash', 'created', 123, 'v1', 'receipt'))
            db.close()
            service = LeadService(path, 'example.amocrm.ru', 'test', 1, 'https://example.com', 'https://example.com/', 'v1', 1,
                                  status_id=2, field_map={'request_id': 2, 'ym_client_id': 3})
            with service.connect() as db:
                self.assertEqual(db.execute('SELECT id,receipt FROM requests').fetchone(), ('old', 'receipt'))
                self.assertTrue({'lead_id', 'export_json'} <= {r[1] for r in db.execute('PRAGMA table_info(requests)')})
            with self.assertRaises(sqlite3.ProgrammingError):
                db.execute('SELECT 1')


class HTTPBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.service = LeadService(self.temp.name + '/test.sqlite', 'example.amocrm.ru', 'test', 1,
                                   'https://b2b.aerotone.ru', 'https://b2b.aerotone.ru/', 'v1', 1,
                                   status_id=2, field_map={'request_id': 2, 'ym_client_id': 3})
        self.service.deliver = Mock(return_value={'lead_id': 100, 'merged': False})
        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(self.service))
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)
        self.url = 'http://127.0.0.1:' + str(self.httpd.server_port) + '/api/leads'

    def call(self, method, data=None, origin='https://b2b.aerotone.ru', content_type='application/json'):
        return urlopen(Request(self.url, data=data, method=method, headers={'Origin': origin, 'Content-Type': content_type}), timeout=3)

    def test_preflight_allows_only_exact_origin(self):
        with self.call('OPTIONS') as response:
            self.assertEqual(response.status, 204)
            self.assertEqual(response.headers['Access-Control-Allow-Origin'], 'https://b2b.aerotone.ru')
        with self.assertRaises(HTTPError) as error:
            self.call('OPTIONS', origin='https://outside.test')
        self.assertEqual(error.exception.code, 403)
        error.exception.close()

    def test_rejects_foreign_origin_malformed_and_oversized_body_without_crm(self):
        for body, origin in [(b'{}', 'https://outside.test'), (b'not json', 'https://b2b.aerotone.ru'),
                             (b'x' * 24577, 'https://b2b.aerotone.ru')]:
            with self.assertRaises(HTTPError) as error: self.call('POST', body, origin)
            error.exception.close()
        self.service.deliver.assert_not_called()

    def test_acceptance_is_server_confirmed_and_no_cache(self):
        payload = {'request_id': str(uuid.uuid4()), 'name': 'Test', 'company': 'Example',
                   'phone': '+74951234567', 'email': 'test@example.com', 'consent': True,
                   'consent_version': 'v1', 'page': 'https://b2b.aerotone.ru/', 'website': '', 'quiz': {}}
        with self.call('POST', json.dumps(payload).encode()) as response:
            self.assertEqual(json.load(response), {'status': 'created', 'request_id': payload['request_id']})
            self.assertEqual(response.headers['Cache-Control'], 'no-store')
        self.service.deliver.assert_called_once()


if __name__ == '__main__':
    unittest.main()
