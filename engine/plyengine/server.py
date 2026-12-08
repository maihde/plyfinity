# SPDX-License-Identifier: GPL-3.0-or-later
import asyncio
import json
import logging
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response

from .contract import JobError, MAX_BODY
from .fabricate import BOXES_REVISION, ENGINE_REVISION, export

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
slot = asyncio.Semaphore(1)


@app.get("/v1/health")
def health():
    return {"status": "ready", "revision": ENGINE_REVISION, "boxesRevision": BOXES_REVISION}


def timed_export(body, output_format):
    timings = {}
    started = time.monotonic()
    result = "failed"
    try:
        archive = export(body, output_format, timings=timings)
        result = "ok"
        return archive
    except JobError as error:
        result = error.code
        raise
    finally:
        print(json.dumps({"event": "fabrication_export", "result": result, "format": output_format,
                          "totalMs": round((time.monotonic() - started) * 1000), **timings}), flush=True)


@app.post("/v1/cut-jobs")
async def cut_job(request: Request, format: str = "svg"):
    try:
        if format not in ("svg", "dxf"):
            raise JobError("invalid_format", "Choose SVG or DXF.")
        if request.headers.get("content-type", "").split(";")[0] != "application/yaml":
            raise JobError("invalid_content_type", "Send an application/yaml job.", 415)
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_BODY:
                raise JobError("job_too_large", "A YAML job may use at most 64 KiB.", 413)
            body.extend(chunk)
        if slot.locked():
            raise JobError("engine_busy", "The cut engine is busy. Try again in a moment.", 503)
        async with slot:
            result = await asyncio.to_thread(timed_export, bytes(body), format)
        return Response(result, media_type="application/zip", headers={"Cache-Control": "no-store"})
    except JobError as exc:
        return JSONResponse(exc.payload(), status_code=exc.status)
    except Exception:
        logging.exception("Fabrication failed")
        return JSONResponse({"error": {"code": "generation_failed", "message": "Fabrication failed. Try a smaller job."}}, 502)
