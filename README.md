
# LegSense

A research project for 3D reconstruction of the
human lower leg and foot from photographs.

## Current features

- Automatic background removal using U2Net.
- Multi-view 3D reconstruction using Hunyuan3D-2mv.
- Support for three or four input photographs.
- GLB model export.
- Offline inference using locally cached model weights.

## Tested environment

- Windows
- Python 3.10.20
- NVIDIA Quadro P1000 (4 GB VRAM)
- PyTorch 2.5.1
- CUDA 12.4

## External dependency

Hunyuan3D-2:
https://github.com/Tencent-Hunyuan/Hunyuan3D-2

Tested commit:
f8db63096c8282cb27354314d896feba5ba6ff8a

## Input photographs

- front.png
- left.png
- back.png
- right.png

JPEG and JPG formats are also supported.

## Usage

Activate the existing Conda environment.

Run:

    run_generation.bat --input ../legs_processed --output outputs/leg.glb

For automatic background removal, add:

    --remove-background

## Validation status

Three-view reconstruction and offline inference
have been successfully tested.

Four-view reconstruction and fresh environment
installation still require testing.

## Roadmap

- 3D mesh cleaning
- Metric scale calibration
- Volume calculation in cubic centimeters
- FastAPI backend
- Interactive web interface
- Mobile application
- Medical accuracy validation

## Privacy and licensing

Patient photographs, generated models and neural
network weights are excluded from this repository.

Hunyuan3D usage is subject to its upstream license.

This project is a research prototype and is not
a clinically validated medical device.

## Installation on a new computer

Prerequisites:
- Windows
- NVIDIA GPU with a compatible driver
- Git
- Conda
- Internet connection for initial installation

Open Anaconda Prompt in the project directory.

Run:

    setup.bat

After installation, run:

    run_generation.bat --input ../legs_processed --output outputs/leg.glb

## Dependency files

- requirements-full.txt: Full snapshot of the working environment.
- requirements.txt: Main dependencies for a new installation.
- environment.yml: Reference Conda environment.
- setup.bat: Automated installation script.
- download_models.py: Model weights downloader.
- run_generation.bat: Offline generation launcher.

## Installation status

The original environment and offline generation
have been successfully tested.

The automated installer still requires
validation on a clean environment.
