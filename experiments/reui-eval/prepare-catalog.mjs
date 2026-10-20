import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('./catalog-vendor/',import.meta.url);
for (const id of ['coss-input','coss-scroll']) {
  const url = `https://coss.com/ui/r/${id==='coss-input'?'input':'scroll-area'}.json`;
  const r = await fetch(url,{signal:AbortSignal.timeout(15000)});
  if (!r.ok) throw new Error(`${id}: ${r.status}`);
  const data = await r.json();
  await writeFile(new URL(`${id}.snapshot.json`,root),JSON.stringify(data,null,2));
  await writeFile(new URL(`${id}.tsx`,root),data.files[0].content);
}
for(const id of ['coss-input','coss-scroll','coss-number','coss-autocomplete','dice-stepper']) {
  const file = new URL(`${id}.tsx`,root);
  let source = await readFile(file,'utf8');
  source=source.replaceAll('@/registry/default/lib/utils','@/lib/utils').replaceAll('@/registry/default/ui/label','@/components/ui/label').replaceAll('@/registry/default/ui/input','./coss-input').replaceAll('@/registry/default/ui/scroll-area','./coss-scroll').replaceAll('@/registry/bases/base/ui/direction','./direction').replaceAll('@/registry/icons/icon-placeholder','../icons');
  await writeFile(file,source);
}
console.log('Catalog support sources prepared');
