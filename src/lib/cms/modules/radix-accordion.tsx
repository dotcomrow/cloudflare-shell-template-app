"use client";

import * as Accordion from "@radix-ui/react-accordion";
import { createRoot } from "react-dom/client";
import type { CmsModuleDefinition, CmsModuleProps } from "./contract";
import { normalizeModuleProps } from "./contract";

type RadixAccordionItem = {
  value: string;
  title: string;
  content: string;
};

type RadixAccordionProps = {
  label: string;
  type: "single" | "multiple";
  collapsible: boolean;
  items: RadixAccordionItem[];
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

function toAccordionItem(value: unknown): RadixAccordionItem | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  const itemValue = asString(candidate.value).trim();
  const itemTitle = asString(candidate.title).trim();
  const itemContent = asString(candidate.content).trim();
  if (!itemValue || !itemTitle) return null;
  return {
    value: itemValue,
    title: itemTitle,
    content: itemContent,
  };
}

function resolveRadixAccordionProps(rawProps: unknown): RadixAccordionProps {
  const parsed = normalizeModuleProps(rawProps);
  const type = asString(parsed.type).trim().toLowerCase() === "multiple" ? "multiple" : "single";
  const accordionItems = Array.isArray(parsed.items)
    ? parsed.items.map(toAccordionItem).filter((item): item is RadixAccordionItem => item !== null)
    : [];
  const defaultItems: RadixAccordionItem[] = [
    { value: "item-1", title: "Section 1", content: "Accordion section one content." },
    { value: "item-2", title: "Section 2", content: "Accordion section two content." },
  ];
  return {
    label: asString(parsed.label).trim() || "Accordion",
    type,
    collapsible: asBoolean(parsed.collapsible, true),
    items: accordionItems.length > 0 ? accordionItems : defaultItems,
  };
}

function RadixAccordionWidget({ props }: { props: RadixAccordionProps }) {
  return (
    <section className="cms-module-radix-accordion">
      <p className="cms-module-radix-accordion__label">{props.label}</p>
      <Accordion.Root
        className="cms-module-radix-accordion__root"
        type={props.type}
        collapsible={props.type === "single" ? props.collapsible : undefined}
      >
        {props.items.map((item) => (
          <Accordion.Item key={item.value} value={item.value} className="cms-module-radix-accordion__item">
            <Accordion.Header className="cms-module-radix-accordion__header">
              <Accordion.Trigger className="cms-module-radix-accordion__trigger">
                {item.title}
              </Accordion.Trigger>
            </Accordion.Header>
            <Accordion.Content className="cms-module-radix-accordion__content">
              {item.content}
            </Accordion.Content>
          </Accordion.Item>
        ))}
      </Accordion.Root>
    </section>
  );
}

export const radixAccordionModule: CmsModuleDefinition = {
  moduleKey: "radix-accordion",
  version: "1.0.0",
  provider: "radix",
  componentType: "layout.accordion",
  supportsAsyncConfig: true,
  resolveProps: (rawProps: unknown): CmsModuleProps => resolveRadixAccordionProps(rawProps),
  mount: (context) => {
    const root = createRoot(context.element);
    const props = resolveRadixAccordionProps(context.props);
    root.render(<RadixAccordionWidget props={props} />);
    return () => {
      root.unmount();
    };
  },
};
