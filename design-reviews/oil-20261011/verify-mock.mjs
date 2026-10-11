import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import path from 'node:path';
const root=String.raw`C:\Users\Administrator\.codex\visualizations\2026\10\11\01a12916-bca2-7f33-9e9a-67e79e1474f1\lml-review\dist`;
let factory;
const timers=new Map();let timerId=0;
const storage=new Map();
const context={console,URLSearchParams,location:{search:''},history:{pushState(){}},window:{addEventListener(){}},document:{addEventListener(_,cb){cb()},querySelector(){return {scrollTop:0,focus(){}}}},Alpine:{data(_,f){factory=f}},localStorage:{getItem(k){return storage.get(k)||null},setItem(k,v){storage.set(k,v)}},setInterval(cb){timers.set(++timerId,cb);return timerId},clearInterval(id){timers.delete(id)},setTimeout(){return 0},clearTimeout(){},btoa(v){return Buffer.from(v,'binary').toString('base64')},unescape,encodeURIComponent};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root,'catalog.js'),'utf8'),context);
vm.runInContext(fs.readFileSync(path.join(root,'app.js'),'utf8'),context);
function create(){const app=factory();app.$watch=()=>{};app.$nextTick=cb=>cb();app.init();return app}
const app=create();
assert.equal(app.pages.length,33);
assert.equal(new Set(app.pages.map(p=>p.path)).size,33);
assert(!app.groups.some(g=>['visual','nlp'].includes(g.key)));
let tabCount=0;
for(const p of app.pages){app.navigate(p.id,false);assert.equal(app.pageId,p.id);for(const t of app.tabs){app.subtab=t;assert(app.page.rows.length>0);assert.equal(app.page.fields.length,3);tabCount++}}
app.navigate('assets-models',false);app.subtab='模型';app.selection=2;app.filter='model';assert.equal(app.filteredRows[0].index,2);
app.run();const stale=timers.get(app.timer);app.setState('cancelled');const progress=app.progress;stale();assert.equal(app.state,'cancelled');assert.equal(app.progress,progress);assert.equal(timers.size,0);
app.run();const old=timers.get(app.timer);app.run();old();assert.equal(app.progress,0);assert.equal(timers.size,1);
app.navigate('ports',false);for(let i=0;i<20;i++)old();assert.equal(app.state,'idle');assert.equal(timers.size,0);
app.navigate('file-base64',false);app.text='原始输入';app.form[0]='编码';app.run();for(let i=0;i<12;i++)for(const cb of [...timers.values()])cb();assert.equal(app.state,'done');const result=app.resultText;app.text='后续修改';assert.equal(app.resultText,result);assert(app.stateDetail.includes('输入已修改'));assert.equal(timers.size,0);
app.navigate('ports',false);app.navigate('file-base64',false);assert.equal(app.text,'后续修改');assert.equal(app.resultText,result);
app.navigate('home',false);app.start();assert.equal(app.confirm,true);assert.equal(app.state,'idle');app.confirm=false;
app.navigate('pdf-viewer',false);app.validateFile([{name:'wrong.mp3'}]);assert.equal(app.fileName,'');app.validateFile([{name:'first.pdf'},{name:'second.pdf'}]);assert.equal(app.fileName,'');app.validateFile([{name:'valid.pdf'}]);assert.equal(app.fileName,'valid.pdf');
app.notes['ports-ui']='危险操作需保留影响清单';app.saveNotes();const reload=create();assert.equal(reload.notes['ports-ui'],'危险操作需保留影响清单');context.localStorage.setItem=()=>{throw new Error('quota')};app.notes['ports-ui']='保留修改';app.saveNotes();assert(app.noteStatus.includes('保存失败'));assert.equal(app.notes['ports-ui'],'保留修改');
const coverage=JSON.parse(fs.readFileSync(path.join(root,'coverage.json'),'utf8'));assert.equal(coverage.count,33);for(const page of coverage.pages){assert(page.source_lines>0);assert.equal(page.baseline_visual_verified,false)}
for(const file of ['vendor/alpine.min.js','style.css','app.js','catalog.js','oil-ui-review.md','oil-motion-review.md','coverage.json'])assert(fs.existsSync(path.join(root,file)),file);
console.log(JSON.stringify({result:'PASS',pages:33,tabWorkspaces:tabCount,checks:['excluded scopes','all page and tab models','filtered object identity','cancel rejects late writes','rapid rerun rejects old task','route change cancels','result keeps completed input snapshot','route return restores draft','impact preview before run','shared file validation','notes persist and reread','save failure preserves notes','source coverage and asset references']},null,2));
