import hashlib
import json
from pathlib import Path
import plistlib
import struct
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = ROOT / 'workflows'
SNAPZY = WORKFLOWS / 'snapzy'
SNAPZY_ACTIONS = {
    'snapzy://capture/active-window',
    'snapzy://capture/area',
    'snapzy://capture/fullscreen',
    'snapzy://capture/application',
    'snapzy://capture/area-annotate',
    'snapzy://capture/scrolling',
    'snapzy://capture/ocr',
    'snapzy://capture/smart-element',
    'snapzy://capture/object-cutout',
    'snapzy://record/screen',
    'snapzy://record/application',
    'snapzy://open/annotate',
    'snapzy://open/video-editor',
    'snapzy://open/cloud-uploads',
    'snapzy://open/history',
    'snapzy://show/shortcuts',
    'snapzy://settings',
}


def snapzy_items(query):
    result = subprocess.run(
        ['/bin/zsh', './snapzy.sh', query], cwd=SNAPZY,
        check=True, capture_output=True, text=True, timeout=10,
    )
    return json.loads(result.stdout)['items']


class WorkflowImportTests(unittest.TestCase):
    def test_inventory_and_metadata(self):
        sources = json.loads((ROOT / 'sources.json').read_text())
        directories = {entry['directory'] for entry in sources}
        self.assertEqual(len(sources), len(directories))
        self.assertEqual(directories, {p.name for p in WORKFLOWS.iterdir() if p.is_dir()})
        for directory in directories:
            with self.subTest(workflow=directory):
                folder = WORKFLOWS / directory
                info = plistlib.loads((folder / 'info.plist').read_bytes())
                self.assertEqual(info['bundleid'], f'moe.viz.{directory}.alfred')
                self.assertEqual(info['createdby'], 'vizmoe')
                self.assertTrue((folder / 'icon.png').is_file())
                objects = info['objects']
                uids = {item['uid'] for item in objects}
                self.assertEqual(len(objects), len(uids))
                for source, connections in info.get('connections', {}).items():
                    self.assertIn(source, uids)
                    for connection in connections:
                        self.assertIn(connection['destinationuid'], uids)

    def test_no_personal_preferences_or_credentials(self):
        for path in WORKFLOWS.rglob('*'):
            self.assertNotEqual(path.name, 'prefs.plist', str(path))
            self.assertNotEqual(path.name, '.DS_Store', str(path))
            self.assertFalse(path.name == '.env' or path.name.startswith('.env.'), str(path))
        memos = plistlib.loads((WORKFLOWS / 'memos/info.plist').read_bytes())
        self.assertEqual(memos['variables']['MEMOS_TOKEN'], '')
        self.assertEqual(memos['variables']['MEMOS_BASE_URL'], '')
        converter = plistlib.loads((WORKFLOWS / 'index-converter/info.plist').read_bytes())
        converter_fields = {field['variable']: field for field in converter['userconfigurationconfig']}
        self.assertEqual(converter_fields['ALPHA_STREAM_BASE_URL']['config']['default'], '')
        self.assertEqual(converter_fields['ALPHA_STREAM_API_TOKEN']['config']['default'], '')


class SnapzyTests(unittest.TestCase):
    def test_all_actions_keep_their_urls(self):
        items = snapzy_items('')
        self.assertEqual(len(items), len(SNAPZY_ACTIONS))
        self.assertEqual({item['arg'] for item in items}, SNAPZY_ACTIONS)
        for item in items:
            with self.subTest(action=item['arg']):
                self.assertTrue(item['valid'])
                self.assertEqual(item['uid'], item['arg'])
                self.assertEqual(item['text']['copy'], item['arg'])

    def test_each_action_has_a_distinct_bundled_icon(self):
        items = snapzy_items('')
        icon_paths = [item['icon']['path'] for item in items]
        self.assertNotIn('icon.png', icon_paths)
        self.assertEqual(len(set(icon_paths)), len(SNAPZY_ACTIONS))
        digests = set()
        for relative_path in icon_paths:
            with self.subTest(icon=relative_path):
                path = SNAPZY / relative_path
                self.assertTrue(path.resolve().is_relative_to(SNAPZY.resolve()))
                content = path.read_bytes()
                self.assertEqual(content[:8], b'\x89PNG\r\n\x1a\n')
                width, height = struct.unpack('>II', content[16:24])
                self.assertEqual(width, height)
                self.assertGreaterEqual(width, 128)
                digests.add(hashlib.sha256(content).hexdigest())
        self.assertEqual(len(digests), len(SNAPZY_ACTIONS))

    def test_search_preserves_icons_and_normalizes_input(self):
        all_items = {item['arg']: item for item in snapzy_items('')}
        cases = {
            '  CaPtUrE Area!  ': {'snapzy://capture/area', 'snapzy://capture/area-annotate'},
            'ocr': {'snapzy://capture/ocr'},
            'record screen': {'snapzy://record/screen'},
            'settings': {'snapzy://settings'},
            'no-such-action-12345': set(),
            '"; $(touch unexpected-file)': set(),
        }
        for query, expected in cases.items():
            with self.subTest(query=query):
                items = snapzy_items(query)
                self.assertEqual({item['arg'] for item in items}, expected)
                for item in items:
                    self.assertEqual(item['icon'], all_items[item['arg']]['icon'])
        self.assertFalse((SNAPZY / 'unexpected-file').exists())


class Alfred6CustomWorkflowTests(unittest.TestCase):
    def test_snapzy_and_system_settings_use_native_caching_and_word_matching(self):
        for name, expected_cache in [('snapzy', 86400), ('system-settings', 86400)]:
            with self.subTest(workflow=name):
                info = plistlib.loads((WORKFLOWS / name / 'info.plist').read_bytes())
                sf = next(obj for obj in info['objects'] if obj['type'] == 'alfred.workflow.input.scriptfilter')
                self.assertTrue(sf['config']['alfredfiltersresults'])
                self.assertEqual(sf['config']['alfredfiltersresultsmatchmode'], 2)
        snapzy_out = json.loads(subprocess.run(
            ['/bin/zsh', './snapzy.sh', ''], cwd=SNAPZY, check=True, capture_output=True, text=True, timeout=10,
        ).stdout)
        self.assertEqual(snapzy_out['cache'], {'seconds': 86400})
        self.assertTrue(snapzy_out['strictmods'])
        self.assertEqual(snapzy_out['iconresize'], 'fit')
        settings_data = json.loads((WORKFLOWS / 'system-settings/items.json').read_text())
        self.assertEqual(settings_data['cache'], {'seconds': 86400})
        self.assertTrue(settings_data['strictmods'])
        self.assertEqual(settings_data['iconresize'], 'fit')

    def test_memos_has_alfred6_ui_configuration_and_save_script(self):
        memos_dir = WORKFLOWS / 'memos'
        info = plistlib.loads((memos_dir / 'info.plist').read_bytes())
        self.assertTrue(info['version'])
        fields = {field['variable']: field for field in info['userconfigurationconfig']}
        self.assertEqual(fields['MEMOS_BASE_URL']['config']['default'], '')
        self.assertEqual(fields['MEMOS_TOKEN']['config']['default'], '')
        self.assertEqual(fields['MEMOS_VISIBILITY']['type'], 'popupbutton')
        self.assertEqual(fields['MEMOS_VISIBILITY']['config']['default'], 'PRIVATE')
        ui_objects = [obj for obj in info['objects'] if obj['type'] == 'alfred.workflow.userinterface.alfredui']
        self.assertEqual(len(ui_objects), 1)
        self.assertEqual(ui_objects[0]['config']['launchmode'], 0)
        self.assertEqual(ui_objects[0]['config']['path'], 'compose.alfredui')
        ui_json = json.loads((memos_dir / 'compose.alfredui/ui.json').read_text())
        self.assertEqual(ui_json['window']['root']['type'], 'view')
        ua_objects = [obj for obj in info['objects'] if obj['type'] == 'alfred.workflow.trigger.universalaction']
        self.assertEqual(len(ua_objects), 1)
        self.assertTrue(ua_objects[0]['config']['acceptstext'])
        self.assertTrue(ua_objects[0]['config']['acceptsurls'])

        missing = subprocess.run(
            ['/bin/zsh', str(memos_dir / 'save.sh'), 'hello'],
            env={'PATH': '/usr/bin:/bin', 'MEMOS_BASE_URL': '', 'MEMOS_TOKEN': ''},
            capture_output=True, text=True, timeout=10,
        )
        self.assertEqual(missing.returncode, 1)
        self.assertIn('MEMOS_BASE_URL', missing.stdout)

        empty_clip = subprocess.run(
            ['/bin/zsh', str(memos_dir / 'save.sh'), ''],
            env={
                'PATH': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
                'MEMOS_BASE_URL': 'https://memos.example.test',
                'MEMOS_TOKEN': 'secret-token',
                'MEMOS_CLIPBOARD_OVERRIDE': '   ',
            },
            capture_output=True, text=True, timeout=10,
        )
        self.assertEqual(empty_clip.returncode, 0)
        self.assertEqual(empty_clip.stdout.strip(), 'Clipboard has no text')

    def test_custom_script_filters_emit_alfred6_flags(self):
        bob_out = json.loads(subprocess.run(
            ['/bin/zsh', './bob.sh', 'filter', ''], cwd=WORKFLOWS / 'bob',
            check=True, capture_output=True, text=True, timeout=10,
        ).stdout)
        self.assertTrue(bob_out['strictmods'])
        self.assertEqual(bob_out['iconresize'], 'fit')

        csx_out = json.loads(subprocess.run(
            ['node', 'filter.js', ''], cwd=WORKFLOWS / 'cleanshot-x',
            check=True, capture_output=True, text=True, timeout=10,
        ).stdout)
        self.assertTrue(csx_out['strictmods'])
        self.assertEqual(csx_out['iconresize'], 'fit')

        kill_out = json.loads(subprocess.run(
            ['node', 'filter.js', ''], cwd=WORKFLOWS / 'kill-process',
            check=True, capture_output=True, text=True, timeout=10,
        ).stdout)
        self.assertTrue(kill_out['strictmods'])
        self.assertTrue(kill_out['skipknowledge'])
        self.assertEqual(kill_out['iconresize'], 'fit')
        self.assertEqual(kill_out['rerun'], 2)

        rcp_out = json.loads(subprocess.run(
            ['./ccp', 'filter', 'Open AI'], cwd=WORKFLOWS / 'rime-custom-phrase',
            check=True, capture_output=True, text=True, timeout=10,
        ).stdout)
        self.assertTrue(rcp_out['strictmods'])
        self.assertTrue(rcp_out['skipknowledge'])
        self.assertEqual(rcp_out['iconresize'], 'fit')

        aero_out = json.loads(subprocess.run(
            ['/usr/bin/osascript', '-l', 'JavaScript', './workflow.js', 'filter', ''],
            cwd=WORKFLOWS / 'aerospace', check=True, capture_output=True, text=True, timeout=10,
        ).stdout)
        self.assertTrue(aero_out['strictmods'])
        self.assertTrue(aero_out['skipknowledge'])
        self.assertEqual(aero_out['iconresize'], 'fit')

    def test_universal_actions_and_merged_keywords_configured(self):
        for name in ['bob', 'cleanshot-x', 'memos', 'rime-custom-phrase']:
            with self.subTest(universal_action=name):
                info = plistlib.loads((WORKFLOWS / name / 'info.plist').read_bytes())
                uas = [obj for obj in info['objects'] if obj['type'] == 'alfred.workflow.trigger.universalaction']
                self.assertGreaterEqual(len(uas), 1)
        for name in ['cleanshot-x', 'now-playing']:
            with self.subTest(single_scriptfilter=name):
                info = plistlib.loads((WORKFLOWS / name / 'info.plist').read_bytes())
                sfs = [obj for obj in info['objects'] if obj['type'] == 'alfred.workflow.input.scriptfilter']
                self.assertEqual(len(sfs), 1)
                self.assertTrue(info['disabled'])


if __name__ == '__main__':
    unittest.main()
