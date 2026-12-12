/** DEMO analysis; no AI model or API is connected yet.
 * 1. Checks image resolution and exposure on the device.
 * 2. Animates a preset mesh through several processing stages.
 * 3. Displays a SAMPLE volume and saves metadata in localStorage.
 * 4. Exports an HTML report and sample OBJ mesh.
 * Photos are not saved in history or sent to a server.
 * Future pipeline integration points are described in docs/INTEGRATION.md.
 */
(() => {
  const $ = (s) => document.querySelector(s),
    flow = $("#analysis-flow"),
    result = $("#scan-result"),
    errorBox = $("#analysis-error"),
    progress = $("#analysis-progress"),
    stageRows = [...document.querySelectorAll("#analysis-stages li")],
    pose = $("#pose-check");
  let busy = false,
    startAt = 0,
    currentStage = 0,
    modelAngle = 0.8,
    modelPaused = matchMedia("(prefers-reduced-motion: reduce)").matches,
    dragging = false,
    previousX = 0,
    activeRecord = null,
    history = [],
    pending = new Set();
  const storageKey = "legsense-demo-history-v1";
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "[]");
    if (Array.isArray(data))
      history = data
        .filter(
          (v) =>
            v && Number.isFinite(v.volume) && Number.isFinite(v.length) && Number.isFinite(v.time),
        )
        .slice(0, 30);
  } catch { }
  const scanBtn = $("#scan-action");
  const cancelBtn = $("#cancel-analysis");
  const animationToggle = $("#animation-toggle");
  const lightModePreview = $("#light-mode-preview");
  const modeDescription = $("#performance-mode-description");

  let animationEnabled = false;

  const generationStages = [
    "upload",
    "queued",
    "background",
    "loading",
    "generating",
    "meshing",
    "calculating",
    "preparing",
  ];

  let activeGenerationStage = null;
  let diffusionPercent = 0;

  let activeJobId = null;
  let cancellationRequested = false;

  // Form readiness: four photos, leg length and confirmed pose.
  function refresh() {
    scanBtn.disabled =
      busy ||
      pending.size > 0 ||
      pendingPhotoLoads.size > 0 ||
      selectedPhotos.size !== 4 ||
      !pose.checked ||
      !lengthInput.value ||
      !lengthInput.validity.valid;

    if (busy) return;

    if (pendingPhotoLoads.size > 0 || pending.size > 0) {
      scanStatus.textContent = "Opening photos...";
      return;
    }

    if (selectedPhotos.size !== 4) {
      scanStatus.textContent = "";
      return;
    }

    scanStatus.textContent = !pose.checked
      ? "Confirm the pose and framing checklist to continue."
      : scanBtn.disabled
        ? "Enter a length between 10 and 150 cm."
        : "Ready to generate your 3D model.";
  }
  pose.addEventListener("change", refresh);
  lengthInput.addEventListener("input", refresh);
  document.addEventListener("photos-updated", refresh);
  const slotObserver = new MutationObserver(refresh);
  slots.forEach((slot) =>
    slotObserver.observe(slot, { subtree: true, attributes: true, attributeFilter: ["hidden"] }),
  );

  // Local technical checks; not a medical assessment.
  async function checkImage(slot, droppedFile) {
    const input = slot.querySelector("input"),
      file = droppedFile || input.files[0];
    if (!file) return;
    const key = slot.dataset.view;
    pending.add(key);
    refresh();
    try {
      const bitmap = await createImageBitmap(file);
      const notes = [];
      if (Math.min(bitmap.width, bitmap.height) < 600)
        notes.push("Low resolution: use at least 600 pixels on the shorter side.");
      const c = document.createElement("canvas");
      c.width = c.height = 48;
      const context = c.getContext("2d", { willReadFrequently: true });
      context.drawImage(bitmap, 0, 0, 48, 48);
      const pixels = context.getImageData(0, 0, 48, 48).data;
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4)
        sum += pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722;
      const light = sum / (pixels.length / 4);
      if (light < 40) notes.push("Very dark image: try brighter, even lighting.");
      if (light > 240) notes.push("Very bright image: check for lost detail.");
      bitmap.close();
      slot.querySelector(".photo-error").textContent = notes.length
        ? notes.join(" ")
        : "Resolution and exposure checked. Please confirm framing yourself.";
    } catch {
      slot.querySelector(".photo-error").textContent =
        "Automatic quality check unavailable for this format. Review the image yourself.";
    } finally {
      pending.delete(key);
      refresh();
    }
  }
  slots.forEach((slot) =>
    slot.querySelector("input").addEventListener("change", () => checkImage(slot)),
  );
  // Apply the same checks to dropped images; freeze inputs during a run.
  slots.forEach((slot) =>
    slot.addEventListener("drop", (e) => {
      if (e.dataTransfer.files.length === 1) checkImage(slot, e.dataTransfer.files[0]);
    }),
  );
  slots.forEach((slot) =>
    slot.addEventListener(
      "drop",
      (e) => {
        if (busy) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    ),
  );
  const originalChart = $(".history-chart").innerHTML;

  // Chart of saved demo sessions.
  function updateHistoryChart() {
    const chart = $(".history-chart");
    if (!history.length) {
      chart.innerHTML = originalChart;
      $(".history-summary>p").innerHTML = "<strong>3,142</strong> <b>cm³</b>";
      $(".history-summary small").textContent = "−1.8% since first scan";
      $(".demo-label").textContent = "ILLUSTRATIVE DATA";
      return;
    }
    const records = history.slice(0, 8).reverse(),
      points = records.map((r, i) => ({
        x: 62 + (records.length === 1 ? 0 : (i / (records.length - 1)) * 754),
        y: 250 - ((r.volume - 3000) / 300) * 224,
      }));
    const line = points.map((p, i) => (i ? "L" : "M") + p.x + " " + p.y).join(" "),
      last = points[points.length - 1];
    chart.innerHTML =
      '<defs><linearGradient id="demo-area" x2="0" y2="1"><stop stop-color="#75cdb6" stop-opacity=".3"/><stop offset="1" stop-color="#75cdb6" stop-opacity="0"/></linearGradient></defs><path d="' +
      line +
      " L" +
      last.x +
      ' 250 L62 250Z" fill="url(#demo-area)"/><path d="' +
      line +
      '" fill="none" stroke="#50ba9f" stroke-width="2"/>' +
      points
        .map(
          (p) =>
            '<circle cx="' +
            p.x +
            '" cy="' +
            p.y +
            '" r="5" fill="white" stroke="#50ba9f" stroke-width="2"/>',
        )
        .join("") +
      '<g fill="#8ca4a9" font-size="11"><text x="0" y="26">3,300</text><text x="0" y="250">3,000 cm³</text><text x="62" y="277">First saved demo</text><text x="716" y="277">Latest demo</text></g>';
    $(".demo-label").textContent = "SAVED DEMO SESSIONS · PRESET VOLUME";
    $(".history-summary>p").innerHTML =
      "<strong>" + history[0].volume.toLocaleString() + "</strong> <b>cm³</b>";
    $(".history-summary small").textContent =
      history.length > 1 ? "0.0% change · preset demo values" : "First saved demo";
  }

  // History table; only date, length and sample volume are stored.
  function historyRender() {
    updateHistoryChart();
    const detail = $("#history-detail");
    detail.replaceChildren();
    const note = document.createElement("p");
    note.textContent =
      "Saved demo sessions on this device only. Preset measurements are not medical results. Photos are never saved in this history.";
    detail.append(note);
    if (history.length) {
      const table = document.createElement("table");
      table.className = "history-table";
      const head = document.createElement("tr");
      for (const label of ["Date", "Sample volume", "Entered length", "Change"]) {
        const th = document.createElement("th");
        th.textContent = label;
        head.append(th);
      }
      const thead = document.createElement("thead");
      thead.append(head);
      table.append(thead);
      const body = document.createElement("tbody");
      history.forEach((r, i) => {
        const tr = document.createElement("tr"),
          prev = history[i + 1],
          change = prev ? `${r.volume - prev.volume} cm³` : "First demo";
        for (const text of [
          new Date(r.time).toLocaleString(),
          `${r.volume.toLocaleString()} cm³`,
          `${r.length} cm`,
          change,
        ]) {
          const td = document.createElement("td");
          td.textContent = text;
          tr.append(td);
        }
        body.append(tr);
      });
      table.append(body);
      detail.append(table);
      const clear = document.createElement("button");
      clear.className = "text-button history-clear";
      clear.textContent = "Clear demo history";
      clear.onclick = () => {
        history = [];
        try {
          localStorage.removeItem(storageKey);
        } catch { }
        historyRender();
      };
      detail.append(clear);
    } else {
      const empty = document.createElement("p");
      empty.className = "history-empty";
      empty.textContent = "No demo sessions saved yet. Complete a preview to see it here.";
      detail.append(empty);
    }
  }
  historyRender();

  // Disable inputs while processing.
  function lock(yes) {
    busy = yes;
    if (!yes) {
      stopAnimation();
    }
    slots.forEach((s) => {
      s.querySelector("input").disabled = yes;
      s.querySelector(".remove-photo").disabled = yes;
      s.querySelector(".photo-picker").style.pointerEvents = yes ? "none" : "";
    });
    lengthInput.disabled = yes;
    pose.disabled = yes;
    $("#sample-run").disabled = yes;
    refresh();
  }
  const descriptions = [
    "Checking file availability and your capture checklist.",
    "Illustrating a point cloud from a preset model.",
    "Connecting points into the sample surface mesh.",
    "Previewing where your model’s volume calculation will run.",
    "Preparing the demonstration report.",
  ];
  async function cancel() {
    if (!busy || cancellationRequested) return;

    cancellationRequested = true;
    cancelBtn.disabled = true;

    $("#stage-description").textContent =
      "Cancelling generation...";

    if (!activeJobId) return;

    const jobId = activeJobId;

    try {
      await LegSenseAPI.cancelJob(jobId);
    } catch (error) {
      if (activeJobId !== jobId) return;

      cancellationRequested = false;
      cancelBtn.disabled = false;

      $("#stage-description").textContent =
        "Cancellation failed. Please try again.";
    }
  }


  cancelBtn.onclick = cancel;

  function finishCancellation() {
    activeJobId = null;
    cancellationRequested = false;

    cancelBtn.hidden = true;
    cancelBtn.disabled = false;

    progress.value = 0;
    flow.hidden = true;

    lock(false);

    scanStatus.textContent =
      "Generation cancelled. Your photos are still available.";
  }

  // API INTEGRATION POINT: currently starts only the demo timer.

  function formatTime(seconds) {
    if (seconds === null || seconds === undefined) {
      return "--:--";
    }

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    return (
      String(minutes).padStart(2, "0") +
      ":" +
      String(remainingSeconds).padStart(2, "0")
    );
  }

  function updateGenerationProgress(data) {
    diffusionPercent = data.diffusion?.percent ?? 0;
    const percent = data.progress_percent ?? 0;

    progress.max = 100;
    progress.value = percent;

    $("#generation-percent").textContent = `${percent}%`;

    $("#elapsed-time").textContent = formatTime(
      data.elapsed_seconds
    );

    if (data.diffusion) {
      const { current_step, total_steps, percent } =
        data.diffusion;

      $("#diffusion-progress").textContent =
        `AI generation: ${current_step} / ${total_steps} iterations (${percent}%)`;
    } else {
      $("#diffusion-progress").textContent =
        "Waiting for AI generation...";
    }
  }

  function updateGenerationStages(stage) {
    activeGenerationStage = stage;

    const activeIndex =
      stage === "completed"
        ? generationStages.length
        : generationStages.indexOf(stage);

    document
      .querySelectorAll("#analysis-stages li")
      .forEach((row) => {
        const index = generationStages.indexOf(
          row.dataset.stage
        );

        row.classList.toggle(
          "completed",
          index < activeIndex
        );

        row.classList.toggle(
          "active",
          index === activeIndex
        );
      });
  }

  async function begin() {
    refresh();
    if (scanBtn.disabled) return;

    lock(true);

    activeJobId = null;
    cancellationRequested = false;

    flow.hidden = false;
    result.hidden = true;
    errorBox.hidden = true;

    cancelBtn.hidden = false;
    cancelBtn.disabled = false;
    cancelBtn.textContent = "Cancel generation";

    $("#flow-title").textContent = "Processing your leg.";
    $("#flow-subtitle").textContent =
      "Local AI reconstruction in progress.";

    $("#stage-description").textContent =
      "Uploading photos...";

    $("#source-thumbs").replaceChildren();

    for (const view of ["front", "left", "right", "back"]) {
      const record = selectedPhotos.get(view);
      const img = new Image();

      img.src = record.url;
      img.alt = view + " source photo";

      $("#source-thumbs").append(img);
    }

    flow.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });

    updateGenerationProgress({
      progress_percent: 0,
      elapsed_seconds: 0,
      diffusion: null,
    });
    updateGenerationStages("upload");

    const viewer = $("#real-model-viewer");

    viewer.hidden = true;
    viewer.removeAttribute("src");

    animationFraction = 0;
    completedBackdrop = 0;

    applyPerformanceMode();

    try {
      const job = await LegSenseAPI.analyze(
        selectedPhotos,
        Number(lengthInput.value)
      );

      activeJobId = job.job_id;

      if (cancellationRequested) {
        cancellationRequested = false;
        await cancel();
      }

      while (true) {
        const data = await LegSenseAPI.getJob(activeJobId);
        updateGenerationProgress(data);

        if (
          data.stage &&
          !cancellationRequested &&
          ["queued", "generating", "calculating", "completed"].includes(data.status)
        ) {
          updateGenerationStages(data.stage);
        }

        const stages = {
          upload: "Uploading photos...",
          queued: "Waiting for GPU...",
          background: "Removing background...",
          loading: "Loading AI model...",
          generating: "Generating 3D shape...",
          meshing: "Building 3D mesh...",
          calculating: "Calculating leg volume...",
          preparing: "Preparing final result...",
          cancelling: "Cancelling generation...",
          cancelled: "Generation cancelled.",
          completed: "Analysis completed.",
        };

        $("#stage-description").textContent =
          cancellationRequested &&
            ["queued", "generating", "calculating"].includes(data.status)
            ? "Cancelling generation..."
            : stages[
            ["cancelling", "cancelled", "failed"].includes(data.status)
              ? data.status
              : data.stage || data.status
            ] || data.status;

        if (data.status === "cancelled") {
          finishCancellation();
          return;
        }

        if (data.status === "failed") {
          throw new Error(data.error || "Analysis failed");
        }

        if (data.status === "completed") {
          activeJobId = null;
          cancellationRequested = false;
          cancelBtn.hidden = true;

          finish(data);
          return;
        }

        await new Promise(resolve =>
          setTimeout(resolve, 2000)
        );
      }
    } catch (error) {
      if (activeJobId) {
        LegSenseAPI.cancelJob(activeJobId).catch(() => { });
      }

      activeJobId = null;
      cancellationRequested = false;

      fail(error.message);
    }
  }

  window.addEventListener("pagehide", () => {
    if (activeJobId) {
      LegSenseAPI.cancelJob(activeJobId).catch(() => { });
    }
  });

  function fail(message) {
    lock(false);

    dragging = false;

    lightModePreview.hidden = true;
    meshCanvas.hidden = true;
    $("#model-pause").hidden = true;
    $(".model-badge").hidden = true;
    $("#real-model-viewer").hidden = true;

    $("#flow-title").textContent = "Generation failed.";
    $("#flow-subtitle").textContent =
      "Please review the error and try again.";

    $("#stage-description").textContent =
      "Generation stopped.";

    stageRows.forEach((row) => {
      row.classList.remove("active");
    });

    errorBox.hidden = false;
    $("#analysis-error-text").textContent = message;
    $("#cancel-analysis").hidden = true;
  }
  scanBtn.onclick = begin;
  $("#retry-analysis").onclick = begin;
  $("#new-scan").onclick = () => {
    flow.hidden = true;
    $("#scan").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("#sample-run").onclick = async () => {
    if (busy) return;
    try {
      for (const view of ["front", "left", "right", "back"]) {
        const response = await fetch("assets/" + view + "-framed.svg");
        if (!response.ok)
          throw Error("Sample images could not be loaded. Try again or select your own photos.");
        const file = new File([await response.blob()], view + "-sample.svg", {
          type: "image/svg+xml",
        });
        setPhoto(document.querySelector('[data-view="' + view + '"]'), file);
      }
      lengthInput.value = "72";
      pose.checked = true;
      scanStatus.textContent = "Sample images selected. Click Analyze My Leg to try the demo.";
      setTimeout(refresh, 250);
    } catch (e) {
      scanStatus.textContent = e.message;
    }
  };

  // RESULT INTEGRATION POINT: currently creates sample measurements.

  function finish(data) {
    stopAnimation();
    lightModePreview.hidden = true;

    updateGenerationStages("completed");

    $("#result-model").hidden = true;
    $("#model-pause").hidden = true;
    $(".model-badge").hidden = true;

    const viewer = $("#real-model-viewer");

    viewer.hidden = false;
    viewer.src = data.model_url;
    activeRecord = {
      time: Date.now(),
      volume: data.result.volume_cm3,
      length: data.height_cm,
      modelUrl: data.model_url,
      demo: false,
    };

    $("#result-volume").textContent =
      activeRecord.volume.toFixed(2) + " cm³";

    $("#result-length").textContent =
      activeRecord.length + " cm";

    $("#result-date").textContent =
      new Date(activeRecord.time).toLocaleString();

    $("#result-change").textContent = "Not evaluated";

    $("#flow-title").textContent =
      "Your reconstruction is ready.";

    $("#flow-subtitle").textContent =
      "Calculated locally. Not clinically validated.";

    $("#save-status").textContent =
      "Your 3D model is available for download.";

    $("#download-model").textContent = "Download 3D model (GLB)";

    $("#download-model").onclick = () => {
      const link = document.createElement("a");
      link.href = activeRecord.modelUrl;
      link.download = "leg.glb";
      link.click();
    };

    progress.value = 100;
    result.hidden = false;

    lock(false);
  }

  const meshCanvas = $("#result-model"),
    meshCtx = meshCanvas.getContext("2d");
  let mw = 0,
    mh = 0;
  function size() {
    const rect = meshCanvas.getBoundingClientRect();
    mw = rect.width;
    mh = rect.height;
    if (!mw) return;
    const ratio = Math.min(devicePixelRatio, 2);
    meshCanvas.width = mw * ratio;
    meshCanvas.height = mh * ratio;
    meshCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
  }
  new ResizeObserver(size).observe(meshCanvas);
  meshCanvas.onpointerdown = (e) => {
    dragging = true;
    previousX = e.clientX;
    meshCanvas.setPointerCapture(e.pointerId);
  };
  meshCanvas.onpointermove = (e) => {
    if (dragging) {
      modelAngle += (e.clientX - previousX) * 0.012;
      previousX = e.clientX;
    }
  };
  meshCanvas.onpointerup = meshCanvas.onpointercancel = () => (dragging = false);
  $("#model-pause").onclick = () => {
    modelPaused = !modelPaused;
    $("#model-pause").textContent = modelPaused ? "▶ Play" : "Ⅱ Pause";
    $("#model-pause").setAttribute(
      "aria-label",
      modelPaused ? "Play result model" : "Pause result model",
    );
  };
  if (modelPaused) $("#model-pause").textContent = "▶ Play";

  // Cinematic preset reconstruction: scattered samples converge, then a surface forms.
  // This visualisation never represents AI inference or medical measurements.
  let lastModelFrame = 0;
  let completedBackdrop = 0;
  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp01 = value => Math.max(0, Math.min(1, value));
  const smoothStep = value => { const t = clamp01(value); return t * t * (3 - 2 * t); };
  function drawReconstruction(now, fraction) {
    const ctx = meshCtx;
    const dt = Math.min((now - lastModelFrame) / 1000 || 0, 0.05);
    lastModelFrame = now;
    const quiet = motionPreference.matches;
    if (!modelPaused && !dragging && !quiet) modelAngle -= dt * 0.28;
    const t = quiet ? 1 : fraction;
    const scale = Math.min(mw / 4.2, mh / 6);
    const co = Math.cos(modelAngle), si = Math.sin(modelAngle);
    const cx = mw * 0.54, cy = mh * 0.49;
    // The top of the platform shares the sole's exact projected height.
    const soleY = Math.max(...verts.map(v => v.y));
    const floorY = cy + soleY * scale;
    const platformBlend = quiet || !busy ? 1 : smoothStep((t - 0.82) / 0.18);
    const scanY = mh * 0.09 + (floorY - mh * 0.09) * smoothStep((t - 0.4) / 0.6);
    ctx.clearRect(0, 0, mw, mh);
    const glow = ctx.createRadialGradient(cx, mh * 0.55, 0, cx, mh * 0.55, mw * 0.55);
    glow.addColorStop(0, 'rgba(33,225,192,.14)');
    glow.addColorStop(1, 'rgba(33,225,192,0)');
    ctx.fillStyle = glow; ctx.fillRect(0, 0, mw, mh);
    // Begin revealing the scene during the final moments of reconstruction.
    // Time-based easing avoids a sudden background change at the final frame.
    const backdropTarget = (busy && t >= 0.84) || (!busy && !result.hidden) ? 1 : 0;
    completedBackdrop = backdropTarget ? Math.min(1, completedBackdrop + dt / 3.2) : 0;
    const backdropOpacity = backdropTarget * smoothStep(completedBackdrop);
    if (backdropOpacity > 0) {
      const drift = quiet || modelPaused ? 0 : Math.sin(now * 0.00018);
      ctx.save();
      ctx.globalAlpha = backdropOpacity;
      for (let layer = 0; layer < 2; layer++) {
        const x = mw * (layer ? 0.7 : 0.28) + drift * mw * 0.025;
        const y = mh * (layer ? 0.34 : 0.65);
        const radius = mw * 0.48;
        const aurora = ctx.createRadialGradient(x, y, 0, x, y, radius);
        aurora.addColorStop(0, layer ? 'rgba(112,171,231,.13)' : 'rgba(63,228,192,.2)');
        aurora.addColorStop(0.5, 'rgba(88,205,191,.07)');
        aurora.addColorStop(1, 'rgba(88,205,191,0)');
        ctx.fillStyle = aurora; ctx.fillRect(0, 0, mw, mh);
      }
      // Perspective ground and an extruded plinth give the completed model a stage.
      const darkScene = document.documentElement.dataset.theme === 'dark';
      const horizon = mh * 0.64;
      const ground = ctx.createLinearGradient(0, horizon, 0, mh);
      ground.addColorStop(0, 'rgba(9,69,72,0)');
      ground.addColorStop(1, darkScene ? 'rgba(3,25,35,.6)' : 'rgba(29,116,120,.2)');
      ctx.fillStyle = ground; ctx.fillRect(0, horizon, mw, mh - horizon);
      ctx.save();
      ctx.beginPath(); ctx.rect(0, horizon, mw, mh - horizon); ctx.clip();
      ctx.lineWidth = .7;
      for (let i = -8; i <= 8; i++) {
        ctx.beginPath(); ctx.moveTo(cx + i * mw * .012, horizon);
        ctx.lineTo(cx + i * mw * .16, mh);
        ctx.strokeStyle = darkScene ? 'rgba(106,213,205,.15)' : 'rgba(21,117,119,.18)'; ctx.stroke();
      }
      for (let i = 1; i <= 9; i++) {
        const y = horizon + (mh - horizon) * Math.pow(i / 9, 2);
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(mw, y); ctx.stroke();
      }
      ctx.restore();
      // A few low-contrast light motes remain behind the leg.
      for (let i = 0; i < 16; i++) {
        const phase = i * 2.39996;
        const x = mw * (0.5 + Math.cos(phase) * (0.23 + (i % 3) * 0.06)) + drift * 3;
        const y = mh * (0.16 + (i / 16) * 0.65);
        ctx.beginPath(); ctx.arc(x, y, i % 3 === 0 ? 1.4 : 0.9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(177,255,230,.3)'; ctx.fill();
      }
      ctx.restore();
    }
    // The descending scanner thickens into the same plinth, without a cut.
    if (platformBlend > 0) {
      ctx.save(); ctx.globalAlpha = platformBlend;
      const darkScene = document.documentElement.dataset.theme === 'dark';
      const rx = mw * .285, ry = mh * .036, depth = mh * .025 * platformBlend;
      ctx.save(); ctx.translate(cx, floorY + depth + 9); ctx.scale(rx * 1.22, ry * 1.8);
      const shadow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      shadow.addColorStop(0, 'rgba(0,30,35,.38)'); shadow.addColorStop(1, 'rgba(0,30,35,0)');
      ctx.fillStyle = shadow; ctx.fillRect(-1, -1, 2, 2); ctx.restore();
      ctx.beginPath(); ctx.ellipse(cx, floorY + depth, rx, ry, 0, 0, Math.PI);
      ctx.lineTo(cx - rx, floorY); ctx.ellipse(cx, floorY, rx, ry, 0, Math.PI, 0, true); ctx.closePath();
      const edge = ctx.createLinearGradient(0, floorY, 0, floorY + depth + ry);
      edge.addColorStop(0, darkScene ? '#24575e' : '#64b8b1'); edge.addColorStop(1, darkScene ? '#0d2935' : '#348d8c');
      ctx.fillStyle = edge; ctx.fill();
      ctx.beginPath(); ctx.ellipse(cx, floorY, rx, ry, 0, 0, Math.PI * 2);
      const top = ctx.createRadialGradient(cx, floorY, 0, cx, floorY, rx);
      top.addColorStop(0, darkScene ? '#387a78' : '#b0e9db'); top.addColorStop(1, darkScene ? '#163d49' : '#65b9b2');
      ctx.fillStyle = top; ctx.fill(); ctx.strokeStyle = 'rgba(163,255,224,.7)'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.save(); ctx.translate(cx, floorY - 2); ctx.scale(rx * .48, ry * .55);
      const contact = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      contact.addColorStop(0, 'rgba(0,39,44,.42)'); contact.addColorStop(1, 'rgba(0,39,44,0)');
      ctx.fillStyle = contact; ctx.fillRect(-1, -1, 2, 2); ctx.restore();

      ctx.restore();
    }
    const points = verts.map((v, i) => {
      const seed = Math.sin(i * 127.1 + 31.7) * 43758.5453;
      const random = seed - Math.floor(seed);
      const assemblyTime = clamp01((t - 0.06 - random * 0.1) / 0.42);
      const assembly = assemblyTime ** 3 * (assemblyTime * (assemblyTime * 6 - 15) + 10);
      const angle = i * 2.39996 + (quiet ? 0 : now * 0.00012);
      const distance = (1 - assembly) * mw * (0.22 + random * 0.2);
      return {
        x: cx + (v.x * co + v.z * si) * scale + Math.cos(angle) * distance,
        y: cy + v.y * scale + Math.sin(angle) * distance * 0.65,
        z: -v.x * si + v.z * co,
        assembly, random
      };
    });
    // Soft depth shading makes the final leg read as a volume, not a flat wireframe.
    const surface = smoothStep((t - 0.43) / 0.43);

    if (surface > 0) {
      const sorted = faces.map(f => ({ f, z: f.reduce((sum, i) => sum + points[i].z, 0) / 3 })).sort((a, b) => a.z - b.z);
      for (const { f, z } of sorted) {
        const centerY = f.reduce((sum, i) => sum + points[i].y, 0) / 3;
        const reveal = quiet || !busy ? 1 : smoothStep((scanY - centerY + 65) / 100);
        if (reveal <= 0) continue;
        ctx.beginPath();
        f.forEach((i, k) => k ? ctx.lineTo(points[i].x, points[i].y) : ctx.moveTo(points[i].x, points[i].y));
        ctx.closePath();
        const shade = clamp01((z + 0.7) / 1.4);
        ctx.fillStyle = `rgba(${12 + shade * 12},${115 + shade * 75},${111 + shade * 58},${surface * reveal * 0.66})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(190,255,235,${surface * reveal * (0.19 + shade * 0.4)})`;
        ctx.lineWidth = 0.65; ctx.stroke();
      }
    }
    // Fine pearl-white samples ease into the surface instead of becoming heavy nodes.
    ctx.save();
    ctx.shadowColor = 'rgba(227,247,255,.4)';
    ctx.shadowBlur = busy && !quiet ? 3 : 0;
    points.forEach((p, i) => {
      const opacity = busy ? smoothStep(t / 0.16) : 1;
      const copies = busy && !quiet ? 3 : 1;
      const surfaceFade = 1 - surface * 0.48;
      for (let n = 0; n < copies; n++) {
        const spread = (1 - p.assembly) * (n + 1) * 13;
        const satelliteFade = n ? 1 - smoothStep(p.assembly) : 1;
        const radius = n ? 0.65 : (busy ? 1.05 : 1);
        ctx.beginPath();
        ctx.arc(p.x + Math.cos(i + n * 2) * spread, p.y + Math.sin(i + n * 2) * spread, radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(247,252,255,${opacity * surfaceFade * satelliteFade * (n ? 0.45 : 0.95)})`;
        ctx.fill();
      }
    });
    ctx.restore();
    if (busy && !quiet && t > 0.38) {
      const beam = ctx.createLinearGradient(0, scanY - 35, 0, scanY + 12);
      beam.addColorStop(0, 'rgba(100,255,220,0)');
      beam.addColorStop(0.8, 'rgba(100,255,220,.13)');
      beam.addColorStop(1, 'rgba(100,255,220,0)');
      ctx.save(); ctx.globalAlpha = 1 - platformBlend;
      ctx.fillStyle = beam; ctx.fillRect(mw * .16, scanY - 35, mw * .73, 47); ctx.restore();
      ctx.beginPath(); ctx.ellipse(cx, scanY, mw * (.27 + .015 * platformBlend), 9 + (mh * .036 - 9) * platformBlend, 0, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(164,255,228,.8)'; ctx.lineWidth = 1.3; ctx.stroke();
    }

  }


  //
  //
  //
  // Animation loop during real AI generation.
  let animationFrameId = null;
  let animationStartTime = null;
  let animationFraction = 0;

  function frame(now) {
    if (!busy || !animationEnabled) {
      animationFrameId = null;
      animationStartTime = null;
      return;
    }

    if (animationStartTime === null) {
      animationStartTime = now;
    }

    let targetFraction = 0.12;

    switch (activeGenerationStage) {
      case "generating":
        targetFraction = 0.12 + 0.53 * (diffusionPercent / 100);
        break;

      case "meshing":
        targetFraction = 0.75;
        break;

      case "calculating":
        targetFraction = 0.85;
        break;

      case "preparing":
        targetFraction = 0.95;
        break;

      case "completed":
        targetFraction = 1;
        break;
    }

    animationFraction +=
      (targetFraction - animationFraction) * 0.025;

    if (
      mw > 0 &&
      mh > 0 &&
      now - lastModelFrame >= 50
    ) {
      drawReconstruction(now, animationFraction);
    }

    animationFrameId = requestAnimationFrame(frame);
  }

  function startAnimation() {
    stopAnimation();

    if (!busy || !animationEnabled) return;

    animationStartTime = null;
    lastModelFrame = 0;

    animationFrameId = requestAnimationFrame(frame);
  }

  function stopAnimation() {
    if (animationFrameId !== null) {
      cancelAnimationFrame(animationFrameId);
    }

    animationFrameId = null;
    animationStartTime = null;
  }

  function applyPerformanceMode() {
    animationEnabled = animationToggle.checked;

    document.body.classList.toggle(
      "light-mode",
      !animationEnabled
    );

    modeDescription.textContent = animationEnabled
      ? "Full Mode — reconstruction animation enabled"
      : "Light Mode — reduced resource usage";

    if (busy) {
      meshCanvas.hidden = !animationEnabled;
      lightModePreview.hidden = animationEnabled;

      $("#model-pause").hidden = !animationEnabled;
      $(".model-badge").hidden = !animationEnabled;

      if (animationEnabled) {
        meshCanvas.style.visibility = "visible";
        size();

        if (animationFrameId === null) {
          startAnimation();
        }
      } else {
        dragging = false;
        stopAnimation();

        meshCanvas.width = 1;
        meshCanvas.height = 1;

        mw = 0;
        mh = 0;
      }
    } else {
      stopAnimation();
    }

    document.dispatchEvent(
      new CustomEvent("performance-mode-change", {
        detail: {
          animationEnabled: animationEnabled
        }
      })
    );
  }

  animationToggle.addEventListener(
    "change",
    applyPerformanceMode
  );
  // Canvas: point cloud → mesh → completed model.
  // function frame(now) {
  // requestAnimationFrame(frame);
  // }
  // requestAnimationFrame(frame);

  // Download locally generated files.
  function download(name, type, content) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  // $("#download-model").onclick = () => {
  //   const obj = ["# LegSense PRESET DEMO mesh. Not reconstructed from photos."];
  //   verts.forEach((v) => obj.push(`v ${v.x} ${-v.y} ${v.z}`));
  //   faces.forEach((f) => obj.push("f " + f.map((i) => i + 1).join(" ")));
  //   download("legsense-demo-mesh.obj", "text/plain", obj.join("\n"));
  // };
  $("#download-report").onclick = () => {
    if (!activeRecord) return;
    const report = `<!doctype html><html lang="en"><meta charset="utf-8"><title>LegSense demo report</title><style>body{font:16px Arial;max-width:780px;margin:60px auto;padding:25px;color:#173a3e}h1{font-size:38px}strong{color:#148b78}section{padding:22px;background:#edf7f3;border-radius:15px;margin:20px 0}p{line-height:1.8}@media print{body{margin:0}}</style><h1>LegSense · Demo report</h1><p>${new Date(activeRecord.time).toISOString()}</p><section><p><strong>ILLUSTRATIVE DATA — NOT A MEDICAL RESULT</strong></p><p>Preset volume: 3,142 cm³<br>Entered leg length: ${activeRecord.length} cm<br>Reconstruction quality: not evaluated</p></section><h2>Health assessment: insufficient data</h2><p>The medical model is not connected. This demonstration cannot determine health status or whether a doctor visit is needed. No medical recommendation has been generated.</p><h2>About this preview</h2><p>The displayed 3D mesh and volume are preset examples, not reconstructed from your photos. Photos remain in your browser and are not included in this report. Use your browser’s Print command to save this report as a PDF.</p></html>`;
    download(
      "legsense-demo-report.html",
      "text/html",
      window.LegSenseI18n ? window.LegSenseI18n.translateHTML(report) : report,
    );
  };
  $("#sample-run").hidden = true;
  $("#download-report").hidden = true;
  $("#result-model").style.visibility = "visible";
  $("#model-pause").hidden = false;
  $("#analysis-stages").hidden = false;
  // $("#history").hidden = true;

  $(".demo-explanation").textContent =
    "Local reconstruction. Not clinically validated.";

  $(".model-badge").hidden = false;
  $(".model-badge").textContent = "RECONSTRUCTION ANIMATION";

  $(".flow-top .label").textContent =
    "LOCAL AI RECONSTRUCTION";

  $(".result-heading .label").textContent =
    "YOUR RESULT";
  animationToggle.checked = false;

  $("#result-model").hidden = true;
  $("#model-pause").hidden = true;
  $(".model-badge").hidden = true;

  lightModePreview.hidden = false;

  applyPerformanceMode();

  refresh();
})();
