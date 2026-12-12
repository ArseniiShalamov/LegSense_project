const LegSenseAPI = {
  async request(url, options = {}, timeoutMs = 10000) {
    const controller = new AbortController();

    const timeoutId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof data?.detail === "string"
            ? data.detail
            : `Server request failed (HTTP ${response.status})`
        );
      }

      if (data === null) {
        throw new Error("Invalid response from server");
      }

      return data;
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("Server request timed out");
      }

      if (error instanceof TypeError) {
        throw new Error("Could not connect to the server");
      }

      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  },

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

    return await this.request(
      "/api/analyze",
      {
        method: "POST",
        body: formData,
      },
      120000
    );
  },

  async getJob(jobId) {
    return await this.request(
      `/api/jobs/${jobId}`,
      {
        cache: "no-store",
      },
      10000
    );
  },

  async cancelJob(jobId) {
    return await this.request(
      `/api/jobs/${jobId}/cancel`,
      {
        method: "POST",
        keepalive: true,
      },
      10000
    );
  },
};