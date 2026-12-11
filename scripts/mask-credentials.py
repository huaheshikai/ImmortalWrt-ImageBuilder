"""Mask dispatch credentials before subsequent workflow steps print inputs."""
import json
import os
from pathlib import Path

inputs = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text()).get('inputs', {})
for key in ('pppoe_account', 'pppoe_password'):
    value = inputs.get(key, '')
    if value:
        value = value.replace('%', '%25').replace('\r', '%0D').replace('\n', '%0A')
        print('::add-mask::' + value)
