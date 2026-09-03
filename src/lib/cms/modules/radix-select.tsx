"use client";

import { useMemo, useState } from "react";
import * as Select from "@radix-ui/react-select";
import { createRoot } from "react-dom/client";
import { readClientCspNonce } from "@lib/csp/nonce";
import type { CmsModuleDefinition, CmsModuleProps } from "./contract";
import { normalizeModuleProps } from "./contract";

type RadixSelectOption = {
  label: string;
  value: string;
  description?: string;
};

type RadixSelectProps = {
  label: string;
  placeholder: string;
  size: "sm" | "md" | "lg";
  defaultValue?: string;
  options: RadixSelectOption[];
};

function asString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return String(value);
  }
  return "";
}

function toRadixOption(value: unknown): RadixSelectOption | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const label = asString(candidate.label).trim();
  const optionValue = asString(candidate.value).trim();
  if (!label || !optionValue) {
    return null;
  }
  const description = asString(candidate.description).trim();
  return {
    label,
    value: optionValue,
    description: description || undefined,
  };
}

function normalizeSize(value: unknown): "sm" | "md" | "lg" {
  const normalized = asString(value).trim().toLowerCase();
  if (normalized === "sm" || normalized === "lg") {
    return normalized;
  }
  return "md";
}

function resolveRadixSelectProps(rawProps: unknown): RadixSelectProps {
  const parsed = normalizeModuleProps(rawProps);
  const options = Array.isArray(parsed.options)
    ? parsed.options.map(toRadixOption).filter((option): option is RadixSelectOption => option !== null)
    : [];

  const defaultOptions: RadixSelectOption[] = [
    { label: "First option", value: "first-option", description: "Example option one" },
    { label: "Second option", value: "second-option", description: "Example option two" },
  ];

  return {
    label: asString(parsed.label).trim() || "Choose an option",
    placeholder: asString(parsed.placeholder).trim() || "Select an option",
    size: normalizeSize(parsed.size),
    defaultValue: asString(parsed.defaultValue).trim() || undefined,
    options: options.length > 0 ? options : defaultOptions,
  };
}

function RadixSelectWidget({ props }: { props: RadixSelectProps }) {
  const initialValue = useMemo(() => {
    if (props.defaultValue && props.options.some((option) => option.value === props.defaultValue)) {
      return props.defaultValue;
    }
    return "";
  }, [props.defaultValue, props.options]);
  const [selectedValue, setSelectedValue] = useState(initialValue);
  const sizeClass = `cms-radix-select--${props.size}`;
  const selectedOption = props.options.find((option) => option.value === selectedValue) ?? null;
  const styleNonce = useMemo(() => readClientCspNonce(), []);

  return (
    <section className={`cms-module-radix-select ${sizeClass}`}>
      <label className="cms-module-radix-select__label">{props.label}</label>
      <Select.Root value={selectedValue} onValueChange={setSelectedValue}>
        <Select.Trigger className="cms-module-radix-select__trigger" aria-label={props.label}>
          <Select.Value placeholder={props.placeholder} />
          <Select.Icon className="cms-module-radix-select__icon">▾</Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Content className="cms-module-radix-select__content" position="popper" sideOffset={6}>
            <Select.Viewport className="cms-module-radix-select__viewport" nonce={styleNonce}>
              {props.options.map((option) => (
                <Select.Item
                  className="cms-module-radix-select__item"
                  key={option.value}
                  value={option.value}
                >
                  <Select.ItemText>{option.label}</Select.ItemText>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
      {selectedOption?.description ? (
        <p className="cms-module-radix-select__description">{selectedOption.description}</p>
      ) : null}
    </section>
  );
}

export const radixSelectModule: CmsModuleDefinition = {
  moduleKey: "radix-select",
  version: "1.0.0",
  provider: "radix",
  componentType: "form.select",
  supportsAsyncConfig: true,
  resolveProps: (rawProps: unknown): CmsModuleProps => resolveRadixSelectProps(rawProps),
  mount: (context) => {
    const root = createRoot(context.element);
    const props = resolveRadixSelectProps(context.props);
    root.render(<RadixSelectWidget props={props} />);
    return () => {
      root.unmount();
    };
  },
};
