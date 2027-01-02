import type { JsonValue } from "../core/runtime-to-ui.js";

export interface SurfaceComponentDefinition {
  readonly name: string;
  readonly acceptsChildren?: boolean;
  readonly validateProps?: (props: Readonly<Record<string, JsonValue>>) => boolean;
}

export interface SurfaceCatalog {
  readonly id: string;
  readonly version: string;
  readonly components: ReadonlyMap<string, SurfaceComponentDefinition>;
}

function safeName(value: string, label: string) {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value))
    throw new TypeError("Invalid " + label);
}

function safeCatalogId(value: string) {
  if (typeof value !== "string" || !/^\S.{0,511}$/.test(value) ||
      /[\u0000-\u001f\u007f]/.test(value))
    throw new TypeError("Invalid catalog id");
}

export function createSurfaceCatalog(
  id: string,
  components: readonly SurfaceComponentDefinition[],
  version = "1.0",
): SurfaceCatalog {
  safeCatalogId(id);
  if (!/^\d+\.\d+$/.test(version)) throw new TypeError("Invalid catalog version");
  const entries = new Map<string, SurfaceComponentDefinition>();
  for (const component of components) {
    safeName(component.name, "component name");
    if (entries.has(component.name)) throw new TypeError("Duplicate surface component");
    entries.set(component.name, Object.freeze({ ...component }));
  }
  if (!entries.size) throw new TypeError("A surface catalog needs components");
  return Object.freeze({ id, version, components: entries });
}

const basicComponents: readonly SurfaceComponentDefinition[] = [
  { name: "Text" },
  { name: "TextField" },
  { name: "ChoicePicker" },
  { name: "Button" },
  { name: "Column", acceptsChildren: true },
  { name: "Row", acceptsChildren: true },
  { name: "Card", acceptsChildren: true },
  { name: "Image" },
  { name: "Divider" },
];

export const basicSurfaceCatalog = createSurfaceCatalog("basic", basicComponents);
export const a2uiBasicSurfaceCatalog = createSurfaceCatalog(
  "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json",
  basicComponents,
);
