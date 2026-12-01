"""Server-side sender for the private Aerotone lead backup Sheet.

Use only from the receiving API. Never expose the endpoint key in browser JS.
"""
import json
import re
from urllib.request import Request, urlopen


class BackupDeliveryError(Exception):
    """The Sheet did not confirm this request."""


def send_backup(data, endpoint, key, timeout=8):
    """Return the confirmed request ID, or raise BackupDeliveryError.

    Apps Script ContentService can return HTTP 200 for an application error.
    The JSON response must therefore contain ok=true and the same request ID.
    """
    if not isinstance(data, dict) or not isinstance(data.get('request_id'), str):
        raise BackupDeliveryError('Invalid request')
    if not isinstance(endpoint, str) or not re.fullmatch(
            r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec', endpoint):
        raise BackupDeliveryError('Invalid backup endpoint')
    if not isinstance(key, str) or len(key) < 32:
        raise BackupDeliveryError('Missing backup key')
    payload = dict(data)
    payload['key'] = key
    body = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
    if len(body) > 12000:
        raise BackupDeliveryError('Backup body too large')
    request = Request(endpoint, data=body, method='POST',
                      headers={'Content-Type': 'text/plain; charset=utf-8'})
    try:
        with urlopen(request, timeout=timeout) as response:
            content = response.read(4097)
    except Exception as exc:
        raise BackupDeliveryError('Backup delivery failed') from exc
    if len(content) > 4096:
        raise BackupDeliveryError('Invalid backup response')
    try:
        result = json.loads(content.decode('utf-8'))
    except (UnicodeError, ValueError) as exc:
        raise BackupDeliveryError('Invalid backup response') from exc
    if (not isinstance(result, dict) or result.get('ok') is not True
            or result.get('request_id') != data['request_id']):
        raise BackupDeliveryError('Backup not confirmed')
    return data['request_id']
