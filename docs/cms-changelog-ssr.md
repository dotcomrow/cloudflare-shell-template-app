# Changelog SSR binding

The shared `cloudflare-ssr-functions` Worker owns the `cms_changelog` handler. The shell forwards a generic function descriptor through its private `SSR_FUNCTIONS` service binding and contains no changelog-specific code. The handler reads the public GitHub feed, forwards no credentials, and requires no new CMS collection or public GraphQL action. The existing `cms_updates` action is unchanged.

## Directus template function (Preview)

Create a record in cms_template_functions using the site scope of Preview - Changelog. Set name to Changelog List SSR, function_kind to outbound, output_type to json, review_status to approved, status to published, release_channel to preview. The handler key is unused for outbound functions. Use the generated token_key from the saved record (or system.changelog_list if explicitly setting the token through the supported CMS workflow). Keep the same site_key as the Changelog page.

function_config:
```json
{
  "outbound": {
    "service": "cms_changelog",
    "authentication": "service",
    "query": {
      "type": "{{@root.page.query.type}}",
      "product": "{{@root.page.query.product}}",
      "q": "{{@root.page.query.q}}",
      "page": "{{@root.page.query.page}}",
      "limit": 10
    }
  }
}
```

Use the same function token for both controls and entries. If the token is system.changelog_list, references are system.changelog_list.filters, system.changelog_list.products, system.changelog_list.groups, system.changelog_list.pagination, system.changelog_list.ok, system.changelog_list.stale and system.changelog_list.clear_href. Replace this example token with the actual saved token. No dynamic data needs to be written into static content JSON. Preserve existing static labels, forms, and schema. Use the SSR result's selected.type, selected.product and selected.q for selected controls and form values. Unlike raw page.query, these are validated and escaped for this template renderer. Bind filter links to returned href. Product/search form submits to /changelog with selected.type as hidden field. Use has_pagination to conditionally show pagination. Existing release template supports date, datetime, version, product_key, product_label, title, summary, changes with type_key/type_label.

On initial upstream error ok is false; render a temporary unavailable message instead of empty-state copy. A valid empty feed has ok true and empty groups. Render pagination links only when present. Warm Worker snapshots are fresh for 5 minutes and can be served stale for up to 24 hours during upstream outage. Request-scoped memoization avoids duplicate calls from controls and entries. Review page/CDN caching so it does not delay updates.

## Validation

npm run test:cms-changelog; npm run test:cms-template-outbound; npm run typecheck.

Deploy to preview and verify /changelog and combined GET filters. Use fixtures only in tests, never insert fabricated releases into the real feed. Production requires reviewed shell deployment and the same function registration/scope in the production release channel.
