import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock
from lead_server import LeadService, normalize_email, normalize_phone, visitor_ip


class DeliveryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.service = LeadService(self.temp.name + '/test.sqlite', 'example.amocrm.ru', 'test',
                                   1, 'https://example.com', 'https://example.com/', 'v1', 123,
                                   status_id=2, field_map={'request_id': 124, 'ym_client_id': 125})
        self.service.deliver = Mock(return_value={'lead_id': 321, 'merged': False})
        self.payload = dict(request_id=str(uuid.uuid4()), name='Тест', company='Тест',
                            email='test@example.com', phone='+74950000000', trips='', consent=True,
                            consent_version='v1', page='https://example.com/', website='',
                            quiz={}, attribution={})

    def test_repeated_request_does_not_create_twice(self):
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(self.service.submit, [self.payload, self.payload]))
        self.assertTrue(any(body['status'] == 'created' for _, body in results))
        self.assertEqual(self.service.submit(self.payload)[1]['status'], 'created')
        self.service.deliver.assert_called_once()

    def test_timeout_is_not_retried_blindly(self):
        self.service.deliver.side_effect = TimeoutError()
        self.assertEqual(self.service.submit(self.payload)[1]['status'], 'pending')
        self.assertEqual(self.service.submit(self.payload)[1]['status'], 'pending')
        self.service.deliver.assert_called_once()

    def test_changed_payload_cannot_reuse_key(self):
        self.service.submit(self.payload)
        changed = dict(self.payload, email='other@example.com')
        self.assertEqual(self.service.submit(changed)[0], 409)
        self.service.deliver.assert_called_once()

    def test_invalid_consent_or_email_never_reaches_crm(self):
        self.assertEqual(self.service.submit(dict(self.payload, consent=False))[0], 400)
        self.assertEqual(self.service.submit(dict(self.payload, email='bad'))[0], 400)
        self.service.deliver.assert_not_called()

    def test_quiz_accepts_contacts_without_name_or_company(self):
        quiz = {'1': '2', '2': 'ru', '3': 'short', '4': 'self', '5': 'manual', '6': 'none'}
        payload = dict(self.payload, form_type='quiz', name='', company='', quiz=quiz)
        self.assertEqual(self.service.submit(payload)[1]['status'], 'created')
        self.service.deliver.assert_called_once()

    def test_phone_required_for_both_forms(self):
        self.assertEqual(self.service.submit(dict(self.payload, phone=''))[0], 400)
        self.assertEqual(self.service.submit(dict(self.payload, phone='-------'))[0], 400)
        self.service.deliver.assert_not_called()

    def test_main_still_requires_company(self):
        self.assertEqual(self.service.submit(dict(self.payload, company=''))[0], 400)
        self.service.deliver.assert_not_called()

    def test_quiz_requires_complete_answers(self):
        self.assertEqual(self.service.submit(dict(self.payload, form_type='quiz'))[0], 400)
        self.service.deliver.assert_not_called()

    def test_quiz_crm_payload_has_no_invented_company(self):
        payload = dict(self.payload, form_type='quiz', name='', company='',
                       quiz={'1': '2', '2': 'ru', '3': 'short', '4': 'self', '5': 'manual', '6': 'none'})
        self.service.client.request = Mock(return_value=[{'id': 321, 'request_id': [payload['request_id']], 'merged': False}])
        validated = self.service.validate(payload)
        self.assertEqual(LeadService.deliver(self.service, validated)['lead_id'], 321)
        sent = self.service.client.request.call_args.args[2][0]['_embedded']
        self.assertEqual(sent['companies'], [])
        self.assertEqual(sent['contacts'][0]['custom_fields_values'][1]['field_code'], 'PHONE')

    def test_exact_complex_receipt_is_required(self):
        for response in [[{'id': 321, 'request_id': ['different']}], [], {'id': 321},
                         [{'id': 0, 'request_id': [self.payload['request_id']]}]]:
            with self.subTest(response=response):
                self.service.client.request = Mock(return_value=response)
                with self.assertRaises(ValueError):
                    LeadService.deliver(self.service, self.service.validate(self.payload))

    def test_definitive_rejection_can_retry_same_key_after_repair(self):
        from urllib.error import HTTPError
        self.service.deliver.side_effect = [HTTPError('https://example.amocrm.ru', 401, 'rejected', {}, None),
                                            {'lead_id': 321, 'merged': False}]
        self.assertEqual(self.service.submit(self.payload)[0], 503)
        self.assertEqual(self.service.submit(self.payload)[1]['status'], 'created')
        self.assertEqual(self.service.deliver.call_count, 2)

    def test_fields_and_tags_are_on_the_lead_not_only_in_context(self):
        self.service.field_map.update(utm_source=126, yclid=127, ym_counter_id=128)
        self.service.counter_id = '12345678'
        payload = dict(self.payload, tracking={'state': 'enabled', 'client_id': '12345678901234567890', 'counter_id': '12345678'},
                       attribution={'utm_source': 'yandex', 'yclid': '900719925474099312345'})
        sent = self.service.crm_payload(self.service.validate(payload))[0]
        fields = {x['field_id']: x['values'][0]['value'] for x in sent['custom_fields_values']}
        self.assertEqual(fields[125], '12345678901234567890')
        self.assertEqual(fields[127], '900719925474099312345')
        self.assertEqual(fields[124], payload['request_id'])
        self.assertIn({'name': 'source-yandex'}, sent['tags_to_add'])
        self.assertEqual(sent['pipeline_id'], 1)
        self.assertEqual(sent['status_id'], 2)
        self.assertNotIn('metadata', sent['_embedded'])

    def test_absent_or_denied_analytics_does_not_block_lead(self):
        for tracking in ({}, {'state': 'disabled', 'client_id': '1234567890', 'counter_id': '12345678'}):
            payload = dict(self.payload, request_id=str(uuid.uuid4()), tracking=tracking)
            self.assertEqual(self.service.submit(payload)[1]['status'], 'created')
            with self.service.connect() as db:
                import json
                record = json.loads(db.execute('SELECT export_json FROM requests WHERE id=?', (payload['request_id'],)).fetchone()[0])
            self.assertFalse(record['eligible'])
            self.assertEqual(record['client_id'], '')

    def test_unknown_browser_tags_and_qualification_are_ignored(self):
        payload = dict(self.payload, tags=['qualified'], target='crm_paid', is_test=False,
                       attribution={'utm_source': 'yandex', 'email': 'private@example.com', 'utm_term': '+79991234567'})
        sent = self.service.crm_payload(self.service.validate(payload))[0]
        self.assertNotIn({'name': 'qualified'}, sent['tags_to_add'])
        self.assertEqual(self.service.validate(payload)['attribution'], {'utm_source': 'yandex'})

    def test_optional_contact_preference_is_validated_and_forwarded(self):
        for value in ('', 'phone', 'email', 'messenger'):
            self.assertEqual(self.service.validate(dict(self.payload, preferred_contact=value))['preferred_contact'], value)
        with self.assertRaises(ValueError):
            self.service.validate(dict(self.payload, preferred_contact='arbitrary-channel'))
        self.service.field_map['preferred_contact'] = 130
        lead = self.service.crm_payload(self.service.validate(dict(self.payload, preferred_contact='messenger')))[0]
        fields = {x['field_id']: x['values'][0]['value'] for x in lead['custom_fields_values']}
        self.assertEqual(fields[130], 'В мессенджере')


    def test_backup_only_after_confirmed_crm_and_replay_does_not_repeat_crm(self):
        self.service.backup_sender = Mock(return_value=self.payload['request_id'])
        self.assertEqual(self.service.submit(self.payload)[0], 200)
        self.assertEqual(self.service.submit(self.payload)[0], 200)
        self.service.deliver.assert_called_once()
        self.service.backup_sender.assert_called_once()
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT backup_state FROM requests').fetchone()[0], 'confirmed')

    def test_backup_failure_does_not_hide_confirmed_crm_and_retry_repairs_backup(self):
        self.service.backup_sender = Mock(side_effect=[TimeoutError(), self.payload['request_id']])
        self.assertEqual(self.service.submit(self.payload)[1]['status'], 'created')
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT backup_state FROM requests').fetchone()[0], 'failed')
        self.assertEqual(self.service.submit(self.payload)[1]['status'], 'created')
        self.service.deliver.assert_called_once()
        self.assertEqual(self.service.backup_sender.call_count, 2)
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT backup_state FROM requests').fetchone()[0], 'confirmed')

    def test_uncertain_crm_never_uses_sheet_to_claim_success(self):
        self.service.backup_sender = Mock(return_value=self.payload['request_id'])
        self.service.deliver.side_effect = TimeoutError()
        self.assertEqual(self.service.submit(self.payload)[0], 503)
        self.assertEqual(self.service.submit(self.payload)[0], 202)
        self.service.backup_sender.assert_not_called()

    def test_mismatched_backup_receipt_is_visible_to_health(self):
        from crm_admin import health
        self.service.backup_sender = Mock(return_value='other')
        self.assertEqual(self.service.submit(self.payload)[0], 200)
        self.assertEqual(health(self.service)['backup_states'].get('failed'), 1)

    def test_concurrent_backup_failure_does_not_erase_confirmation(self):
        import threading
        import time
        barrier = threading.Barrier(2)
        calls = []
        def sink(data):
            calls.append(data['request_id'])
            barrier.wait(timeout=5)
            if threading.current_thread().name.endswith('_0'):
                time.sleep(0.05)
                raise TimeoutError()
            return data['request_id']
        self.service.submit(self.payload)
        self.service.backup_sender = sink
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(self.service.submit, [self.payload, self.payload]))
        self.assertTrue(all(code == 200 for code, _ in results))
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT backup_state FROM requests').fetchone()[0], 'confirmed')
        self.service.deliver.assert_called_once()



    def test_backup_pending_is_atomic_with_crm_receipt_before_sender_starts(self):
        from crm_admin import health
        self.service.backup_sender = Mock(return_value=self.payload['request_id'])
        self.service.backup = Mock(side_effect=SystemExit('simulated shutdown'))
        with self.assertRaises(SystemExit):
            self.service.submit(self.payload)
        self.assertEqual(health(self.service)['backup_states'].get('pending'), 1)
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT state FROM requests').fetchone()[0], 'created')

    def test_enabling_backup_marks_untracked_created_records_for_operator_recovery(self):
        from crm_admin import health
        self.service.submit(self.payload)
        restarted = LeadService(self.temp.name + '/test.sqlite', 'example.amocrm.ru', 'test',
                                1, 'https://example.com', 'https://example.com/', 'v1', 123,
                                status_id=2, field_map={'request_id': 124, 'ym_client_id': 125},
                                backup_sender=Mock(return_value=self.payload['request_id']))
        self.assertEqual(health(restarted)['backup_states'].get('pending'), 1)
        restarted.deliver = Mock(side_effect=AssertionError('Must not repeat CRM POST'))
        self.assertEqual(restarted.submit(self.payload)[0], 200)
        self.assertEqual(health(restarted)['backup_states'].get('confirmed'), 1)
        restarted.deliver.assert_not_called()



    def test_backup_replay_preserves_original_test_marker_after_live_switch(self):
        self.service.test_mode = True
        self.service.backup_sender = Mock(side_effect=TimeoutError())
        self.assertEqual(self.service.submit(self.payload)[0], 200)
        self.service.test_mode = False
        self.service.backup_sender = Mock(return_value=self.payload['request_id'])
        self.assertEqual(self.service.submit(self.payload)[0], 200)
        sent = self.service.backup_sender.call_args.args[0]
        self.assertEqual(sent['crm_status'], 'Тест')
        self.service.deliver.assert_called_once()



    def test_backup_claim_serializes_select_before_update(self):
        import threading
        from contextlib import contextmanager
        self.service.submit(self.payload)
        selected, release, other_sink = threading.Event(), threading.Event(), threading.Event()
        original_connect = self.service.connect
        errors = []

        class ConnectionProxy:
            def __init__(self, db):
                self.db = db
            def execute(self, sql, *args):
                result = self.db.execute(sql, *args)
                if sql.startswith('SELECT backup_state,export_json') and threading.current_thread().name == 'slow':
                    selected.set()
                    if not release.wait(5):
                        raise TimeoutError('Test release missing')
                return result

        @contextmanager
        def paused_connect():
            with original_connect() as db:
                yield ConnectionProxy(db)

        def sink(data):
            if threading.current_thread().name == 'fast':
                other_sink.set()
                return data['request_id']
            raise TimeoutError()

        def run():
            try:
                self.service.backup(self.service.validate(self.payload))
            except BaseException as exc:
                errors.append(exc)

        self.service.connect = paused_connect
        self.service.backup_sender = sink
        slow, fast = threading.Thread(target=run, name='slow'), threading.Thread(target=run, name='fast')
        slow.start()
        try:
            self.assertTrue(selected.wait(5))
            fast.start()
            self.assertFalse(other_sink.wait(0.1), 'Another claim passed the uncommitted SELECT')
        finally:
            release.set()
            slow.join(5)
            if fast.ident is not None:
                fast.join(5)
            self.service.connect = original_connect
        self.assertFalse(errors)
        self.assertFalse(slow.is_alive() or fast.is_alive())
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT backup_state FROM requests').fetchone()[0], 'confirmed')


class ContactValidationTests(unittest.TestCase):
    def test_proxy_address_is_only_trusted_from_explicit_peer(self):
        self.assertEqual(visitor_ip('127.0.0.1', '192.0.2.8', ('127.0.0.1',)), '192.0.2.8')
        self.assertEqual(visitor_ip('192.0.2.9', '192.0.2.8', ('127.0.0.1',)), '192.0.2.9')
        self.assertEqual(visitor_ip('127.0.0.1', '192.0.2.8', ()), '127.0.0.1')
        with self.assertRaises(ValueError):
            visitor_ip('127.0.0.1', 'invalid, 192.0.2.8', ('127.0.0.1',))

    def test_invalid_addresses_are_rejected(self):
        for value in ['', 'name', 'name@company', 'name@company.c', '.name@company.ru',
                      'name..surname@company.ru', 'name@-company.ru', 'name@company..ru',
                      'name@company.123', 'name@company.invalid', 'name@company.test']:
            with self.subTest(value=value), self.assertRaises(ValueError):
                normalize_email(value)

    def test_work_addresses_remain_valid(self):
        for value in ['name+travel@company.ru', 'name.surname@sub.company.com', 'a@xn--e1afmkfd.xn--p1ai']:
            self.assertEqual(normalize_email(value), value)

    def test_phone_normalization(self):
        for value, expected in [('8 (495) 123-45-67', '+74951234567'),
                                ('916 123-45-67', '+79161234567'),
                                ('+44 20 7946 0958', '+442079460958'),
                                ('+81 90 1234 567', '+81901234567')]:
            with self.subTest(value=value):
                self.assertEqual(normalize_phone(value), expected)

    def test_obvious_invalid_numbers_are_rejected(self):
        for value in ['', '123', '+7', '4951234567', '+00000000000', '+79999999999',
                      '8 999 123', '++74951234567', '+7abc4951234567', '+12345678901']:
            with self.subTest(value=value), self.assertRaises(ValueError):
                normalize_phone(value)


if __name__ == '__main__':
    unittest.main()
