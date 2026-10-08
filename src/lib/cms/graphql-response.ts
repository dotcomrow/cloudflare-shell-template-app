export type GraphQLResponseReadOptions = {
  maxResponseBytes?: number;
  requireJson?: boolean;
};

export async function readGraphQLResponseBody(
  response: Response,
  options: GraphQLResponseReadOptions,
): Promise<string> {
  if (options.requireJson) {
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json") && !contentType.includes("+json")) {
      throw new Error("GraphQL response was not JSON.");
    }
  }

  const maximumBytes = options.maxResponseBytes;
  if (!maximumBytes) {
    return response.text();
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error("GraphQL response exceeded the configured size limit.");
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("GraphQL response body was unavailable.");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > maximumBytes) {
      await reader.cancel();
      throw new Error("GraphQL response exceeded the configured size limit.");
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}
