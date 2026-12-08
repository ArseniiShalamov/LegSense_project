
const LegSenseAPI = {
  async analyze(photos, height) {
    const formData = new FormData();

    for (const view of ["front", "left", "right", "back"]) {
      const photo = photos.get(view);

      if (!photo) {
        throw new Error(`Missing ${view} photo`);
      }

      formData.append(view, photo.file);
    }

    formData.append("height", height);

    const response = await fetch("/api/analyze", {
      method: "POST",
      body: formData,
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(
        typeof error.detail === "string"
          ? error.detail
          : "Could not start analysis"
      );
    }

    return await response.json();
  },

  async getJob(jobId) {
    const response = await fetch(`/api/jobs/${jobId}`, {
      cache: "no-store",
    });

    if (!response.ok) {
      throw new Error("Could not retrieve job status");
    }

    return await response.json();
  },

  async cancelJob(jobId) {
    const response = await fetch(`/api/jobs/${jobId}/cancel`, {
      method: "POST",
      keepalive: true,
    });

    if (!response.ok) {
      throw new Error("Could not cancel generation");
    }

    return await response.json();
  },
};
