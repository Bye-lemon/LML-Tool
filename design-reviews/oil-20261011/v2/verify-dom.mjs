import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
const root=path.dirname(fileURLToPath(import.meta.url));
const dom=new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),{url:'https://review.test/?page=home',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window,d=w.document;let callbacks=[];
w.setTimeout=(callback)=>{callbacks.push(callback);return callbacks.length};
w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
for(const file of ['catalog','pages-system','pages-assets','pages-tools','pages-settings','intents','app'])w.eval(fs.readFileSync(path.join(root,file+'.js'),'utf8'));
let checked=0;
for(const page of w.REVIEW_PAGES){w.navigate(page.id);assert(d.querySelector('main#content h1'),page.id);for(const b of [...d.querySelectorAll('#content .tabs > button')]){const match=b.getAttribute('onclick')?.match(/tab\(this,'([^']+)'\)/);if(!match)continue;const panel=d.getElementById(match[1]);w.tab(b,match[1]);assert.equal(panel.hidden,false,page.id+': '+match[1]);const host=panel.closest('.tab-workspace');for(const other of host.querySelectorAll('[data-tab-panel]'))if(other!==panel&&other.closest('.tab-workspace')===host)assert.equal(other.hidden,true,page.id+' stale sibling');checked++}}
w.navigate('pdf-viewer');for(const [index,page] of [3,5,8].entries()){const button=d.querySelector(`[onclick="toolsPdfSelect(${index},this)"]`);assert(button,'PDF annotation control');w.toolsPdfSelect(index,button);assert(d.getElementById('pdf-page-count').textContent.includes(String(page)), 'PDF page follows selection')}
w.navigate('minimax-transcribe');const zone=d.querySelector('.tools-drop');assert.equal(d.querySelector('input[type=file]').hidden,true);assert.equal(w.validateFiles([{name:'bad.exe',size:10}],zone),false);assert.equal(w.validateFiles([{name:'good.wav',size:51*1024*1024}],zone),false);assert.equal(w.validateFiles([{name:'good.wav',size:1*1024*1024}],zone),true);assert.equal(w.validateFiles([{name:'a.wav',size:10},{name:'b.wav',size:10}],zone),false);
w.navigate('settings-general');w.tab(d.querySelector('[onclick*="general-1"]'),'general-1');const auto=d.querySelector('#general-1 input[type=checkbox]');auto.checked=true;auto.dispatchEvent(new w.Event('change'));/* Inline events do not execute in outside-only mode, so test the real handler explicitly. */w.eval(auto.getAttribute('onchange').replaceAll('this.checked','true'));assert.equal(d.getElementById('start-minimized').disabled,false);
w.navigate('settings-data');const proxy=d.querySelector('input[name=download-proxy]');w.tab(d.querySelector('[onclick*="data-2"]'),'data-2');assert(d.getElementById('custom-proxy').hidden);
w.navigate('assets-models');const start=d.querySelector('button.primary');w.act('读取仓库文件',start);const status=d.querySelector('[data-status]');w.act('取消任务',start);const cancelled=status.textContent;callbacks.splice(0).forEach(c=>c());assert.equal(status.textContent,cancelled);assert.equal(start.disabled,false);
w.act('读取仓库文件',start);w.navigate('ports');callbacks.splice(0).forEach(c=>c());assert(d.querySelector('#content h1').textContent.includes('端口'));assert(!d.querySelector('#content').textContent.includes('读取仓库文件 · 本次演示已完成'));
w.act('结束进程',d.querySelector('#content button'));assert(d.getElementById('impact-dialog').open);assert(d.getElementById('impact-body').textContent.includes('全部监听端口'));w.confirmAction();assert(!d.getElementById('impact-dialog').open);
w.review();d.getElementById('review-note').value='保留端口与进程身份';w.saveNote();assert.equal(JSON.parse(w.localStorage.getItem('lml-review-v2-notes')).ports,'保留端口与进程身份');w.review();assert.equal(d.getElementById('review-note').value,'保留端口与进程身份');
Object.defineProperty(w.Storage.prototype,'setItem',{configurable:true,value(){throw Error('quota')}});d.getElementById('review-note').value='保存失败仍保留';w.saveNote();assert.equal(d.getElementById('review-note').value,'保存失败仍保留');assert(d.getElementById('note-status').textContent.includes('无法保存'));
const result={status:'PASS',pages:33,tab_switches:checked,checks:['nested tabs','PDF annotation linkage','file constraints','startup dependency','cancel stale response','navigate stale response','process impact preview','note save and reread','note save failure retains input']};fs.writeFileSync(path.join(root,'qa',`dom-verification-${process.argv[2]||'latest'}.json`),JSON.stringify(result,null,2));console.log(JSON.stringify(result));w.close();
