removed {
  from = cloudflare_d1_database.cache_preview

  lifecycle {
    destroy = false
  }
}

removed {
  from = cloudflare_d1_database.cache_production

  lifecycle {
    destroy = false
  }
}
