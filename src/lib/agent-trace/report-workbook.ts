import { emptyNativeCost, type NativeCost } from "./native-pricing";
import type { TraceAnalysis, TraceExplorer, TraceFamily, TraceInsights, TraceTool } from "@/lib/generated/ipc-types";
import { traceApi } from "./api";
import { renderTraceReport } from "./report";
import { save } from "@tauri-apps/plugin-dialog";
import { syncFileSaveAllowlist, writeTextToFile } from "@/lib/tauri-commands";

export interface TraceReportOptions {
  includeFamily: boolean;
  includePreviews: boolean;
}
export interface TraceWorkbook {
  analysis: TraceAnalysis;
  explorer: TraceExplorer;
  insights: TraceInsights;
  family: TraceFamily | null;
  previews: TraceTool[];
  warnings: string[];
}
export const REPORT_ENTRY_LIMIT = 20000;

export async function collectTraceWorkbook(
  analysis: TraceAnalysis,
  turnId: string | null,
  options: TraceReportOptions,
  progress: (message: string) => void,
  signal?: AbortSignal,
): Promise<TraceWorkbook> {
  const check = () => {
    if (signal?.aborted) throw new Error("导出已取消");
  };
  check();
  progress("建立报告快照…");
  const family = options.includeFamily ? await traceApi.family(analysis.session.id) : null;
  const snapshot = await traceApi.analyze(analysis.session.id, turnId);
  const warnings: string[] = [];
  const request = { sessionId: snapshot.session.id, turnId, offset: 0, limit: 1000, start: null, end: null };
  const explorer = await traceApi.explorer(request);
  while (explorer.entries.length < Math.min(explorer.total, REPORT_ENTRY_LIMIT)) {
    check();
    progress(`收集轨迹 ${explorer.entries.length} / ${Math.min(explorer.total, REPORT_ENTRY_LIMIT)}…`);
    const page = await traceApi.explorer({ ...request, offset: explorer.entries.length });
    if (page.entries.length === 0) throw new Error("轨迹分页在导出期间发生变化，请重试");
    explorer.entries.push(...page.entries);
  }
  if (explorer.total > REPORT_ENTRY_LIMIT)
    warnings.push(
      `当前范围共 ${explorer.total} 条轨迹事件，报告保留前 ${REPORT_ENTRY_LIMIT} 条。汇总指标仍覆盖全范围；可选择更小的 Turn 导出其余轨迹。`,
    );
  check();
  progress("收集诊断与耗时分布…");
  const insightRequest = { sessionId: snapshot.session.id, turnId, offset: 0, limit: 500, kind: null, query: null };
  const insights = await traceApi.insights(insightRequest);
  while (insights.findings.length < Math.min(insights.total, 2000)) {
    check();
    const page = await traceApi.insights({ ...insightRequest, offset: insights.findings.length });
    if (!page.findings.length) throw new Error("诊断分页在导出期间发生变化，请重试");
    insights.findings.push(...page.findings);
  }
  if (insights.total > 2000) warnings.push(`诊断共有 ${insights.total} 条，报告保留前 2000 条；完整分类数量仍保留。`);
  let previews: TraceTool[] = [];
  if (options.includePreviews) {
    progress("收集工具参数与结果预览…");
    const first = await traceApi.tools({ ...insightRequest, limit: 500 });
    previews = first.items;
    while (previews.length < Math.min(first.total, 1000)) {
      check();
      const page = await traceApi.tools({ ...insightRequest, limit: 500, offset: previews.length });
      if (!page.items.length) break;
      previews.push(...page.items);
    }
    if (first.total > 1000)
      warnings.push("参数与结果预览最多附带前 1000 次工具调用；每个字段沿用索引中的 4000 字符预览上限。");
  }
  check();
  const latest = await traceApi.analyze(snapshot.session.id, turnId);
  if (latest.revision !== snapshot.revision)
    throw new Error("收集期间源日志已更新，已停止导出以避免混合不同快照。请等待本次执行结束或导入静态日志后重试。");
  return { analysis: snapshot, explorer, insights, family, previews, warnings };
}

const safeJson = (value: unknown) =>
  JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function renderTraceWorkbook(
  bundle: TraceWorkbook,
  scope: string,
  options: TraceReportOptions,
  cost: NativeCost = emptyNativeCost,
): string {
  const names = new Map(bundle.analysis.summary.toolGroups.map((g, i) => [g.name, `工具 ${i + 1}`]));
  const turns = new Map(bundle.analysis.turns.map((t, i) => [t.id, `Turn ${i + 1}`]));
  const label = (name: string) => (options.includePreviews ? name : (names.get(name) ?? "工具"));
  const entries = bundle.explorer.entries.map((e, i) => ({
    id: `event-${i}`,
    kind: e.kind,
    label: e.kind === "tool" ? label(e.label) : e.kind === "usage" ? "模型用量" : e.label,
    turn: turns.get(e.turnId) ?? "未归因",
    line: e.line,
    resultLine: e.resultLine,
    start: e.start,
    end: e.end,
    category: e.category,
    status: e.status,
    tokens: e.tokens,
    contextTokens: e.contextTokens,
    contextWindow: e.contextWindow,
  }));
  const family = bundle.family
    ? {
        nodes: bundle.family.nodes.map((n, i) => ({
          id: `agent-${i}`,
          label: `Agent ${i + 1}`,
          indexed: n.indexed,
          tokens: n.tokens.input + n.tokens.output,
          intervals: n.intervals.map((v, j) => ({
            start: v.start,
            end: v.end,
            completed: v.completed,
            label: `Turn ${j + 1}`,
          })),
        })),
        edges: bundle.family.edges.map((e) => ({
          from: bundle.family!.nodes.findIndex((n) => n.session.id === e.from),
          to: bundle.family!.nodes.findIndex((n) => n.session.id === e.to),
          kind: e.kind,
          line: e.line,
          start: e.start,
          end: e.end,
        })),
        total: bundle.family.totalSessions,
        unmatched: bundle.family.unmatchedTargets,
      }
    : null;
  const payload = {
    start: bundle.explorer.start,
    end: bundle.explorer.end,
    entries,
    findings: bundle.insights.findings.map((f) => ({
      kind: f.kind,
      title: f.title,
      detail: f.detail,
      confidence: f.confidence,
      start: f.start,
      end: f.end,
      lines: f.lines,
    })),
    durations: bundle.insights.durations.map((g) => ({
      ...g,
      name: label(g.name),
      points: g.points.map((p) => ({
        line: p.line,
        start: p.start,
        end: p.end,
        durationMs: p.durationMs,
        status: p.status,
      })),
    })),
    sources: bundle.insights.contextSources,
    family,
    previews: options.includePreviews
      ? bundle.previews.map((p) => ({
          line: p.callLine,
          resultLine: p.resultLine,
          arguments: p.arguments,
          result: p.result,
          truncated: p.truncated,
        }))
      : [],
  };
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const base = renderTraceReport(bundle.analysis, scope, cost).replace(
    "style-src 'unsafe-inline'",
    `style-src 'unsafe-inline'; script-src 'nonce-${nonce}'`,
  );
  const extra = `<style>.trace-nav,.trace-controls{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}.trace-nav a,button,input,select{font:inherit}button,select,input{background:#323232;color:#ffffff;border:1px solid #939393;border-radius:5px;padding:6px 10px}button{cursor:pointer}button:hover,button:focus-visible{border-color:#60cdff}input[type=range]{padding:0;flex:1;min-width:180px}.trace-scroll{overflow:auto;max-height:520px;border:1px solid #414141;border-radius:8px}.trace-warn{border:1px solid #fce100;padding:12px;color:#fce100}.trace-card{border:1px solid #414141;border-radius:8px;padding:12px;margin:10px 0}.trace-detail{white-space:pre-wrap;overflow-wrap:anywhere;max-height:320px;overflow:auto;padding:12px;background:#202020}.trace-list button{display:flex;width:100%;justify-content:space-between;gap:12px;text-align:left;margin:4px 0}.trace-small{font-size:12px;color:#c5c5c5}#trace-chart{display:block;min-width:760px;width:100%}.trace-active{outline:2px solid #60cdff}section[id]{scroll-margin-top:16px}@media print{button,input,select,.trace-nav{display:none}.trace-scroll{max-height:none}.trace-detail{background:white}.trace-card{break-inside:avoid}}</style>
    <section id="interactive-trace"><h2>交互轨迹报告</h2><p class="trace-small">所有图表与交互均在此文件内运行，无外部脚本或网络请求。${options.includePreviews ? "已附带工具参数与结果预览，可能包含敏感信息。" : "工具名称已替换为编号，不包含参数、结果、会话标识或源路径。"}证据行号指向原始日志；未附带完整源文件。</p>
    ${bundle.warnings.map((w) => `<p class="trace-warn">${escape(w)}</p>`).join("")}
    <nav class="trace-nav"><a href="#interactive-trace">统一时间轴</a><a href="#trace-distributions">耗时分布</a><a href="#trace-findings">诊断链</a><a href="#trace-family">Agent 关系</a><a href="#trace-sources">文本来源</a></nav>
    <div class="trace-controls"><button id="trace-left">向前</button><button id="trace-right">向后</button><button id="trace-in">放大</button><button id="trace-out">缩小</button><button id="trace-reset">全范围</button><button id="trace-play">回放</button><select id="trace-speed" aria-label="回放速度"><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select><select id="trace-filter" aria-label="事件筛选"><option value="">全部事件</option><option value="failed">失败 / 错误</option><option value="tool">工具</option><option value="usage">用量</option><option value="compaction">压缩</option></select></div>
    <div class="trace-scroll"><svg id="trace-chart" role="group" aria-label="统一时间轴"></svg></div><div class="trace-controls"><label for="trace-cursor">共享游标</label><input id="trace-cursor" type="range"/><output id="trace-clock"></output></div><p id="trace-bucket" class="trace-small"></p><p id="trace-scope" class="trace-small"></p>
    <div class="trace-controls"><button id="trace-prev">上一页</button><button id="trace-next">下一页</button><span id="trace-page"></span></div><div id="trace-events" class="trace-list"></div><div id="trace-detail" class="trace-detail" role="region" aria-label="所选事件证据" tabindex="0">选择事件查看时间与证据行号。</div></section>
    <section id="trace-distributions"><h2>工具耗时分布与结果矩阵</h2><p class="trace-small">分位数覆盖完整选定范围；图上最多 128 个按耗时分位抽取的真实调用点。点击点可定位时间轴。</p><div id="trace-distribution-content"></div></section>
    <section id="trace-findings"><h2>诊断与重试链</h2><p class="trace-small">日志结构、统计信号、文本估算与启发式关联分别标记；不进行质量评分。</p><div id="trace-finding-content"></div></section>
    <section id="trace-family"><h2>Agent 关系与时间对齐</h2><div id="trace-family-content"></div></section>
    <section id="trace-sources"><h2>上下文文本来源</h2><p class="trace-small">仅按日志文本字节 / 4 估算，不是当前 Prompt 的精确构成，也不加入 API 计费 Token。</p><div id="trace-source-content"></div></section>
    <script type="application/json" id="trace-data" nonce="${nonce}">${safeJson(payload)}</script><script nonce="${nonce}">${REPORT_SCRIPT}</script>`;
  return base.replace("</main></body>", `${extra}</main></body>`);
}

export async function saveTraceWorkbook(
  bundle: TraceWorkbook,
  scope: string,
  options: TraceReportOptions,
  cost: NativeCost,
): Promise<boolean> {
  const path = await save({
    defaultPath: `agent-trace-workbook-${new Date().toISOString().slice(0, 10)}.html`,
    filters: [{ name: "离线交互轨迹报告", extensions: ["html"] }],
  });
  if (!path) return false;
  await syncFileSaveAllowlist(path);
  await writeTextToFile(renderTraceWorkbook(bundle, scope, options, cost), path);
  return true;
}

// Static trusted code only. Source data enters via JSON and textContent, never
// through HTML evaluation. Keep this script self-contained for offline opening.
const REPORT_SCRIPT = String.raw`(()=>{
  'use strict';const data=JSON.parse(document.getElementById('trace-data').textContent),$=id=>document.getElementById(id),ns='http://www.w3.org/2000/svg';
  const el=(tag,text,parent)=>{const n=document.createElement(tag);if(text!=null)n.textContent=String(text);if(parent)parent.append(n);return n};
  const svg=(tag,attrs,parent,text)=>{const n=document.createElementNS(ns,tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,String(v)));if(text!=null)n.textContent=String(text);parent.append(n);return n};
  const clear=n=>n.replaceChildren(),fmt=n=>n==null?'未知':n<1000?Math.round(n)+' ms':(n/1000).toFixed(1)+' s',num=n=>Number(n||0).toLocaleString(),pct=n=>n==null?'未知':(n*100).toFixed(1)+'%';
  const fullStart=data.start||0,fullEnd=Math.max(fullStart+1,data.end||1);let start=fullStart,end=fullEnd,cursor=start,page=0,selected=null,playing=false,timer=null;
  const colors={shell:'#60cdff',read:'#6ccb5f',write:'#75d5ff',search:'#ffba75',web:'#dba8f5',mcp:'#dba8f5',agent:'#75d5ff',other:'#a6a6a6'};
  const span=e=>e.start==null?e.end:e.start;const inView=e=>span(e)==null||(e.end==null?span(e):e.end)>=start&&span(e)<=end;
  const filtered=()=>data.entries.filter(e=>inView(e)&&(!$('trace-filter').value||($('trace-filter').value==='failed'?(e.status==='failed'||e.kind==='error'):e.kind===$('trace-filter').value)));
  const button=(parent,label,fn)=>{const b=el('button',label,parent);b.addEventListener('click',fn);return b};
  function windowTo(a,b){const width=Math.min(fullEnd-fullStart,Math.max(1,b-a));start=Math.max(fullStart,Math.min(fullEnd-width,a));end=start+width;cursor=Math.max(start,Math.min(end,cursor));page=0;render()}
  function focus(a,b,line){if(a!=null){const width=Math.max(1000,(b||a)-a);windowTo(a-width/2,(b||a)+width/2);cursor=a}const e=data.entries.find(e=>e.line===line||e.resultLine===line);if(e)choose(e);render();$('interactive-trace').scrollIntoView({block:'start'})}
  function choose(e){selected=e;cursor=span(e)==null?cursor:span(e);const lines=[e.label,e.turn,'类型：'+e.kind,'时间：'+(e.start==null?'未知':new Date(e.start).toISOString()),'耗时：'+fmt(e.start!=null&&e.end!=null&&e.kind==='tool'?e.end-e.start:null),'原始行：L'+e.line+(e.resultLine?' → L'+e.resultLine:'')];if(e.tokens)lines.push('输入 '+num(e.tokens.input)+' / 缓存 '+num(e.tokens.cached)+' / 输出 '+num(e.tokens.output));if(e.contextTokens!=null)lines.push('上下文输入 '+num(e.contextTokens));const p=data.previews.find(p=>p.line===e.line||p.resultLine===e.line);if(p)lines.push('参数预览：',p.arguments,'结果预览：',p.result,p.truncated?'预览已截断，请返回原始日志查看全文。':'');$('trace-detail').textContent=lines.join('\n');render()}
  function render(){const all=filtered(),rows=all.slice(page*100,page*100+100),chart=$('trace-chart');clear(chart);const groups=[...new Set(rows.filter(e=>e.kind==='tool').map(e=>e.category||'other'))];const h=255+groups.length*32;chart.setAttribute('viewBox','0 0 1100 '+h);const x=t=>120+Math.max(0,Math.min(1,(t-start)/(end-start)))*950;svg('rect',{width:1100,height:h,fill:'#272727'},chart);
    for(let i=0;i<7;i++){const t=start+(end-start)*i/6;svg('line',{x1:x(t),x2:x(t),y1:25,y2:h-8,stroke:'#414141','stroke-dasharray':'3 3'},chart);svg('text',{x:x(t),y:16,fill:'#c5c5c5','font-size':10,'text-anchor':i===6?'end':'start'},chart,fmt(t-fullStart))}
    const buckets=Array.from({length:120},()=>({input:0,output:0,pressure:null,errors:0,compactions:0}));for(const e of data.entries.filter(inView)){if(e.start==null)continue;const b=buckets[Math.max(0,Math.min(119,Math.floor((e.start-start)/(end-start)*120)))];if(e.tokens){b.input+=e.tokens.input;b.output+=e.tokens.output;if(e.contextWindow)b.pressure=Math.max(b.pressure||0,e.contextTokens/e.contextWindow)}if(e.kind==='error'||e.status==='failed')b.errors++;if(e.kind==='compaction')b.compactions++}
    const max=Math.max(1,...buckets.map(b=>b.input+b.output)),pressure=Math.max(1,...buckets.map(b=>b.pressure||0));svg('text',{x:8,y:62,fill:'#ffffff','font-size':12},chart,'Token 输入 / 输出');svg('text',{x:8,y:137,fill:'#ffffff','font-size':12},chart,'上下文占用');svg('text',{x:8,y:202,fill:'#ffffff','font-size':12},chart,'失败 / 压缩');
    buckets.forEach((b,i)=>{const bx=120+i*950/120,w=950/120-1,ih=b.input/max*60,oh=b.output/max*60;svg('rect',{x:bx,y:100-ih,width:w,height:ih,fill:'#60cdff'},chart);svg('rect',{x:bx,y:100-ih-oh,width:w,height:oh,fill:'#6ccb5f'},chart);if(b.pressure!=null)svg('rect',{x:bx,y:178-b.pressure/pressure*55,width:w,height:b.pressure/pressure*55,fill:b.pressure>=.8?'#ffba75':'#75d5ff'},chart);if(b.errors)svg('rect',{x:bx,y:195,width:w,height:7,fill:'#ff99a4'},chart);if(b.compactions)svg('rect',{x:bx,y:207,width:w,height:5,fill:'#75d5ff'},chart)});
    const hit=svg('rect',{x:120,y:26,width:950,height:195,fill:'transparent'},chart);hit.addEventListener('click',ev=>{const box=chart.getBoundingClientRect();cursor=start+Math.max(0,Math.min(1,((ev.clientX-box.left)/box.width*1100-120)/950))*(end-start);render()});
    groups.forEach((g,i)=>svg('text',{x:8,y:247+i*32,fill:'#c5c5c5','font-size':11},chart,g));rows.filter(e=>e.kind==='tool'&&e.start!=null).forEach(e=>{const i=groups.indexOf(e.category||'other');const r=svg('rect',{x:x(e.start),y:232+i*32,width:Math.max(4,x(e.end||e.start)-x(e.start)),height:19,rx:3,fill:e.status==='failed'?'#ff99a4':colors[e.category]||colors.other,stroke:selected&&selected.id===e.id?'#fff':'none',tabindex:0,role:'button','aria-label':e.label+' L'+e.line},chart);svg('title',{},r,e.label+' · L'+e.line);r.addEventListener('click',()=>choose(e));r.addEventListener('keydown',ev=>{if(ev.key==='Enter')choose(e)})});svg('line',{x1:x(cursor),x2:x(cursor),y1:25,y2:h-8,stroke:'#ffffff'},chart);
    $('trace-cursor').min=start;$('trace-cursor').max=end;$('trace-cursor').step=Math.max(1,(end-start)/2000);$('trace-cursor').value=cursor;$('trace-clock').textContent=fmt(cursor-fullStart);const bucket=buckets[Math.max(0,Math.min(119,Math.floor((cursor-start)/(end-start)*120)))];$('trace-bucket').textContent='游标区间：输入 '+num(bucket.input)+' / 输出 '+num(bucket.output)+' · 峰值上下文 '+pct(bucket.pressure)+' · 失败 '+bucket.errors+' · 压缩 '+bucket.compactions+'。时间关联不证明因果。';$('trace-scope').textContent='当前窗口 '+all.length+' 条已导出事件；具体事件与工具条按每页 100 条显示，用量曲线覆盖窗口内全部已导出用量记录。';$('trace-page').textContent=(page+1)+' / '+Math.max(1,Math.ceil(all.length/100));$('trace-prev').disabled=page===0;$('trace-next').disabled=(page+1)*100>=all.length;
    clear($('trace-events'));rows.forEach(e=>button($('trace-events'),e.label+' · '+e.turn+' · L'+e.line+' · '+(e.status||e.kind),()=>choose(e)));
  }
  $('trace-left').onclick=()=>windowTo(start-(end-start)*.6,end-(end-start)*.6);$('trace-right').onclick=()=>windowTo(start+(end-start)*.6,end+(end-start)*.6);$('trace-in').onclick=()=>windowTo(cursor-(end-start)/4,cursor+(end-start)/4);$('trace-out').onclick=()=>windowTo(cursor-(end-start),cursor+(end-start));$('trace-reset').onclick=()=>windowTo(fullStart,fullEnd);$('trace-prev').onclick=()=>{page=Math.max(0,page-1);render()};$('trace-next').onclick=()=>{page++;render()};$('trace-filter').onchange=()=>{page=0;render()};$('trace-cursor').oninput=e=>{cursor=Number(e.target.value);render()};$('trace-play').onclick=()=>{playing=!playing;$('trace-play').textContent=playing?'暂停':'回放';if(timer)clearInterval(timer);if(playing){if(cursor>=end)cursor=start;timer=setInterval(()=>{cursor=Math.min(end,cursor+(end-start)/240*Number($('trace-speed').value));render();if(cursor>=end){clearInterval(timer);playing=false;$('trace-play').textContent='回放'}},50)}};
  const matrix=el('table',null,$('trace-distribution-content')),head=el('tr',null,el('thead',null,matrix));['工具','调用','成功','失败','未知','待结果','P50','P95','P99'].forEach(v=>el('th',v,head));const body=el('tbody',null,matrix);
  data.durations.forEach(g=>{const row=el('tr',null,body);[g.name,g.calls,g.success,g.failed,g.unknown,g.pending,fmt(g.p50),fmt(g.p95),fmt(g.p99)].forEach(v=>el('td',v,row));const wrap=el('div',null,$('trace-distribution-content'));wrap.className='trace-card';el('strong',g.name,wrap);const s=document.createElementNS(ns,'svg');s.setAttribute('viewBox','0 0 800 56');wrap.append(s);svg('line',{x1:10,x2:780,y1:25,y2:25,stroke:'#939393'},s);g.points.forEach((p,i)=>{const dot=svg('circle',{cx:10+(p.durationMs||0)/Math.max(1,g.max||1)*770,cy:25+(i%7-3)*3,r:3.5,fill:g.outlierThreshold!=null&&p.durationMs>g.outlierThreshold?'#ff99a4':'#60cdff',tabindex:0,role:'button','aria-label':'L'+p.line+' '+fmt(p.durationMs)},s);svg('title',{},dot,fmt(p.durationMs)+' · L'+p.line);dot.addEventListener('click',()=>focus(p.start,p.end,p.line));dot.addEventListener('keydown',e=>{if(e.key==='Enter')focus(p.start,p.end,p.line)})});svg('text',{x:10,y:53,fill:'#c5c5c5','font-size':10},s,'P50 '+fmt(g.p50)+' · P95 '+fmt(g.p95)+' · 最大 '+fmt(g.max))});
  data.findings.forEach(f=>{const card=el('article',null,$('trace-finding-content'));card.className='trace-card';el('strong',f.title+' · '+f.confidence,card);el('p',f.detail,card);button(card,'定位时间轴',()=>focus(f.start,f.end,f.lines[0]));const line=el('div',null,card);line.className='trace-controls';f.lines.forEach(l=>button(line,'L'+l,()=>{const e=data.entries.find(e=>e.line===l||e.resultLine===l);if(e){focus(e.start,e.end,l)}else{$('trace-detail').textContent='原始日志 L'+l+'；该事件不在已导出轨迹片段中。';$('trace-detail').scrollIntoView()}}))});if(!data.findings.length)el('p','没有符合规则的诊断信号。',$('trace-finding-content'));
  const labels={instructions:'指令文本',skills:'Skill 声明',environment:'环境上下文',user:'用户消息',assistant:'助手回复',reasoning:'推理摘要',tool_input:'工具输入',tool_output:'工具输出'};data.sources.forEach(s=>{const card=el('div',null,$('trace-source-content'));card.className='trace-card';el('strong',(labels[s.category]||s.category)+' · ≈ '+num(s.estimatedTokens)+' Token',card);el('p',num(s.bytes)+' 字节 · '+s.records+' 条记录 · 原始行 '+s.lines.map(l=>'L'+l).join(', '),card)});
  if(data.family){const f=data.family,root=$('trace-family-content');el('p','读取 '+f.nodes.filter(n=>n.indexed).length+' / '+f.total+' 个家族会话；未匹配目标 '+f.unmatched+'。父子关系不证明等待。',root);const graphWrap=el('div',null,root);graphWrap.className='trace-scroll';const graph=document.createElementNS(ns,'svg');graph.setAttribute('viewBox','0 0 1000 '+Math.max(160,f.nodes.length*88));graph.setAttribute('role','group');graph.setAttribute('aria-label','Agent 关系图');graphWrap.append(graph);const parents=new Map(f.edges.filter(e=>e.kind==='parent').map(e=>[e.to,e.from]));const pos=f.nodes.map((n,i)=>{let d=0,p=parents.get(i);const seen=new Set([i]);while(p!=null&&!seen.has(p)){seen.add(p);d++;p=parents.get(p)}return{x:80+Math.min(d,3)*260,y:44+i*88}});f.edges.forEach(e=>{const a=pos[e.from],b=pos[e.to];if(!a||!b)return;const line=svg('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,stroke:e.kind==='wait'?'#ffba75':e.kind==='parent'?'#939393':'#60cdff','stroke-width':e.kind==='parent'?1:2},graph);svg('title',{},line,e.kind+' · L'+(e.line||'?'))});const maxTokens=Math.max(1,...f.nodes.map(n=>n.tokens));f.nodes.forEach((n,i)=>{const p=pos[i];svg('circle',{cx:p.x,cy:p.y,r:10+Math.sqrt(n.tokens/maxTokens)*18,fill:n.indexed?'#60cdff':'#939393'},graph);svg('text',{x:p.x+34,y:p.y+4,fill:'#ffffff','font-size':12},graph,n.label+' · '+num(n.tokens)+' tokens')});const all=f.nodes.flatMap(n=>n.intervals),a=all.length?Math.min(...all.map(i=>i.start)):0,b=all.length?Math.max(a+1,...all.map(i=>i.end)):1;const s=document.createElementNS(ns,'svg');s.setAttribute('viewBox','0 0 1000 '+(f.nodes.length*52+20));root.append(s);f.nodes.forEach((n,i)=>{svg('text',{x:0,y:28+i*52,fill:'#c5c5c5','font-size':11},s,n.label+' · '+num(n.tokens)+' tokens');n.intervals.forEach(v=>svg('rect',{x:190+(v.start-a)/(b-a)*790,y:12+i*52,width:Math.max(3,(v.end-v.start)/(b-a)*790),height:22,fill:'#75d5ff',opacity:v.completed?0.7:0.3},s))});f.edges.filter(e=>e.kind==='wait'&&e.start!=null&&e.end!=null&&e.from>=0).forEach(e=>svg('rect',{x:190+(e.start-a)/(b-a)*790,y:37+e.from*52,width:Math.max(3,(e.end-e.start)/(b-a)*790),height:5,fill:'#ffba75'},s));f.edges.forEach(e=>el('p','Agent '+(e.from+1)+' → Agent '+(e.to+1)+' · '+e.kind+(e.line?' · 来源 Agent '+(e.from+1)+' L'+e.line:''),root));}else el('p','本次报告未附带家族会话。',$('trace-family-content'));
  render();
})();`;
