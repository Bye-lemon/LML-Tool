import { mkdir, writeFile } from "node:fs/promises";
const names = ["filters", "cascader", "tree", "number-field", "stepper", "autocomplete", "sortable"];
await mkdir(new URL("./upstream/", import.meta.url), { recursive: true });
await Promise.all(
  names.map(async (name) => {
    const url = `https://reui.io/r/radix-nova/${name}.json`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    const data = await response.json();
    await writeFile(new URL(`./upstream/${name}.json`, import.meta.url), JSON.stringify(data, null, 2));
    console.log(
      JSON.stringify({
        name,
        deps: data.dependencies,
        registry: data.registryDependencies,
        files: data.files.map((f) => ({ path: f.path, size: f.content.length })),
      }),
    );
  }),
);
