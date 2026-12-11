import json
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
for path in sorted((ROOT / '.github/workflows').glob('build*.yml')):
    text = path.read_text()
    if '/shell:' not in text:
        continue
    doc = yaml.safe_load(text)
    dispatch = doc.get('on', doc.get(True))['workflow_dispatch']
    inputs = dispatch['inputs']
    version = '25.12' if '25.12' in path.name else '24.10'
    family = next((name for needle, name in [('wireless', '无线路由器'), ('x86', 'x86-64'), ('iso', 'x86-64 ISO'), ('rockchip', 'Rockchip'), ('sunxi', '全志 Sunxi'), ('Rasp', '树莓派'), ('QEMU', 'QEMU ARM64'), ('N1', 'N1'), ('ophub', '电视盒子 Ophub'), ('flippy', '开发板 Flippy')] if needle in path.name), path.stem)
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
    workflows.append({'id': path.name, 'name': str(doc['name']), 'family': family, 'version': version, 'inputs': fields})
data = {'workflows': workflows, 'packages': {v: packages(v) for v in ['24.10', '25.12']}, 'fallbackModels': FALLBACK_MODELS}
(out / 'catalog.json').write_text(json.dumps(data, ensure_ascii=False))
(ROOT / 'functions/catalog.json').write_text(json.dumps(data, ensure_ascii=False))
print(f'Generated {len(workflows)} workflows')
