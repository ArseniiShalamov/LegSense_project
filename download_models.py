
from huggingface_hub import snapshot_download
from rembg import new_session

print("Downloading Hunyuan3D multi-view model...")

snapshot_download(
    repo_id="tencent/Hunyuan3D-2mv",
    revision="3a761b539b29fe4ff64714813aa9560fd66f5de0",
    allow_patterns=["hunyuan3d-dit-v2-mv-turbo/*"]
)

print("Downloading Hunyuan3D VAE...")

snapshot_download(
    repo_id="tencent/Hunyuan3D-2",
    revision="9cd649ba6913f7a852e3286bad86bfa9a2d83dcf",
    allow_patterns=["hunyuan3d-vae-v2-0-turbo/*"]
)

print("Downloading U2Net...")

new_session("u2net", providers=["CPUExecutionProvider"])

print("All models are ready.")
