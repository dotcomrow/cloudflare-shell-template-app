export type CmsPageBlockScope = {
  siteKey: string;
  releaseChannel: string;
  slug: string;
  useSlugFilter: boolean;
};

export function buildCmsPageBlockFilter(
  scope: CmsPageBlockScope,
  pageId: string,
): Record<string, unknown> {
  const normalizedPageId = pageId.trim();
  if (!normalizedPageId) {
    throw new Error("Cannot resolve CMS page blocks without a page id.");
  }

  const clauses: Record<string, unknown>[] = [
    { page_id: { _eq: normalizedPageId } },
  ];
  if (scope.siteKey) {
    clauses.push({ site_key: { _eq: scope.siteKey } });
  }
  clauses.push({ release_channel: { _eq: scope.releaseChannel } });
  if (scope.useSlugFilter && scope.slug) {
    clauses.push({ page_slug: { _eq: scope.slug } });
  }

  return { _and: clauses };
}
