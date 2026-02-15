// pulse_ui_dev_cache
resource "null_resource" "d1_pulse_ui_dev_cache_id" {
  count = var.d1_dev_cache_id == "" ? 1 : 0

  triggers = {
    always_run = timestamp()
  }

  provisioner "local-exec" {
    command = "${path.module}/scripts/get_d1_id.sh"
    environment = {
      d1_name               = var.d1_dev_cache_name
      cloudflare_account_id = var.cloudflare_account_id
      cloudflare_token      = var.cloudflare_token
    }
  }
}

data "local_file" "load_d1_pulse_ui_dev_cache_id" {
  count      = var.d1_dev_cache_id == "" ? 1 : 0
  filename   = "${path.module}/pulse_ui_dev_cache"
  depends_on = [null_resource.d1_pulse_ui_dev_cache_id]
}

// pulse_ui_prod_cache
resource "null_resource" "d1_pulse_ui_prod_cache_id" {
  count = var.d1_prod_cache_id == "" ? 1 : 0

  triggers = {
    always_run = timestamp()
  }

  provisioner "local-exec" {
    command = "${path.module}/scripts/get_d1_id.sh"
    environment = {
      d1_name               = var.d1_prod_cache_name
      cloudflare_account_id = var.cloudflare_account_id
      cloudflare_token      = var.cloudflare_token
    }
  }
}

data "local_file" "load_d1_pulse_ui_prod_cache_id" {
  count      = var.d1_prod_cache_id == "" ? 1 : 0
  filename   = "${path.module}/pulse_ui_prod_cache"
  depends_on = [null_resource.d1_pulse_ui_prod_cache_id]
}
