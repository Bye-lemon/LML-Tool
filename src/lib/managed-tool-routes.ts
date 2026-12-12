import { SIDEBAR_NAV_GROUPS, type NavItemDef } from "./nav-groups";
import type { ToolId } from "./tools-constants";

/**
 * Compatibility lookup for route constants and title handling. Navigation
 * metadata lives in nav-groups.ts; this module only provides stable named
 * accessors for the managed routes.
 */
type ManagedRoute = NavItemDef & { group: string };

const routesById = new Map<string, ManagedRoute>(
  SIDEBAR_NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, { ...item, group: group.key }] as const)),
);

function route(id: string): ManagedRoute {
  const item = routesById.get(id);
  if (!item) throw new Error(`Missing navigation route: ${id}`);
  return item;
}

export const MANAGED_TOOL_ROUTES = {
  ec2: route("ec2"),
  netProxy: route("net-proxy"),
  netInterface: route("net-interface"),
  env: route("env"),
  ports: route("ports"),
  ssh: route("ssh-config"),
  portForward: route("port-forward"),
  nav: route("nav"),
  pdfViewer: route("pdf-viewer"),
  fileBase64: route("file-base64"),
  codeStats: route("code-stats"),
  imageGen: route("image-gen"),
  dshPlugins: route("dsh-plugins"),
} satisfies Record<string, ManagedRoute & { toolId: ToolId }>;

export const MANAGED_ROUTE_ENTRIES = Object.values(MANAGED_TOOL_ROUTES);
