"use client";

import { useState } from "react";
import * as Switch from "@radix-ui/react-switch";
import { createRoot } from "react-dom/client";
import type { CmsModuleDefinition, CmsModuleProps } from "./contract";
import { normalizeModuleProps } from "./contract";

type RadixSwitchProps = {
  label: string;
  helperText?: string;
  size: "sm" | "md" | "lg";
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

function normalizeSize(value: unknown): "sm" | "md" | "lg" {
  const normalized = asString(value).trim().toLowerCase();
  if (normalized === "sm" || normalized === "lg") return normalized;
  return "md";
}

function resolveRadixSwitchProps(rawProps: unknown): RadixSwitchProps {
  const parsed = normalizeModuleProps(rawProps);
  return {
    label: asString(parsed.label).trim() || "Enable option",
    helperText: asString(parsed.helperText).trim() || undefined,
    size: normalizeSize(parsed.size),
    defaultChecked: asBoolean(parsed.defaultChecked, false),
  };
}

function RadixSwitchWidget({ props }: { props: RadixSwitchProps }) {
  const [checked, setChecked] = useState(props.defaultChecked);
  return (
    <section className={`cms-module-radix-switch cms-radix-switch--${props.size}`}>
      <div className="cms-module-radix-switch__row">
        <label className="cms-module-radix-switch__label">{props.label}</label>
        <Switch.Root
          className="cms-module-radix-switch__root"
          checked={checked}
          onCheckedChange={setChecked}
          aria-label={props.label}
        >
          <Switch.Thumb className="cms-module-radix-switch__thumb" />
        </Switch.Root>
      </div>
      {props.helperText ? <p className="cms-module-radix-switch__hint">{props.helperText}</p> : null}
    </section>
  );
}

export const radixSwitchModule: CmsModuleDefinition = {
  moduleKey: "radix-switch",
  version: "1.0.0",
  provider: "radix",
  componentType: "form.switch",
  supportsAsyncConfig: true,
  resolveProps: (rawProps: unknown): CmsModuleProps => resolveRadixSwitchProps(rawProps),
  mount: (context) => {
    const root = createRoot(context.element);
    const props = resolveRadixSwitchProps(context.props);
    root.render(<RadixSwitchWidget props={props} />);
    return () => {
      root.unmount();
    };
  },
};
