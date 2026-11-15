export const BROWSER_SUBSCRIPTION_PROOF_COOKIE_NAME = "suncoast_browser_subscription_proof";
export const BROWSER_SUBSCRIPTION_PROOF_HEADER_NAME = "X-Suncoast-Browser-Subscription-Proof";

export function browserSubscriptionProofHeaderValue(value: string | null | undefined): string {
  const normalized = value?.trim() ?? "";
  return normalized.length >= 40
    && normalized.length <= 2048
    && /^[A-Za-z0-9_-]+$/.test(normalized)
    ? normalized
    : "";
}
