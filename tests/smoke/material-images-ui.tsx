import { createRoot } from "react-dom/client";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { TooltipProvider } from "@/components/ui/tooltip";
import MaterialsPage from "@/pages/MaterialsPage";
import type {
  MaterialImage,
  MaterialImageSearchRequest,
  MaterialItem,
  MaterialLogo,
  MaterialLogoSearchRequest,
} from "@/lib/generated/specta-bindings";
import "@/index.css";

// Browser layout fixture only. No public search, file writes, or native actions.
const samples: MaterialImage[] = ["森林与湖泊", "海岸线", "城市建筑", "远山与天空", "绿色纹理", "暖色室内"].map(
  (title, index) => ({
    id: `12345678-1234-4567-89ab-${String(index + 1).padStart(12, "0")}`,
    title,
    creator: "Layout fixture",
    creatorUrl: "https://unsplash.com/@fixture?utm_source=lml-tool&utm_medium=referral",
    sourceUrl: "https://unsplash.com/photos/fixture",
    originalUrl: "https://example.com/fixture.png",
    thumbnailUrl: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"><rect width="600" height="400" fill="${["#bed1c6", "#b5d5e1", "#dacdbd", "#c9d3de", "#afc3b6", "#d4b997"][index]}"/><circle cx="440" cy="90" r="40" fill="#fff" opacity=".6"/><path d="M0 310 170 150 320 300 450 210 600 350V400H0Z" fill="#344c42" opacity=".65"/><path d="M0 360 230 270 470 370 600 310V400H0Z" fill="#566d65"/></svg>`)}`,
    provider: "layout-fixture",
    source: "layout-fixture",
    width: 3000,
    height: 2000,
    previewUrl: "",
    license: "unsplash",
    licenseVersion: "",
    licenseUrl: "https://unsplash.com/license",
    attribution: `${title} by Layout fixture`,
    retrievedAt: "2026-09-30T00:00:00Z",
    downloadAllowed: true,
    restriction: null,
  }),
);
for (const sample of samples) sample.previewUrl = sample.thumbnailUrl;
const icon: MaterialItem = {
  asset: { collection: "lucide", revision: "a".repeat(64), name: "search" },
  version: "fixture",
  svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="10" cy="10" r="6" stroke="currentColor" fill="none" stroke-width="2"/><path d="m15 15 6 6" stroke="currentColor" stroke-width="2"/></svg>',
  width: 24,
  height: 24,
  style: "outline",
  license: "ISC + Feather MIT",
  sourceUrl: "https://icon-sets.iconify.design/lucide/search/",
};
mockWindows("main");
const icons: MaterialItem[] = ["search", "settings", "download", "folder", "file", "home", "user", "calendar"].map(
  (name) => ({ ...icon, asset: { ...icon.asset, name } }),
);
const fixtureLogos: MaterialLogo[] = ["GitHub", "OpenAI", "Claude", "Figma", "Microsoft", "Vercel"].map(
  (name, index) => {
    const color = ["#202020", "#00856a", "#d97757", "#a259ff", "#0078d4", "#202020"][index];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="64" viewBox="0 0 96 64"><path fill="${color}" d="M48 4 76 32 48 60 20 32Z"/><circle cx="48" cy="32" r="10" fill="white"/></svg>`;
    return {
      asset: {
        source: ["svgl", "svg-logos", "lobehub"][index % 3],
        revision: "b".repeat(64),
        id: String(index).repeat(64),
        contentHash: null,
      },
      name,
      variant: "图形 · 界面样本",
      theme: "any",
      previewUrl: `data:image/svg+xml,${encodeURIComponent(svg)}`,
      brandUrl: "https://example.com",
      guidelinesUrl: null,
      integrity: null,
    };
  },
);
if (new URLSearchParams(window.location.search).get("logos") === "dense") {
  const baseLogos = [...fixtureLogos];
  for (let index = baseLogos.length; index < 120; index++) {
    const base = baseLogos[index % baseLogos.length];
    fixtureLogos.push({
      ...base,
      asset: { ...base.asset, id: index.toString(16).padStart(64, "0") },
      name: `品牌样本 ${String(index + 1).padStart(3, "0")}`,
    });
  }
}
if (new URLSearchParams(window.location.search).get("icons") === "dense") {
  const baseIcons = [...icons];
  for (let index = baseIcons.length; index < 49; index++) {
    const base = baseIcons[index % baseIcons.length];
    icons.push({ ...base, asset: { ...base.asset, name: `icon-fixture-${index + 1}` } });
  }
}
mockIPC(async (command, payload) => {
  if (["materials_search", "materials_logos_search", "materials_images_search"].includes(command))
    await new Promise((resolve) => setTimeout(resolve, 300));
  if (command === "materials_search") {
    const request = (payload as { request: { offset: number; limit: number } }).request;
    return {
      items: icons.slice(request.offset, request.offset + request.limit),
      total: icons.length,
      offset: request.offset,
      expandedQueries: [],
      collections: [],
    };
  }
  if (command === "materials_logos_search") {
    const request = (payload as { request: MaterialLogoSearchRequest }).request;
    const items = fixtureLogos.filter(
      (i) =>
        (request.source === "all" || request.source === i.asset.source) &&
        i.name.toLowerCase().includes(request.query.toLowerCase()),
    );
    return {
      items: items.slice(request.offset, request.offset + request.limit),
      total: items.length,
      offset: request.offset,
      sources: [
        {
          id: "svgl",
          name: "Svgl",
          url: "https://svgl.app",
          license: "MIT",
          licenseUrl: "https://github.com/pheralb/svgl/blob/main/LICENSE",
          count: 1066,
          excludedCount: 2,
          cachedAt: "2026-09-30",
          error: null,
        },
        {
          id: "svg-logos",
          name: "SVG Logos",
          url: "https://svglogos.dev",
          license: "CC0-1.0",
          licenseUrl: "https://github.com/gilbarbara/logos/blob/master/LICENSE.txt",
          count: 1800,
          excludedCount: 0,
          cachedAt: "2026-09-30",
          error: null,
        },
        {
          id: "lobehub",
          name: "LobeHub Icons",
          url: "https://icons.lobehub.com",
          license: "MIT",
          licenseUrl: "https://github.com/lobehub/lobe-icons/blob/master/LICENSE",
          count: 950,
          excludedCount: 0,
          cachedAt: "2026-09-30",
          error: null,
        },
      ],
    };
  }
  if (command === "materials_logos_prepare") {
    const selected = (payload as { asset: MaterialLogo["asset"] }).asset;
    const logo = fixtureLogos.find((i) => i.asset.id === selected.id)!;
    return {
      asset: { ...selected, contentHash: "c".repeat(64) },
      svg: decodeURIComponent(logo.previewUrl.split(",")[1]),
      width: 96,
      height: 64,
    };
  }
  if (command === "materials_logos_download") return null;
  if (command === "materials_logos_copy_png") return null;
  if (command === "materials_images_search") {
    const request = (payload as { request: MaterialImageSearchRequest }).request;
    if (request.query === "等待查询") return new Promise(() => {});
    return {
      items: samples,
      page: request.page,
      pageCount: 3,
      resultCount: 60,
      filteredCount: 0,
      searchQuery: request.query,
      cached: false,
      retrievedAt: "2026-09-30T00:00:00Z",
      remainingRequests: 48,
      requestLimit: 50,
    };
  }
  if (command === "materials_images_export") return null;
  if (command === "materials_images_source_status") return true;
  if (command === "materials_images_set_access_key" || command === "materials_images_remove_access_key") return null;
  if (command === "materials_cancel") return true;
  return null;
});
createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <div className="text-muted-foreground border-b px-4 py-2 text-xs">
      界面验收 · 样本数据，未连接搜索服务或原生保存
    </div>
    <div
      className="mx-auto w-full"
      style={new URLSearchParams(window.location.search).get("width") === "500" ? { maxWidth: 500 } : undefined}
    >
      <MaterialsPage />
    </div>
  </TooltipProvider>,
);
