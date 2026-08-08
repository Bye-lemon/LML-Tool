import { Link } from "react-router-dom";

export function SkipLink() {
  return (
    <Link
      to="#main-content"
      className="focus:bg-foreground focus:text-background focus-geist sr-only top-[var(--shell-titlebar-h,0px)] left-4 focus:not-sr-only focus:absolute focus:top-[calc(var(--shell-titlebar-h,0px)+0.5rem)] focus:z-[100] focus:rounded-md focus:px-4 focus:py-2"
    >
      跳到主内容
    </Link>
  );
}
