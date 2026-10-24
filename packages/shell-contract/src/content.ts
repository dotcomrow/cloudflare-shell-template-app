import type { JsonObject } from "./json.js";
import type { CachePolicy } from "./services.js";
import type { ReleaseChannel, ContractVersionRange } from "./runtime.js";
import type { SchemaReference } from "./module.js";

export interface ContentIdentity {
  appId: string;
  siteKey: string;
  releaseChannel: ReleaseChannel;
  slug: string;
  locale: string;
  revision: string;
  contentHash: string;
}

export interface ContentDocumentV1 {
  $schema?: string;
  kind: "suncoast.content-document";
  documentVersion: "1.0";
  contract: {
    name: "@dotcomrow/shell-contract";
    supported: ContractVersionRange;
  };
  identity: ContentIdentity;
  title: string;
  description?: string;
  cache: CachePolicy;
  blocks: ContentBlockV1[];
  publishedAt?: string;
  expiresAt?: string;
  metadata?: JsonObject;
}

export type ContentBlockV1 = HtmlTemplateBlockV1 | ModuleBlockV1;

export interface HtmlTemplateBlockV1 {
  id: string;
  kind: "html-template";
  templateKey: string;
  templateVersion: string;
  props: JsonObject;
  cacheOverride?: CachePolicy;
}

export interface ModuleBlockV1 {
  id: string;
  kind: "module";
  moduleKey: string;
  version: string;
  props: JsonObject;
  slot?: string;
}

export interface HtmlTemplateDefinitionV1 {
  $schema?: string;
  kind: "suncoast.html-template";
  templateVersion: "1.0";
  contract: {
    name: "@dotcomrow/shell-contract";
    supported: ContractVersionRange;
  };
  identity: {
    templateKey: string;
    displayName: string;
    description: string;
    version: string;
  };
  propsSchema: SchemaReference;
  rendering: {
    engine: "html" | "handlebars" | "liquid" | "react-server";
    entry?: string;
    sanitization: "strict" | "trusted";
    scriptPolicy: "deny" | "contract-modules-only";
  };
  assets?: Array<{ url: string; integrity?: string; mediaType?: string }>;
  metadata?: JsonObject;
}
