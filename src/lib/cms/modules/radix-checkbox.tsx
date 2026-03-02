"use client";

import { useState } from "react";
import * as Checkbox from "@radix-ui/react-checkbox";
import { createRoot } from "react-dom/client";
import type { CmsModuleDefinition, CmsModuleProps } from "./contract";
import { normalizeModuleProps } from "./contract";

type RadixCheckboxProps = {
  label: string;
  description?: string;
  defaultChecked: boolean;
};

function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

function asBoolean(value: unknown, fallback = false): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["1", "true", "yes", "on"].includes(normalized)) return true;
    if (["0", "false", "no", "off"].includes(normalized)) return false;
  }
  return fallback;
}

function resolveRadixCheckboxProps(rawProps: unknown): RadixCheckboxProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    label: asString(parsed.label).trim() || "Checkbox option",
    description: asString(parsed.description).trim() || undefined,
    defaultChecked: asBoolean(parsed.defaultChecked, false),
  };
}

function RadixCheckboxWidget({ props }: { props: RadixCheckboxProps }) {
  const [checked, setChecked] = useState<boolean>(props.defaultChecked);
  return (
    <section className="cms-module-radix-checkbox">
      <label className="cms-module-radix-checkbox__row">
        <Checkbox.Root
          className="cms-module-radix-checkbox__root"
          checked={checked}
          onCheckedChange={(nextChecked) => setChecked(Boolean(nextChecked))}
          aria-label={props.label}
        >
          <Checkbox.Indicator className="cms-module-radix-checkbox__indicator">✓</Checkbox.Indicator>
        </Checkbox.Root>
        <span className="cms-module-radix-checkbox__label">{props.label}</span>
      </label>
      {props.description ? <p className="cms-module-radix-checkbox__hint">{props.description}</p> : null}
    </section>
  );
}

export const radixCheckboxModule: CmsModuleDefinition = {
  moduleKey: "radix-checkbox",
  version: "1.0.0",
  provider: "radix",
  componentType: "form.checkbox",
  supportsAsyncConfig: true,
  resolveProps: (rawProps: unknown): CmsModuleProps => resolveRadixCheckboxProps(rawProps),
  mount: (context) => {
    const root = createRoot(context.element);
    const props = resolveRadixCheckboxProps(context.props);
    root.render(<RadixCheckboxWidget props={props} />);
    return () => {
      root.unmount();
    };
  },
};
