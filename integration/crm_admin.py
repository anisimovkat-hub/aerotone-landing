"""Private operator commands. Preflight/reconciliation do not create CRM leads."""
import argparse
import json
import time
import uuid
from lead_server import service_from_environment


def preflight(service):
    pipeline = service.client.request('GET', '/api/v4/leads/pipelines/' + str(service.pipeline))
    statuses = {x['id'] for x in pipeline.get('_embedded', {}).get('statuses', [])}
    if service.status_id not in statuses:
        raise ValueError('Initial status is not in the chosen pipeline')
    fields = {x['id']: x for x in service.client.collection('/api/v4/leads/custom_fields', 'custom_fields')}
    for key, field_id in service.field_map.items():
        field = fields.get(field_id, {})
        accepted_types = {'text', 'textarea', 'url', 'tracking_data'}
        if key in ('request_id', 'ym_client_id', 'yclid', 'ym_counter_id'):
            accepted_types = {'text', 'textarea', 'tracking_data'}
        if field.get('type') not in accepted_types:
            raise ValueError('Missing or incompatible field: ' + key)
    if service.responsible_id:
        user = service.client.request('GET', '/api/v4/users/' + str(service.responsible_id))
        if user.get('rights', {}).get('is_active') is not True:
            raise ValueError('Responsible user is inactive or unconfirmed')
    return {'configuration': 'passed', 'fields': len(service.field_map), 'crm_writes': 0}


def reconcile(service, request_id):
    request_id = str(uuid.UUID(request_id))
    matches = []
    for lead in service.client.collection('/api/v4/leads', 'leads', {'query': request_id}, max_pages=5):
        for field in lead.get('custom_fields_values', []) or []:
            if field.get('field_id') == service.field_map['request_id']:
                if any(value.get('value') == request_id for value in field.get('values', [])):
                    matches.append(lead)
    if len(matches) != 1:
        raise ValueError('No unique exact CRM match; do not retry the CRM POST blindly')
    lead = matches[0]
    if lead.get('pipeline_id') != service.pipeline:
        raise ValueError('CRM match is in a different pipeline; review manually')
    with service.connect() as db:
        row = db.execute('SELECT state FROM requests WHERE id=?', (request_id,)).fetchone()
        if not row or row[0] not in ('pending', 'uncertain'):
            raise ValueError('Request is not awaiting reconciliation')
        db.execute('UPDATE requests SET state=?,lead_id=?,receipt=?,backup_state=? WHERE id=?',
                   ('created', lead['id'], json.dumps({'lead_id': lead['id'], 'reconciled': True}),
                    'pending' if service.backup_sender is not None else 'disabled', request_id))
        # A GET cannot establish whether complex-add merged an existing deal.
        # Confirm attribution manually rather than silently reattributing a recovered receipt.
        info = json.loads(db.execute('SELECT export_json FROM requests WHERE id=?', (request_id,)).fetchone()[0] or '{}')
        info['eligible'] = False
        db.execute('UPDATE requests SET export_json=? WHERE id=?', (json.dumps(info), request_id))
    return {'reconciled': True, 'crm_writes': 0}


def health(service):
    with service.connect() as db:
        states = dict(db.execute('SELECT state,count(*) FROM requests GROUP BY state'))
        stale = db.execute('SELECT count(*) FROM requests WHERE state IN (?,?) AND created<?',
                           ('pending', 'uncertain', int(time.time()) - 300)).fetchone()[0]
        backup = dict(db.execute('SELECT backup_state,count(*) FROM requests GROUP BY backup_state'))
        offline = {}
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='conversions'").fetchone():
            offline = dict(db.execute('SELECT state,count(*) FROM conversions GROUP BY state'))
    return {'request_states': states, 'stale_unconfirmed': stale, 'offline_states': offline, 'backup_states': backup}


def suppress(service, request_id):
    request_id = str(uuid.UUID(request_id))
    with service.connect() as db:
        row = db.execute('SELECT lead_id,export_json FROM requests WHERE id=?', (request_id,)).fetchone()
        if not row:
            raise ValueError('Unknown request')
        value = json.loads(row[1] or '{}')
        value['eligible'] = False
        db.execute('UPDATE requests SET export_json=? WHERE id=?', (json.dumps(value), request_id))
        if db.execute("SELECT 1 FROM sqlite_master WHERE name='conversions'").fetchone():
            db.execute('UPDATE conversions SET state=? WHERE lead_id=? AND state=?', ('suppressed', row[0], 'ready'))
    return {'future_export_suppressed': True, 'already_uploaded_data_deleted': False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--preflight', action='store_true')
    group.add_argument('--health', action='store_true')
    group.add_argument('--reconcile-request')
    group.add_argument('--suppress-request')
    args = parser.parse_args()
    service = service_from_environment()
    if args.preflight:
        result = preflight(service)
    elif args.health:
        result = health(service)
    elif args.reconcile_request:
        result = reconcile(service, args.reconcile_request)
    else:
        result = suppress(service, args.suppress_request)
    print(json.dumps(result))
    if args.health and (result['stale_unconfirmed'] or result['request_states'].get('rejected')
                       or any(result['backup_states'].get(s) for s in ('pending', 'failed'))
                       or any(result['offline_states'].get(s) for s in ('uncertain', 'rejected', 'needs_review', 'in_flight'))):
        raise SystemExit(1)


if __name__ == '__main__':
    main()
