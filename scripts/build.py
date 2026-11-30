#!/usr/bin/env python3

import argparse
from pathlib import Path
import plistlib
import stat
import zipfile

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED = {'.git', '.DS_Store', '__pycache__', 'prefs.plist'}


def package(workflow, output):
    info = plistlib.loads((workflow / 'info.plist').read_bytes())
    if info['bundleid'] != f'moe.viz.{workflow.name}.alfred' or info['createdby'] != 'vizmoe':
        raise ValueError(f'Unexpected metadata in {workflow / "info.plist"}')
    target = output / f'{workflow.name}.alfredworkflow'
    with zipfile.ZipFile(target, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(workflow.rglob('*')):
            relative = path.relative_to(workflow)
            if any(part in EXCLUDED or part == '.env' or part.startswith('.env.') for part in relative.parts):
                continue
            if path.suffix in {'.pyc', '.log'} or not path.is_file():
                continue
            if path.is_symlink():
                raise ValueError(f'Unexpected symbolic link: {path}')
            entry = zipfile.ZipInfo(relative.as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            mode = 0o755 if path.stat().st_mode & 0o111 else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(entry, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
    print(target.relative_to(ROOT))


def main():
    workflows = {path.parent.name: path.parent for path in (ROOT / 'workflows').glob('*/info.plist')}
    parser = argparse.ArgumentParser(description='Build installable Alfred workflows from source.')
    parser.add_argument('workflows', nargs='*', metavar='WORKFLOW', help='Directory names; omit to build all.')
    args = parser.parse_args()
    unknown = set(args.workflows) - workflows.keys()
    if unknown:
        parser.error('Unknown workflows: ' + ', '.join(sorted(unknown)))
    output = ROOT / 'dist'
    output.mkdir(exist_ok=True)
    for name in sorted(set(args.workflows) or workflows.keys()):
        package(workflows[name], output)


if __name__ == '__main__':
    main()
