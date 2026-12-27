import { Navigate, useSearchParams } from "react-router-dom";

/** Compatibility for bookmarks from the former tab-based Asset Center. */
export default function AssetCenterPage() {
  const [params] = useSearchParams();
  const tab = params.get("tab");
  return (
    <Navigate
      to={tab === "images" ? "/assets/images" : tab === "store" ? "/proxy-convert?source=store" : "/assets/models"}
      replace
    />
  );
}
