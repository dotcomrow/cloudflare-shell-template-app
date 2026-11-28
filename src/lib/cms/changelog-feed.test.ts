import assert from "node:assert/strict";
import test from "node:test";
import { CHANGELOG_FEED_URL, createChangelogFeedLoader, normalizeChangelogQuery, parseChangelogFeed, requestChangelog } from "./changelog-feed";
import { createTemplateFunctionOutboundDescriptor, resolveTemplateFunctionOutboundValues } from "./template-function-outbound";

const entry = (i: number, product = "website", kind = "fix", released_at = "2026-11-28T12:00:00Z") => ({
  slug: product + "-1-0-" + i + "-" + i.toString(16).padStart(12,"0"), product_key: product,
  product_label: product === "website" ? "Website" : "Other product", version: "1.0." + i,
  title: "Release " + i, summary: "Improved search", released_at,
  changes: [{ type_key: kind, title: "Search behavior" }, { type_key: "improvement", title: "Performance" }],
});
const config = { outbound: { service: "cms_changelog", authentication: "service", query: {
  type: "{{@root.page.query.type}}", product: "{{@root.page.query.product}}",
  q: "{{@root.page.query.q}}", page: "{{@root.page.query.page}}", limit: 1,
}}};
const snapshot = (entries: unknown[]) => ({ entries: parseChangelogFeed({schema_version: 1, entries}), stale: false });

test("renders empty feed successfully and rejects malformed data", async () => {
  const r = await requestChangelog({}, async () => snapshot([]));
  assert.equal(r.ok, true); assert.deepEqual(r.groups, []); assert.equal(r.pagination.total, 0);
  assert.throws(() => parseChangelogFeed({schema_version: 2, entries: []}));
  assert.throws(() => parseChangelogFeed({schema_version: 1, entries: [entry(1), entry(1)]}));
  assert.throws(() => normalizeChangelogQuery({ url: "https://example.test" }));
  assert.throws(() => normalizeChangelogQuery({ type: ["fix", "feature"] }));
});
test("filters before paginating; groups by UTC month; preserves other filters in links", async () => {
  const data = snapshot([entry(1, "website", "fix", "2026-10-31T23:00:00Z"), entry(2), entry(3, "other"), entry(4, "website","feature")]);
  const result = await requestChangelog({type:"fix", product:"website", q:"search", limit:1}, async () => data);
  assert.equal(result.pagination.total,2);
  assert.equal(result.groups[0].label,"November 2026");
  assert.equal(result.items[0].version,"1.0.2");
  assert.equal(result.items[0].changes.length,1);
  assert.equal(result.items[0].changes[0].type_label,"Fixed");
  assert.equal(result.pagination.next_href,"/changelog?type=fix&product=website&q=search&page=2");
  assert.equal(result.filters.find(f=>f.value==="all")?.href,"/changelog?product=website&q=search");
  assert.equal(result.products.length,2);
  const older = await requestChangelog({type:"fix",product:"website",q:"search",limit:1,page:2}, async () => data);
  assert.equal(older.groups[0].label,"October 2026");
  assert.equal(older.pagination.previous_href,"/changelog?type=fix&product=website&q=search");
});
test("fixed source, no credentials, cache fresh and stale validated data", async () => {
  let time=0, calls=0, fail=false;
  const loader=createChangelogFeedLoader(async (url, init)=>{
    calls++;
    assert.equal(url,CHANGELOG_FEED_URL);
    assert.equal(init?.redirect,"manual");
    assert.equal(new Headers(init?.headers).has("authorization"),false);
    if(fail) return new Response("redirect",{status:302});
    return new Response(JSON.stringify({schema_version:1,entries:[entry(1)]}),{headers:{"content-type":"text/plain"}});
  },()=>time);
  assert.equal((await loader()).entries.length,1);
  await loader(); assert.equal(calls,1);
  time=301_000;fail=true;
  assert.equal((await loader()).stale,true);assert.equal(calls,2);
  time=86_400_001;await assert.rejects(loader(),/service_unavailable/);
});
test("outbound descriptor uses same SSR mechanism; memoizes, ignores nonreferenced blocks, never calls GraphQL", async () => {
  const descriptor=createTemplateFunctionOutboundDescriptor(config);
  assert.ok(descriptor);
  assert.equal(createTemplateFunctionOutboundDescriptor({outbound:{...config.outbound,url:"https://example.test"}}),undefined);
  assert.equal(createTemplateFunctionOutboundDescriptor({outbound:{...config.outbound,authentication:"user-or-service"}}),undefined);
  let calls=0;
  const deps={requestChangelog:async (query:Record<string,unknown>)=>{calls++;return requestChangelog(query,async()=>snapshot([entry(1),entry(2)]));},
    executeGraphQL:async()=>{throw Error("should never forward credentials");}};
  const context={page:{query:{type:"fix",q:"search"}},authorization:"Bearer private",templateHtml:"{{#each system.changelog.groups}}{{label}}{{/each}}"};
  const memo=new Map<string,Promise<unknown>>();
  const result=await resolveTemplateFunctionOutboundValues({changelog:descriptor},context,deps,memo,"system") as {changelog:{pagination:{total:number}}};
  assert.equal(result.changelog.pagination.total,2);
  await resolveTemplateFunctionOutboundValues({changelog:descriptor},context,deps,memo,"system");
  await resolveTemplateFunctionOutboundValues({changelog:descriptor},{...context,templateHtml:"{{content.title}}"},deps,new Map(),"system");
  assert.equal(calls,1);
});
test("initial outage is not presented as a valid empty feed",async()=>{
  const descriptor=createTemplateFunctionOutboundDescriptor(config);
  const result=await resolveTemplateFunctionOutboundValues(descriptor,{page:{query:{}}},{requestChangelog:async()=>{throw Error("private details");}}) as {ok:boolean;error:string;groups:unknown[]};
  assert.equal(result.ok,false);assert.equal(result.error,"service_unavailable");assert.deepEqual(result.groups,[]);
  assert.ok(!JSON.stringify(result).includes("private details"));
});

test("release notes are escaped for the raw CMS template renderer after filtering", async () => {
  const data=snapshot([{...entry(1), title:"<script>search</script> {{system.other}}",
    product_label:'A "quoted" & label', summary:"A < B", changes:[{type_key:"fix",title:"<b>search</b>",description:"{{content.secret}}"}]}]);
  const r=await requestChangelog({q:"<script>"},async()=>data);
  assert.equal(r.items.length,1);
  assert.equal(r.items[0].title,"&lt;script&gt;search&lt;/script&gt; &#123;&#123;system.other&#125;&#125;");
  assert.equal(r.items[0].summary,"A &lt; B");
  assert.equal(r.items[0].changes[0].description,"&#123;&#123;content.secret&#125;&#125;");
  assert.equal(r.products[0].label,"A &quot;quoted&quot; &amp; label");
});

test("selected filters are safe for raw-rendered form attributes", async () => {
  const q = '" onfocus="alert(1) {{system.other}}';
  const result = await requestChangelog({q, type:"fix",product:"website"},async()=>snapshot([]));
  assert.equal(result.selected.type,"fix");
  assert.equal(result.selected.product,"website");
  assert.equal(result.selected.q,"&quot; onfocus=&quot;alert(1) &#123;&#123;system.other&#125;&#125;");
  assert.equal(result.has_pagination,false);
  assert.ok(result.filters[0].href.includes(encodeURIComponent('"')));
});
