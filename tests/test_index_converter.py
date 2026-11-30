import importlib.util
import json
from pathlib import Path
import plistlib
import subprocess
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW = ROOT / 'workflows/index-converter'
SPEC = importlib.util.spec_from_file_location('index_converter', WORKFLOW / 'index_converter.py')
converter = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(converter)
REGISTRY = json.loads((WORKFLOW / 'symbols.json').read_text())
RESPONSE = {
    'results': [
        {'symbol': 'NQ', 'value': 30000, 'display': '30000'},
        {'symbol': 'NDX', 'value': 29900, 'display': '29900'},
        {'symbol': 'QQQ', 'value': 750, 'display': '750'},
    ],
    'warnings': [],
}
CREDENTIALS = {'CLIENT_ID': 'test-client', 'CLIENT_SECRET': 'example-credential'}


class IndexConverterConfigurationTests(unittest.TestCase):
    def test_configured_url_is_used_for_each_request(self):
        response = subprocess.CompletedProcess([], 0, json.dumps(RESPONSE) + '\n200', '')
        urls = [
            'https://first.example.test/convert',
            'http://127.0.0.1:8765/v2/convert?group[]=NQ&mode=test',
        ]
        with patch.object(converter.subprocess, 'run', return_value=response) as run:
            for url in urls:
                with self.subTest(url=url):
                    environment = {**CREDENTIALS, 'API_URL': '  ' + url + '  '}
                    result = converter.convert('QQQ', '750', REGISTRY, environment)
                    command = run.call_args.args[0]
                    self.assertIn(url, command)
                    self.assertNotIn(CREDENTIALS['CLIENT_SECRET'], ' '.join(command))
                    self.assertIn('CF-Access-Client-Id: test-client', run.call_args.kwargs['input'])
                    self.assertIn('CF-Access-Client-Secret: ' + CREDENTIALS['CLIENT_SECRET'], run.call_args.kwargs['input'])
                    self.assertEqual([item['arg'] for item in result['items']], ['30000', '29900'])
                    self.assertTrue(all(item['valid'] for item in result['items']))
                    self.assertTrue(result['strictmods'])
                    self.assertTrue(result['skipknowledge'])
                    self.assertEqual(result['iconresize'], 'fit')

    def test_missing_or_invalid_url_does_not_send_a_request(self):
        for url in [None, '', '  ', 'converter.example.test', 'https://', 'file:///tmp/model',
                    '--help', 'https://[broken', 'https://example.test:invalid/',
                    'https://example.test:70000/', 'https://exa mple.test/',
                    'https://example.test/\ninjected']:
            with self.subTest(url=url):
                environment = dict(CREDENTIALS)
                if url is not None:
                    environment['API_URL'] = url
                request = Mock(return_value=RESPONSE)
                result = converter.convert('QQQ', '750', REGISTRY, environment, request=request)
                request.assert_not_called()
                self.assertFalse(result['items'][0]['valid'])
                self.assertIn('API_URL', result['items'][0]['subtitle'])

    def test_missing_credentials_do_not_send_a_request(self):
        request = Mock(return_value=RESPONSE)
        result = converter.convert('QQQ', '750', REGISTRY,
                                   {'API_URL': 'https://converter.example.test/'}, request=request)
        request.assert_not_called()
        self.assertFalse(result['items'][0]['valid'])
        self.assertIn('CLIENT_ID', result['items'][0]['subtitle'])

    def test_empty_query_still_shows_usage_without_configuration(self):
        request = Mock(return_value=RESPONSE)
        result = converter.convert('QQQ', '', REGISTRY, {}, request=request)
        request.assert_not_called()
        self.assertEqual(result['items'][0]['title'], 'Convert QQQ to NQ and NDX')

    def test_alfred_exposes_required_api_url_without_a_default(self):
        info = plistlib.loads((WORKFLOW / 'info.plist').read_bytes())
        fields = {field['variable']: field for field in info['userconfigurationconfig']}
        self.assertIn('API_URL', fields)
        self.assertEqual(fields['API_URL']['type'], 'textfield')
        self.assertEqual(fields['API_URL']['config']['default'], '')
        self.assertTrue(fields['API_URL']['config']['required'])
        self.assertTrue(fields['API_URL']['config']['trim'])


if __name__ == '__main__':
    unittest.main()
