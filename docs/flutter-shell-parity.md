# Flutter shell parity

The shared Flutter host owns platform integrations for all apps. App screens
and their business operations belong in their app repositories. Review changes
to the web and Flutter hosts together when they affect a shared capability.

| Capability | Current Flutter coverage | Work remaining |
| --- | --- | --- |
| Sign-in and session lifecycle | Shared Google sign-in, verified callback, credential exchange and sign-out | Finish Windows callback, session renewal and cross-platform preferences for sign-in and account management |
| GraphQL and realtime | Shared socket, queries, mutations, subscriptions and durable operation helpers | Match web reconnect, credential refresh and reconnect reconciliation behavior where the clients differ |
| Shell startup and navigation | Shared Material theme, mobile navigation, module configuration and Directus images | Match shared splash and transitions, link handling, device accessibility preferences and common navigation features |
| Network, caching, storage and offline sync | Bounded shell HTTP requests | Add shared network state, namespaced storage, cache policies and offline reconciliation with native implementations |
| Notifications | Shared backend contracts and native platform reply code | Wire Flutter installation registration, saved routing preferences, push handling and actions on every supported target |
| Updates and release information | Managed store workflows and Flutter source revision marker on web | Add common version, release history and update cues to the Flutter host |
| Device, preferences, toasts and events | Shared Flutter theme and basic screen controls | Expose reusable capabilities to every compiled module and implement native or browser adapters where needed |
| OpenObserve | Configurable Flutter RUM for startup, screen views, GraphQL timing and uncaught Dart errors | Verify stream and dashboard behavior on installed builds. Native crash capture and replay need platform integration and separate verification |

Keep public CMS rendering and discovery, service workers, browser cookie
policies and Web Push in the web host. Provide equivalent app behavior through
the relevant platform APIs where it applies.

## Flutter RUM configuration

Set `rum` on the app's published `native-modules-v1` Directus record. For
example, use the following configuration on the Internal Preview record.

```json
{
  "application_id": "internal-preview",
  "environment": "preview",
  "sample_rate": 100
}
```

This is the value of the `rum` property, alongside `version`, `modules`, and
optional `images`. Use the corresponding application ID and environment for
production. An absent property or a sample rate of zero disables collection.
Sampling is per app launch. Events share the same ephemeral session and carry
the Flutter platform, environment, and build identifier when supplied by the
release workflow.

The client forwards fixed event fields to its shell's existing RUM route.
Credentials and routing stay with the shell. The client sends no account
identifier, GraphQL document, variables, token, error message from the app, or
screen recording.

After a reviewed shell build and configuration update, launch the installed
app, switch screens, and run a GraphQL operation. Check the matching service
and environment in OpenObserve Experience → RUM and confirm the expected
platform and build before enabling collection in production.
