import {
  BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME,
  browserSubscriptionProofHeaderValue,
} from "../../app/graphql/browser-subscription-proof";
import { invokeTemplateFunctionRuntime, type TemplateFunctionRuntimeContext } from "./template-function-runtime";

export const SHARED_HTML_RENDER_HEADER = "X-Suncoast-Shared-HTML-Render";
export const SHARED_HTML_ENROLLMENT_HEADER = "X-Suncoast-Shared-HTML-Enrollment";
export const BROWSER_ENROLLMENT_TOKEN = "system.participation_enrollment";
export const BROWSER_ENROLLMENT_SLOT = "__SUNCOAST_PRIVATE_ENROLLMENT_SLOT_V1__";
export const ENCODED_BROWSER_ENROLLMENT_SLOT = encodeURIComponent(JSON.stringify(BROWSER_ENROLLMENT_SLOT));

type RuntimeBinding = Parameters<typeof invokeTemplateFunctionRuntime>[0];

export async function completePublicDocumentEnrollment(
  response: Response,
  request: Request,
  releaseChannel: TemplateFunctionRuntimeContext["releaseChannel"],
  binding?: RuntimeBinding,
): Promise<Response> {
  if (!response.body || !response.headers.get("Content-Type")?.toLowerCase().startsWith("text/html")) return response;

  const headers = new Headers(response.headers);
  const slot = headers.get(SHARED_HTML_ENROLLMENT_HEADER);
  headers.delete(SHARED_HTML_ENROLLMENT_HEADER);
  if (slot === "absent") {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }

  // A non-cacheable fallback can still contain the slot. Check its body too.
  const html = await response.clone().text();
  if (!html.includes(ENCODED_BROWSER_ENROLLMENT_SLOT)) {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  void response.body.cancel().catch(() => {});

  const cookiePrefix = BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME + "=";
  const proofCookies = request.headers.get("Cookie")?.split(";").map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(cookiePrefix)) ?? [];
  const proof = proofCookies.length === 1
    ? browserSubscriptionProofHeaderValue(proofCookies[0].slice(cookiePrefix.length))
    : "";
  let enrollment: unknown = { available: false, permission: "default" };
  if (binding && proof) {
    const url = new URL(request.url);
    enrollment = await invokeTemplateFunctionRuntime(binding, {
      version: 1,
      tokenKey: BROWSER_ENROLLMENT_TOKEN,
      functionKind: "runtime",
      handlerKey: "outbound.notification_enrollment",
      functionConfig: { outbound: { service: "notification_enrollment", authentication: "service", query: {} } },
      outputType: "json",
      context: {
        siteKey: "external",
        releaseChannel,
        now: new Date().toISOString(),
        page: { path: url.pathname },
        browserSubscriptionProof: proof,
      },
    }).catch(() => null) ?? enrollment;
  }

  // Replace the value in the document and in Next's serialized hydration data.
  // URL encoding keeps returned strings inert in HTML and script contexts.
  const replacement = encodeURIComponent(JSON.stringify(enrollment));
  for (const name of ["Cache-Control", "CDN-Cache-Control", "Cloudflare-CDN-Cache-Control"]) {
    headers.set(name, "no-store");
  }
  for (const name of ["Age", "Content-Length", "Content-Encoding", "ETag", "Last-Modified"]) {
    headers.delete(name);
  }
  return new Response(html.replaceAll(ENCODED_BROWSER_ENROLLMENT_SLOT, () => replacement), {
    status: response.status, statusText: response.statusText, headers,
  });
}
