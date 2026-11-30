
@echo off
setlocal

set "ROOT=%~dp0.."
set "ENV_DIR=%ROOT%\legsense_install_env"
set "PIP_CACHE_DIR=%ROOT%\pip_cache"
set "HF_HOME=%ROOT%\model_cache\huggingface"
set "U2NET_HOME=%ROOT%\model_cache\u2net"
set "HY3DGEN_MODELS=%ROOT%\model_cache\hy3dgen"

set HF_HUB_OFFLINE=0
set TRANSFORMERS_OFFLINE=0

echo [1/7] Downloading Hunyuan3D-2...

if not exist "%ROOT%\Hunyuan3D-2" (
    git clone https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git "%ROOT%\Hunyuan3D-2"
    if errorlevel 1 goto error

    git -C "%ROOT%\Hunyuan3D-2" checkout f8db63096c8282cb27354314d896feba5ba6ff8a
    if errorlevel 1 goto error
)

git -C "%ROOT%\Hunyuan3D-2" rev-parse HEAD
if errorlevel 1 goto error

git -C "%ROOT%\Hunyuan3D-2" rev-parse HEAD | findstr /x "f8db63096c8282cb27354314d896feba5ba6ff8a" >nul

if errorlevel 1 (
    echo Unexpected Hunyuan3D version.
    echo Please verify the repository before continuing.
    goto error
)

echo [2/7] Creating Conda environment...

if not exist "%ENV_DIR%\python.exe" (
    call conda create --prefix "%ENV_DIR%" python=3.10.20 -y
    if errorlevel 1 goto error
)

call conda activate "%ENV_DIR%"
if errorlevel 1 goto error

echo [3/7] Installing PyTorch...

python -m pip install torch==2.5.1 torchvision==0.20.1 --index-url https://download.pytorch.org/whl/cu124
if errorlevel 1 goto error

echo [4/7] Installing dependencies...

python -m pip install -r "%~dp0requirements.txt"
if errorlevel 1 goto error

echo [5/7] Installing Hunyuan3D...

python -m pip install --no-deps -e "%ROOT%\Hunyuan3D-2"
if errorlevel 1 goto error

echo [6/7] Downloading model weights...

python "%~dp0download_models.py"
if errorlevel 1 goto error

echo [7/7] Checking installation...

python -m pip check
if errorlevel 1 goto error

python -c "import torch; import rembg; from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline; assert torch.cuda.is_available(), 'CUDA unavailable'; print('CUDA available:', torch.cuda.is_available())"
if errorlevel 1 goto error

echo Installation completed successfully.
exit /b 0

:error
echo Installation failed.
exit /b 1
