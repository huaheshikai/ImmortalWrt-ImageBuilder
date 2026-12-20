import json
import re
import shutil
import yaml
from catalog import ROOT, packages, FALLBACK_MODELS

out = ROOT / 'dist'
if out.exists():
    shutil.rmtree(out)
out.mkdir()
for p in (ROOT / 'web').iterdir():
    if p.is_file():
        shutil.copy(p, out / p.name)
workflows = []
for path in sorted((ROOT / '.github/workflows').glob('build*.yml'), key=lambda p: (1 if 'openwrt' in p.name.lower() else 0, p.name)):
    text = path.read_text()
    if '/shell:' not in text:
        continue
    doc = yaml.safe_load(text)
    dispatch = doc.get('on', doc.get(True))['workflow_dispatch']
    inputs = dispatch['inputs']
    distro = 'openwrt' if 'openwrt' in path.name.lower() else 'immortalwrt'
    version = '25.12' if '25.12' in path.name else '24.10'
    family = next((name for needle, name in [('wireless', '无线路由器'), ('iso', 'x86-64 ISO'), ('x86', 'x86-64'), ('rockchip', 'Rockchip'), ('sunxi', '全志 Sunxi'), ('Rasp', '树莓派'), ('QEMU', 'QEMU ARM64'), ('N1', 'N1'), ('ophub', '电视盒子 Ophub'), ('flippy', '开发板 Flippy')] if needle in path.name), path.stem)
    tag_match = re.search(r'^\s*tag_name:\s*"?([^"\n]+)"?\s*$', text, re.M)
    release_tag = re.sub(r'\$\{\{\s*(?:github\.event\.)?inputs\.([a-zA-Z0-9_]+)\s*\}\}', r'{\1}', tag_match[1].strip()) if tag_match else ''
    fields = []
    for key, value in inputs.items():
        if key == 'package_selection':
            continue
        value = dict(value)
        value['name'] = key
        value['type'] = value.get('type', 'string')
        value['options'] = [str(x) for x in value.get('options', [])]
        value['default'] = str(value.get('default', value['options'][0] if value['options'] else '')).lower() if value['type'] == 'boolean' else str(value.get('default', value['options'][0] if value['options'] else ''))
        fields.append(value)
    workflows.append({'id': path.name, 'name': str(doc['name']), 'distro': distro, 'family': family, 'version': version, 'releaseTag': release_tag, 'inputs': fields})
devices = {}
for workflow in workflows:
    field = next((f for f in workflow['inputs'] if f['name'] in ('openwrt_board', 'openwrt_soc')), None)
    if field is None and workflow['family'] not in ('x86-64', 'x86-64 ISO', 'QEMU ARM64', 'N1'):
        field = next((f for f in workflow['inputs'] if f['name'] == 'profile'), None)
    models = field['options'] if field else [workflow['family']]
    for model in models:
        key = workflow['family'] + ':' + model
        if key not in devices:
            vendor = next((name for prefix, name in [('friendlyarm_', '友善 FriendlyARM '), ('glinet_', 'GL.iNet '), ('xiaomi_', '小米 '), ('rpi-', '树莓派 '), ('phicomm_', '斐讯 '), ('radxa_', '瑞莎 Radxa ')] if model.startswith(prefix)), '')
            devices[key] = {'id': key, 'model': model, 'name': vendor + (model.split('_', 1)[1] if vendor and '_' in model else model).replace('_', ' ').replace('nanopi-', 'NanoPi '), 'family': workflow['family'], 'inputName': field['name'] if field else None, 'workflows': []}
        devices[key]['workflows'].append(workflow['id'])
data = {'devices': list(devices.values()), 'workflows': workflows, 'packages': {v: packages(v) for v in ['24.10', '25.12']}, 'fallbackModels': FALLBACK_MODELS}
(out / 'catalog.json').write_text(json.dumps(data, ensure_ascii=False))
(ROOT / 'worker/catalog.json').write_text(json.dumps(data, ensure_ascii=False))
print(f'Generated {len(workflows)} workflows')
