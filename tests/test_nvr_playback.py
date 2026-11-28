import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from fastapi import HTTPException

from server.api.nvr_playback import _parse_items, _source
from server.db import Database


class NvrPlaybackTests(unittest.TestCase):
    def test_parser_keeps_only_matching_channel_recordings(self):
        data = """found=3
items[0].Channel=3
items[0].Type=dav
items[0].FilePath=/mnt/dvr/one.dav
items[0].StartTime=2026-11-27 19:00:00
items[0].EndTime=2026-11-27 19:05:00
items[1].Channel=4
items[1].Type=dav
items[1].FilePath=/mnt/dvr/two.dav
items[1].StartTime=2026-11-27 19:00:00
items[1].EndTime=2026-11-27 19:05:00
items[2].Channel=3
items[2].Type=jpg
items[2].FilePath=/mnt/dvr/three.jpg
items[2].StartTime=2026-11-27 19:00:00
items[2].EndTime=2026-11-27 19:05:00
"""
        self.assertEqual([x["FilePath"] for x in _parse_items(data, 4)], ["/mnt/dvr/one.dav"])

    def test_source_resolves_entity_mapping_not_client_input(self):
        with tempfile.TemporaryDirectory() as tmp:
            db = Database(Path(tmp) / "test.db")
            try:
                db.execute("INSERT INTO devices(id,name,driver,extra,created_at) VALUES (1,'Camera','onvif',?,'')",
                           (json.dumps({"go2rtc_stream": "living"}),))
                db.execute("INSERT INTO entities(id,device_id,name,entity_type) VALUES (1,1,'Camera','camera')")
                path = Path(tmp) / "go2rtc.yml"
                path.write_text("streams:\n  living: 'ffmpeg:rtsp://user:pass@192.0.2.1:554/cam/realmonitor?channel=4&subtype=0#video=h264'\n")
                cfg = SimpleNamespace(get=lambda name, default=None: str(path) if name == "nvr.go2rtc_config" else default)
                request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(db=db, cfg=cfg)))
                url, channel = _source(request, 1)
                self.assertEqual((url.hostname, channel), ("192.0.2.1", 4))
                with self.assertRaises(HTTPException) as error:
                    _source(request, 2)
                self.assertEqual(error.exception.status_code, 404)
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
