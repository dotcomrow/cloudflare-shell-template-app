export type CmsModuleProps = Record<string, unknown>;

export type CmsModuleMountContext = {
  element: HTMLElement;
  moduleKey: string;
  props: CmsModuleProps;
  signal: AbortSignal;
  environment: {
    cacheKey?: string;
    contentHash?: string;
    source?: string;
  };
};

export type CmsModuleDefinition = {
  moduleKey: string;
  version: string;
  provider: string;
  componentType: string;
  supportsAsyncConfig: boolean;
  resolveProps?: (rawProps: unknown) => CmsModuleProps;
  mount: (context: CmsModuleMountContext) => void | (() => void) | Promise<void | (() => void)>;
};

export function normalizeModuleProps(value: unknown): CmsModuleProps {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as CmsModuleProps;
}

export function encodeModuleProps(props: unknown): string {
  try {
    return encodeURIComponent(JSON.stringify(normalizeModuleProps(props)));
  } catch {
    return encodeURIComponent("{}");
  }
}

export function decodeModuleProps(encodedValue: string | undefined): CmsModuleProps {
  if (!encodedValue) {
    return {};
  }
  try {
    const decoded = decodeURIComponent(encodedValue);
    return normalizeModuleProps(JSON.parse(decoded));
  } catch {
    return {};
  }
}
