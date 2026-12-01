"""Receiving adapter. Python 3.9+, no third-party dependencies.
Deploy behind HTTPS on the client-approved Russian server; see README.md.
"""
import hashlib
import hmac
import ipaddress
import json
import os
import re
import sqlite3
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from amo import AmoClient, client_from_environment
from attribution import clean_params, clean_tracking
from amo import secret_file
from sheet_backup import send_backup


def normalize_email(value):
    parts = value.split('@')
    if len(parts) != 2 or len(parts[0]) > 64:
        raise ValueError('Invalid email')
    local, domain = parts
    labels = domain.split('.')
    if (not re.fullmatch(r"[a-zA-Z0-9!#$%&'*+/=?^_`{|}~.-]+", local)
            or local.startswith('.') or local.endswith('.') or '..' in local
            or len(labels) < 2
            or any(not re.fullmatch(r'[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?', label) for label in labels)
            or not re.fullmatch(r'(?:[a-zA-Z]{2,63}|xn--[a-zA-Z0-9-]{2,59})', labels[-1])
            or labels[-1].lower() in ('invalid', 'test', 'localhost')):
        raise ValueError('Invalid email')
    return local + '@' + domain.lower()


def normalize_phone(value):
    digits = re.sub(r'[^0-9]', '', value)
    if len(digits) == 10 and digits.startswith('9'):
        digits = '7' + digits
    if len(digits) == 11 and digits.startswith('8') and not value.startswith('+'):
        digits = '7' + digits[1:]
    russian = digits.startswith('7')
    length_valid = len(digits) == 11 if russian else value.startswith('+') and bool(re.fullmatch(r'[1-9][0-9]{7,14}', digits))
    if (not re.fullmatch(r'[+]?[0-9 ()-]+', value) or not length_valid
            or re.fullmatch(r'([0-9])\1+', digits[1:])
            or digits in ('1234567890', '12345678901', '9876543210')):
        raise ValueError('Invalid phone')
    return '+' + digits


class LeadService:
    def __init__(self, database, domain, token, pipeline, origin, page, consent, context_field,
                 *, status_id, field_map, responsible_id=0, counter_id='', test_mode=False, client=None, backup_sender=None):
        if not re.fullmatch(r'[a-z0-9-]+\.amocrm\.ru', domain):
            raise ValueError('AMO_DOMAIN must be the client account host')
        if not token or not pipeline or not origin.startswith('https://'):
            raise ValueError('Configure token, pipeline and HTTPS origin')
        self.database, self.domain, self.token = database, domain, token
        self.pipeline, self.origin, self.page, self.consent = int(pipeline), origin, page, consent
        self.context_field = int(context_field)
        if self.context_field <= 0:
            raise ValueError('Configure AMO_CONTEXT_FIELD_ID')
        self.status_id, self.responsible_id = int(status_id), int(responsible_id)
        if self.pipeline <= 0 or self.responsible_id < 0:
            raise ValueError('Invalid pipeline or responsible user')
        if self.status_id <= 0 or self.status_id in (142, 143):
            raise ValueError('Configure a new, unqualified lead stage')
        self.field_map = dict(field_map)
        self.field_map['context'] = self.context_field
        if any(type(v) is not int or v <= 0 for v in self.field_map.values()):
            raise ValueError('Field IDs must be confirmed positive integers')
        if not {'request_id', 'ym_client_id', 'context'} <= self.field_map.keys():
            raise ValueError('Configure request_id and ym_client_id text fields')
        if len(set(self.field_map.values())) != len(self.field_map):
            raise ValueError('Each attribution field needs its own CRM field')
        self.counter_id, self.test_mode = str(counter_id), test_mode
        self.client = client or AmoClient(domain, lambda: token)
        self.backup_sender = backup_sender
        Path(database).parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.execute('''CREATE TABLE IF NOT EXISTS requests (
                id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, state TEXT NOT NULL,
                created INTEGER NOT NULL, consent TEXT NOT NULL, receipt TEXT)''')
            db.execute('CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, bucket INTEGER, count INTEGER)')
            columns = {r[1] for r in db.execute('PRAGMA table_info(requests)')}
            for name, sql_type in [('lead_id', 'INTEGER'), ('export_json', 'TEXT'), ('backup_state', "TEXT NOT NULL DEFAULT 'disabled'")]:
                if name not in columns:
                    db.execute('ALTER TABLE requests ADD COLUMN ' + name + ' ' + sql_type)
            if self.backup_sender is not None:
                db.execute("UPDATE requests SET backup_state='pending' WHERE state='created' AND backup_state='disabled'")
        os.chmod(database, 0o600)

    @contextmanager
    def connect(self):
        connection = sqlite3.connect(self.database, timeout=10)
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def validate(self, data):
        if not isinstance(data, dict) or data.get('website'):
            raise ValueError('Invalid submission')
        data = dict(data)
        data['request_id'] = str(uuid.UUID(data.get('request_id', '')))
        for key, maximum in [('name', 100), ('company', 160), ('email', 254), ('phone', 30)]:
            value = data.get(key, '')
            if not isinstance(value, str) or len(value) > maximum:
                raise ValueError('Invalid field')
            data[key] = value.strip()
        preference = data.get('preferred_contact', '')
        if preference not in ('', 'phone', 'email', 'messenger'):
            raise ValueError('Invalid contact preference')
        data['preferred_contact'] = preference
        form_type = data.get('form_type', 'main')
        if form_type not in ('main', 'quiz'):
            raise ValueError('Invalid form type')
        data['form_type'] = form_type
        if form_type == 'main' and (not data['name'] or not data['company']):
            raise ValueError('Required name and company')
        data['email'] = normalize_email(data['email'])
        data['phone'] = normalize_phone(data['phone'])
        if data.get('consent') is not True or data.get('consent_version') != self.consent:
            raise ValueError('Consent required')
        if data.get('page') != self.page:
            raise ValueError('Invalid page')
        if data.get('trips', '') not in ('', 'q1', 'q2', 'q3', 'q4'):
            raise ValueError('Invalid trip count')
        data['attribution'] = clean_params(data.get('attribution', {}))
        data['tracking'] = clean_tracking(data.get('tracking'), self.page, self.counter_id, self.test_mode)
        quiz = data.get('quiz', {})
        options = {'1': ['2', '7', '20', '40'], '2': ['ru', 'cis', 'world', 'mix'], '3': ['short', 'mid', 'long'],
                   '4': ['self', 'office', 'agency', 'platform'], '5': ['manual', 'part', 'edo'], '6': ['none', 'manual', 'auto']}
        if not isinstance(quiz, dict) or any(k not in options or v not in options[k] for k, v in quiz.items()):
            raise ValueError('Invalid quiz')
        if form_type == 'quiz' and set(quiz) != set(options):
            raise ValueError('Quiz must be complete')
        return data

    def rate_allowed(self, ip):
        # A short-lived hash is sufficient for per-address rate limiting.
        bucket = int(time.time() // 3600)
        key = hashlib.sha256((str(bucket) + ip).encode()).hexdigest()
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('DELETE FROM limits WHERE bucket < ?', (bucket,))
            db.execute('INSERT OR IGNORE INTO limits VALUES (?, ?, 0)', (key, bucket))
            db.execute('UPDATE limits SET count = count + 1 WHERE key = ?', (key,))
            return db.execute('SELECT count FROM limits WHERE key = ?', (key,)).fetchone()[0] <= 20

    def crm_payload(self, data):
        contact_fields = [{'field_code': 'EMAIL', 'values': [{'value': data['email'], 'enum_code': 'WORK'}]}]
        if data['phone']:
            contact_fields.append({'field_code': 'PHONE', 'values': [{'value': data['phone'], 'enum_code': 'WORK'}]})
        tracking = data['tracking']
        last = tracking['last_touch'].get('params', {})
        primary = data['attribution'] or last
        context = json.dumps({'quiz': data.get('quiz'), 'current_params': data['attribution'],
                              'tracking': tracking, 'consent': True, 'consent_version': self.consent,
                              'consent_recorded_at': int(time.time()), 'form_type': data['form_type'],
                              'page': self.page, 'preferred_contact': data['preferred_contact'], 'request_id': data['request_id']}, ensure_ascii=False)
        values = {**primary, 'context': context, 'request_id': data['request_id'],
                  'ym_client_id': tracking['client_id'], 'ym_counter_id': tracking['counter_id'],
                  'analytics_state': tracking['state'], 'form_type': data['form_type'],
                  'landing_url': self.page, 'consent_version': self.consent,
                  'preferred_contact': {'phone': 'По телефону', 'email': 'По почте', 'messenger': 'В мессенджере'}.get(data['preferred_contact'], '')}
        fields = [{'field_id': field_id, 'values': [{'value': str(values[key])}]} 
                  for key, field_id in self.field_map.items() if values.get(key) not in (None, '')]
        tags = ['aerotone-b2b', 'form-' + data['form_type']]
        if primary.get('utm_source', '').lower() in ('yandex', 'yandex_direct', 'yandex-direct', 'ya') or primary.get('yclid'):
            tags.append('source-yandex')
        if self.test_mode:
            tags.append('integration-test')
        lead = {
            'name': 'Аэротон — ' + (data['company'] or 'Демо') + ' — ' + data['request_id'],
            'request_id': data['request_id'], 'pipeline_id': self.pipeline, 'status_id': self.status_id,
            'custom_fields_values': fields, 'tags_to_add': [{'name': name} for name in tags],
            '_embedded': {
                'contacts': [{'name': data['name'] or 'Заявка с лендинга', 'custom_fields_values': contact_fields}],
                'companies': [{'name': data['company']}] if data['company'] else [],
            },
        }
        if self.responsible_id:
            lead['responsible_user_id'] = self.responsible_id
        return [lead]

    def deliver(self, data):
        result = self.client.request('POST', '/api/v4/leads/complex', self.crm_payload(data))
        if not isinstance(result, list) or len(result) != 1:
            raise ValueError('Unconfirmed CRM response')
        receipt = result[0]
        ids = receipt.get('request_id')
        if (not isinstance(ids, list) or data['request_id'] not in ids or type(receipt.get('id')) is not int
                or receipt['id'] <= 0 or type(receipt.get('merged')) is not bool):
            raise ValueError('Unconfirmed CRM receipt')
        return {'lead_id': receipt['id'], 'merged': receipt.get('merged') is True}

    def backup(self, data):
        """CRM receipt remains authoritative; a secondary sink cannot undo it.

        Persist status only, never contacts. A retry of the same submission may
        repair a failed backup without repeating the CRM POST. The Sheet sink
        deduplicates the same request_id even after an uncertain timeout.
        """
        if self.backup_sender is None:
            return
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            state = db.execute('SELECT backup_state,export_json FROM requests WHERE id=?',
                               (data['request_id'],)).fetchone()
            if state and state[0] == 'confirmed':
                return
            info = json.loads(state[1] or '{}') if state else {}
            payload = dict(data, crm_status='Тест' if info.get('test') is not False else 'Принято в amoCRM')
            db.execute('UPDATE requests SET backup_state=? WHERE id=?', ('pending', data['request_id']))
        state = 'failed'
        try:
            if self.backup_sender(payload) == data['request_id']:
                state = 'confirmed'
        except Exception:
            pass  # No personal data, upstream responses or secrets in logs.
        with self.connect() as db:
            # A simultaneous failed retry cannot erase a confirmed receipt.
            db.execute("UPDATE requests SET backup_state=? WHERE id=? AND backup_state!='confirmed'",
                       (state, data['request_id']))

    def submit(self, raw):
        try:
            data = self.validate(raw)
        except (ValueError, TypeError, AttributeError):
            return 400, {'status': 'invalid'}
        request_id = data['request_id']
        try:
            # Metadata is fixed on first receipt. Later opt-out may reduce export permission,
            # but it must neither create a new CRM lead nor silently rewrite acquisition data.
            identity = {k: data.get(k) for k in ('request_id', 'form_type', 'name', 'company', 'email', 'phone',
                        'consent', 'consent_version', 'page', 'quiz', 'website', 'preferred_contact')}
            fingerprint = hashlib.sha256(json.dumps(identity, sort_keys=True, allow_nan=False).encode()).hexdigest()
        except (TypeError, ValueError):
            return 400, {'status': 'invalid'}
        already_created = False
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT fingerprint, state FROM requests WHERE id=?', (request_id,)).fetchone()
            if row:
                if not hmac.compare_digest(row[0], fingerprint):
                    return 409, {'status': 'conflict'}
                if data['tracking']['state'] == 'disabled':
                    stored = db.execute('SELECT lead_id,export_json FROM requests WHERE id=?', (request_id,)).fetchone()
                    info = json.loads(stored[1] or '{}')
                    info.update(eligible=False, state='disabled', client_id='', yclid='')
                    db.execute('UPDATE requests SET export_json=? WHERE id=?', (json.dumps(info), request_id))
                    if db.execute("SELECT 1 FROM sqlite_master WHERE name='conversions'").fetchone():
                        db.execute('UPDATE conversions SET state=? WHERE lead_id=? AND state=?', ('suppressed', stored[0], 'ready'))
                if row[1] == 'created':
                    already_created = True
                elif row[1] != 'rejected':
                    return 202, {'status': 'pending', 'request_id': request_id}
                else:
                    # A definitive 4xx did not create a lead; retry after config/token repair.
                    db.execute('UPDATE requests SET state=? WHERE id=?', ('pending', request_id))
            else:
                tracking = data['tracking']
                primary = data['attribution'] or tracking['last_touch'].get('params', {})
                export = {k: tracking[k] for k in ('state', 'client_id', 'counter_id', 'test', 'eligible')}
                export['yclid'] = primary.get('yclid', '')
                db.execute('INSERT INTO requests (id,fingerprint,state,created,consent,export_json) VALUES (?,?,?,?,?,?)',
                           (request_id, fingerprint, 'pending', int(time.time()), self.consent, json.dumps(export)))
        if already_created:
            self.backup(data)
            return 200, {'status': 'created', 'request_id': request_id}
        # No automatic resending after an uncertain outcome. A timeout can follow CRM creation.
        state, receipt = 'uncertain', None
        try:
            receipt = self.deliver(data)
            state = 'created'
        except HTTPError as error:
            if error.code in (400, 401, 403, 422, 429):
                state = 'rejected'
            error.close()
        except Exception:
            pass  # Deliberately exclude personal data and tokens from server logs.
        with self.connect() as db:
            lead_id = receipt.get('lead_id') if isinstance(receipt, dict) else None
            db.execute('UPDATE requests SET state=?, receipt=?, lead_id=?, backup_state=? WHERE id=?',
                       (state, json.dumps(receipt), lead_id,
                        'pending' if state == 'created' and self.backup_sender is not None else 'disabled', request_id))
            if isinstance(receipt, dict) and receipt.get('merged'):
                export = json.loads(db.execute('SELECT export_json FROM requests WHERE id=?', (request_id,)).fetchone()[0])
                export['eligible'] = False  # Do not reattribute an existing deal to a new form submission.
                db.execute('UPDATE requests SET export_json=? WHERE id=?', (json.dumps(export), request_id))
        if state == 'created':
            self.backup(data)
            return 200, {'status': state, 'request_id': request_id}
        return 503, {'status': 'pending' if state == 'uncertain' else 'unavailable', 'request_id': request_id}


def visitor_ip(peer, forwarded, trusted_proxies):
    """Trust the proxy-set address only when the connection is from an explicit proxy."""
    if peer in trusted_proxies and forwarded:
        return str(ipaddress.ip_address(forwarded.strip()))
    return peer


def make_handler(service, trusted_proxies=()):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def reply(self, code, body):
            self.send_response(code)
            if self.headers.get('Origin') == service.origin:
                self.send_header('Access-Control-Allow-Origin', service.origin)
            self.send_header('Vary', 'Origin')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.end_headers()
            self.wfile.write(json.dumps(body).encode())

        def do_OPTIONS(self):
            if self.path != '/api/leads' or self.headers.get('Origin') != service.origin:
                self.reply(403, {'status': 'forbidden'})
                return
            self.send_response(204)
            self.send_header('Access-Control-Allow-Origin', service.origin)
            self.send_header('Access-Control-Allow-Methods', 'POST')
            self.send_header('Access-Control-Allow-Headers', 'Content-Type')
            self.send_header('Vary', 'Origin')
            self.end_headers()

        def do_POST(self):
            self.connection.settimeout(10)
            if self.path != '/api/leads' or self.headers.get('Origin') != service.origin:
                self.reply(403, {'status': 'forbidden'})
                return
            try:
                address = visitor_ip(self.client_address[0], self.headers.get('X-Real-IP'), trusted_proxies)
            except ValueError:
                self.reply(400, {'status': 'invalid'})
                return
            if not service.rate_allowed(address):
                self.reply(429, {'status': 'limited'})
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 24576 or self.headers.get_content_type() != 'application/json':
                    raise ValueError('Invalid request')
                payload = json.loads(self.rfile.read(length))
            except (ValueError, TimeoutError):
                self.reply(400, {'status': 'invalid'})
                return
            code, result = service.submit(payload)
            self.reply(code, result)
    return Handler


def service_from_environment():
    fields = json.loads(Path(os.environ['AMO_FIELD_MAP_FILE']).read_text())
    fields = {k: v for k, v in fields.items() if v is not None}
    client = client_from_environment()
    backup_sender = None
    if os.environ.get('SHEET_BACKUP_ENABLED', 'false').lower() == 'true':
        endpoint = os.environ['SHEET_WEBAPP_URL']
        key_file = os.environ['SHEET_INGEST_KEY_FILE']
        if not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec', endpoint):
            raise ValueError('Invalid Sheet backup endpoint')
        if len(secret_file(key_file)) < 32:
            raise ValueError('Invalid Sheet backup key')
        def backup_sender(data):
            # backup() supplies the immutable original test/live classification.
            return send_backup(data, endpoint, secret_file(key_file), timeout=4)
    return LeadService(os.environ['LEADS_DB'], os.environ['AMO_DOMAIN'], 'file-managed-token',
                          os.environ['AMO_PIPELINE_ID'], os.environ['ALLOWED_ORIGIN'],
                          os.environ['LANDING_URL'], os.environ['CONSENT_VERSION'], fields.pop('context'),
                          status_id=os.environ['AMO_STATUS_ID'], field_map=fields,
                          responsible_id=os.environ['AMO_RESPONSIBLE_USER_ID'],
                          counter_id=os.environ.get('METRIKA_COUNTER_ID', ''),
                          test_mode=os.environ.get('LEAD_TEST_MODE', 'true').lower() != 'false', client=client,
                          backup_sender=backup_sender)


if __name__ == '__main__':
    service = service_from_environment()
    trusted_proxies = tuple(ip.strip() for ip in os.environ.get('TRUSTED_PROXY_IPS', '').split(',') if ip.strip())
    for address in trusted_proxies:
        ipaddress.ip_address(address)
    ThreadingHTTPServer(('127.0.0.1', int(os.environ.get('PORT', '8787'))), make_handler(service, trusted_proxies)).serve_forever()
