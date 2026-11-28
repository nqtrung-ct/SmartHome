"""Activate staged NVR integration on the Mac; preserve a rollback copy."""
import shutil
from datetime import datetime
from pathlib import Path

import yaml

project = Path('/Volumes/Data/Projects/SmartHome')
stage = Path('/tmp/smarthome-nvr-stage')
home = Path.home()
backup = home / 'Library/SmartHome' / ('pre-nvr-' + datetime.now().strftime('%Y%m%d-%H%M%S'))
files = {
    'config.py': project / 'server/config.py',
    'admin.py': project / 'server/api/admin.py',
    'scheduler.py': project / 'server/core/scheduler.py',
    'text_command.py': project / 'server/core/text_command.py',
    'app.js': project / 'server/static/admin/app.js',
    'index.html': project / 'server/static/admin/index.html',
}
for name, target in files.items():
    if not (stage / name).is_file() or not target.is_file():
        raise SystemExit('Missing required source or target: ' + name)
backup.mkdir(mode=0o700, parents=True)
for name, target in files.items():
    shutil.copy2(target, backup / name)
shutil.copy2(project / 'config.yaml', backup / 'config.yaml')
for name, target in files.items():
    shutil.copy2(stage / name, target)
for name in ('nvr-go2rtc-launch.sh', 'setup-nvr-go2rtc.py', 'dev.smarthome.nvr-go2rtc.plist'):
    shutil.copy2(stage / name, project / 'deploy/macos' / name)
shutil.copy2(stage / 'nvr-go2rtc-launch.sh', home / 'Library/SmartHome/nvr-go2rtc-launch.sh')
shutil.copy2(stage / 'dev.smarthome.nvr-go2rtc.plist', home / 'Library/LaunchAgents/dev.smarthome.nvr-go2rtc.plist')
config_path = project / 'config.yaml'
config = yaml.safe_load(config_path.read_text(encoding='utf-8')) or {}
config.setdefault('frigate', {})['enabled'] = False
config['frigate']['config_path'] = ''
config.setdefault('mqtt', {})['enabled'] = False
config_path.write_text(yaml.safe_dump(config, allow_unicode=True, sort_keys=False), encoding='utf-8')
print('Staged files and configuration installed; backup at', backup)
