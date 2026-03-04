const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const GENERIC_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASSET_PATH_PATTERN = /\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/[^?#]*)?)/i;
const URL_ATTRIBUTE_PATTERN = /\b(?:src|href|poster|content)\s*=\s*(["'])([^"']+)\1/gi;
const URL_ATTRIBUTE_UNQUOTED_PATTERN = /\b(?:src|href|poster|content)\s*=\s*([^\s"'`<>]+)/gi;
const CSS_URL_PATTERN = /url\((['"]?)([^"')]+)\1\)/gi;

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function normalizeUrlLike(value: string): string {
  return value.trim().replace(/^['"]+|['"]+$/g, "");
}

function parseUrlSafe(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export function isUuid(value: string): boolean {
  return UUID_V4_PATTERN.test(value) || GENERIC_UUID_PATTERN.test(value);
}

export function extractDirectusAssetPath(input: unknown): string | undefined {
  if (typeof input === "object" && input !== null) {
    const id = asNonEmptyString((input as Record<string, unknown>).id);
    if (id) {
      return extractDirectusAssetPath(id);
    }
    return undefined;
  }

  const raw = asNonEmptyString(input);
  if (!raw) {
    return undefined;
  }

  const normalized = normalizeUrlLike(raw);
  if (isUuid(normalized)) {
    return `/assets/${normalized.toLowerCase()}`;
  }

  const localPathCandidate = normalized.startsWith("assets/")
    ? `/${normalized}`
    : normalized;

  if (localPathCandidate.startsWith("/assets/")) {
    const parsed = parseUrlSafe(`https://cms.local${localPathCandidate}`);
    if (parsed) {
      const match = parsed.pathname.match(ASSET_PATH_PATTERN);
      if (match?.[1]) {
        return `/assets/${match[1]}${parsed.search}`;
      }
    }
  }

  if (/^https?:\/\//i.test(normalized)) {
    const parsed = parseUrlSafe(normalized);
    if (!parsed) {
      return undefined;
    }
    const match = parsed.pathname.match(ASSET_PATH_PATTERN);
    if (!match?.[1]) {
      return undefined;
    }
    return `/assets/${match[1]}${parsed.search}`;
  }

  return undefined;
}

export function normalizeImageSource(value: unknown): string | undefined {
  const assetPath = extractDirectusAssetPath(value);
  if (assetPath) {
    return assetPath;
  }

  const directString = asNonEmptyString(value);
  if (!directString) {
    return undefined;
  }

  const normalized = normalizeUrlLike(directString);
  if (!normalized) {
    return undefined;
  }

  if (normalized.startsWith("//")) {
    return `https:${normalized}`;
  }

  if (normalized.startsWith("/")) {
    return normalized;
  }

  if (/^https?:\/\//i.test(normalized)) {
    return normalized;
  }

  if (/^data:/i.test(normalized)) {
    return normalized;
  }

  return undefined;
}

export function rewriteAbsoluteDirectusAssetUrls(input: string): string {
  if (!input) {
    return input;
  }

  let output = input.replace(/https?:\/\/[^\s"'`<>)]+/gi, (candidate) => {
    const replacement = extractDirectusAssetPath(candidate);
    return replacement ?? candidate;
  });

  output = output.replace(URL_ATTRIBUTE_PATTERN, (fullMatch, quote, rawValue) => {
    const replacement = extractDirectusAssetPath(rawValue);
    if (!replacement) {
      return fullMatch;
    }
    return fullMatch.replace(`${quote}${rawValue}${quote}`, `${quote}${replacement}${quote}`);
  });

  output = output.replace(URL_ATTRIBUTE_UNQUOTED_PATTERN, (fullMatch, rawValue) => {
    const replacement = extractDirectusAssetPath(rawValue);
    if (!replacement) {
      return fullMatch;
    }
    return fullMatch.replace(rawValue, replacement);
  });

  output = output.replace(CSS_URL_PATTERN, (fullMatch, quote, rawValue) => {
    const replacement = extractDirectusAssetPath(rawValue);
    if (!replacement) {
      return fullMatch;
    }
    return `url(${quote}${replacement}${quote})`;
  });

  return output;
}
