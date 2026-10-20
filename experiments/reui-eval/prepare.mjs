import { readFile, mkdir, writeFile } from "node:fs/promises";
const icons = new Set();
for (const name of ["filters", "cascader", "tree", "number-field", "stepper", "autocomplete", "sortable"]) {
  const data = JSON.parse(await readFile(new URL(`./upstream/${name}.json`, import.meta.url)));
  const dir = new URL(`./components/${["filters", "cascader"].includes(name) ? name + "/" : ""}`, import.meta.url);
  await mkdir(dir, { recursive: true });
  for (const file of data.files) {
    let source = file.content;
    source = source.replaceAll('import { Slot } from "radix-ui"', 'import * as Slot from "@radix-ui/react-slot"');
    source = source.replaceAll('from "@base-ui/react"', 'from "@base-ui/react/combobox"');
    source = source.replace(
      'import { Popover as PopoverPrimitive } from "@base-ui/react/combobox"',
      'import { Popover as PopoverPrimitive } from "@base-ui/react/popover"',
    );
    source = source
      .replaceAll('"@/components/ui/button"', '"@eval/button"')
      .replaceAll('"@/components/ui/dropdown-menu"', '"@eval/dropdown-menu"');
    await writeFile(new URL(file.path, dir), source);
    for (const match of file.content.matchAll(/lucide="([^"]+)"/g)) icons.add(match[1]);
  }
}
const list = [...icons].join(", ");
await writeFile(
  new URL("./icons.tsx", import.meta.url),
  `import type { ComponentProps } from 'react';
import { ${list} } from 'lucide-react';
const icons = { ${list} };
export function IconPlaceholder({lucide, tabler: _t, hugeicons: _h, phosphor: _p, remixicon: _r, ...props}: ComponentProps<typeof PlusIcon> & {lucide: string; tabler?: string; hugeicons?: string; phosphor?: string; remixicon?: string}) {
  const Icon = icons[lucide as keyof typeof icons] ?? PlusIcon;
  return <Icon {...props} />;
}
`,
);
