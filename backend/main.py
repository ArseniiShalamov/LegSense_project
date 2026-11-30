
import os
import sys
import subprocess
import shutil
from pathlib import Path
from uuid import uuid4
from threading import Lock

from PIL import Image, ImageOps
from fastapi import (
    FastAPI,
    UploadFile,
    File,
    Form,
    BackgroundTasks,
    HTTPException,
)
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from volume.calculate_volume import calculate_volume

ROOT = Path(__file__).resolve().parents[1]
FRONTEND_DIR = ROOT / "frontend"
JOBS_DIR = ROOT / "outputs" / "jobs"

JOBS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="LegSense API", version="1.0.0")

jobs = {}
gpu_lock = Lock()

# Offline model configuration
os.environ["HF_HOME"] = str(
    ROOT.parent / "model_cache" / "huggingface"
)
os.environ["U2NET_HOME"] = str(
    ROOT.parent / "model_cache" / "u2net"
)
os.environ["HY3DGEN_MODELS"] = str(
    ROOT.parent / "model_cache" / "hy3dgen"
)
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["PYTHONPATH"] = str(
    ROOT.parent / "Hunyuan3D-2"
)


@app.get("/api/health")
def health():
    return {"status": "ok"}


def process_job(job_id, height):
    job_dir = JOBS_DIR / job_id
    input_dir = job_dir / "photos"
    model_path = job_dir / "leg.glb"

    with gpu_lock:
        try:
            jobs[job_id]["status"] = "generating"

            command = [
                sys.executable,
                str(ROOT / "generation" /
                    "fast_shape_gen_multiview.py"),
                "--input", str(input_dir),
                "--output", str(model_path),
                "--remove-background",
            ]

            with open(job_dir / "generation.log", "w") as log:
                subprocess.run(
                    command,
                    cwd=ROOT,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    check=True,
                )

            jobs[job_id]["status"] = "calculating"

            result = calculate_volume(
                model_path, height, axis="y"
            )

            jobs[job_id].update({
                "result": result,
                "model_url": f"/api/jobs/{job_id}/model",
                "status": "completed",
            })

        except Exception as exc:
            jobs[job_id].update({
                "error": str(exc),
                "status": "failed",
            })

        finally:
            shutil.rmtree(input_dir, ignore_errors=True)


@app.post("/api/analyze", status_code=202)
def analyze(
    background_tasks: BackgroundTasks,
    height: float = Form(..., ge=10, le=150),
    front: UploadFile = File(...),
    left: UploadFile = File(...),
    right: UploadFile = File(...),
    back: UploadFile = File(...),
):
    job_id = uuid4().hex
    job_dir = JOBS_DIR / job_id
    input_dir = job_dir / "photos"
    input_dir.mkdir(parents=True)

    photos = {
        "front": front,
        "left": left,
        "right": right,
        "back": back,
    }

    try:
        for view, photo in photos.items():
            if photo.size is not None and photo.size > 20 * 1024 * 1024:
                raise ValueError("Photo exceeds 20 MB")

            with Image.open(photo.file) as image:
                if image.format not in {"JPEG", "PNG", "WEBP"}:
                    raise ValueError("Use JPEG, PNG or WebP photos")

                image = ImageOps.exif_transpose(image)
                image.convert("RGBA").save(
                    input_dir / f"{view}.png"
                )

    except Exception:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(
            status_code=400,
            detail="Invalid photo format or size",
        )

    finally:
        for photo in photos.values():
            photo.file.close()

    jobs[job_id] = {
        "job_id": job_id,
        "status": "queued",
        "height_cm": height,
    }

    background_tasks.add_task(
        process_job, job_id, height
    )

    return {
        "job_id": job_id,
        "status": "queued",
    }


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    if job_id not in jobs:
        raise HTTPException(404, "Job not found")

    return jobs[job_id]


@app.get("/api/jobs/{job_id}/model")
def get_model(job_id: str):
    if job_id not in jobs:
        raise HTTPException(404, "Job not found")

    if jobs[job_id]["status"] != "completed":
        raise HTTPException(409, "Model is not ready")

    return FileResponse(
        JOBS_DIR / job_id / "leg.glb",
        media_type="model/gltf-binary",
        filename="leg.glb",
    )


app.mount(
    "/",
    StaticFiles(directory=str(FRONTEND_DIR), html=True),
    name="frontend",
)
