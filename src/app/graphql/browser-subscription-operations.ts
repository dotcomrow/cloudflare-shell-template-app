export const BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME = "ShellBrowserSubscriptionResolve";
export const BROWSER_SUBSCRIPTION_RESOLVE_ACTION =
  "gravitee_platform_notification_api_resolvebrowsersubscription";
export const BROWSER_SUBSCRIPTION_RESOLVE_OPERATION = `
  mutation ${BROWSER_SUBSCRIPTION_RESOLVE_OPERATION_NAME}($input: json!) {
    shellNotificationAction: ${BROWSER_SUBSCRIPTION_RESOLVE_ACTION}(input: $input)
  }
`;

export const BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME = "ShellBrowserSubscriptionReconcile";
export const BROWSER_SUBSCRIPTION_RECONCILE_ACTION =
  "gravitee_platform_notification_api_reconcilebrowsersubscription";
export const BROWSER_SUBSCRIPTION_RECONCILE_OPERATION = `
  mutation ${BROWSER_SUBSCRIPTION_RECONCILE_OPERATION_NAME}($input: json!) {
    shellNotificationAction: ${BROWSER_SUBSCRIPTION_RECONCILE_ACTION}(input: $input)
  }
`;

export const BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME = "ShellBrowserSubscriptionUpsert";
export const BROWSER_SUBSCRIPTION_UPSERT_ACTION =
  "gravitee_platform_notification_api_upsertbrowsersubscription";
export const BROWSER_SUBSCRIPTION_UPSERT_OPERATION = `
  mutation ${BROWSER_SUBSCRIPTION_UPSERT_OPERATION_NAME}($input: json!) {
    shellNotificationAction: ${BROWSER_SUBSCRIPTION_UPSERT_ACTION}(input: $input)
  }
`;
