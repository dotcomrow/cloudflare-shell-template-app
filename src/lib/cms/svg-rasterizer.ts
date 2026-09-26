import { Resvg, initWasm } from "@resvg/resvg-wasm";
import resvgWasmModule from "@resvg/resvg-wasm/index_bg.wasm";

let resvgWasmReady: Promise<void> | undefined;

function decodeWasmDataUrl(value: string): Uint8Array | string {
  if (!value.startsWith("data:")) {
    return value;
  }

  const commaIndex = value.indexOf(",");
  if (commaIndex < 0) {
    return value;
  }

  const metadata = value.slice(5, commaIndex).toLowerCase();
  const payload = value.slice(commaIndex + 1);
  const binary = metadata.split(";").includes("base64")
    ? atob(payload)
    : decodeURIComponent(payload);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

async function ensureResvgWasm(): Promise<void> {
  if (!resvgWasmReady) {
    resvgWasmReady = initWasm(decodeWasmDataUrl(resvgWasmModule)).catch((error: unknown) => {
      if (error instanceof Error && /Already initialized/i.test(error.message)) {
        return;
      }
      resvgWasmReady = undefined;
      throw error;
    });
  }
  await resvgWasmReady;
}

export async function renderSvgToPng(svg: string, size: number): Promise<Uint8Array> {
  await ensureResvgWasm();

  const renderer = new Resvg(svg, {
    fitTo: {
      mode: "width",
      value: size,
    },
    font: {
      loadSystemFonts: false,
    },
  });

  try {
    const rendered = renderer.render();
    try {
      return rendered.asPng();
    } finally {
      rendered.free();
    }
  } finally {
    renderer.free();
  }
}
