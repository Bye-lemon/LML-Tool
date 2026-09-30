// Real production Embedding Worker + ONNX WASM smoke, with public pinned model files.
// 1. npm run build
// 2. node tests/smoke/nlp-embedding.mjs --download
// 3. node tests/smoke/nlp-embedding.mjs
// For an isolated application build: add --dist node_modules/.cache/nlp-app-dist
// For multilingual E5: add --model e5 (and --port 5389 to run beside MiniLM).
// Open the printed loopback URL and click Run. Results persist in the ignored cache.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, rename, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath, URL } from "node:url";
import console from "node:console";
import process from "node:process";

const root = fileURLToPath(new URL("../../", import.meta.url));
function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  assert.ok(process.argv[index + 1] && !process.argv[index + 1].startsWith("--"), `${name} requires a value`);
  return process.argv[index + 1];
}
const modelName = argument("--model", "minilm");
assert.ok(["minilm", "e5"].includes(modelName), "--model must be minilm or e5");
const preset =
  modelName === "e5"
    ? {
        model: "Xenova/multilingual-e5-small",
        revision: "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
        budget: 512,
        prefix: true,
        boundaryIds: [0, 2],
      }
    : {
        model: "Xenova/all-MiniLM-L6-v2",
        revision: "751bff37182d3f1213fa05d7196b954e230abad9",
        budget: 256,
        prefix: false,
        boundaryIds: [101, 102],
      };
const { model, revision } = preset;
const files = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"];
// node_modules/ is ignored by the repository's checked-in .gitignore.
const cache = resolve(root, "node_modules/.cache/nlp-embedding-smoke", revision);
const dist = resolve(root, argument("--dist", "dist"));
assert.match(await readFile(resolve(root, ".gitignore"), "utf8"), /^node_modules\/$/m);

function cacheFile(file) {
  assert.ok(files.includes(file), `Unexpected model asset: ${file}`);
  const path = resolve(cache, file);
  assert.ok(path.startsWith(cache + sep));
  return path;
}
async function manifest() {
  const entries = [];
  for (const file of files) {
    const path = cacheFile(file);
    const bytes = (await stat(path)).size;
    assert.ok(bytes > 0, `Empty asset: ${file}`);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    entries.push({ file, bytes, sha256: hash.digest("hex") });
  }
  return { ...preset, source: "https://hf-mirror.com", files: entries };
}
if (process.argv.includes("--download")) {
  for (const file of files) {
    const target = cacheFile(file);
    await mkdir(resolve(target, ".."), { recursive: true });
    if ((await stat(target).catch(() => null))?.size) {
      console.log(`Using cached ${file}`);
      continue;
    }
    const url = `https://hf-mirror.com/${model}/resolve/${revision}/${file}`;
    console.log(`Downloading ${url}`);
    await new Promise((accept, reject) => {
      const child = spawn(
        process.platform === "win32" ? "curl.exe" : "curl",
        [
          "-q",
          "--noproxy",
          "*",
          "--fail",
          "--location",
          "--retry",
          "0",
          "--connect-timeout",
          "15",
          "--max-time",
          "300",
          "--max-filesize",
          "167772160",
          "--output",
          `${target}.part`,
          url,
        ],
        { stdio: "inherit", windowsHide: true },
      );
      child.once("error", reject);
      child.once("exit", (code) => (code === 0 ? accept() : reject(new Error(`curl failed for ${file}: ${code}`))));
    });
    if (file.endsWith(".json")) JSON.parse(await readFile(`${target}.part`, "utf8"));
    await rename(`${target}.part`, target);
  }
  const evidence = await manifest();
  await writeFile(resolve(cache, "manifest.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
} else {
  const evidence = await manifest();
  const asset = (await readdir(resolve(dist, "assets"))).find((file) => /^nlp-embedding\.worker-.*\.js$/.test(file));
  assert.ok(asset, "Production embedding Worker missing; run npm run build first.");
  const page = html(`/assets/${asset}`, evidence);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      response.setHeader("Cache-Control", "no-store");
      // Model files and WASM come from this server. Unexpected external fetches cannot pass silently.
      response.setHeader("Content-Security-Policy", "connect-src 'self'");
      if (url.pathname === "/" && request.method === "GET") {
        response.setHeader("Content-Type", "text/html;charset=utf-8");
        response.end(page);
      } else if (url.pathname === "/app" && request.method === "GET") {
        response.setHeader("Content-Type", "text/html;charset=utf-8");
        response.end(await readFile(resolve(dist, "index.html"), "utf8"));
      } else if (url.pathname === "/report" && request.method === "POST") {
        let text = "";
        for await (const chunk of request) {
          text += chunk;
          if (text.length > 1048576) throw new Error("Report too large");
        }
        const report = JSON.parse(text);
        await writeFile(resolve(cache, "last-report.json"), JSON.stringify(report, null, 2));
        console.log(JSON.stringify(report, null, 2));
        response.end("saved");
      } else {
        let path;
        if (url.pathname.startsWith("/model/")) path = cacheFile(decodeURIComponent(url.pathname.slice(7)));
        else if (url.pathname.startsWith("/assets/")) {
          path = resolve(dist, "." + decodeURIComponent(url.pathname));
          assert.ok(path.startsWith(resolve(dist, "assets") + sep));
        } else {
          response.statusCode = 404;
          response.end("Not found");
          return;
        }
        response.setHeader("Content-Length", (await stat(path)).size);
        response.setHeader(
          "Content-Type",
          {
            ".js": "text/javascript",
            ".mjs": "text/javascript",
            ".wasm": "application/wasm",
            ".json": "application/json",
            ".css": "text/css",
            ".woff2": "font/woff2",
            ".svg": "image/svg+xml",
          }[extname(path)] ?? "application/octet-stream",
        );
        createReadStream(path).pipe(response);
      }
    } catch (error) {
      response.statusCode = 500;
      response.end(error.message);
    }
  });
  server.listen(Number(argument("--port", process.env.NLP_EMBEDDING_SMOKE_PORT ?? "5388")), "127.0.0.1", () => {
    console.log(`Production embedding smoke: http://127.0.0.1:${server.address().port}/`);
    console.log(
      `Build: ${dist}; Worker: ${asset}; model: ${model}@${revision}; report: ${resolve(cache, "last-report.json")}`,
    );
  });
}

function html(workerAsset, evidence) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Production embedding smoke</title>
<style>body{font:15px system-ui;max-width:1100px;margin:40px auto;padding:0 24px;background:#111;color:#eee}button{padding:12px 18px;border-radius:8px;border:1px solid #666;background:#eee;color:#111;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:20px;background:#1c1c1c;border:1px solid #444;border-radius:8px}.pass{color:#7dd3a0}.fail{color:#fda4af}p{color:#bbb}</style>
<h1>Real production Embedding Worker</h1><p>Fixed ${evidence.model} q8 · ONNX WASM CPU · native file RPC backed by local test cache · external connections blocked by CSP.</p>
<p>Checks cover this model's effective ${evidence.budget}-token limit, actual boundary IDs and ${evidence.prefix ? "query/query and query/passage prefixes" : "unprefixed sentence encoding"}.</p>
<button id="run">Run production embedding checks</button><h2 id="status">READY</h2><pre id="log"></pre>
<script type="module">
const workerAsset = ${JSON.stringify(workerAsset)};
const modelManifest = ${JSON.stringify(evidence)};
const config = {model:modelManifest.model,source:'hf-mirror',mode:'symmetric',units:'lines',allowTruncation:false,offline:false};
const log = value => {document.querySelector('#log').textContent += (typeof value === 'string' ? value : JSON.stringify(value,null,2)) + '\\n';};
const assert = (condition, message) => {if(!condition) throw new Error(message);};
const approx = (actual, expected, tolerance, label) => assert(Math.abs(actual-expected)<tolerance, label+': '+actual+' != '+expected);
let active = null;
let currentRun = null;
let rpc = [];
let progress = [];
let acceptedModel = modelManifest.model;
function launch() {
  active = new Worker(workerAsset,{type:'module'});
  active.onmessage = async event => {
    const data=event.data;
    if(data.type==='file') {
      rpc.push({model:data.model,file:data.file});
      try {
        assert(data.model===acceptedModel,'Wrong requested model');
        assert(modelManifest.files.some(item=>item.file===data.file),'Unexpected requested asset: '+data.file);
        const response=await fetch('/model/'+data.file);
        assert(response.ok,'Local model cache miss: '+data.file);
        const buffer=await response.arrayBuffer();
        active.postMessage({type:'file-result',id:data.id,buffer},[buffer]);
      } catch(error) {active.postMessage({type:'file-result',id:data.id,error:error.message});}
    } else if(data.type==='progress') {
      if(data.phase==='encoding') progress.push(data.detail);
      document.querySelector('#status').textContent='RUNNING · '+(data.detail??data.status??'loading model');
    } else if(data.type==='result' || data.type==='encoded' || data.type==='error') {
      const job=currentRun; currentRun=null;
      clearTimeout(job.timer);
      if(data.type==='result') job.resolve(data.result); else if(data.type==='encoded') job.resolve(data); else job.reject(new Error(data.error));
    }
  };
  active.onerror = event => {
    if(currentRun) {clearTimeout(currentRun.timer);currentRun.reject(new Error(event.message));currentRun=null;}
  };
}
function run(left,right,overrides={},modelSpec) {
  return new Promise((resolve,reject)=>{
    assert(!currentRun,'Concurrent inference is unsupported in this harness');
    currentRun={resolve,reject,timer:setTimeout(()=>{active.terminate();currentRun=null;reject(new Error('Inference exceeded 120 seconds'));},120000)};
    active.postMessage({type:'run',native:true,left,right,config:{...config,...overrides},...(modelSpec?{modelSpec}:{})});
  });
}
function verifyVectors(result) {
  assert(result.revision===modelManifest.revision,'Wrong model revision');
  assert(result.dimensions===384,'Wrong output dimensions');
  assert(result.dtype==='q8' && result.pooling==='mean' && result.normalized,'Wrong inference contract');
  assert(result.batchSize===1,'Independent text representations require batchSize 1');
  assert(result.runtime.includes('ONNX WASM CPU'),'Wrong runtime: '+result.runtime);
  assert(result.effectiveMaxTokens===modelManifest.budget,'Unexpected effective model budget');
  for(const unit of [...result.left,...result.right]) {
    assert(unit.vector.length===384 && unit.vector.every(Number.isFinite),'Non-finite or wrong-sized vector');
    approx(Math.sqrt(unit.vector.reduce((sum,value)=>sum+value*value,0)),1,0.00001,'Vector L2 norm');
    assert(unit.usedTokens===unit.inputIds.length,'Actual encoded IDs disagree with count');
    assert(unit.inputIds.every(Number.isInteger) && unit.encodedText.length>0,'Missing real encoding metadata');
  }
}
document.querySelector('#run').onclick=async()=>{
  document.querySelector('#run').disabled=true;
  document.querySelector('#log').textContent='';
  rpc=[];progress=[];
  const startedAt=new Date().toISOString();
  const results={};
  try {
    launch();
    const same='A dog is running in the park.';
    const related='A puppy runs outdoors in a park.';
    const unrelated='Quantum mechanics describes the behavior of subatomic particles.';
    log('Running identical, related and unrelated sentence inference...');
    const base=await run(same,[same,related,unrelated].join('\\n'));
    verifyVectors(base);
    assert(base.timings && !base.timings.warm && base.timings.loadMs>0,'First inference must report a cold model load');
    assert(base.modelSpec.protocol.transformers==='4.3.0' && base.modelSpec.protocol.batchSize===1,'Missing encoding protocol provenance');
    approx(base.matrix[0][0],1,0.000001,'Identical text cosine');
    assert(base.matrix[0][1]>base.matrix[0][2]+(modelManifest.prefix?0:0.1),'Related sentence must score above unrelated control');
    assert(new Set(rpc.map(item=>item.file)).size===4,'Expected all four pinned local model files');
    assert(base.leftPrefix===(modelManifest.prefix?'query: ':''),'Incorrect left symmetric prefix');
    assert(base.rightPrefix===base.leftPrefix,'Symmetric prefixes differ');
    if(modelManifest.prefix) {
      for(const unit of [...base.left,...base.right]) assert(/^<s>\\s*query:/.test(unit.encodedText),'Actual symmetric IDs omit query prefix: '+unit.encodedText);
    }
    results.geometry={input:{left:same,right:[same,related,unrelated]},matrix:base.matrix,dimensions:base.dimensions,batchSize:base.batchSize,runtime:base.runtime,inferenceMs:base.inferenceMs,actualIds:base.left[0].inputIds,encodedText:base.left[0].encodedText,leftPrefix:base.leftPrefix,rightPrefix:base.rightPrefix};
    log(results.geometry);
    const warmFileCount=rpc.length;
    if(modelManifest.prefix) {
      log('Checking Chinese-to-English related and unrelated controls...');
      const chinese='一只狗正在公园里跑步。';
      const multilingual=await run(chinese,[same,unrelated].join('\\n'));
      verifyVectors(multilingual);
      assert(multilingual.matrix[0][0]>multilingual.matrix[0][1],'Cross-language related sentence must score above unrelated control');
      results.multilingual={input:{left:chinese,right:[same,unrelated]},matrix:multilingual.matrix,actualIds:multilingual.left[0].inputIds,encodedText:multilingual.left[0].encodedText};
      log('Checking query/passage retrieval with actual decoded input IDs...');
      const retrieval=await run(same,same,{units:'document',mode:'retrieval'});
      verifyVectors(retrieval);
      assert(retrieval.leftPrefix==='query: ' && retrieval.rightPrefix==='passage: ','Wrong retrieval role prefixes');
      assert(/^<s>\\s*query:/.test(retrieval.left[0].encodedText),'A actual encoding omits query');
      assert(/^<s>\\s*passage:/.test(retrieval.right[0].encodedText),'B actual encoding omits passage');
      assert(retrieval.left[0].inputIds.slice(0,6).join(',')!==retrieval.right[0].inputIds.slice(0,6).join(','),'Actual IDs ignore the role-prefix difference');
      results.retrieval={matrix:retrieval.matrix,leftPrefix:retrieval.leftPrefix,rightPrefix:retrieval.rightPrefix,leftIds:retrieval.left[0].inputIds,rightIds:retrieval.right[0].inputIds,leftEncoded:retrieval.left[0].encodedText,rightEncoded:retrieval.right[0].encodedText};
    }
    const oversized='cat '.repeat(modelManifest.budget+50)+'zebra';
    log('Checking rejection of oversized input without truncation permission...');
    let rejection='';
    try {await run(oversized,same,{units:'document'});} catch(error) {rejection=error.message;}
    assert(rejection.includes(String(modelManifest.budget)) && /截断/.test(rejection),'Missing explicit model-budget rejection: '+rejection);
    results.rejected=rejection;
    log('Checking actual truncated IDs and retained special tokens...');
    const truncated=await run(oversized,same,{units:'document',allowTruncation:true});
    verifyVectors(truncated);
    assert(truncated.timings.warm && truncated.timings.loadMs===0,'Repeated inference must reuse the resident model');
    const unit=truncated.left[0];
    assert(unit.tokens>modelManifest.budget && unit.usedTokens===modelManifest.budget,'Truncated token counts are incorrect');
    assert(unit.inputIds[0]===modelManifest.boundaryIds[0] && unit.inputIds.at(-1)===modelManifest.boundaryIds[1],'Model CLS/BOS and SEP/EOS must survive truncation');
    assert(!unit.encodedText.includes('zebra'),'Removed tail leaked into actual encoded text');
    assert(truncated.truncationSide==='right','Incorrect truncation side');
    assert(rpc.length===warmFileCount,'Warm model was unexpectedly reloaded');
    results.truncation={totalTokens:unit.tokens,usedTokens:unit.usedTokens,inputIds:unit.inputIds,encodedText:unit.encodedText,side:truncated.truncationSide,inferenceMs:truncated.inferenceMs};
    log('Checking laboratory passage batches beyond the comparison 32-line limit...');
    const batchItems=Array.from({length:33},(_,index)=>({text:same,index:index*2}));
    const batch=await new Promise((resolve,reject)=>{
      currentRun={resolve,reject,timer:setTimeout(()=>{active.terminate();currentRun=null;reject(new Error('Batch inference exceeded 120 seconds'));},120000)};
      active.postMessage({type:'encode',native:true,role:'passage',items:batchItems,config:{...config,mode:'retrieval',offline:true}});
    });
    assert(batch.units.length===33,'Laboratory batch was incorrectly limited to 32 lines');
    assert(batch.timings.warm && batch.timings.loadMs===0,'Batch must share the comparison resident model');
    assert(batch.fingerprint===base.fingerprint,'Comparison and batch fingerprints disagree');
    assert(batch.units.every((unit,i)=>unit.index===i*2 && unit.text===same),'Source line identities lost');
    assert(batch.units.every(unit=>unit.vector.length===384 && unit.vector.every(Number.isFinite)),'Invalid batch vectors');
    if(modelManifest.prefix) assert(batch.units.every(unit=>/^<s>\\s*passage:/.test(unit.encodedText)),'Batch did not use passage prefix');
    const control=await run(same,same,{units:'document',mode:'retrieval',offline:true});
    const batchDelta=Math.max(...batch.units[0].vector.map((value,i)=>Math.abs(value-control.right[0].vector[i])));
    assert(batchDelta<0.00001,'Laboratory and comparison passage encodings disagree');
    results.labBatch={count:batch.units.length,firstLine:batch.units[0].index+1,lastLine:batch.units.at(-1).index+1,encodedText:batch.units[0].encodedText,maxVectorDelta:batchDelta,inferenceMs:batch.inferenceMs,timings:batch.timings,fingerprint:batch.fingerprint};
    active.terminate();
    const beforeReload=rpc.length;
    log('Creating a fresh Worker and reloading with offline:true...');
    launch();
    const offline=await run(same,same,{units:'document',offline:true});
    verifyVectors(offline);
    assert(!offline.timings.warm && offline.timings.loadMs>0,'Fresh Worker must report cold loading');
    approx(offline.matrix[0][0],1,0.000001,'Offline identical cosine');
    assert(rpc.length>=beforeReload+4,'Offline check must reload files in a fresh Worker');
    const maxDelta=Math.max(...offline.left[0].vector.map((value,index)=>Math.abs(value-base.left[0].vector[index])));
    assert(maxDelta<0.00001,'Fresh offline vector differs from prior inference: '+maxDelta);
    results.offline={fileRequests:rpc.length-beforeReload,maxVectorDelta:maxDelta,cosine:offline.matrix[0][0],inferenceMs:offline.inferenceMs};
    log('Checking a registered local model descriptor and CLS pooling with the same immutable fixture bytes...');
    const alias='local/'+'a'.repeat(64);
    const dynamicSpec={...base.modelSpec,id:alias,revision:'b'.repeat(64),fingerprint:'b'.repeat(64),local:true,label:'Local validation model'};
    acceptedModel=alias;
    const localMean=await run(same,same,{model:alias,units:'document',offline:true},dynamicSpec);
    const aliasDelta=Math.max(...localMean.left[0].vector.map((value,index)=>Math.abs(value-base.left[0].vector[index])));
    assert(aliasDelta<0.00001,'Dynamic model descriptor changed the mean representation');
    assert(localMean.modelSpec.id===alias && localMean.fingerprint===dynamicSpec.fingerprint,'Dynamic model identity was lost');
    const clsSpec={...dynamicSpec,pooling:'cls',fingerprint:'c'.repeat(64)};
    const cls=await run(same,same,{model:alias,units:'document',offline:true},clsSpec);
    assert(cls.pooling==='cls' && cls.dimensions===384,'CLS pooling contract mismatch');
    for(const unit of [...cls.left,...cls.right]) {
      assert(unit.vector.length===384 && unit.vector.every(Number.isFinite),'Invalid CLS vector');
      approx(Math.sqrt(unit.vector.reduce((sum,value)=>sum+value*value,0)),1,0.00001,'CLS vector L2 norm');
    }
    approx(cls.matrix[0][0],1,0.000001,'CLS identical cosine');
    const beforeWarmCls=rpc.length;
    const clsWarm=await run(same,same,{model:alias,units:'document',offline:true},clsSpec);
    assert(clsWarm.timings.warm && clsWarm.timings.loadMs===0 && rpc.length===beforeWarmCls,'CLS model did not stay warm');
    results.localDescriptor={id:alias,maxVectorDelta:aliasDelta,meanTimings:localMean.timings,clsTimings:cls.timings,warmClsTimings:clsWarm.timings,clsCosine:cls.matrix[0][0]};
    acceptedModel=modelManifest.model;
    const report={status:'PASS',startedAt,completedAt:new Date().toISOString(),workerAsset,modelManifest,results,rpc,progress};
    log(report);
    document.querySelector('#status').textContent='PASS · real production Worker + ONNX WASM';
    document.querySelector('#status').className='pass';
    await fetch('/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(report)});
  } catch(error) {
    const report={status:'FAIL',startedAt,error:error.message,stack:error.stack,workerAsset,modelManifest,results,rpc,progress};
    log(report);
    document.querySelector('#status').textContent='FAIL · '+error.message;
    document.querySelector('#status').className='fail';
    await fetch('/report',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(report)});
  } finally {active?.terminate();active=null;document.querySelector('#run').disabled=false;}
};
</script></html>`;
}
