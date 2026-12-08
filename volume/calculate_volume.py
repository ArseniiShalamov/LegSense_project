import argparse
from pathlib import Path

import trimesh


def calculate_volume(
    model_path,
    real_height_cm,
    axis="y",
    cleaned_output=None,
):
    if real_height_cm <= 0:
        raise ValueError("Height must be positive")

    mesh = trimesh.load(str(model_path), force="mesh")

    # Remove disconnected geometry
    components = mesh.split(only_watertight=False)
    mesh = max(components, key=lambda m: len(m.faces))

    # Validate geometry
    if not mesh.is_watertight:
        raise ValueError("Mesh is not watertight")

    mesh.fix_normals()

    if not mesh.is_volume:
        raise ValueError("Mesh does not represent a valid volume")

    # Calculate model height
    axis_index = {"x": 0, "y": 1, "z": 2}[axis]
    model_height = float(mesh.extents[axis_index])

    if model_height <= 0:
        raise ValueError("Invalid model height")

    # Calculate scale and real volume
    model_volume = abs(float(mesh.volume))
    scale = real_height_cm / model_height
    volume_cm3 = model_volume * scale**3
    # Export the validated geometry
    if cleaned_output is not None:
        cleaned_output = Path(cleaned_output)
        cleaned_output.parent.mkdir(parents=True, exist_ok=True)
        mesh.export(str(cleaned_output))

    return {
        "model_height": model_height,
        "model_volume": model_volume,
        "scale": scale,
        "volume_cm3": volume_cm3,
        "volume_liters": volume_cm3 / 1000,
    }


def main():
    parser = argparse.ArgumentParser()

    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--height", type=float, required=True)
    parser.add_argument("--axis", choices=["x", "y", "z"], default="y")

    args = parser.parse_args()

    result = calculate_volume(args.input, args.height, args.axis)

    print("\n--- Volume calculation ---")
    print(f"Real height: {args.height} cm")
    print(f"Model height: {result['model_height']:.6f}")
    print(f"Model volume: {result['model_volume']:.6f}")
    print(f"Scale factor: {result['scale']:.6f}")
    print(f"Real volume: {result['volume_cm3']:.2f} cm3")
    print(f"Real volume: {result['volume_liters']:.3f} L")


if __name__ == "__main__":
    main()
