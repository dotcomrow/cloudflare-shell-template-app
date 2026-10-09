import type { ServiceBindingFetcher } from "./directus/types";

export type GraphQLTransportFailureClass =
  | "timeout"
  | "abort"
  | "redirect"
  | "transport";

export class GraphQLTransportError extends Error {
  readonly failureClass: GraphQLTransportFailureClass;
  readonly status?: number;

  constructor(failureClass: GraphQLTransportFailureClass, status?: number) {
    super(`GraphQL ${failureClass} failure.`);
    this.name = "GraphQLTransportError";
    this.failureClass = failureClass;
    this.status = status;
  }
}

function classifyTransportFailure(error: unknown): GraphQLTransportFailureClass {
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError") {
    return "timeout";
  }
  if (name === "AbortError") {
    return "abort";
  }
  return "transport";
}

export async function fetchGraphQLResponse(options: {
  fetcher: ServiceBindingFetcher;
  target: RequestInfo | URL;
  init: RequestInit;
  timeoutMs?: number;
  rejectRedirects?: boolean;
}): Promise<Response> {
  const requestInit: RequestInit = {
    ...options.init,
    ...(options.rejectRedirects ? { redirect: "manual" as const } : {}),
    ...(options.timeoutMs
      ? {
          signal: AbortSignal.timeout(
            Math.max(100, Math.min(30_000, options.timeoutMs)),
          ),
        }
      : {}),
  };

  let response: Response;
  try {
    response = await options.fetcher.fetch(options.target, requestInit);
  } catch (error) {
    throw new GraphQLTransportError(classifyTransportFailure(error));
  }

  if (
    options.rejectRedirects
    && response.status >= 300
    && response.status < 400
  ) {
    try {
      await response.body?.cancel();
    } catch {
      // The redirect remains rejected even if the runtime cannot cancel its body.
    }
    throw new GraphQLTransportError("redirect", response.status);
  }

  return response;
}
