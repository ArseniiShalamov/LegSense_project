
@echo off
setlocal

set "ROOT=%~dp0.."

set "U2NET_HOME=%ROOT%\model_cache\u2net"
set "HF_HOME=%ROOT%\model_cache\huggingface"
set "HY3DGEN_MODELS=%ROOT%\model_cache\hy3dgen"

set HF_HUB_OFFLINE=1
set TRANSFORMERS_OFFLINE=1

set "PYTHONPATH=%ROOT%\Hunyuan3D-2"

if exist "%ROOT%\legsense_install_env\python.exe" (
    set "ENV_DIR=%ROOT%\legsense_install_env"
) else (
    set "ENV_DIR=%ROOT%\hunyuan3d_env"
)

if not exist "%ENV_DIR%\python.exe" (
    echo Python environment not found.
    exit /b 1
)

set "PATH=%ENV_DIR%;%ENV_DIR%\Library\bin;%ENV_DIR%\Scripts;%PATH%"

cd /d "%~dp0"

"%ENV_DIR%\python.exe" generation\fast_shape_gen_multiview.py %*

exit /b %ERRORLEVEL%
