
@echo off
setlocal

set "ROOT=%~dp0.."

set "U2NET_HOME=%ROOT%\model_cache\u2net"
set "HF_HOME=%ROOT%\model_cache\huggingface"
set "HY3DGEN_MODELS=%ROOT%\model_cache\hy3dgen"

set HF_HUB_OFFLINE=1
set TRANSFORMERS_OFFLINE=1

set "PYTHONPATH=%ROOT%\Hunyuan3D-2"

cd /d "%~dp0"

python generation\fast_shape_gen_multiview.py %*

endlocal
