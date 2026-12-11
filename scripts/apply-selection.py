import argparse
import json
import os
from catalog import ROOT, SOURCES, packages, validate_selection

parser = argparse.ArgumentParser()
parser.add_argument('--version', choices=SOURCES, required=True)
args = parser.parse_args()
raw = os.environ.get('PACKAGE_SELECTION', '')
if raw:
    try:
        tokens = validate_selection(packages(args.version), json.loads(raw))
    except (ValueError, TypeError) as exc:
        parser.error(str(exc))
    # Both scripts must agree when wireless workflows fall back to build23.sh.
    content = '#!/bin/bash\n# Generated from validated package selections.\nCUSTOM_PACKAGES="' + ' '.join(tokens) + '"\n'
    for source in SOURCES.values():
        (ROOT / source).write_text(content)
    print(f'Applied selection: {len(tokens)} package tokens')
else:
    print('Using repository default packages')
