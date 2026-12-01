"""RF-server job: authenticated CRM stage events -> ID-only Metrika conversions.

Disabled unless OFFLINE_EXPORT_ENABLED=true. No webhooks and no browser-supplied
qualification. An ambiguous upload is never automatically sent a second time.
"""
import argparse
import csv
import fcntl
import io
import json
import os
import re
import sqlite3
import time
import uuid
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, build_opener
from amo import NoRedirect, secret_file
from lead_server import service_from_environment

GOALS = {'crm_qualified', 'crm_contract_signed', 'crm_paid'}


class MetrikaClient:
    def __init__(self, counter_id, token_file):
        self.counter_id, self.token_file = str(counter_id), token_file
        if not re.fullmatch(r'[1-9][0-9]{3,11}', self.counter_id):
            raise ValueError('Configure the confirmed Metrika counter')
        self.opener = build_opener(NoRedirect())

    def request(self, suffix, body=None, content_type=None):
        req = Request('https://api-metrika.yandex.net/management/v1/counter/' + self.counter_id + suffix,
                      data=body, method='POST' if body is not None else 'GET', headers={
                          'Authorization': 'OAuth ' + secret_file(self.token_file),
                          'Content-Type': content_type or 'application/json',
                      })
        with self.opener.open(req, timeout=20) as response:
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError('Metrika response too large')
            return json.loads(raw)

    def upload(self, rows, batch_id):
        stream = io.StringIO(newline='')
        writer = csv.writer(stream)
        writer.writerow(['ClientId', 'Yclid', 'Target', 'DateTime'])
        for row in rows:
            # Prefer the exact paid click when present; do not send competing IDs.
            yclid = row['yclid']
            writer.writerow(['' if yclid else row['client_id'], yclid, row['target'], row['event_time']])
        boundary = 'aerotone' + uuid.uuid4().hex
        body = ('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="conversions.csv"\r\n'
                'Content-Type: text/csv; charset=utf-8\r\n\r\n' + stream.getvalue() + '\r\n--' + boundary + '--\r\n').encode()
        return self.request('/offline_conversions/upload?' + urlencode({'comment': 'aerotone-' + batch_id}),
                            body, 'multipart/form-data; boundary=' + boundary)['uploading']

    def status(self, upload_id):
        return self.request('/offline_conversions/uploading/' + str(int(upload_id)))['uploading']


class OfflineSync:
    def __init__(self, service, metrika, status_map):
        self.service, self.metrika = service, metrika
        self.clock = time.time
        self.status_map = {}
        for item in status_map:
            pair = (item.get('pipeline_id'), item.get('status_id'))
            if (any(type(x) is not int or x <= 0 for x in pair)
                    or item.get('target') not in GOALS or pair in self.status_map):
                raise ValueError('Confirm unique CRM stages and goal identifiers')
            self.status_map[pair] = item['target']
        if not self.status_map:
            raise ValueError('No quality statuses configured')
        with self.service.connect() as db:
            db.execute('''CREATE TABLE IF NOT EXISTS conversions (
                lead_id INTEGER, target TEXT, event_id TEXT, event_time INTEGER,
                client_id TEXT, yclid TEXT, counter_id TEXT, state TEXT,
                batch_id TEXT, upload_id INTEGER, api_status TEXT,
                PRIMARY KEY (lead_id,target))''')

    def sources(self):
        result = {}
        with self.service.connect() as db:
            rows = db.execute('SELECT lead_id,created,export_json FROM requests WHERE state=? AND lead_id IS NOT NULL ORDER BY created', ('created',))
            for lead_id, created, payload in rows:
                info = json.loads(payload or '{}')
                if (info.get('eligible') is not True or info.get('test') or info.get('state') != 'enabled'
                        or info.get('counter_id') != self.metrika.counter_id
                        or not (info.get('client_id') or info.get('yclid'))):
                    continue
                result.setdefault(lead_id, {**info, 'created': created})
        return result

    def scan(self, now=None):
        now = int(self.clock()) if now is None else now
        sources = self.sources()
        lead_ids = list(sources)
        inserted = 0
        for offset in range(0, len(lead_ids), 10):
            group = lead_ids[offset:offset + 10]
            since = max(min(sources[x]['created'] for x in group), now - 21 * 86400)
            events = list(self.service.client.collection('/api/v4/events', 'events', {
                'filter[entity]': 'lead', 'filter[entity_id][]': group,
                'filter[type]': 'lead_status_changed', 'filter[created_at][from]': since,
                'filter[created_at][to]': now - 1,
            }))
            events.sort(key=lambda e: (e.get('created_at', 0), e.get('id', '')))
            with self.service.connect() as db:
                for event in events:
                    lead_id, at = event.get('entity_id'), event.get('created_at')
                    if (event.get('type') != 'lead_status_changed' or event.get('entity_type') != 'lead'
                            or lead_id not in group or type(at) is not int
                            or not max(sources[lead_id]['created'], now - 21 * 86400) <= at < now):
                        continue
                    status = (event.get('value_after') or [{}])[0].get('lead_status', {})
                    target = self.status_map.get((status.get('pipeline_id'), status.get('id')))
                    if not target or not isinstance(event.get('id'), str):
                        continue
                    source = sources[lead_id]
                    cur = db.execute('INSERT OR IGNORE INTO conversions VALUES (?,?,?,?,?,?,?,?,NULL,NULL,NULL)',
                                     (lead_id, target, event['id'], at, source.get('client_id', ''),
                                      source.get('yclid', ''), source['counter_id'], 'ready'))
                    inserted += cur.rowcount
        return inserted

    def upload_ready(self):
        now = int(self.clock())
        with self.service.connect() as db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN IMMEDIATE')
            # Keep expired rows as deduplication tombstones. Never rewrite real event times.
            db.execute('UPDATE conversions SET state=? WHERE state=? AND event_time<?', ('expired', 'ready', now - 21 * 86400))
            eligible = self.sources()
            db.execute('CREATE TEMP TABLE permitted_leads (lead_id INTEGER PRIMARY KEY)')
            db.executemany('INSERT INTO permitted_leads VALUES (?)', [(x,) for x in eligible])
            db.execute('''UPDATE conversions SET state=? WHERE state=? AND counter_id=?
                          AND lead_id NOT IN (SELECT lead_id FROM permitted_leads)''',
                       ('suppressed', 'ready', self.metrika.counter_id))
            rows = [dict(r) for r in db.execute('''SELECT * FROM conversions WHERE state=? AND counter_id=?
                AND event_time<? ORDER BY event_time LIMIT 1000''', ('ready', self.metrika.counter_id, now))]
            if not rows:
                return 0
            batch_id = uuid.uuid4().hex
            for row in rows:
                db.execute('UPDATE conversions SET state=?,batch_id=? WHERE lead_id=? AND target=?',
                           ('in_flight', batch_id, row['lead_id'], row['target']))
        state, upload_id, api_status = 'uncertain', None, None
        try:
            result = self.metrika.upload(rows, batch_id)
            upload_id = result.get('id')
            if type(upload_id) is not int or upload_id <= 0:
                raise ValueError('Missing upload receipt')
            api_status = result.get('status')
            # Even an accepted/processed upload is not proof that every conversion matched a visit.
            state = 'accepted_by_api'
            if result.get('line_quantity') != len(rows) or result.get('source_quantity') != len(rows):
                state = 'needs_review'
        except HTTPError as error:
            if error.code in (400, 401, 403, 422, 429):
                state = 'rejected'
            error.close()
        except Exception:
            pass
        with self.service.connect() as db:
            db.execute('UPDATE conversions SET state=?,upload_id=?,api_status=? WHERE batch_id=?',
                       (state, upload_id, api_status, batch_id))
        if state != 'accepted_by_api':
            raise RuntimeError('Offline upload requires review: ' + state + ', batch ' + batch_id)
        return len(rows)

    def check_uploads(self):
        with self.service.connect() as db:
            ids = [r[0] for r in db.execute('SELECT DISTINCT upload_id FROM conversions WHERE upload_id IS NOT NULL')]
        statuses = {}
        for upload_id in ids:
            result = self.metrika.status(upload_id)
            status = result.get('status', 'UNKNOWN')
            with self.service.connect() as db:
                db.execute('UPDATE conversions SET api_status=? WHERE upload_id=?', (status, upload_id))
            statuses[status] = statuses.get(status, 0) + 1
        return statuses

    def reconcile_upload(self, batch_id, upload_id):
        result = self.metrika.status(upload_id)
        with self.service.connect() as db:
            count = db.execute('SELECT count(*) FROM conversions WHERE batch_id=?', (batch_id,)).fetchone()[0]
            if (not count or result.get('comment') != 'aerotone-' + batch_id
                    or result.get('source_quantity') != count or result.get('line_quantity') != count):
                raise ValueError('Upload receipt does not match the exact batch')
            db.execute('UPDATE conversions SET state=?,upload_id=?,api_status=? WHERE batch_id=?',
                       ('accepted_by_api', int(upload_id), result.get('status'), batch_id))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dry-run', action='store_true', help='Read own CRM events and queue locally; do not upload')
    parser.add_argument('--check-uploads', action='store_true')
    parser.add_argument('--reconcile-batch')
    parser.add_argument('--upload-id', type=int)
    args = parser.parse_args()
    if os.environ.get('OFFLINE_EXPORT_ENABLED') != 'true':
        raise SystemExit('Offline export is disabled; confirm account, matching, goals and status definitions first')
    service = service_from_environment()
    metrika = MetrikaClient(os.environ['METRIKA_COUNTER_ID'], os.environ['METRIKA_TOKEN_FILE'])
    mapping = json.loads(Path(os.environ['CRM_STATUS_MAP_FILE']).read_text())
    with open(service.database + '.offline.lock', 'w') as lock:
        os.chmod(lock.name, 0o600)
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        sync = OfflineSync(service, metrika, mapping)
        if args.reconcile_batch:
            if not args.upload_id:
                raise SystemExit('Provide the confirmed upload ID')
            sync.reconcile_upload(args.reconcile_batch, args.upload_id)
            print('Exact upload receipt reconciled; no upload repeated')
        elif args.check_uploads:
            statuses = sync.check_uploads()
            print(json.dumps(statuses))
            if statuses.get('LINKAGE_FAILURE'):
                raise SystemExit(1)
        else:
            print(json.dumps({'queued': sync.scan(), 'uploaded': 0 if args.dry_run else sync.upload_ready()}))


if __name__ == '__main__':
    main()
