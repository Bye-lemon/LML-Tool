import { useEffect } from "react";
import { useIsFetching } from "@tanstack/react-query";
import NProgress from "nprogress";

NProgress.configure({ showSpinner: false, trickleSpeed: 120, minimum: 0.08 });

export function FetchProgressBar() {
  const fetchingCount = useIsFetching();

  useEffect(() => {
    if (fetchingCount > 0) {
      NProgress.start();
    } else {
      NProgress.done();
    }
  }, [fetchingCount]);

  return null;
}
