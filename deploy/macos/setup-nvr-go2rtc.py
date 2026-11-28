"""Configure go2rtc with credentials read from stdin; never print them."""
import json
import os
import sys
from pathlib import Path
from urllib.parse import quote

import yaml

credentials = json.load(sys.stdin)
user = quote(credentials['user'], safe='')
password = quote(credentials['password'], safe='')
streams = {}
for name, channel in (('phong_khach', 4), ('nha_bep', 5), ('phong_sinh_hoat', 6)):
    source = f'rtsp://{user}:{password}@192.168.1.39:554/cam/realmonitor?channel={channel}&subtype=0'
    streams[name] = f'ffmpeg:{source}#video=h264#height=720#audio=opus'
config = {
    'streams': streams,
    'webrtc': {'candidates': ['192.168.1.99:8555']},
    'ffmpeg': {'bin': '/usr/lib/ffmpeg/7.0/bin/ffmpeg'},
}
path = Path.home() / 'Library/SmartHome/nvr-go2rtc.yml'
path.parent.mkdir(parents=True, exist_ok=True)
fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
os.fchmod(fd, 0o600)
with os.fdopen(fd, 'w', encoding='utf-8') as output:
    yaml.safe_dump(config, output, allow_unicode=True, sort_keys=False)
print('go2rtc config prepared')
