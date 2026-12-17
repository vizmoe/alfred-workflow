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

BASE_ENV = {
    'ALPHA_STREAM_BASE_URL': 'http://127.0.0.1:8788',
    'ALPHA_STREAM_API_TOKEN': 'test-bearer-token',
}

NQ_RESPONSE = {
    'ok': True,
    'group': 'NQ',
    'from': 'etf',
    'input': 626.23,
    'raw': {'future': 26000.1, 'reference': 25722.25, 'etf': 626.23},
    'legs': {'future': 26000, 'reference': 25722.25, 'etf': 626.23},
    'warnings': [],
    'symbols': {'future': 'NQH27', 'continuousFuture': 'NQ1!', 'reference': 'NDX', 'etf': 'QQQ'},
}


def make_completed(payload, status='200'):
    body = payload if isinstance(payload, str) else json.dumps(payload)
    return subprocess.CompletedProcess([], 0, body + '\n' + status, '')


class IndexConverterTests(unittest.TestCase):
    def test_base_url_and_bearer_token_are_used_for_alpha_stream_request(self):
        cases = [
            ('http://127.0.0.1:8788', 'http://127.0.0.1:8788/api/v1/market/converter'),
            ('  https://alpha.example.test/  ', 'https://alpha.example.test/api/v1/market/converter'),
            ('https://alpha.example.test/subpath/', 'https://alpha.example.test/subpath/api/v1/market/converter'),
        ]
        token = 'tok\\with"quotes'
        with patch.object(converter.subprocess, 'run', return_value=make_completed(NQ_RESPONSE)) as run:
            for raw_url, expected_url in cases:
                with self.subTest(url=raw_url):
                    env = {'ALPHA_STREAM_BASE_URL': raw_url, 'ALPHA_STREAM_API_TOKEN': '  ' + token + '  '}
                    result = converter.convert('QQQ', '626.23', REGISTRY, env)
                    command = run.call_args.args[0]
                    self.assertIn(expected_url, command)
                    self.assertNotIn(token, ' '.join(command))
                    data_flag = command.index('--data')
                    self.assertEqual(json.loads(command[data_flag + 1]),
                                     {'group': 'NQ', 'from': 'etf', 'value': 626.23})
                    stdin_config = run.call_args.kwargs['input']
                    self.assertIn('header = "Content-Type: application/json"', stdin_config)
                    self.assertIn('header = "Authorization: Bearer tok\\\\with\\"quotes"', stdin_config)
                    self.assertNotIn('CF-Access', stdin_config)
                    self.assertEqual([item['title'] for item in result['items']],
                                     ['NQ 26000.00', 'NDX 25722.25'])
                    self.assertEqual([item['arg'] for item in result['items']],
                                     ['26000.00', '25722.25'])
                    self.assertEqual(result['items'][0]['mods']['cmd']['arg'],
                                     '626.23 QQQ = 26000.00 NQ')
                    self.assertTrue(all(item['valid'] for item in result['items']))
                    self.assertTrue(result['strictmods'])
                    self.assertTrue(result['skipknowledge'])
                    self.assertEqual(result['iconresize'], 'fit')

    def test_formats_decimals_for_all_supported_groups_and_target_filter(self):
        es_response = {
            'ok': True, 'group': 'ES', 'from': 'reference', 'input': 7000,
            'legs': {'future': 7063.25, 'reference': 7000, 'etf': 698.97}, 'warnings': [],
        }
        gc_response = {
            'ok': True, 'group': 'GC', 'from': 'future', 'input': 3600,
            'legs': {'future': 3600, 'reference': 3581.83, 'etf': 327.97}, 'warnings': [],
        }
        si_response = {
            'ok': True, 'group': 'SI', 'from': 'future', 'input': 42,
            'legs': {'future': 42, 'reference': 41.649, 'etf': 37.71}, 'warnings': [],
        }
        request = Mock(side_effect=[es_response, gc_response, si_response, si_response])

        es_out = converter.convert('SPX', '7,000', REGISTRY, BASE_ENV, request=request)
        self.assertEqual([item['title'] for item in es_out['items']], ['ES 7063.25', 'SPY 698.97'])

        gc_out = converter.convert('GC', '3600', REGISTRY, BASE_ENV, request=request)
        self.assertEqual([item['title'] for item in gc_out['items']], ['XAUUSD 3581.83', 'GLD 327.97'])

        si_out = converter.convert('SI', '42', REGISTRY, BASE_ENV, request=request)
        self.assertEqual([item['title'] for item in si_out['items']], ['XAGUSD 41.649', 'SLV 37.71'])

        filtered = converter.convert('SI', 'sil 42', REGISTRY, BASE_ENV, request=request)
        self.assertEqual([item['title'] for item in filtered['items']], ['SI 42.000'])

        self.assertEqual(request.call_args_list[0].args[0], {'group': 'ES', 'from': 'reference', 'value': 7000.0})
        self.assertEqual(request.call_args_list[1].args[0], {'group': 'GC', 'from': 'future', 'value': 3600.0})

    def test_gc_future_uses_one_decimal_place(self):
        gc_response = {
            'ok': True, 'group': 'GC', 'from': 'reference', 'input': 3581.83,
            'legs': {'future': 3600, 'reference': 3581.83, 'etf': 327.97}, 'warnings': [],
        }
        result = converter.convert('XAUUSD', '3581.83', REGISTRY, BASE_ENV,
                                   request=Mock(return_value=gc_response))
        self.assertEqual([item['title'] for item in result['items']], ['GC 3600.0', 'GLD 327.97'])

    def test_warnings_are_deduplicated_and_rendered(self):
        response = {
            **NQ_RESPONSE,
            'warnings': ['stale', 'low_sample', 'stale', 'extrapolated', 'degraded'],
        }
        result = converter.convert('QQQ', '626.23', REGISTRY, BASE_ENV,
                                   request=Mock(return_value=response))
        subtitle = result['items'][0]['subtitle']
        self.assertEqual(
            subtitle,
            'Copy value · Model data is stale; Low calibration sample count; '
            'Outside the fitted sample; Model is degraded',
        )

    def test_legacy_worker_response_and_mismatched_group_are_rejected(self):
        legacy = {
            'results': [
                {'symbol': 'NQ', 'value': 30000, 'display': '30000'},
                {'symbol': 'NDX', 'value': 29900, 'display': '29900'},
                {'symbol': 'QQQ', 'value': 750, 'display': '750'},
            ],
            'warnings': [],
        }
        for bad in [
            legacy,
            {**NQ_RESPONSE, 'ok': False},
            {**NQ_RESPONSE, 'group': 'ES'},
            {**NQ_RESPONSE, 'from': 'future'},
            {**NQ_RESPONSE, 'legs': {'future': 26000, 'reference': 25722.25}},
            {**NQ_RESPONSE, 'legs': {'future': True, 'reference': 25722.25, 'etf': 626.23}},
            {**NQ_RESPONSE, 'legs': {'future': -1, 'reference': 25722.25, 'etf': 626.23}},
            {**NQ_RESPONSE, 'legs': {'future': 1e-6, 'reference': 25722.25, 'etf': 626.23}},
            {**NQ_RESPONSE, 'warnings': 'stale'},
        ]:
            with self.subTest(bad=bad):
                result = converter.convert('QQQ', '626.23', REGISTRY, BASE_ENV,
                                           request=Mock(return_value=bad))
                self.assertFalse(result['items'][0]['valid'])
                self.assertEqual(result['items'][0]['title'], 'Unexpected API response')

    def test_http_and_domain_errors_map_cleanly(self):
        cases = [
            ('401', {'error': 'Valid Bearer API token is required.', 'code': 'UNAUTHORIZED'},
             'Access denied', 'ALPHA_STREAM_API_TOKEN'),
            ('404', 'Not Found', 'Converter endpoint not found', 'ALPHA_STREAM_BASE_URL'),
            ('429', {'error': 'rate_limited'}, 'Too many requests', 'Wait a moment'),
            ('503', {'error': 'Index converter service unavailable.'},
             'Conversion service unavailable', 'Alpha Stream'),
            ('400', {'ok': False, 'error': 'outside_model_range',
                     'message': 'Input 1 deviates 100.0% from ES anchor 6974.08 (limit 50%).'},
             'Price outside model range', 'deviates 100.0%'),
            ('400', {'ok': False, 'error': 'invalid_model',
                     'message': 'Calibration model unavailable for ES.'},
             'Model unavailable', 'Calibration model unavailable'),
            ('400', {'ok': False, 'error': 'nonpositive_result',
                     'message': 'Converted legs for ES include a non-positive value.'},
             'Converted price is not positive', 'non-positive'),
            ('400', {'ok': False, 'error': 'outside_model_range', 'message': 'line1\nline2'},
             'Price outside model range', 'line1 line2'),
        ]
        for status, payload, expected_title, expected_substr in cases:
            with self.subTest(status=status, payload=payload):
                with patch.object(converter.subprocess, 'run', return_value=make_completed(payload, status)):
                    result = converter.convert('QQQ', '626.23', REGISTRY, BASE_ENV)
                    self.assertFalse(result['items'][0]['valid'])
                    self.assertEqual(result['items'][0]['title'], expected_title)
                    self.assertIn(expected_substr, result['items'][0]['subtitle'])

    def test_timeout_and_network_errors(self):
        with patch.object(converter.subprocess, 'run', side_effect=subprocess.TimeoutExpired('curl', 10)):
            result = converter.convert('QQQ', '626.23', REGISTRY, BASE_ENV)
            self.assertEqual(result['items'][0]['title'], 'Request timed out')
        with patch.object(converter.subprocess, 'run', return_value=subprocess.CompletedProcess([], 28, '', '')):
            result = converter.convert('QQQ', '626.23', REGISTRY, BASE_ENV)
            self.assertEqual(result['items'][0]['title'], 'Request timed out')
        with patch.object(converter.subprocess, 'run', return_value=subprocess.CompletedProcess([], 7, '', '')):
            result = converter.convert('QQQ', '626.23', REGISTRY, BASE_ENV)
            self.assertEqual(result['items'][0]['title'], 'Cannot reach Alpha Stream')

    def test_missing_or_invalid_url_does_not_send_a_request(self):
        for url in [None, '', '  ', 'alpha.example.test', 'https://', 'file:///tmp/model',
                    '--help', 'https://[broken', 'https://example.test:invalid/',
                    'https://example.test:70000/', 'https://example.test:0/',
                    'https://exa mple.test/', 'https://example.test/\ninjected',
                    'https://example.test/?foo=bar', 'https://example.test/#frag',
                    'https://user:pass@example.test']:
            with self.subTest(url=url):
                env = {'ALPHA_STREAM_API_TOKEN': 'test-token'}
                if url is not None:
                    env['ALPHA_STREAM_BASE_URL'] = url
                request = Mock(return_value=NQ_RESPONSE)
                result = converter.convert('QQQ', '626.23', REGISTRY, env, request=request)
                request.assert_not_called()
                self.assertFalse(result['items'][0]['valid'])
                self.assertIn('ALPHA_STREAM_BASE_URL', result['items'][0]['subtitle'])

    def test_missing_or_invalid_token_and_legacy_env_vars_do_not_send_a_request(self):
        for env in [
            {'ALPHA_STREAM_BASE_URL': 'http://127.0.0.1:8788'},
            {'ALPHA_STREAM_BASE_URL': 'http://127.0.0.1:8788', 'ALPHA_STREAM_API_TOKEN': '   '},
            {'ALPHA_STREAM_BASE_URL': 'http://127.0.0.1:8788', 'ALPHA_STREAM_API_TOKEN': 'bad\ntoken'},
            {'ALPHA_STREAM_BASE_URL': 'http://127.0.0.1:8788', 'ALPHA_STREAM_API_TOKEN': 'bad token'},
            {'API_URL': 'https://old.example.test/', 'CLIENT_ID': 'id', 'CLIENT_SECRET': 'sec'},
        ]:
            with self.subTest(env=env):
                request = Mock(return_value=NQ_RESPONSE)
                result = converter.convert('QQQ', '626.23', REGISTRY, env, request=request)
                request.assert_not_called()
                self.assertFalse(result['items'][0]['valid'])

    def test_unsupported_legacy_groups_and_empty_query(self):
        request = Mock(return_value=NQ_RESPONSE)
        for symbol in ['RTY', 'RUT', 'IWM', 'YM', 'DJI', 'DIA']:
            with self.subTest(symbol=symbol):
                result = converter.convert(symbol, '100', REGISTRY, BASE_ENV, request=request)
                request.assert_not_called()
                self.assertFalse(result['items'][0]['valid'])
                self.assertEqual(result['items'][0]['title'], 'Unknown symbol')

        empty = converter.convert('QQQ', '', REGISTRY, {}, request=request)
        request.assert_not_called()
        self.assertEqual(empty['items'][0]['title'], 'Convert QQQ to NQ and NDX')

    def test_alfred_config_and_keywords_match_alpha_stream(self):
        info = plistlib.loads((WORKFLOW / 'info.plist').read_bytes())
        fields = {field['variable']: field for field in info['userconfigurationconfig']}
        self.assertEqual(set(fields), {'ALPHA_STREAM_BASE_URL', 'ALPHA_STREAM_API_TOKEN'})
        for variable in ('ALPHA_STREAM_BASE_URL', 'ALPHA_STREAM_API_TOKEN'):
            self.assertEqual(fields[variable]['type'], 'textfield')
            self.assertEqual(fields[variable]['config']['default'], '')
            self.assertTrue(fields[variable]['config']['required'])
            self.assertTrue(fields[variable]['config']['trim'])

        self.assertEqual(set(REGISTRY['groups']), {'NQ', 'ES', 'GC', 'SI'})
        expected_keywords = {
            symbol.lower()
            for legs in REGISTRY['groups'].values()
            for symbol in legs.values()
        }
        filters = [obj for obj in info['objects'] if obj['type'] == 'alfred.workflow.input.scriptfilter']
        actual_keywords = {obj['config']['keyword'] for obj in filters}
        self.assertEqual(actual_keywords, expected_keywords)
        self.assertEqual(len(filters), 12)
        uids = {obj['uid'] for obj in info['objects']}
        self.assertEqual(set(info['uidata']), uids)


if __name__ == '__main__':
    unittest.main()
