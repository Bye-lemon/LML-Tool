export function SkipLink() {
  return (
    <a
      href="#main-content"
      onClick={(event) => {
        event.preventDefault();
        document.getElementById("main-content")?.focus();
      }}
      className="focus:bg-primary focus:text-primary-foreground focus-windows sr-only top-[var(--shell-titlebar-h,0px)] left-4 focus:not-sr-only focus:absolute focus:top-[calc(var(--shell-titlebar-h,0px)+0.5rem)] focus:z-[100] focus:rounded-md focus:px-4 focus:py-2"
    >
      跳到主内容
    </a>
  );
}
