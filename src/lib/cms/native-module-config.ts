const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export async function nativeModuleResponse(
  load: () => Promise<{ contentJson: unknown } | null>,
): Promise<Response> {
  try {
    const item = await load();
    if (!item) return Response.json({}, { status: 404, headers });
    const config = object(item.contentJson);
    if (config?.version !== 1 || !Array.isArray(config.modules) ||
        config.modules.length > 50) {
      return Response.json({}, { status: 503, headers });
    }

    const modules = config.modules.flatMap((entry: unknown) => {
      const module = object(entry);
      if (!module || typeof module.id !== "string" ||
          !/^[a-z][a-z0-9.-]{0,63}$/.test(module.id) ||
          typeof module.label !== "string" || !module.label.trim() ||
          module.label.length > 64) return [];
      return [{
        id: module.id,
        label: module.label.trim(),
        ...(module.enabled === false ? { enabled: false } : {}),
      }];
    });
    const imageEntries = Object.entries(object(config.images) ?? {});
    const images = Object.fromEntries(imageEntries.slice(0, 50).flatMap(([slot, value]) => {
      const image = object(value);
      if (!image || !/^[a-z][a-z0-9-]{0,47}$/.test(slot) ||
          typeof image.file_id !== "string" ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(image.file_id) ||
          typeof image.alt !== "string" || image.alt.length > 160) return [];
      return [[slot, { file_id: image.file_id.toLowerCase(), alt: image.alt.trim() }]];
    }));
    const rum = object(config.rum);
    const sampleRate = rum?.sample_rate;
    const applicationId = rum?.application_id;
    const environment = rum?.environment;
    const rumConfig = typeof applicationId === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(applicationId) &&
      (environment === "preview" || environment === "production") &&
      typeof sampleRate === "number" && Number.isInteger(sampleRate) &&
      sampleRate >= 0 && sampleRate <= 100
      ? {
          application_id: applicationId,
          environment,
          sample_rate: sampleRate,
          ...(rum?.session_replay === true ? {
            session_replay: true,
            ...(rum.session_replay_mode === "visual" ? { session_replay_mode: "visual" } : {}),
          } : {}),
        }
      : undefined;
    return Response.json({
      version: 1,
      modules,
      ...(Object.keys(images).length ? { images } : {}),
      ...(rumConfig ? { rum: rumConfig } : {}),
    }, { headers });
  } catch {
    return Response.json({}, { status: 503, headers });
  }
}
