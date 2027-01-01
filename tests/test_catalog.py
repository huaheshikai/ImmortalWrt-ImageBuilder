import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from catalog import packages, validate_selection, ROOT

class CatalogTests(unittest.TestCase):
    def test_defaults_and_tokens(self):
        for version in ['24.10', '25.12']:
            items = packages(version)
            self.assertGreater(len(items), 100)
            self.assertEqual(len(items), len({p['id'] for p in items}))
            tokens = validate_selection(items, [p['id'] for p in items if p['default']])
            self.assertIn('luci-app-run', tokens)
            self.assertNotIn('luci-app-randmac', tokens)
            randmac = next(p for p in items if p['name'] == 'luci-app-randmac')
            self.assertFalse(randmac['default'])
            self.assertEqual(validate_selection(items, [randmac['id']]), ['randmac', 'luci-app-randmac', 'luci-i18n-randmac-zh-cn'])
            self.assertEqual(validate_selection(items, []), [])
            with self.assertRaises(ValueError): validate_selection(items, ['unknown'])
    def test_conflicts_and_exclusions(self):
        items = packages('24.10')
        ids = [p['id'] for p in items if 'luci-app-run' in p['packages'] or 'luci-app-quickfile' in p['packages']]
        with self.assertRaises(ValueError): validate_selection(items, ids)
        advanced = next(p for p in items if 'luci-app-advancedplus' in p['packages'])
        self.assertIn('-luci-app-argon-config', validate_selection(items, [advanced['id']]))
    def test_workflow_wiring(self):
        import yaml
        for path in (ROOT / '.github/workflows').glob('build*.yml'):
            source = path.read_text()
            if '/shell:' not in source: continue
            doc = yaml.safe_load(source)
            self.assertIn('package_selection', doc[True]['workflow_dispatch']['inputs'])
            self.assertLess(source.index('Apply package selection'), source.index('Set executable permissions'))
    def test_device_workflow_mapping(self):
        data = json.loads((ROOT / 'worker/catalog.json').read_text())
        workflows = {w['id']: w for w in data['workflows']}
        self.assertGreater(len(data['devices']), 500)
        self.assertEqual(set(workflows), {w for d in data['devices'] for w in d['workflows']})
        for device in data['devices']:
            for identifier in device['workflows']:
                workflow = workflows[identifier]
                self.assertEqual(device['family'], workflow['family'])
                if device['inputName']:
                    field = next(f for f in workflow['inputs'] if f['name'] == device['inputName'])
                    self.assertIn(device['model'], field['options'])
        x86 = next(d for d in data['devices'] if d['family'] == 'x86-64')
        self.assertIsNone(x86['inputName'])
        openwrt_workflows = [w for w in data['workflows'] if w.get('distro') == 'openwrt']
        self.assertEqual(len(openwrt_workflows), 17)
        self.assertEqual({w['version'] for w in openwrt_workflows}, {'24.10', '25.12'})
        self.assertTrue(all(w.get('releaseTag') for w in data['workflows']))
        self.assertEqual(len(data['workflows']), 34)
        for w in data['workflows']:
            wan_field = next(f for f in w['inputs'] if f['name'] == 'allow_wan_access')
            self.assertEqual(wan_field['default'], 'false')
        self.assertNotIn("firewall.@zone[1].input='ACCEPT'", (ROOT / 'files/etc/uci-defaults/99-custom.sh').read_text())
        self.assertNotIn("firewall.@zone[1].input='ACCEPT'", (ROOT / 'glinet/99-custom.sh').read_text())
        for w in openwrt_workflows:
            ver_field = next(f for f in w['inputs'] if f['name'] == 'luci_version')
            if w['version'] == '25.12':
                self.assertEqual(ver_field['default'], '25.12.7')
                self.assertIn('25.12.7', ver_field['options'])
            else:
                self.assertEqual(ver_field['default'], '24.10.8')
                self.assertIn('24.10.8', ver_field['options'])
        ax6000 = next(d for d in data['devices'] if d['model'] == 'xiaomi_ax6000')
        self.assertIn('build-openwrt-wireless-router-25.12.x.yml', ax6000['workflows'])
        self.assertIn('build-wireless-router25.12.yml', ax6000['workflows'])
        self.assertIn('build-openwrt-x86-64-24.10.x.yml', x86['workflows'])
        self.assertIn('build-openwrt-x86-64-25.12.x.yml', x86['workflows'])
        self.assertEqual(
            {w['family'] for w in openwrt_workflows},
            {'x86-64', 'x86-64 ISO', '无线路由器', 'Rockchip', '全志 Sunxi', '树莓派', 'QEMU ARM64', 'N1', '电视盒子 Ophub', '开发板 Flippy'},
        )

    def test_apply_in_isolated_copy(self):
        import shutil
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            shutil.copytree(ROOT / 'scripts', root / 'scripts')
            shutil.copytree(ROOT / 'shell', root / 'shell')
            before = (root / 'shell/custom-packages.sh').read_text()
            command = [sys.executable, str(root / 'scripts/apply-selection.py'), '--version', '24.10']
            subprocess.run(command, env={**os.environ, 'PACKAGE_SELECTION': ''}, check=True, capture_output=True)
            self.assertEqual(before, (root / 'shell/custom-packages.sh').read_text())
            subprocess.run(command, env={**os.environ, 'PACKAGE_SELECTION': '[]'}, check=True, capture_output=True)
            self.assertIn('CUSTOM_PACKAGES=""', (root / 'shell/custom-packages.sh').read_text())
            invalid = subprocess.run(command, env={**os.environ, 'PACKAGE_SELECTION': '["$(touch BAD)"]'}, capture_output=True)
            self.assertNotEqual(invalid.returncode, 0)
            self.assertFalse((root / 'BAD').exists())
