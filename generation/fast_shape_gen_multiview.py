import os
import time
import argparse
from pathlib import Path

import torch
from PIL import Image
from rembg import remove, new_session

from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline

NUM_INFERENCE_STEPS = 5


def report_stage(stage):
    print(f"LEG_STAGE:{stage}", flush=True)


def report_progress(step_idx, timestep, outputs):
    torch.cuda.synchronize()

    completed_steps = step_idx + 1

    print(
        f"LEG_PROGRESS:{completed_steps}/{NUM_INFERENCE_STEPS}",
        flush=True,
    )

    if completed_steps == NUM_INFERENCE_STEPS:
        report_stage("meshing")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--remove-background", action="store_true")
    args = parser.parse_args()

    report_stage("background")
    images = {}
    views = ["front", "left", "back", "right"]

    session = None
    if args.remove_background:
        session = new_session("u2net", providers=["CPUExecutionProvider"])

    for view in views:
        for ext in [".png", ".jpeg", ".jpg"]:
            path = args.input / f"{view}{ext}"

            if path.is_file():
                image = Image.open(path).convert("RGBA")

                if session is not None:
                    image = remove(image, session=session)

                images[view] = image
                print(f"Loaded: {path.name}")
                break

    if len(images) < 3:
        raise ValueError("At least 3 photos are required")

    print(f"Views: {list(images.keys())}")
    report_stage("loading")
    print("Loading Hunyuan3D...")

    pipeline = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained(
        "tencent/Hunyuan3D-2mv", subfolder="hunyuan3d-dit-v2-mv-turbo", variant="fp16"
    )

    pipeline.enable_flashvdm()

    report_stage("generating")
    start_time = time.time()

    mesh = pipeline(
        image=images,
        num_inference_steps=NUM_INFERENCE_STEPS,
        octree_resolution=380,
        num_chunks=20000,
        generator=torch.manual_seed(12345),
        output_type="trimesh",
        callback=report_progress,
        callback_steps=1,
        enable_pbar=False,
    )[0]

    args.output.parent.mkdir(parents=True, exist_ok=True)
    report_stage("exporting")
    mesh.export(str(args.output))

    print(f"Generation time: {time.time() - start_time:.2f} seconds")
    print(f"Saved: {args.output}")


if __name__ == "__main__":
    main()
