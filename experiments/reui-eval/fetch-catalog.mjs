import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const jobs = [
  ['kibo-tree','https://raw.githubusercontent.com/shadcnblocks/kibo/main/packages/tree/index.tsx'],
  ['kibo-combobox','https://raw.githubusercontent.com/shadcnblocks/kibo/main/packages/combobox/index.tsx'],
  ['prompt-input','https://raw.githubusercontent.com/ibelick/prompt-kit/main/components/prompt-kit/prompt-input.tsx'],
  ['prompt-message','https://raw.githubusercontent.com/ibelick/prompt-kit/main/components/prompt-kit/message.tsx'],
  ['magic-number','https://magicui.design/r/number-ticker.json'],
  ['magic-border','https://magicui.design/r/border-beam.json'],
  ['magic-shimmer','https://magicui.design/r/shimmer-button.json'],
  ['aceternity-spotlight','https://ui.aceternity.com/registry/spotlight.json'],
  ['aceternity-background','https://ui.aceternity.com/registry/background-beams.json'],
  ['coss-number','https://coss.com/ui/r/number-field.json'],
  ['coss-autocomplete','https://coss.com/ui/r/autocomplete.json'],
  ['dice-stepper','https://diceui.com/r/stepper.json'],
  ['dice-sortable','https://diceui.com/r/sortable.json'],
  ['animate-accordion','https://animate-ui.com/r/primitives-radix-accordion.json'],
];
const dir = new URL('./catalog-vendor/', import.meta.url);
await mkdir(dir, {recursive:true});
const manifest = [];
let cursor = 0;
await Promise.all(Array.from({length:3}, async () => {
  while (cursor < jobs.length) {
    const [id,url] = jobs[cursor++];
    let error;
    for (let attempt=0; attempt<2; attempt++) {
      try {
        const r = await fetch(url, {signal:AbortSignal.timeout(10000)});
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const raw = await r.text();
        const data = url.endsWith('.json') ? JSON.parse(raw) : {files:[{path:`${id}.tsx`,content:raw}]};
        if (!data.files?.length) throw new Error('No registry files');
        await writeFile(new URL(`${id}.snapshot.json`,dir),JSON.stringify(data,null,2));
        for(const [i,file] of data.files.entries()) {
          const name = i===0 ? id : `${id}-${i}`;
          const original = file.content;
          const source = original.replaceAll('"cn"','"@/lib/utils"').replaceAll('"@/components/ui/textarea"','"@/components/ui/textarea"');
          await writeFile(new URL(`${name}.tsx`,dir),source);
        }
        manifest.push({id,url,retrieved:'2026-10-20',sha256:createHash('sha256').update(raw).digest('hex'),files:data.files.map(f=>({path:f.path,bytes:Buffer.byteLength(f.content)})),dependencies:data.dependencies,registryDependencies:data.registryDependencies});
        console.log(JSON.stringify(manifest.at(-1))); error=null; break;
      } catch(e){error=e.message;}
    }
    if(error){manifest.push({id,url,error});console.log(JSON.stringify({id,error}));}
  }
}));
await writeFile(new URL('manifest.json',dir),JSON.stringify(manifest,null,2));
