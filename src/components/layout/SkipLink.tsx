import { Link } from "react-router-dom";

export function SkipLink() {
  return (
    <Link
      to="#main-content"
      className="focus:bg-primary focus:text-primary-foreground focus:ring-ring sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:rounded-md focus:px-4 focus:py-2 focus:ring-2 focus:outline-none"
    >
      跳到主内容
    </Link>
  );
}
