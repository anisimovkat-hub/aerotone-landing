"""Read-only HTTP audit. No browser scripts, leads or Metrika hits are executed."""
import concurrent.futures
import json
import re
import urllib.error
import urllib.request
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

ROOT = 'https://b2b.aerotone.ru/'
OUT = Path('dist/ui')
OUT.mkdir(parents=True, exist_ok=True)
class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.urls = set()
    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        for name in ('src', 'href'):
            value = attrs.get(name, '')
            if value and not value.startswith(('#', 'mailto:', 'tel:', 'data:')):
                url = urljoin(ROOT, value)
                if urlsplit(url).scheme in ('http', 'https'):
                    self.urls.add(url.split('#')[0])

def read(url):
    try:
        request = urllib.request.Request(url, headers={'User-Agent': 'Aerotone-ReadOnly-QA/1.0'})
        with urllib.request.urlopen(request, timeout=15) as response:
            data = response.read(2000000)
            return {'url': url, 'status': response.status, 'final_url': response.url,
                    'type': response.headers.get('Content-Type', ''), 'bytes': len(data)}, data
    except Exception as error:
        return {'url': url, 'error': str(error)}, b''

report = {'pages': [], 'links': [], 'pending': ['CRM receiver and offline conversions are not connected.']}
urls = set()
for page in (ROOT, urljoin(ROOT, 'privacy.html')):
    result, data = read(page)
    assert result.get('status') == 200, result
    html = data.decode('utf-8')
    assert 'noindex, nofollow' in html
    assert 'class="cookie"' not in html
    parser = Links()
    parser.feed(html)
    urls.update(parser.urls)
    report['pages'].append(result)
# Stylesheet/font/image URLs in the current CSS, not just HTML references.
_, css = read(urljoin(ROOT, 'styles.css'))
for value in re.findall(r'url\(["\x27]?([^\)"\x27]+)', css.decode()):
    if not value.startswith('data:'):
        urls.add(urljoin(ROOT, value))
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    report['links'] = [result for result, _ in pool.map(read, sorted(urls))]
config_result, config = read(urljoin(ROOT, 'lead-config.js'))
report['counter_configured'] = "metrikaId: '114786604'" in config.decode()
report['crm_endpoint_empty'] = "endpoint: ''" in config.decode()
report['http_redirect'], _ = read('http://b2b.aerotone.ru/')
_, robots = read(urljoin(ROOT, 'robots.txt'))
report['crawler_can_read_noindex'] = 'Disallow: /' not in robots.decode()
report['link_errors'] = [row for row in report['links'] if row.get('status', 0) != 200]
(OUT / 'live-audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps(report, ensure_ascii=False))
assert report['counter_configured']
assert report['crawler_can_read_noindex']
assert not report['link_errors'], report['link_errors']
