variable "app_channel_talk" {
  description = "Optional anonymous Channel Talk integration. Set the public plugin key and this Cloudflare account's workers.dev subdomain for the Website deployment."
  type = object({
    plugin_key            = string
    workers_dev_subdomain = string
  })
  default = null

  validation {
    condition = var.app_channel_talk == null ? true : (
      can(regex("^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$", var.app_channel_talk.plugin_key)) &&
      can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$", var.app_channel_talk.workers_dev_subdomain))
    )
    error_message = "Supply a Channel Talk plugin UUID and the Cloudflare workers.dev account label without the domain suffix."
  }
}

locals {
  channel_talk_enabled        = local.directus_content_site_key_effective == "external" && var.app_channel_talk != null
  channel_talk_name           = "${local.project_name_slug}${local.is_preview_deployment ? "-preview" : ""}-support"
  channel_talk_website_origin = "https://${local.is_preview_deployment ? local.preview_hostname : local.app_hostname}"
  channel_talk_frame_url      = local.channel_talk_enabled ? "https://${local.channel_talk_name}.${var.app_channel_talk.workers_dev_subdomain}.workers.dev/" : ""
}

resource "cloudflare_worker" "channel_talk" {
  count      = local.channel_talk_enabled ? 1 : 0
  account_id = var.cloudflare_account_id
  name       = local.channel_talk_name

  subdomain = {
    enabled          = true
    previews_enabled = false
  }
}

resource "cloudflare_worker_version" "channel_talk" {
  count              = local.channel_talk_enabled ? 1 : 0
  account_id         = var.cloudflare_account_id
  worker_id          = cloudflare_worker.channel_talk[count.index].id
  compatibility_date = var.worker_compatibility_date
  main_module        = "channel-talk-frame.mjs"

  modules = [{
    name         = "channel-talk-frame.mjs"
    content_file = "${path.module}/scripts/channel-talk-frame.mjs"
    content_type = "application/javascript+module"
  }]

  bindings = [
    { type = "plain_text", name = "WEBSITE_ORIGIN", text = local.channel_talk_website_origin },
    { type = "plain_text", name = "CHANNEL_TALK_PLUGIN_KEY", text = var.app_channel_talk.plugin_key },
  ]
}

resource "cloudflare_workers_deployment" "channel_talk" {
  count       = local.channel_talk_enabled ? 1 : 0
  account_id  = var.cloudflare_account_id
  script_name = cloudflare_worker.channel_talk[count.index].name
  strategy    = "percentage"
  versions    = [{ version_id = cloudflare_worker_version.channel_talk[count.index].id, percentage = 100 }]
}
