import { executeGraphQL } from "@lib/cms/directus";

const GRAPHQL_FIELD_NAME = "shellNotificationAction";

export async function requestPlatformNotificationAction<TResponse>(
  actionName: string,
  input: Record<string, unknown>,
): Promise<TResponse> {
  const normalizedActionName = actionName.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(normalizedActionName)) {
    throw new Error(`Invalid notification action name '${actionName}'.`);
  }

  const data = await executeGraphQL<Record<string, unknown>>(
    `
      mutation ShellNotificationAction($input: json!) {
        ${GRAPHQL_FIELD_NAME}: ${normalizedActionName}(input: $input)
      }
    `,
    { input },
  );
  const payload = data[GRAPHQL_FIELD_NAME];
  if (payload === undefined || payload === null) {
    throw new Error(`Notification action ${normalizedActionName} returned an empty response.`);
  }
  return payload as TResponse;
}

export function jsonResponse(payload: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set("content-type", "application/json");
  headers.set("cache-control", "no-store, no-cache, must-revalidate");
  return new Response(JSON.stringify(payload), {
    ...init,
    headers,
  });
}

export function errorResponse(error: unknown, fallback: string, status = 500): Response {
  return jsonResponse(
    {
      ok: false,
      error: error instanceof Error ? error.message : fallback,
    },
    { status },
  );
}
