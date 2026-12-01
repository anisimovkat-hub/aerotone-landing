import unittest
from unittest.mock import Mock
from provision_fields import FIELDS, MINIMAL_FIELDS, provision


class MinimalFieldTests(unittest.TestCase):
    def client(self):
        client = Mock()
        client.collection.return_value = [
            {'id': index + 100, 'name': FIELDS[key][0], 'type': FIELDS[key][1]}
            for index, key in enumerate(MINIMAL_FIELDS)]
        return client

    def test_short_manual_checklist_is_sufficient_without_creating_extra_fields(self):
        client = self.client()
        mapping, missing = provision(client, minimal=True)
        self.assertEqual(set(mapping), set(MINIMAL_FIELDS))
        self.assertFalse(missing)
        client.request.assert_not_called()

    def test_full_mode_still_reports_remaining_fields_without_mutating_them(self):
        client = self.client()
        mapping, missing = provision(client)
        self.assertEqual(set(mapping), set(MINIMAL_FIELDS))
        self.assertEqual(len(missing), len(FIELDS) - len(MINIMAL_FIELDS))
        client.request.assert_not_called()

    def test_conflicting_identifier_type_is_not_silently_replaced(self):
        client = self.client()
        client.collection.return_value[2]['type'] = 'numeric'
        with self.assertRaises(ValueError):
            provision(client, minimal=True)
        client.request.assert_not_called()
