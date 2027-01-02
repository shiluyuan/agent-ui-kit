export interface McpAppManifest {
  readonly id: string;
  readonly title: string;
  readonly version: string;
  readonly entryResource: string;
  readonly capabilities?: readonly ("ui" | "resource" | "action")[];
}

export function validateMcpAppManifest(value: unknown): McpAppManifest {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new TypeError("Invalid MCP App manifest");
  const manifest = value as Record<string, unknown>;
  for (const key of ["id", "title", "version", "entryResource"])
    if (typeof manifest[key] !== "string" || !manifest[key].trim())
      throw new TypeError("Invalid MCP App " + key);
  if (manifest.capabilities !== undefined &&
      (!Array.isArray(manifest.capabilities) ||
       manifest.capabilities.some((item) => !["ui", "resource", "action"].includes(String(item)))))
    throw new TypeError("Invalid MCP App capabilities");
  return Object.freeze({
    id: manifest.id as string,
    title: manifest.title as string,
    version: manifest.version as string,
    entryResource: manifest.entryResource as string,
    ...(manifest.capabilities ? { capabilities: Object.freeze([...manifest.capabilities] as McpAppManifest["capabilities"]) } : {}),
  });
}
