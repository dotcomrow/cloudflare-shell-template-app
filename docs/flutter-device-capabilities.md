# Shared Flutter device capabilities

Suncoast apps share a Flutter feature codebase across web, Android, iOS, macOS,
and Windows. Keep device integrations in reusable packages behind typed Dart
interfaces. Each app declares the capabilities it needs, enables the
corresponding native permissions or entitlements in its own platform project,
and decides how its features behave when a capability is unavailable. Directus
can configure presentation and feature availability within the capabilities
compiled into an app.

Check availability at runtime. Distinguish unsupported hardware or software,
permission required, permission denied, temporary unavailability, and ready.
Request access when the user invokes the related feature. Release active
resources when the feature closes or the app lifecycle requires it. Keep
device data and permission decisions out of routine telemetry.

## Available from the shell

Flutter features can use `DeviceServices.of(context)` inside `SuncoastApp` to
observe the current target and foreground state, copy or paste plain text from
a user action, and request selection feedback on installed Android and iOS
apps. The scope is shared by the app's screens and routes. Use the action's
result for user feedback. Browser clipboard access depends on the browser's
rules. [Flutter clipboard](https://api.flutter.dev/flutter/services/Clipboard-class.html)
and [Flutter haptics](https://api.flutter.dev/flutter/services/HapticFeedback-class.html)

## Network status and file selection

Apps can include the optional `suncoast_device_io` package at
`native/flutter/packages/suncoast_device_io` from the shared shell checkout. Pass
`deviceIntegrations: platformDeviceIntegrations()` to `runSuncoastApp`
or `SuncoastApp`. This enables the connectivity observer and file picker.
Regenerate the consuming app's lockfile when adding the package. For sandboxed
macOS apps, declare the user-selected file read-only entitlement in the app
runner. [Flutter file selector setup](https://pub.dev/packages/file_selector#setup)

Read `DeviceServices.of(context).network` for link state and the transports
the platform reports. The shell refreshes the snapshot on foreground resume.
A connected link can still have an unavailable GraphQL service. Test requests
through the existing shell transport and handle its results as usual.
[Connectivity plugin behavior](https://pub.dev/packages/connectivity_plus)

Use `selectFile()` in a user action and handle cancellation separately from
failure. A selected file exposes its display name, optional MIME type, length,
and a stream of bytes. Web reads use bounded chunks. Features validate file
type and size before processing or uploading it. App-private storage and
system export are separate integrations.

## Implementation and verification

| Capability | Shared implementation | First verification |
| --- | --- | --- |
| App lifecycle and network | Report foreground, background, reachability, and transport information where available. Keep GraphQL connection state separate from device connectivity. Reconcile after foreground and reconnect. | Switch Wi-Fi and cellular, disconnect during an operation, then resume or reopen the app and restore its receipt. |
| Files and local storage | Opt-in system picker returns user-selected, read-only files and streams their contents. App-private storage, secure storage, and platform export are separate follow-up integrations. | Exercise selection, cancellation, and large files on all five targets. Verify the app processes files only after user selection. |
| Camera and microphone | Share capture and permission interfaces. Add live preview, recording, or scanning through optional integrations when a feature needs them. | Capture on a phone, cancel or deny access, and verify that closing the screen releases the camera and microphone. Check desktop and browser fallbacks. |
| Location | Start with on-demand location with accuracy and age. Enable background updates only for apps with an approved need and appropriate platform configuration. | Exercise precise and approximate location, denied access, missing hardware, and return from system settings. |
| Biometrics | Use operating-system user verification for local unlock or confirmation of a sensitive action. Keep account sign-in and identity with the existing Google and Keycloak flow. | Try enrolled, unenrolled, and canceled verification. Verify the result on each platform, including Windows Hello and browser WebAuthn where applicable. |
| Bluetooth | Start with BLE discovery and connection through an optional plugin. Keep peripheral profiles and data interpretation in the app. Browser BLE support varies. | Test a real peripheral on each target that advertises support, including denial, radio off, disconnect, and reconnection. [Web Bluetooth support](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API) |
| Notifications | Share installation registration, native delivery, replies, badge updates, and links into app screens. Use the existing Favorite or All devices setting. | Verify a signed installation receives, opens, and replies to the correct notification. Exercise sign-out and unregistration. |
| Payments | Expose a shared purchase and restore interface where the app sells digital access. Select a store or checkout adapter according to the storefront, product, and distribution channel. Verify purchases and reconcile entitlements in Billing. | Test purchase, restore, cancellation, and entitlement refresh in store sandboxes. [Apple guidelines](https://developer.apple.com/app-store/review/guidelines/#payments) and [Google Play Payments policy](https://support.google.com/googleplay/android-developer/answer/9858738) |
| GPU and 3D | Use Flutter for the surrounding interface. Evaluate a dedicated renderer for a feature that needs a 3D scene, rendering surface, or GPU compute. Keep scene assets and interactions with the feature. | Profile a representative interactive scene in release builds on the target phone, desktop, and browser. Check frame time, input latency, memory, and graphics recovery after resume or context loss. |
| On-device AI | Offer an optional local inference interface with availability, model readiness, streaming, and cancellation where supported. Keep tasks, prompts, and how results are used with the app feature. | Run a small supported task offline after any required setup. Exercise missing hardware, model download, cancellation, and constrained memory. Verify content stays local. |

## Accelerated graphics

Flutter's accelerated rendering supports custom designs, animation, and
gesture-driven interfaces. A 3D renderer also owns scene resources, rendering
budgets, and graphics lifecycle. Evaluate Flutter GPU or a dedicated rendering
plugin against the actual graphics workload and target support. Use native
textures or platform views where the target supports the chosen composition
path. Choose a suitable browser renderer or an explicit reduced experience for
devices that cannot render the scene. [Flutter rendering architecture](https://docs.flutter.dev/resources/architectural-overview)
and [Impeller](https://docs.flutter.dev/perf/impeller)

## Local inference

Check the actual task and provider availability. Candidate providers include
Apple Foundation Models on supported iPhone and Mac hardware, Gemini Nano
through Android ML Kit, Windows AI APIs, and supported browser APIs. Provider
availability depends on hardware, OS version, settings, and model readiness.
Keep the application contract independent of any specific model version.
[Apple Foundation Models](https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel),
[Android ML Kit](https://developers.google.com/ml-kit/genai/prompt/android),
[Windows AI options](https://learn.microsoft.com/windows/ai/faq), and
[Chrome built-in AI](https://developer.chrome.com/docs/ai/built-in)

Ask before downloading an optional model and disclose the storage cost when
known. Local inference stays local. Where an app separately offers server
inference, identify it in the interface and route it through the existing
GraphQL and Kafka services after the user chooses it.

## App template rollout

Start with a capability demonstration built as a separate Flutter consumer
of the shell. Verify lifecycle and connectivity, a system file picker, a
camera or location operation, and the unsupported states on installed builds.
Use representatives from the target hardware for graphics and local inference.
Add capabilities to the new-app template as they pass. Keep application-specific
screens and models in the app repository. Existing clients can continue to
use their current shell.
