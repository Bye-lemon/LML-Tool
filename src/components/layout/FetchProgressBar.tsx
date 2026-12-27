import { useIsFetching } from "@tanstack/react-query";

/**
 * 顶部全局请求指示条：替代注入全局 DOM 的 nprogress。
 */
export function FetchProgressBar() {
  const fetchingCount = useIsFetching();
  if (fetchingCount <= 0) return null;
  return (
    <div className="fetch-progress-bar" role="progressbar" aria-label="正在加载数据" aria-busy="true">
      <div className="fetch-progress-bar-fill" />
    </div>
  );
}
