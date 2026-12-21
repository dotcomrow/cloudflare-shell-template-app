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
    return Response.json({ version: 1, modules }, { headers });
  } catch {
    return Response.json({}, { status: 503, headers });
  }
}
