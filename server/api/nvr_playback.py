"""Authenticated access to recordings on a Dahua-compatible NVR."""
from __future__ import annotations

import asyncio
import contextlib
import json
import re
import secrets
import shutil
import time
from datetime import date, timedelta
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

import httpx
import yaml
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from server.api.deps import require_admin

router = APIRouter()


def _source(request: Request, entity_id: int):
    row = request.app.state.db.one(
        """SELECT d.extra FROM entities e JOIN devices d ON d.id=e.device_id
           WHERE e.id=? AND e.entity_type='camera'""", (entity_id,))
    if not row:
        raise HTTPException(404, "Không tìm thấy camera")
    config_path = request.app.state.cfg.get("nvr.go2rtc_config", "")
    try:
        stream = json.loads(row["extra"] or "{}")["go2rtc_stream"]
        config = yaml.safe_load(Path(config_path).expanduser().read_text(encoding="utf-8"))
        source = config["streams"][stream]
        if not isinstance(source, str) or not source.startswith("ffmpeg:rtsp://"):
            raise ValueError("Unsupported stream")
        url = urlsplit(source[len("ffmpeg:"):].split("#", 1)[0])
        channel = int(parse_qs(url.query)["channel"][0])
        if not url.hostname or not url.username or not url.password or not 1 <= channel <= 256:
            raise ValueError("Invalid source")
        return url, channel
    except (OSError, ValueError, TypeError, KeyError, yaml.YAMLError):
        raise HTTPException(503, "Camera chưa được cấu hình xem lại trên đầu thu") from None


def _parse_items(text: str, channel: int):
    items: dict[int, dict[str, str]] = {}
    for line in text.splitlines():
        match = re.fullmatch(r"items\[(\d+)\]\.([A-Za-z]+)=(.*)", line.strip())
        if match:
            items.setdefault(int(match[1]), {})[match[2]] = match[3]
    return [item for item in items.values()
            if item.get("Channel") == str(channel - 1)
            and item.get("Type") == "dav"
            and item.get("FilePath", "").startswith("/mnt/dvr/")
            and item.get("StartTime") and item.get("EndTime")]


@router.get("/entities/{entity_id}/nvr-recordings")
async def list_recordings(request: Request, entity_id: int, day: date,
                          _: None = Depends(require_admin)):
    url, channel = _source(request, entity_id)
    base = f"http://{url.hostname}/cgi-bin/mediaFileFind.cgi"
    auth = httpx.DigestAuth(unquote(url.username), unquote(url.password))
    finder = None
    items = []
    try:
        async with httpx.AsyncClient(auth=auth, timeout=15, trust_env=False) as client:
            async def call(params):
                response = await client.get(base, params=params)
                response.raise_for_status()
                return response.text
            try:
                result = await call({"action": "factory.create"})
                match = re.search(r"result=(\d+)", result)
                if not match:
                    raise ValueError("No finder")
                finder = match[1]
                result = await call({"action": "findFile", "object": finder,
                                     "condition.Channel": channel,
                                     "condition.StartTime": f"{day} 00:00:00",
                                     "condition.EndTime": f"{day + timedelta(days=1)} 00:00:00"})
                if not result.strip().startswith("OK"):
                    raise ValueError("Search rejected")
                for _ in range(30):
                    result = await call({"action": "findNextFile", "object": finder, "count": 100})
                    found = re.search(r"found=(\d+)", result)
                    if not found:
                        raise ValueError("Invalid search result")
                    items.extend(_parse_items(result, channel))
                    if int(found[1]) < 100:
                        break
            finally:
                if finder:
                    for action in ("close", "destroy"):
                        with contextlib.suppress(httpx.HTTPError):
                            await call({"action": action, "object": finder})
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "Không tra cứu được bản ghi từ đầu thu") from None
    cache = getattr(request.app.state, "nvr_recordings", None)
    if cache is None:
        cache = request.app.state.nvr_recordings = {}
    now = time.monotonic()
    for key, item in list(cache.items()):
        if item["expires"] < now:
            cache.pop(key, None)
    result = []
    for item in items:
        key = secrets.token_urlsafe(24)
        cache[key] = {"entity": entity_id, "path": item["FilePath"], "expires": now + 3600}
        result.append({"id": key, "start": item["StartTime"], "end": item["EndTime"]})
    return {"items": result, "truncated": len(items) >= 3000}


@router.get("/entities/{entity_id}/nvr-recordings/{recording_id}/video")
async def play_recording(request: Request, entity_id: int, recording_id: str,
                         _: None = Depends(require_admin)):
    url, _ = _source(request, entity_id)
    record = getattr(request.app.state, "nvr_recordings", {}).get(recording_id)
    if not record or record["entity"] != entity_id or record["expires"] < time.monotonic():
        raise HTTPException(404, "Bản ghi hết hạn, hãy tìm lại")
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(503, "Máy chủ chưa cài ffmpeg")
    rtsp = f"rtsp://{url.netloc}/{record['path']}"
    proc = await asyncio.create_subprocess_exec(
        ffmpeg, "-loglevel", "error", "-rtsp_transport", "tcp", "-re", "-i", rtsp,
        "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "ultrafast",
        "-vf", "scale=-2:720", "-pix_fmt", "yuv420p", "-profile:v", "baseline",
        "-c:a", "aac", "-movflags", "frag_keyframe+empty_moov+default_base_moof",
        "-f", "mp4", "pipe:1", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)

    async def chunks():
        try:
            while data := await proc.stdout.read(65536):
                yield data
        finally:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
            await proc.wait()
    return StreamingResponse(chunks(), media_type="video/mp4", headers={"Cache-Control": "no-store"})
