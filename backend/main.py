import os
import re
import sys
import subprocess
import shutil
from pathlib import Path
from uuid import uuid4
from threading import Lock, Event
from time import monotonic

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
jobs_lock = Lock()

job_processes = {}
job_cancel_events = {}
job_heartbeats = {}

HEARTBEAT_TIMEOUT = 30

# Offline model configuration
os.environ["HF_HOME"] = str(ROOT.parent / "model_cache" / "huggingface")
os.environ["U2NET_HOME"] = str(ROOT.parent / "model_cache" / "u2net")
os.environ["HY3DGEN_MODELS"] = str(ROOT.parent / "model_cache" / "hy3dgen")
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
os.environ["PYTHONPATH"] = str(ROOT.parent / "Hunyuan3D-2")


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/jobs/{job_id}/cancel")
def cancel_job(job_id: str):
    with jobs_lock:
        if job_id not in jobs:
            raise HTTPException(404, "Job not found")

        if jobs[job_id]["status"] in {"completed", "failed", "cancelled"}:
            return {
                "job_id": job_id,
                "status": jobs[job_id]["status"],
            }

        job_cancel_events[job_id].set()
        jobs[job_id]["status"] = "cancelling"

        return {
            "job_id": job_id,
            "status": "cancelling",
        }


def calculate_progress(stage, diffusion):
    stage_progress = {
        "upload": 0,
        "queued": 2,
        "background": 3,
        "loading": 8,
        "generating": 15,
        "meshing": 90,
        "calculating": 97,
        "preparing": 99,
        "completed": 100,
    }

    progress = stage_progress.get(stage, 0)

    if stage == "generating" and diffusion:
        progress = 15 + 75 * (diffusion["percent"] / 100)

    return round(progress)


def read_diffusion_progress(log_path):
    if not log_path.exists():
        return None

    progress = None

    with open(log_path, "r", encoding="utf-8", errors="replace") as log:
        for line in log:
            match = re.search(r"LEG_PROGRESS:(\d+)/(\d+)", line)

            if match:
                current_step = int(match.group(1))
                total_steps = int(match.group(2))

                if total_steps > 0:
                    progress = {
                        "percent": round(current_step / total_steps * 100),
                        "current_step": current_step,
                        "total_steps": total_steps,
                    }

    return progress


def read_generation_stage(log_path):
    stage = None

    if not log_path.exists():
        return stage

    with open(
        log_path,
        "r",
        encoding="utf-8",
        errors="replace",
    ) as log:
        for line in log:
            if "LEG_STAGE:background" in line:
                stage = "background"
            elif "LEG_STAGE:loading" in line:
                stage = "loading"
            elif "LEG_STAGE:generating" in line:
                stage = "generating"
            elif "LEG_STAGE:meshing" in line:
                stage = "meshing"
            elif "FlashVDMVolumeDecoding" in line:
                stage = "meshing"
            elif "LEG_STAGE:exporting" in line:
                stage = "meshing"

    return stage


def process_job(job_id, height):
    job_dir = JOBS_DIR / job_id
    input_dir = job_dir / "photos"
    model_path = job_dir / "leg.glb"
    cleaned_model_path = job_dir / "leg_clean.glb"
    log_path = job_dir / "generation.log"

    cancel_event = job_cancel_events[job_id]
    process = None
    gpu_acquired = False

    def check_cancel():
        with jobs_lock:
            if monotonic() - job_heartbeats[job_id] > HEARTBEAT_TIMEOUT:
                cancel_event.set()

            if cancel_event.is_set():
                jobs[job_id]["status"] = "cancelling"
                return True

        return False

    try:
        # Wait for GPU without ignoring cancellation
        while not gpu_acquired:
            if check_cancel():
                return

            gpu_acquired = gpu_lock.acquire(timeout=1)

        if check_cancel():
            return

        with jobs_lock:
            if cancel_event.is_set():
                return

            jobs[job_id]["status"] = "generating"
            jobs[job_id]["stage"] = "background"

        command = [
            sys.executable,
            "-u",
            str(ROOT / "generation" / "fast_shape_gen_multiview.py"),
            "--input",
            str(input_dir),
            "--output",
            str(model_path),
            "--remove-background",
        ]

        with open(log_path, "w") as log:
            process = subprocess.Popen(
                command,
                cwd=ROOT,
                stdout=log,
                stderr=subprocess.STDOUT,
            )

            with jobs_lock:
                job_processes[job_id] = process

            while True:
                if check_cancel():
                    return

                stage = read_generation_stage(log_path)
                diffusion = read_diffusion_progress(log_path)

                with jobs_lock:
                    if stage is not None:
                        if stage == "generating":
                            jobs[job_id].setdefault("diffusion_started_at", monotonic())

                        jobs[job_id]["stage"] = stage

                    if diffusion is not None:
                        if jobs[job_id].get("diffusion") != diffusion:
                            jobs[job_id]["diffusion_updated_at"] = monotonic()

                        jobs[job_id]["diffusion"] = diffusion

                try:
                    return_code = process.wait(timeout=1)
                    break
                except subprocess.TimeoutExpired:
                    continue

            if return_code != 0:
                raise RuntimeError(f"Generation failed with exit code {return_code}")

        if check_cancel():
            return

        with jobs_lock:
            if cancel_event.is_set():
                return

            jobs[job_id]["status"] = "calculating"
            jobs[job_id]["stage"] = "calculating"

        result = calculate_volume(
            model_path,
            height,
            axis="y",
            cleaned_output=cleaned_model_path,
        )

        if check_cancel():
            return

        with jobs_lock:
            if cancel_event.is_set():
                return

            jobs[job_id].update(
                {
                    "result": result,
                    "model_url": f"/api/jobs/{job_id}/model",
                    "status": "completed",
                    "stage": "completed",
                }
            )

    except Exception as exc:
        with jobs_lock:
            if not cancel_event.is_set():
                jobs[job_id].update(
                    {
                        "error": str(exc),
                        "status": "failed",
                    }
                )

    finally:
        # Stop the generation process before releasing GPU
        if process is not None and process.poll() is None:
            process.terminate()

            try:
                process.wait(timeout=5)

            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()

        shutil.rmtree(input_dir, ignore_errors=True)

        with jobs_lock:
            if cancel_event.is_set():
                shutil.rmtree(job_dir, ignore_errors=True)
                jobs[job_id]["status"] = "cancelled"

            jobs[job_id]["finished_at"] = monotonic()
            job_processes.pop(job_id, None)
            job_cancel_events.pop(job_id, None)
            job_heartbeats.pop(job_id, None)

        if gpu_acquired:
            gpu_lock.release()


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
                image.convert("RGBA").save(input_dir / f"{view}.png")

    except Exception:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(
            status_code=400,
            detail="Invalid photo format or size",
        )

    finally:
        for photo in photos.values():
            photo.file.close()

    with jobs_lock:
        jobs[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "stage": "queued",
            "height_cm": height,
            "started_at": monotonic(),
            "diffusion": None,
        }

        job_cancel_events[job_id] = Event()
        job_heartbeats[job_id] = monotonic()

    background_tasks.add_task(process_job, job_id, height)

    return {
        "job_id": job_id,
        "status": "queued",
    }


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str):
    with jobs_lock:
        if job_id not in jobs:
            raise HTTPException(404, "Job not found")

        if job_id in job_heartbeats:
            job_heartbeats[job_id] = monotonic()

        data = jobs[job_id].copy()

        started_at = data.pop("started_at")
        finished_at = data.pop("finished_at", None)

        elapsed = round((finished_at or monotonic()) - started_at)

        progress = calculate_progress(
            data["stage"],
            data.get("diffusion"),
        )

        diffusion_started_at = data.pop("diffusion_started_at", None)
        diffusion_updated_at = data.pop("diffusion_updated_at", None)
        diffusion = data.get("diffusion")

        remaining = None

        if data["status"] == "completed":
            remaining = 0

        elif (
            data["status"] == "generating"
            and data["stage"] == "generating"
            and diffusion
            and diffusion_started_at is not None
            and diffusion_updated_at is not None
        ):
            completed_steps = diffusion["current_step"]
            total_steps = diffusion["total_steps"]

            if completed_steps > 0:
                diffusion_elapsed = diffusion_updated_at - diffusion_started_at
                average_step_time = diffusion_elapsed / completed_steps
                remaining_steps = max(0, total_steps - completed_steps)

                time_since_update = monotonic() - diffusion_updated_at

                remaining = max(
                    0,
                    round(average_step_time * remaining_steps - time_since_update),
                )

        data["elapsed_seconds"] = elapsed
        data["progress_percent"] = progress
        data["remaining_seconds"] = remaining

        return data


@app.get("/api/jobs/{job_id}/model")
def get_model(job_id: str):
    if job_id not in jobs:
        raise HTTPException(404, "Job not found")

    if jobs[job_id]["status"] != "completed":
        raise HTTPException(409, "Model is not ready")

    return FileResponse(
        JOBS_DIR / job_id / "leg_clean.glb",
        media_type="model/gltf-binary",
        filename="leg_clean.glb",
    )


app.mount(
    "/",
    StaticFiles(directory=str(FRONTEND_DIR), html=True),
    name="frontend",
)
