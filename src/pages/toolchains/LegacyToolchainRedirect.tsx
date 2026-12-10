import { Navigate, useLocation } from "react-router-dom";

/** Keeps the three former entries as deep links into the merged workbench. */
export function LegacyToolchainRedirect({ tab }: { tab: "tools" | "sources" }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  params.set("tab", tab);
  return <Navigate to={`/toolchains?${params.toString()}`} replace />;
}
