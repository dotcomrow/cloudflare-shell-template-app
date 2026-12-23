import { existsSync, readFileSync } from "node:fs";

const {
  SUNCOAST_WEB_APP: app,
  SUNCOAST_WEB_CHANNEL: channel,
  SUNCOAST_WEB_ORIGIN: siteOrigin,
  SUNCOAST_WEB_AUTH_GATEWAY: gatewayOrigin,
  SUNCOAST_WEB_AUTH_SLUG: appSlug,
} = process.env;

if (!/^[a-z0-9][a-z0-9_-]*$/.test(app ?? "") ||
    !["preview", "production"].includes(channel)) {
  throw new Error("A managed app and release channel are required for Flutter web staging.");
}

const nativeProfilePath = new URL(`../native/apps/${app}/store/${channel}.json`, import.meta.url);
const profilePath = existsSync(nativeProfilePath)
  ? nativeProfilePath
  : new URL(`../native/store/profiles/${app}/${channel}.json`, import.meta.url);
if (existsSync(profilePath)) {
  const profile = JSON.parse(readFileSync(profilePath, "utf8"));
  if (profile.web?.client === "flutter") {
    if (profile.app !== app || profile.release_channel !== channel) {
      throw new Error("The Flutter web profile does not match the selected app and channel.");
    }

    const { display_name: name } = profile.flutter ?? {};
    if (typeof name !== "string" || !name.trim() || /[\r\n]/.test(name) ||
        !/^[a-z0-9][a-z0-9_-]*$/.test(appSlug ?? "")) {
      throw new Error("The Flutter display name and gateway app slug must be configured.");
    }

    const values = {
      SUNCOAST_DISPLAY_NAME: name,
      SUNCOAST_APP_HOST: httpsHostname(siteOrigin),
      SUNCOAST_GATEWAY_HOST: httpsHostname(gatewayOrigin),
      SUNCOAST_APP_SLUG: appSlug,
    };
    const metadataPath = new URL("../public/release-metadata.json", import.meta.url);
    if (existsSync(metadataPath)) {
      const { version, environment } = JSON.parse(readFileSync(metadataPath, "utf8"));
      if (environment === channel && typeof version === "string" && /^[A-Za-z0-9._-]{1,128}$/.test(version)) {
        values.SUNCOAST_BUILD_VERSION = version;
      }
    }
    for (const [key, value] of Object.entries(values)) process.stdout.write(`${key}=${value}\n`);
  }
}

function httpsHostname(value) {
  const url = URL.parse(value ?? "");
  if (url?.protocol !== "https:" || url.port || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Flutter web requires HTTPS app and gateway origins.");
  }
  return url.hostname;
}
