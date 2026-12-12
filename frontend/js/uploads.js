
/** Photo selection, validation and local previews.
 * selectedPhotos stores a File and temporary object URL for each view.
 * analysis.js uses selectedPhotos, slots, lengthInput and setPhoto().
 */

const selectedPhotos = new Map(),
  slots = [...document.querySelectorAll(".photo-slot")],
  lengthInput = document.querySelector("#leg-length"),
  scanAction = document.querySelector("#scan-action"),
  scanStatus = document.querySelector("#scan-status");

const pendingPhotoLoads = new Map();

const PHOTO_LOAD_TIMEOUT_MS = 30000;

// Basic form readiness.
function updateScan() {
  document.dispatchEvent(new Event("photos-updated"));
}

// Cancel an unfinished photo preview.
function cancelPhotoLoad(slot) {
  const key = slot.dataset.view;
  const pending = pendingPhotoLoads.get(key);

  if (!pending) return;

  pendingPhotoLoads.delete(key);

  clearTimeout(pending.timeoutId);

  pending.probe.onload = null;
  pending.probe.onerror = null;
  pending.probe.removeAttribute("src");

  URL.revokeObjectURL(pending.url);
}

// Remove one photo and release its temporary URL.
function clearPhoto(slot) {
  const key = slot.dataset.view;

  cancelPhotoLoad(slot);

  const old = selectedPhotos.get(key);

  selectedPhotos.delete(key);

  const img = slot.querySelector("img");

  img.hidden = true;
  img.removeAttribute("src");

  if (old) {
    URL.revokeObjectURL(old.url);
  }

  slot.querySelector(".photo-empty").hidden = false;
  slot.querySelector(".photo-caption").hidden = true;
  slot.querySelector(".remove-photo").hidden = true;
  slot.querySelector("input").value = "";

  updateScan();
}

// Validate a file and open its local preview.
function setPhoto(slot, file) {
  const input = slot.querySelector("input");
  const error = slot.querySelector(".photo-error");
  const key = slot.dataset.view;

  if (input.disabled || !file) return;

  cancelPhotoLoad(slot);

  error.textContent = "";

  if (!file.type.startsWith("image/")) {
    error.textContent = "Please choose an image file.";
    input.value = "";
    updateScan();
    return;
  }

  if (file.size === 0) {
    error.textContent = "The selected image is empty.";
    input.value = "";
    updateScan();
    return;
  }

  if (
    file.size >
    LEG_CONFIG.upload.maxFileSizeMB * 1024 * 1024
  ) {
    error.textContent =
      `Please choose an image smaller than ${LEG_CONFIG.upload.maxFileSizeMB} MB.`;

    input.value = "";
    updateScan();
    return;
  }

  const url = URL.createObjectURL(file);
  const probe = new Image();

  const pending = {
    url,
    probe,
    timeoutId: null,
  };

  pendingPhotoLoads.set(key, pending);

  function failPhoto(message) {
    if (pendingPhotoLoads.get(key) !== pending) return;

    cancelPhotoLoad(slot);

    error.textContent = message;
    input.value = "";

    updateScan();
  }

  probe.onload = () => {
    if (pendingPhotoLoads.get(key) !== pending) return;

    if (input.disabled) {
      cancelPhotoLoad(slot);
      return;
    }

    const width = probe.naturalWidth;
    const height = probe.naturalHeight;

    if (!width || !height) {
      failPhoto("The image has invalid dimensions.");
      return;
    }

    clearTimeout(pending.timeoutId);

    pendingPhotoLoads.delete(key);

    probe.onload = null;
    probe.onerror = null;

    clearPhoto(slot);

    selectedPhotos.set(key, {
      file,
      url,
      width,
      height,
    });

    const img = slot.querySelector("img");

    img.src = url;
    img.hidden = false;

    slot.querySelector(".photo-empty").hidden = true;
    slot.querySelector(".photo-caption").hidden = false;
    slot.querySelector(".remove-photo").hidden = false;

    probe.removeAttribute("src");

    updateScan();
  };

  probe.onerror = () => {
    failPhoto(
      "This image could not be opened. Try a JPG, PNG or WebP image."
    );
  };

  pending.timeoutId = setTimeout(() => {
    failPhoto("Opening the image took too long. Please try again.");
  }, PHOTO_LOAD_TIMEOUT_MS);

  updateScan();

  probe.src = url;
}

// File selection, removal and drag-and-drop.
slots.forEach((slot) => {
  const input = slot.querySelector("input");
  const removeButton = slot.querySelector(".remove-photo");

  input.addEventListener("change", (e) => {
    setPhoto(slot, e.target.files[0]);
  });

  removeButton.onclick = () => {
    if (input.disabled || removeButton.disabled) return;

    clearPhoto(slot);

    slot.querySelector(".photo-error").textContent = "";
  };

  slot.addEventListener("dragover", (e) => {
    e.preventDefault();

    if (input.disabled) {
      e.dataTransfer.dropEffect = "none";
      return;
    }

    slot.classList.add("dragover");
  });

  slot.addEventListener("dragleave", () => {
    slot.classList.remove("dragover");
  });

  slot.addEventListener("drop", (e) => {
    e.preventDefault();

    slot.classList.remove("dragover");

    if (input.disabled) return;

    if (e.dataTransfer.files.length !== 1) {
      slot.querySelector(".photo-error").textContent =
        "Drop one photo in each field.";

      return;
    }

    setPhoto(slot, e.dataTransfer.files[0]);
  });
});

lengthInput.addEventListener("input", updateScan);

// Navigate to the scan section.
document.querySelectorAll(".analyze").forEach((button) => {
  button.onclick = () => {
    const disableMotion =
      document.body.classList.contains("light-mode") ||
      matchMedia("(prefers-reduced-motion: reduce)").matches;

    document.querySelector("#scan").scrollIntoView({
      behavior: disableMotion ? "instant" : "smooth",
      block: "start",
    });
  };
});

// Toggle history visibility.
const historyButton = document.querySelector("#view-history");

historyButton.onclick = () => {
  const detail = document.querySelector("#history-detail");

  detail.hidden = !detail.hidden;

  historyButton.setAttribute(
    "aria-expanded",
    String(!detail.hidden)
  );

  historyButton.textContent = detail.hidden
    ? "View all history →"
    : "Hide history ↑";
};
