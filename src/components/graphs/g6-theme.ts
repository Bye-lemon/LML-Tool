/** Canvas colors resolved from Fluent tokens, including browser-supported oklch colors. */
export function g6Palette(host: HTMLElement) {
  const probe = document.createElement("span");
  host.append(probe);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  if (!context) {
    probe.remove();
    throw new Error("无法初始化图形画布。");
  }
  const color = (token: string) => {
    probe.style.color = `var(${token})`;
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(probe).color;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `rgb(${r},${g},${b})`;
  };
  const result = {
    text: color("--foreground"),
    fill: color("--card"),
    line: color("--border"),
    active: color("--primary"),
    muted: color("--muted-foreground"),
    danger: color("--destructive"),
    warning: color("--warning"),
  };
  probe.remove();
  return result;
}

export type G6Palette = ReturnType<typeof g6Palette>;
