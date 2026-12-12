"""Isolated cloud browser checks. Never submits to a real CRM or Metrika."""
import functools
import http.server
import json
from urllib.parse import urlsplit
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'dist/ui'
OUT.mkdir(parents=True, exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass
httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(ROOT)))
threading.Thread(target=httpd.serve_forever, daemon=True).start()
report = []
try:
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for width in (1440, 390, 320):
            page = browser.new_page(viewport={'width': width, 'height': 1000 if width > 600 else 844}, reduced_motion='reduce')
            errors, blocked, resources = [], [], []
            page.on('response', lambda r: resources.append({'url': r.url, 'status': r.status}))
            page.on('pageerror', lambda e: errors.append(str(e)))
            # Localhost is outside the production analytics allowlist; additionally block any analytics/API egress.
            def route(req):
                url = req.request.url
                if urlsplit(url).hostname not in ('127.0.0.1', 'localhost') or '/api/leads' in url:
                    blocked.append(url)
                    req.abort()
                else:
                    req.continue_()
            page.route('**/*', route)
            page.goto('http://127.0.0.1:' + str(httpd.server_port) + '/', wait_until='networkidle')
            page.evaluate('document.fonts.ready')
            assert page.locator('meta[name="robots"]').get_attribute('content') == 'noindex, nofollow'
            assert page.get_by_role('link', name='Получить демо', exact=True).count() == 0
            free_ctas = page.locator('a').filter(has_text='Подключиться бесплатно')
            assert free_ctas.count() == 4
            for cta in free_ctas.all():
                assert cta.get_attribute('href') == '#request'
                if cta.is_visible():
                    assert cta.evaluate('(e)=>e.scrollWidth<=e.clientWidth+1')
            page.locator('.top').screenshot(path=str(OUT / ('header-' + str(width) + '.png')))
            assert page.locator('.cookie,[data-analytics-choice],[data-analytics-settings]').count() == 0
            assert page.locator('[data-analytics-toggle]').count() == 1
            for icon in ('favicon.ico', 'favicon-32.png', 'favicon.svg', 'apple-touch-icon.png'):
                link = page.locator('link[href^="' + icon + '"]')
                assert link.count() == 1, icon
                response = page.request.get('http://127.0.0.1:' + str(httpd.server_port) + '/' + link.get_attribute('href'))
                assert response.status == 200, icon
                assert len(response.body()) > 100, icon
            broken_anchors = page.evaluate("""() => Array.from(document.querySelectorAll('a[href^="#"]')).map(a=>a.getAttribute('href')).filter(h=>h.length>1&&!document.getElementById(decodeURIComponent(h.slice(1))))""")
            assert not broken_anchors, broken_anchors
            ids = page.evaluate("Array.from(document.querySelectorAll('[id]')).map(e=>e.id)")
            assert len(ids) == len(set(ids)), 'Duplicate IDs'
            assert page.locator('.extra-grid article').count() == 4
            assert page.locator('.extra-icon svg').count() == 4
            assert page.locator('.extra-grid h3').filter(has_text='Визовая поддержка').count() == 1
            page.locator('.extra-grid').screenshot(path=str(OUT / ('cards-' + str(width) + '.png')))
            assert page.locator('script[src="preview.js?v=20261207-quiz3"]').count() == 1
            assert page.locator('.qstep').count() == 3
            assert page.locator('.qn').all_text_contents() == ['1 из 3', '2 из 3', '3 из 3']
            page.locator('.qstep[data-q="1"] .opts button[data-v="7"]').click()
            page.locator('.qstep[data-q="2"] .opts button[data-v="ru"]').click()
            page.locator('.qback').click()
            assert page.locator('.qstep[data-q="2"]').is_visible()
            page.locator('.qstep[data-q="2"] .opts button[data-v="world"]').click()
            page.locator('.qstep[data-q="3"] .opts button[data-v="office"]').click()
            for quiz_form in ('#lead-form', '#quiz-lead-form'):
                answers = json.loads(page.locator(quiz_form).get_attribute('data-quiz'))
                assert answers == {'1': '7', '2': 'world', '4': 'office'}, answers
            assert page.locator('.quiz-progress i').evaluate('(e)=>e.style.width') == '100%'
            result = page.locator('.qresult')
            assert result.is_visible()
            assert result.locator('.qr-points li').count() == 6
            assert result.locator('.qr-note,.qr-verdict,.qr-ctx').count() == 0
            result.screenshot(path=str(OUT / ('quiz-' + str(width) + '.png')))
            assert result.bounding_box()['height'] < 460, result.bounding_box()
            result.locator('[data-quiz-open]').click()
            assert page.locator('#quiz-lead-form').is_visible()
            assert page.locator('#quiz-lead-form input[name="email"]').get_attribute('required') is not None
            result.locator('[data-qreset]').click()
            assert page.locator('.qstep[data-q="1"]').is_visible()
            assert not page.locator('#quiz-lead-form').is_visible()
            for quiz_form in ('#lead-form', '#quiz-lead-form'):
                assert page.locator(quiz_form).get_attribute('data-quiz') is None
            for _ in range(3):
                page.locator('.qstep:not([hidden]) .opts button').first.click()
            assert page.locator('.qresult').is_visible()
            assert 'Поддержка 24/7' in page.locator('.qr-points').inner_text()
            form = page.locator('#lead-form')
            assert form.locator('input[name="name"]').get_attribute('placeholder') == 'Как вас зовут?'
            assert form.locator('input[name="preferred_contact"]:checked').count() == 0
            assert form.locator('input[name="preferred_contact"][required]').count() == 0
            form.locator('label:has(input[value="messenger"]) span').click()
            assert page.evaluate("new FormData(document.querySelector('#lead-form')).get('preferred_contact')") == 'messenger'
            for field in ('email','phone'):
                assert form.locator('input[name="' + field + '"]').get_attribute('required') is not None
            form.screenshot(path=str(OUT / ('form-' + str(width) + '.png')))
            # Format validation only; never sends a real lead or an analytics event.
            form.locator('[name="name"]').fill('Проверка формы')
            form.locator('[name="company"]').fill('Тест')
            form.locator('[name="email"]').fill('bad-email')
            form.locator('[name="phone"]').fill('+71111111111')
            assert not form.locator('[name="email"]').evaluate('(e)=>e.checkValidity()')
            assert not form.locator('[name="phone"]').evaluate('(e)=>e.checkValidity()')
            form.locator('[name="email"]').fill('qa@example.org')
            form.locator('[name="phone"]').fill('+79161234567')
            assert not form.evaluate('(e)=>e.checkValidity()'), 'Consent must be required'
            assert not form.locator('[name="consent"]').is_checked()
            form.locator('[name="consent"]').check()
            assert form.evaluate('(e)=>e.checkValidity()')
            if page.evaluate("window.AEROTONE_LEADS.endpoint") == '':
                form.locator('[type="submit"]').click()
                assert 'Заявка не передана' in form.locator('.form-status').inner_text()
            else:
                # No submission at all in an activated build.
                form.locator('[name="consent"]').uncheck()
            assert all(r['status'] < 400 for r in resources), resources
            overflow = page.evaluate('document.documentElement.scrollWidth > innerWidth')
            assert not overflow, 'Horizontal overflow at ' + str(width)
            assert not errors, errors
            assert not blocked, 'No lead submission or analytics request is permitted in this check'
            report.append({'width': width, 'horizontal_overflow': overflow, 'js_errors': errors, 'quiz_bullets': 6, 'quiz_questions': 3, 'quiz_payload_keys': ['1', '2', '4'], 'quiz_back_and_reset': True, 'optional_contact': True, 'favicons': True, 'contact_format_validation': True, 'consent_required': True, 'resources_ok': True, 'anchors_ok': True})
            page.close()
            if width == 390:
                # Simulate cached six-question HTML loading the current script.
                html = (ROOT / 'index.html').read_text()
                legacy = (ROOT / 'test/fixtures/quiz-six-steps.html').read_text()
                quiz_start = html.index('<section class="wrap sect" id="quiz"')
                quiz_end = html.index('</section>', quiz_start) + len('</section>')
                legacy_html = html[:quiz_start] + legacy + html[quiz_end:]
                legacy_page = browser.new_page(viewport={'width': 390, 'height': 844}, reduced_motion='reduce')
                def legacy_route(req):
                    if urlsplit(req.request.url).path == '/legacy-quiz.html':
                        req.fulfill(status=200, content_type='text/html', body=legacy_html)
                    else:
                        route(req)
                legacy_page.route('**/*', legacy_route)
                legacy_page.goto('http://127.0.0.1:' + str(httpd.server_port) + '/legacy-quiz.html', wait_until='networkidle')
                assert legacy_page.locator('.qstep').count() == 6
                for _ in range(6):
                    legacy_page.locator('.qstep:not([hidden]) .opts button').first.click()
                assert legacy_page.locator('.qresult').is_visible()
                legacy_answers = json.loads(legacy_page.locator('#quiz-lead-form').get_attribute('data-quiz'))
                assert legacy_answers == {'1':'2', '2':'ru', '3':'short', '4':'self', '5':'manual', '6':'none'}, legacy_answers
                report[-1]['legacy_markup_compatible'] = True
                legacy_page.close()
        # All service forms: responsive density, readability and contact controls.
        for service in ('авиабилеты', 'отели', 'визы'):
            for width in (1440, 768, 390, 320):
                page = browser.new_page(viewport={'width': width, 'height': 900}, reduced_motion='reduce')
                page.route('**/*', route)
                page.goto('http://127.0.0.1:' + str(httpd.server_port) + '/' + service + '/', wait_until='networkidle')
                page.evaluate('document.fonts.ready')
                form = page.locator('[data-lead-form]')
                assert form.count() == 1
                fields = form.locator('.fields input')
                assert fields.count() == 4
                boxes = fields.evaluate_all('(es)=>es.map(e=>({x:e.getBoundingClientRect().x,y:e.getBoundingClientRect().y,h:e.getBoundingClientRect().height,font:parseFloat(getComputedStyle(e).fontSize),required:e.required}))')
                assert all(48 <= b['h'] <= 52 and b['font'] >= 16 and b['required'] for b in boxes), boxes
                if width > 600:
                    assert abs(boxes[0]['y'] - boxes[1]['y']) < 1 and boxes[1]['x'] > boxes[0]['x'], boxes
                else:
                    assert boxes[1]['y'] >= boxes[0]['y'] + boxes[0]['h'], boxes
                section = page.locator('.request-refined')
                height = section.bounding_box()['height']
                assert height < (760 if width > 600 else 950), (service, width, height)
                assert form.locator('[type="submit"]').bounding_box()['height'] >= 48
                assert not form.locator('[name="consent"]').is_checked()
                assert form.locator('[name="consent"]').get_attribute('required') is not None
                assert not form.evaluate('(e)=>e.checkValidity()')
                if service != 'визы':
                    options = form.locator('.trip-options span')
                    assert options.count() == 5
                    assert all(h >= 44 for h in options.evaluate_all('(es)=>es.map(e=>e.getBoundingClientRect().height)'))
                    options.last.click()
                    assert form.locator('[name="monthly_trips"]:checked').get_attribute('value') == '40'
                assert not page.evaluate('document.documentElement.scrollWidth > innerWidth')
                section.screenshot(path=str(OUT / ('service-form-' + service + '-' + str(width) + '.png')))
                report.append({'service': service, 'width': width, 'form_section_height': height, 'fields': boxes, 'compact_form': True, 'no_submission': True})
                page.close()
        browser.close()
finally:
    httpd.shutdown()
    httpd.server_close()
(OUT / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2))
print(json.dumps(report))
