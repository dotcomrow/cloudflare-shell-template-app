"use client";

import { useMemo } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import { createRoot } from "react-dom/client";
import type { CmsModuleDefinition, CmsModuleProps } from "./contract";
import { normalizeModuleProps } from "./contract";

type RadixTabItem = {
  value: string;
  label: string;
  content: string;
};

type RadixTabsProps = {
  label: string;
  defaultValue?: string;
  items: RadixTabItem[];
};

function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return "";
}

function toTabItem(value: unknown): RadixTabItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const itemValue = asString(candidate.value).trim();
  const itemLabel = asString(candidate.label).trim();
  const content = asString(candidate.content).trim();
  if (!itemValue || !itemLabel) return null;
  return {
    value: itemValue,
    label: itemLabel,
    content,
  };
}

function resolveRadixTabsProps(rawProps: unknown): RadixTabsProps {
  const parsed = normalizeModuleProps(rawProps);
  const tabItems = Array.isArray(parsed.items)
    ? parsed.items.map(toTabItem).filter((item): item is RadixTabItem => item !== null)
    : [];
  const defaultItems: RadixTabItem[] = [
    { value: "overview", label: "Overview", content: "Overview content" },
    { value: "details", label: "Details", content: "Details content" },
  ];
  const items = tabItems.length > 0 ? tabItems : defaultItems;
  const defaultValue = asString(parsed.defaultValue).trim();
  return {
    label: asString(parsed.label).trim() || "Tabs",
    defaultValue: items.some((item) => item.value === defaultValue) ? defaultValue : items[0]?.value,
    items,
  };
}

function RadixTabsWidget({ props }: { props: RadixTabsProps }) {
  const tabList = useMemo(() => props.items, [props.items]);
  return (
    <section className="cms-module-radix-tabs">
      <p className="cms-module-radix-tabs__label">{props.label}</p>
      <Tabs.Root defaultValue={props.defaultValue} className="cms-module-radix-tabs__root">
        <Tabs.List className="cms-module-radix-tabs__list" aria-label={props.label}>
          {tabList.map((item) => (
            <Tabs.Trigger key={item.value} value={item.value} className="cms-module-radix-tabs__trigger">
              {item.label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {tabList.map((item) => (
          <Tabs.Content key={item.value} value={item.value} className="cms-module-radix-tabs__content">
            {item.content}
          </Tabs.Content>
        ))}
      </Tabs.Root>
    </section>
  );
}

export const radixTabsModule: CmsModuleDefinition = {
  moduleKey: "radix-tabs",
  version: "1.0.0",
  provider: "radix",
  componentType: "navigation.tabs",
  supportsAsyncConfig: true,
  resolveProps: (rawProps: unknown): CmsModuleProps => resolveRadixTabsProps(rawProps),
  mount: (context) => {
    const root = createRoot(context.element);
    const props = resolveRadixTabsProps(context.props);
    root.render(<RadixTabsWidget props={props} />);
    return () => {
      root.unmount();
    };
  },
};
