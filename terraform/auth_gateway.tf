resource "terraform_data" "auth_gateway_app_registrations" {
  count = var.manage_auth_gateway_app_registrations ? 1 : 0

  triggers_replace = [
    local.app_auth_gateway_admin_url_effective,
    local.active_auth_gateway_app_slug,
    local.active_auth_gateway_base_url,
    var.project_name,
    local.deployment_environment,
  ]

  depends_on = [
    cloudflare_workers_deployment.app_production,
    cloudflare_workers_custom_domain.app_production,
    cloudflare_workers_custom_domain.app_preview,
    cloudflare_workers_route.app_production,
    cloudflare_workers_route.app_preview,
  ]

  lifecycle {
    precondition {
      condition     = trimspace(var.app_auth_gateway_admin_token) != ""
      error_message = "app_auth_gateway_admin_token is required when manage_auth_gateway_app_registrations is true."
    }
  }

  provisioner "local-exec" {
    interpreter = ["/bin/sh", "-c"]

    command = <<-EOT
      set -eu

      python3 - <<'PY'
import json
import os
import urllib.error
import urllib.parse
import urllib.request

base_url = os.environ.get("APP_AUTH_GATEWAY_ADMIN_URL", "").strip().rstrip("/")
token = os.environ.get("APP_AUTH_GATEWAY_ADMIN_TOKEN", "").strip()
project_name = os.environ.get("PROJECT_NAME", "").strip()
timeout_seconds = int(os.environ.get("APP_AUTH_GATEWAY_TIMEOUT_SECONDS", "30").strip())

slug = os.environ.get("APP_AUTH_APP_SLUG", "").strip()
app_base_url = os.environ.get("APP_AUTH_BASE_URL", "").strip()
deployment_environment = os.environ["DEPLOYMENT_ENVIRONMENT"]

if not base_url:
    raise SystemExit("APP_AUTH_GATEWAY_ADMIN_URL is required.")
if not token:
    raise SystemExit("APP_AUTH_GATEWAY_ADMIN_TOKEN is required for authenticated auth-gateway /v1/apps writes.")
if not slug or not app_base_url:
    raise SystemExit("APP_AUTH_APP_SLUG and APP_AUTH_BASE_URL are required.")

if not project_name:
    project_name = "App"

headers = {
    "Accept": "application/json",
    "Content-Type": "application/json",
    "Authorization": f"Bearer {token}",
}


def request(method: str, url: str, payload=None):
    body = None
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, raw
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        return err.code, {k.lower(): v for k, v in err.headers.items()}, raw
    except urllib.error.URLError as err:
        raise SystemExit(f"Auth-gateway request failed before response for {method} {url}: {err.reason}")

def fail(prefix: str, status: int, response_headers: dict, response_body: str):
    cf_ray = response_headers.get("cf-ray", "")
    cf_mitigated = response_headers.get("cf-mitigated", "")
    server = response_headers.get("server", "")
    details = []
    if server:
        details.append(f"server={server}")
    if cf_ray:
        details.append(f"cf_ray={cf_ray}")
    if cf_mitigated:
        details.append(f"cf_mitigated={cf_mitigated}")
    suffix = f" ({', '.join(details)})" if details else ""
    trimmed = response_body.strip()
    if len(trimmed) > 2000:
        trimmed = trimmed[:2000] + "...<truncated>"
    raise SystemExit(f"{prefix} (HTTP {status}){suffix}. Response body: {trimmed}")

escaped_slug = urllib.parse.quote(slug, safe="")
app_url = f"{base_url}/v1/apps/{escaped_slug}"
payload = {
    "slug": slug,
    "display_name": f"{project_name} {deployment_environment.capitalize()}",
    "base_url": app_base_url,
    "base_urls": [app_base_url],
    "enabled": True,
}

get_status, get_headers, get_body = request("GET", app_url)
if get_status == 200:
    put_status, put_headers, put_body = request("PUT", app_url, payload)
    if put_status not in (200, 204):
        fail(f"Failed to update auth-gateway app '{slug}'", put_status, put_headers, put_body)
elif get_status == 404:
    create_status, create_headers, create_body = request("POST", f"{base_url}/v1/apps", payload)
    if create_status not in (200, 201):
        fail(f"Failed to create auth-gateway app '{slug}'", create_status, create_headers, create_body)
else:
    fail(f"Failed to lookup auth-gateway app '{slug}'", get_status, get_headers, get_body)
PY
    EOT

    environment = {
      APP_AUTH_GATEWAY_ADMIN_URL      = local.app_auth_gateway_admin_url_effective
      APP_AUTH_GATEWAY_ADMIN_TOKEN    = var.app_auth_gateway_admin_token
      APP_AUTH_GATEWAY_TIMEOUT_SECONDS = tostring(var.app_auth_gateway_request_timeout_seconds)
      APP_AUTH_APP_SLUG               = local.active_auth_gateway_app_slug
      APP_AUTH_BASE_URL               = local.active_auth_gateway_base_url
      DEPLOYMENT_ENVIRONMENT          = local.deployment_environment
      PROJECT_NAME                    = var.project_name
    }
  }
}
