import { useLocation, useNavigate } from "react-router-dom";

/** Keep tool tabs addressable and let the router guard unsaved configuration. */
export function useToolTab(
  basePath: string,
  defaultTab: string,
  configTabs: Record<string, string>,
  localTabs: string[] = [],
) {
  const location = useLocation();
  const navigate = useNavigate();
  const configTab = Object.entries(configTabs).find(([, path]) => path === location.pathname)?.[0];
  const requestedTab = new URLSearchParams(location.search).get("tab");
  const activeTab = configTab ?? (requestedTab && localTabs.includes(requestedTab) ? requestedTab : defaultTab);
  const setActiveTab = (tab: string) => {
    const path = configTabs[tab];
    navigate(path ?? (tab === defaultTab ? basePath : `${basePath}?tab=${encodeURIComponent(tab)}`));
  };
  return [activeTab, setActiveTab] as const;
}
