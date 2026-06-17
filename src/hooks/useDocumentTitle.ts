import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { getRouteTitle } from "@/lib/routes";

const APP_NAME = "lml-tool";

export function useDocumentTitle() {
  const { pathname } = useLocation();

  useEffect(() => {
    const page = getRouteTitle(pathname);
    document.title = page ? `${page} · ${APP_NAME}` : APP_NAME;
  }, [pathname]);
}
