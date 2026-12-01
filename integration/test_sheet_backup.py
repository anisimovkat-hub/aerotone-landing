import io
import json
import unittest
from unittest.mock import patch

from sheet_backup import BackupDeliveryError, send_backup


ENDPOINT = 'https://script.google.com/macros/s/TEST_deployment-123/exec'
KEY = 'k' * 48
LEAD = {'request_id': '0d64cf8d-46a3-4ec1-bc9b-8d6bbcf4fc79',
        'email': 'test@example.invalid', 'phone': '+79990000000', 'consent': True}


class Response:
    def __init__(self, value):
        self.stream = io.BytesIO(json.dumps(value).encode())

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def read(self, n):
        return self.stream.read(n)


class SheetBackupTests(unittest.TestCase):
    @patch('sheet_backup.urlopen')
    def test_confirmed_delivery(self, urlopen):
        urlopen.return_value = Response({'ok': True, 'request_id': LEAD['request_id']})
        self.assertEqual(send_backup(LEAD, ENDPOINT, KEY), LEAD['request_id'])
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), 'POST')
        self.assertEqual(request.full_url, ENDPOINT)
        self.assertEqual(json.loads(request.data)['key'], KEY)
        self.assertEqual(urlopen.call_args.kwargs['timeout'], 8)

    @patch('sheet_backup.urlopen')
    def test_http_200_application_error_is_failure(self, urlopen):
        urlopen.return_value = Response({'ok': False, 'error': 'Busy'})
        with self.assertRaises(BackupDeliveryError):
            send_backup(LEAD, ENDPOINT, KEY)

    @patch('sheet_backup.urlopen')
    def test_mismatched_receipt_is_failure(self, urlopen):
        urlopen.return_value = Response({'ok': True, 'request_id': 'another'})
        with self.assertRaises(BackupDeliveryError):
            send_backup(LEAD, ENDPOINT, KEY)

    def test_non_google_endpoint_is_rejected(self):
        with self.assertRaises(BackupDeliveryError):
            send_backup(LEAD, 'https://example.com/collect', KEY)

    def test_missing_secret_is_rejected(self):
        with self.assertRaises(BackupDeliveryError):
            send_backup(LEAD, ENDPOINT, '')


if __name__ == '__main__':
    unittest.main()
