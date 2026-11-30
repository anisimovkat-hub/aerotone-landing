import json
import tempfile
import time
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import Mock
from urllib.error import HTTPError
from lead_server import LeadService
from offline_sync import OfflineSync, MetrikaClient
from crm_admin import reconcile, suppress
from provision_fields import provision, FIELDS


class OfflineTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.service = LeadService(self.temp.name + '/test.sqlite', 'example.amocrm.ru', 'test', 1,
                                   'https://example.com', 'https://example.com/', 'v1', 100,
                                   status_id=2, field_map={'request_id': 101, 'ym_client_id': 102}, counter_id='12345678')
        self.service.deliver = Mock(return_value={'lead_id': 321, 'merged': False})
        self.payload = {'request_id': str(uuid.uuid4()), 'form_type': 'main', 'name': 'Test', 'company': 'Example',
                        'email': 'test@example.com', 'phone': '+74951234567', 'consent': True, 'consent_version': 'v1',
                        'page': 'https://example.com/', 'website': '', 'quiz': {},
                        'tracking': {'state': 'enabled', 'client_id': '12345678901234567890', 'counter_id': '12345678'},
                        'attribution': {'yclid': '900719925474099312345'}}
        self.service.submit(self.payload)
        self.now = int(time.time()) + 10
        self.metrika = Mock(counter_id='12345678')
        self.metrika.upload.return_value = {'id': 555, 'line_quantity': 1, 'source_quantity': 1, 'status': 'UPLOADED'}
        self.sync = OfflineSync(self.service, self.metrika, [
            {'pipeline_id': 1, 'status_id': 10, 'target': 'crm_qualified'},
            {'pipeline_id': 1, 'status_id': 11, 'target': 'crm_contract_signed'},
            {'pipeline_id': 1, 'status_id': 12, 'target': 'crm_paid'}])
        self.sync.clock = lambda: self.now
        self.events = [self.event()]
        self.service.client.collection = Mock(side_effect=lambda *a, **kw: iter(self.events))

    def event(self, status=10, **kw):
        return {'id': 'event-' + str(status), 'type': 'lead_status_changed', 'entity_type': 'lead',
                'entity_id': 321, 'created_at': int(time.time()) + 1,
                'value_after': [{'lead_status': {'id': status, 'pipeline_id': 1}}], **kw}

    def db_state(self):
        with self.service.connect() as db:
            return db.execute('SELECT state FROM conversions').fetchone()[0]

    def test_only_real_status_event_is_queued_once(self):
        self.assertEqual(self.sync.scan(self.now), 1)
        self.assertEqual(self.sync.scan(self.now), 0)
        self.assertEqual(self.sync.upload_ready(), 1)
        self.assertEqual(self.sync.upload_ready(), 0)
        self.metrika.upload.assert_called_once()
        row = self.metrika.upload.call_args.args[0][0]
        self.assertEqual(row['event_time'], self.events[0]['created_at'])
        self.assertEqual(row['target'], 'crm_qualified')
        self.assertEqual(row['client_id'], '12345678901234567890')

    def test_foreign_lead_pipeline_and_non_status_events_are_excluded(self):
        self.events = [self.event(entity_id=999), self.event(type='lead_added'), self.event(entity_type='contact'),
                       self.event(value_after=[{'lead_status': {'id': 10, 'pipeline_id': 999}}])]
        self.assertEqual(self.sync.scan(self.now), 0)

    def test_qualified_contract_paid_are_separate_targets(self):
        self.events = [self.event(12), self.event(10), self.event(11)]
        self.assertEqual(self.sync.scan(self.now), 3)
        with self.service.connect() as db:
            self.assertEqual({r[0] for r in db.execute('SELECT target FROM conversions')},
                             {'crm_qualified', 'crm_contract_signed', 'crm_paid'})

    def test_earliest_real_entry_wins_even_if_events_descending(self):
        first = int(time.time()) + 1
        self.events = [self.event(id='later', created_at=first + 4), self.event(id='first', created_at=first)]
        self.sync.scan(self.now)
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT event_id FROM conversions').fetchone()[0], 'first')

    def test_future_old_and_before_submission_times_are_not_rewritten(self):
        self.events = [self.event(created_at=self.now + 5), self.event(created_at=self.now - 22 * 86400)]
        self.assertEqual(self.sync.scan(self.now), 0)

    def test_no_id_or_wrong_counter_cannot_train(self):
        for info in [{'eligible': True, 'state': 'enabled', 'counter_id': '12345678'},
                     {'eligible': True, 'state': 'enabled', 'counter_id': '99999999', 'client_id': '1234'}]:
            with self.service.connect() as db:
                db.execute('UPDATE requests SET export_json=?', (json.dumps(info),))
            self.assertEqual(self.sync.scan(self.now), 0)

    def test_denied_or_test_or_merged_lead_cannot_train(self):
        with self.service.connect() as db:
            original = json.loads(db.execute('SELECT export_json FROM requests').fetchone()[0])
        for changes in [{'state': 'disabled'}, {'test': True}, {'eligible': False}]:
            with self.service.connect() as db:
                info = dict(original)
                info.update(changes)
                db.execute('UPDATE requests SET export_json=?', (json.dumps(info),))
            self.assertEqual(self.sync.scan(self.now), 0)

    def test_timeout_is_uncertain_and_never_blindly_repeated(self):
        self.sync.scan(self.now)
        self.metrika.upload.side_effect = TimeoutError()
        with self.assertRaises(RuntimeError):
            self.sync.upload_ready()
        self.assertEqual(self.db_state(), 'uncertain')
        self.assertEqual(self.sync.upload_ready(), 0)
        self.metrika.upload.assert_called_once()

    def test_partial_upload_has_receipt_but_requires_review(self):
        self.sync.scan(self.now)
        self.metrika.upload.return_value = {'id': 555, 'source_quantity': 1, 'line_quantity': 0, 'status': 'UPLOADED'}
        with self.assertRaises(RuntimeError):
            self.sync.upload_ready()
        self.assertEqual(self.db_state(), 'needs_review')

    def test_api_receipt_is_not_claimed_as_visit_matching(self):
        self.sync.scan(self.now)
        self.sync.upload_ready()
        self.assertEqual(self.db_state(), 'accepted_by_api')

    def test_two_workers_do_not_upload_one_goal_twice(self):
        self.sync.scan(self.now)
        with ThreadPoolExecutor(max_workers=2) as pool:
            counts = list(pool.map(lambda _: self.sync.upload_ready(), range(2)))
        self.assertEqual(sum(counts), 1)
        self.metrika.upload.assert_called_once()

    def test_suppression_cancels_queued_export(self):
        self.sync.scan(self.now)
        suppress(self.service, self.payload['request_id'])
        self.assertEqual(self.sync.upload_ready(), 0)
        self.assertEqual(self.db_state(), 'suppressed')

    def test_expired_queue_becomes_tombstone_without_upload_or_timestamp_change(self):
        self.sync.scan(self.now)
        old = self.now - 22 * 86400
        with self.service.connect() as db:
            db.execute('UPDATE conversions SET event_time=?', (old,))
        self.assertEqual(self.sync.upload_ready(), 0)
        self.metrika.upload.assert_not_called()
        with self.service.connect() as db:
            self.assertEqual(db.execute('SELECT state,event_time FROM conversions').fetchone(), ('expired', old))
        self.assertEqual(self.sync.scan(self.now), 0)

    def test_refusal_on_retry_suppresses_export_without_second_crm_write(self):
        self.sync.scan(self.now)
        payload = dict(self.payload, tracking={'state': 'disabled', 'client_id': '', 'counter_id': ''}, attribution={})
        self.assertEqual(self.service.submit(payload)[1]['status'], 'created')
        self.service.deliver.assert_called_once()
        self.assertEqual(self.sync.upload_ready(), 0)
        self.assertEqual(self.db_state(), 'suppressed')

    def test_uncertain_upload_reconciliation_checks_exact_batch(self):
        self.sync.scan(self.now)
        self.metrika.upload.side_effect = TimeoutError()
        with self.assertRaises(RuntimeError): self.sync.upload_ready()
        with self.service.connect() as db:
            batch = db.execute('SELECT batch_id FROM conversions').fetchone()[0]
        self.metrika.status.return_value = {'id': 555, 'comment': 'wrong', 'line_quantity': 1, 'source_quantity': 1}
        with self.assertRaises(ValueError): self.sync.reconcile_upload(batch, 555)
        self.metrika.status.return_value = {'id': 555, 'comment': 'aerotone-' + batch, 'line_quantity': 1, 'source_quantity': 1}
        self.sync.reconcile_upload(batch, 555)
        self.assertEqual(self.db_state(), 'accepted_by_api')

    def test_csv_uses_only_ids_target_actual_time_and_exact_yclid(self):
        client = MetrikaClient('12345678', 'unused')
        client.request = Mock(return_value={'uploading': {'id': 555}})
        client.upload([{'client_id': '12345678901234567890', 'yclid': '900719925474099312345',
                        'target': 'crm_qualified', 'event_time': 1234567890}], 'batch')
        body = client.request.call_args.args[1].decode()
        self.assertIn('ClientId,Yclid,Target,DateTime', body)
        self.assertIn(',900719925474099312345,crm_qualified,1234567890', body)
        self.assertNotIn('12345678901234567890', body)
        self.assertNotIn('test@example.com', body)
        self.assertNotIn('Price', body)

    def test_no_browser_goal_or_fake_initial_status_mapping(self):
        with self.assertRaises(ValueError):
            OfflineSync(self.service, self.metrika, [{'pipeline_id': 1, 'status_id': 10, 'target': 'lead_submit_success'}])

    def test_crm_reconciliation_requires_exact_request_field(self):
        self.service.deliver.side_effect = TimeoutError()
        p = dict(self.payload, request_id=str(uuid.uuid4()))
        self.service.submit(p)
        self.events = [{'id': 444, 'pipeline_id': 1, 'custom_fields_values': [
            {'field_id': 101, 'values': [{'value': p['request_id']}]}]}]
        self.assertTrue(reconcile(self.service, p['request_id'])['reconciled'])
        self.service.client.collection.assert_called_with('/api/v4/leads', 'leads', {'query': p['request_id']}, max_pages=5)


class FieldSetupTests(unittest.TestCase):
    def test_reuses_existing_fields_without_writes(self):
        client = Mock()
        client.collection.return_value = [{'id': i + 100, 'name': name, 'type': kind}
                                           for i, (name, kind) in enumerate(FIELDS.values())]
        mapping, missing = provision(client)
        self.assertFalse(missing)
        self.assertEqual(len(mapping), len(FIELDS))
        client.request.assert_not_called()

    def test_conflicting_field_is_not_overwritten(self):
        client = Mock()
        client.collection.return_value = [{'id': 100, 'name': FIELDS['ym_client_id'][0], 'type': 'numeric'}]
        with self.assertRaises(ValueError): provision(client, create=True)
        client.request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
