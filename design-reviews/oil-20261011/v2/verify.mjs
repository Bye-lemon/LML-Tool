import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=path.dirname(fileURLToPath(import.meta.url)), context={window:{}};
vm.createContext(context);
for(const file of ['catalog.js','pages-system.js','pages-assets.js','pages-tools.js','pages-settings.js','intents.js']) vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),context,{filename:file});
const w=context.window;
const pages=w.REVIEW_PAGES;
assert.equal(pages.length,33);
assert.equal(Object.keys(w.PAGE_RENDERERS).length,33);
const rendered=[];
for(const p of pages){const html=w.PAGE_RENDERERS[p.id]();assert(html.includes('<h1>'),p.id+' lacks page identity');assert(html.length>800,p.id+' incomplete');assert(w.PAGE_INTENTS[p.id],p.id+' lacks source function mapping');const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(ids.length,new Set(ids).size,p.id+' duplicate ids');const panels=[...html.matchAll(/data-tab-panel[^>]*id="([^"]+)"|id="([^"]+)"[^>]*data-tab-panel/g)].map(x=>x[1]||x[2]);for(const match of html.matchAll(/tab\(this,'([^']+)'\)/g))assert(ids.includes(match[1]),p.id+' missing target '+match[1]);rendered.push({id:p.id,html_bytes:html.length,panels:panels.length,structural_signature:html.replace(/<style>[\s\S]*?<\/style>/g,'').match(/<\/?(?:aside|section|article|table|textarea|pre|svg|canvas|details|h2)\b/g)?.join(' ')})}
assert.equal(new Set(rendered.map(p=>p.structural_signature)).size,33,'shared page skeleton detected');
const allGroups=w.REVIEW_GROUPS.map(x=>x.key);assert(!allGroups.includes('nlp'));assert(!allGroups.includes('visual'));
const result={status:'PASS',pages:33,unique_structures:new Set(rendered.map(p=>p.structural_signature)).size,local_workspaces:rendered.reduce((s,p)=>s+p.panels,0),rendered};
fs.mkdirSync(path.join(root,'qa'),{recursive:true});fs.writeFileSync(path.join(root,'qa',`verification-${process.argv[2]||'latest'}.json`),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,pages:result.pages,unique_structures:result.unique_structures,local_workspaces:result.local_workspaces}));
