"""Normalize untrusted form metadata; never invent attribution or analytics permission."""
import re
import time
from urllib.parse import urlsplit

PARAMS = {'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'utm_id',
          'yclid', 'campaign_id', 'ad_id', 'phrase_id', 'device_type', 'region_id'}
IDENTIFIERS = {'yclid', 'campaign_id', 'ad_id', 'phrase_id', 'region_id'}


def clean_params(values):
    if not isinstance(values, dict):
        return {}
    result = {}
    for key, value in values.items():
        if key not in PARAMS or not isinstance(value, str) or not 0 < len(value) <= 200:
            continue
        if key in IDENTIFIERS:
            if re.fullmatch(r'[0-9]{1,200}', value):
                result[key] = value
        elif not re.search(r'[@\x00-\x1f]|%40|(?:\+?\d[\s()-]*){7,}', value, re.I):
            result[key] = value
    return result


def origin_only(value):
    if not isinstance(value, str) or len(value) > 2000:
        return ''
    try:
        parsed = urlsplit(value)
        if parsed.scheme in ('http', 'https') and parsed.hostname:
            return parsed.scheme + '://' + parsed.hostname
    except ValueError:
        pass
    return ''


def clean_tracking(raw, page, counter_id, test_mode=False):
    raw = raw if isinstance(raw, dict) else {}
    state = raw.get('state') if raw.get('state') in ('enabled', 'disabled', 'unavailable') else 'unavailable'
    cid = raw.get('client_id', '')
    supplied_counter = raw.get('counter_id', '')
    cid = cid if isinstance(cid, str) and re.fullmatch(r'[0-9]{1,30}', cid) else ''
    supplied_counter = supplied_counter if isinstance(supplied_counter, str) and re.fullmatch(r'[1-9][0-9]{3,11}', supplied_counter) else ''
    result = {'state': state, 'client_id': cid if state == 'enabled' else '',
              'counter_id': supplied_counter, 'test': bool(test_mode), 'first_touch': {}, 'last_touch': {}}
    now = int(time.time())
    for key in ('first_touch', 'last_touch'):
        touch = raw.get(key, {})
        if not isinstance(touch, dict) or state != 'enabled':
            continue
        at = touch.get('at')
        if type(at) is not int or not now - 31 * 86400 <= at <= now + 300:
            continue
        result[key] = {'at': at, 'page': page, 'referrer': origin_only(touch.get('referrer', '')),
                       'params': clean_params(touch.get('params', {}))}
    result['eligible'] = bool(state == 'enabled' and counter_id and supplied_counter == str(counter_id) and not test_mode)
    return result
