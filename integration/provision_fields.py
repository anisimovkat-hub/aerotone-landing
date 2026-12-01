"""Tomorrow's optional setup command: create missing dedicated fields only.

Run once after the client approves these names. Reuses exact compatible matches;
never edits or deletes existing CRM fields, pipelines or automations.
"""
import argparse
import json
import os
from pathlib import Path
from amo import client_from_environment

FIELDS = {
    'context': ('B2B: контекст заявки', 'textarea'),
    'preferred_contact': ('B2B: способ связи', 'text'),
    'request_id': ('B2B: ID заявки', 'text'),
    'ym_client_id': ('B2B: ClientID Метрики', 'text'),
    'ym_counter_id': ('B2B: номер счётчика', 'text'),
    'yclid': ('B2B: yclid', 'text'),
    'utm_source': ('B2B: utm_source', 'text'),
    'utm_medium': ('B2B: utm_medium', 'text'),
    'utm_campaign': ('B2B: utm_campaign', 'text'),
    'utm_content': ('B2B: utm_content', 'text'),
    'utm_term': ('B2B: utm_term', 'text'),
    'utm_id': ('B2B: utm_id', 'text'),
    'campaign_id': ('B2B: ID кампании', 'text'),
    'ad_id': ('B2B: ID объявления', 'text'),
    'phrase_id': ('B2B: ID фразы', 'text'),
    'device_type': ('B2B: тип устройства', 'text'),
    'region_id': ('B2B: регион показа', 'text'),
    'analytics_state': ('B2B: состояние аналитики', 'text'),
    'form_type': ('B2B: форма', 'text'),
    'landing_url': ('B2B: страница заявки', 'url'),
    'consent_version': ('B2B: версия согласия', 'text'),
}

# Matches the short client checklist; remaining attribution stays in context.
MINIMAL_FIELDS = ('context', 'request_id', 'ym_client_id', 'ym_counter_id', 'yclid',
                  'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'form_type')


def provision(client, create=False, minimal=False):
    existing = list(client.collection('/api/v4/leads/custom_fields', 'custom_fields'))
    mapping, missing = {}, []
    selected = {key: FIELDS[key] for key in MINIMAL_FIELDS} if minimal else FIELDS
    for key, (name, kind) in selected.items():
        matches = [field for field in existing if field.get('name') == name]
        if len(matches) > 1 or matches and matches[0].get('type') != kind:
            raise ValueError('Resolve conflicting existing field: ' + key)
        if matches:
            mapping[key] = matches[0]['id']
        else:
            missing.append({'name': name, 'type': kind})
    if create and missing:
        client.request('POST', '/api/v4/leads/custom_fields', missing)
        # Re-read authoritative IDs; request order is never used as a field mapping.
        return provision(client, create=False, minimal=minimal)
    return mapping, missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--minimal', action='store_true', help='Only the 11 fields in the short client checklist')
    parser.add_argument('--create-missing', action='store_true', help='Writes new fields in the client CRM')
    parser.add_argument('--output', help='Private server JSON mapping; refuse to overwrite an existing file')
    args = parser.parse_args()
    if args.output and Path(args.output).exists():
        raise SystemExit('Output already exists; review it instead of overwriting')
    mapping, missing = provision(client_from_environment(), args.create_missing, args.minimal)
    if args.output and not missing:
        fd = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as file:
            json.dump(mapping, file, ensure_ascii=False, indent=2)
    print(json.dumps({'mapped': len(mapping), 'missing': len(missing), 'crm_field_creation_requested': args.create_missing}))
    if missing:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
