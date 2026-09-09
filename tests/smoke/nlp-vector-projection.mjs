// npm run build
// node tests/smoke/nlp-vector-projection.mjs --port 5455
// Without a browser, --node runs the same production bundle inside worker_threads with a self-message adapter.
// Open the printed URL and click Run. Uses the production UMAP Worker, without mocking algorithms.
// For the actual component interaction fixture: npm run dev -- --host 127.0.0.1 --port 5456
// Then open http://127.0.0.1:5456/tests/smoke/nlp-vector-projection.html
import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { mkdir, readdir, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL, URL } from "node:url";
import { Worker as NodeWorker } from "node:worker_threads";
import { setTimeout, clearTimeout } from "node:timers";
import process from "node:process";
import console from "node:console";

const root = fileURLToPath(new URL("../../", import.meta.url));
function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  assert.ok(process.argv[index + 1] && !process.argv[index + 1].startsWith("--"), `${name} requires a value`);
  return process.argv[index + 1];
}
const port = Number(argument("--port", "5455"));
assert.ok(Number.isInteger(port) && port > 1024 && port < 65536);
const dist = resolve(root, argument("--dist", "dist"));
const workerFile = (await readdir(resolve(dist, "assets"))).find((name) =>
  /^nlp-vector-projection\.worker-.*\.js$/u.test(name),
);
assert.ok(workerFile, "Build the application first: no production projection Worker was found.");
const cache = resolve(root, "node_modules/.cache/nlp-vector-projection-smoke");
await mkdir(cache, { recursive: true });

if (process.argv.includes("--node")) {
  const workerUrl = pathToFileURL(resolve(dist, "assets", workerFile)).href;
  const startedAt = new Date().toISOString();
  const sessions = [];
  function createNodeSession() {
    const bootstrap = `import { parentPort } from 'node:worker_threads'; globalThis.self = { postMessage: (message) => parentPort.postMessage(message) }; await import(${JSON.stringify(workerUrl)}); parentPort.on('message', (data) => self.onmessage({ data }));`;
    const worker = new NodeWorker(new URL(`data:text/javascript,${encodeURIComponent(bootstrap)}`));
    let nextId = 0;
    const pending = new Map();
    worker.on("message", (message) => {
      const task = pending.get(message.id);
      if (!task || message.type === "progress") return;
      pending.delete(message.id);
      clearTimeout(task.timer);
      if (message.type === "result") task.resolve(message.points);
      else task.reject(new Error(message.error));
    });
    worker.on("error", (error) => {
      for (const task of pending.values()) {
        clearTimeout(task.timer);
        task.reject(error);
      }
      pending.clear();
    });
    const session = {
      request(type, inputs, parameters) {
        return new Promise((resolveRequest, reject) => {
          const id = ++nextId;
          const timer = setTimeout(() => {
            void worker.terminate();
            reject(new Error("Production Worker timed out"));
          }, 30000);
          pending.set(id, { resolve: resolveRequest, reject, timer });
          worker.postMessage({ id, type, inputs, parameters });
        });
      },
      async cancel() {
        for (const task of pending.values()) {
          clearTimeout(task.timer);
          const error = new Error("Cancelled");
          error.name = "AbortError";
          task.reject(error);
        }
        pending.clear();
        await worker.terminate();
      },
    };
    sessions.push(session);
    return session;
  }
  try {
    const inputs = Array.from({ length: 36 }, (_, index) => ({
      key: String(index * 2 + 1),
      vector: [Math.cos(index * 0.35), Math.sin(index * 0.35), index / 36 + 0.1, index % 3 === 0 ? 0.7 : 0.2],
    }));
    const cases = [];
    for (const dimensions of [2, 3]) {
      const first = createNodeSession(),
        second = createNodeSession();
      const parameters = { dimensions, neighbors: 6, minDist: 0.1, epochs: 60, seed: 42 };
      const fit = await first.request("fit", inputs, parameters),
        repeat = await second.request("fit", inputs, parameters);
      assert.deepEqual(fit, repeat);
      assert.equal(fit.length, inputs.length);
      assert.ok(fit.every((point) => [point.x, point.y, point.z].every(Number.isFinite)));
      if (dimensions === 3) assert.ok(fit.some((point) => Math.abs(point.z) > 0.001));
      const query = { key: "query", vector: [0.4, 0.8, 0.2, 0.3] };
      const before = await first.request("transform", [query]);
      await first.request("transform", [{ key: "other", vector: [-0.2, 0.8, 0.6, 0.1] }]);
      assert.deepEqual(await first.request("transform", [query]), before);
      const copied = await first.request("transform", [{ key: "copy", vector: inputs[0].vector }]);
      assert.deepEqual(copied[0], { ...fit[0], key: "copy" });
      cases.push({ dimensions, fitCount: fit.length, repeatFitExact: true, repeatQueryExact: true, query: before[0] });
      await first.cancel();
      await second.cancel();
    }
    const cancelled = createNodeSession();
    const task = cancelled
      .request("fit", inputs, { dimensions: 3, neighbors: 6, minDist: 0.1, epochs: 300, seed: 42 })
      .then(
        () => false,
        (error) => error.name === "AbortError",
      );
    await cancelled.cancel();
    assert.equal(await task, true);
    const report = {
      status: "PASS",
      runtime: "node-worker-threads with browser self-message adapter",
      startedAt,
      completedAt: new Date().toISOString(),
      worker: workerFile,
      cases,
      cancelled: true,
    };
    await writeFile(resolve(cache, "last-node-report.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await Promise.all(sessions.map((session) => session.cancel()));
  }
  process.exit(0);
}

const html = `<!doctype html><html><head><meta charset="utf-8"><title>Production UMAP Worker smoke</title><style>body{font:15px Segoe UI,sans-serif;padding:24px;background:#181a1b;color:#eee}button{padding:10px 18px}pre{white-space:pre-wrap}canvas{border:1px solid #888;margin-top:12px;max-width:100%}</style></head><body><h1>Production UMAP Worker smoke</h1><p>Actual fitted model, deterministic 2D / 3D, repeated Query transform and Worker cancellation.</p><button id="run">Run</button><pre id="status" role="status">Ready</pre><canvas id="plot" width="700" height="380"></canvas><script type="module">
const workerUrl = ${JSON.stringify(`/assets/${workerFile}`)};
const button=document.querySelector('#run'),status=document.querySelector('#status');
function check(ok,message){if(!ok)throw new Error(message)}
function createSession(){const worker=new Worker(workerUrl,{type:'module'});const pending=new Map();let id=0;worker.onmessage=event=>{const data=event.data,request=pending.get(data.id);if(!request)return;if(data.type==='progress'){status.textContent='Fitting '+data.epoch+' / '+data.total;return}pending.delete(data.id);clearTimeout(request.timer);data.type==='result'?request.resolve(data.points):request.reject(new Error(data.error));};worker.onerror=event=>{for(const request of pending.values()){clearTimeout(request.timer);request.reject(new Error(event.message || ("Worker failed to load: "+workerUrl+". Restart this smoke server after rebuilding.")))}pending.clear()};return {worker,request(type,inputs,parameters){return new Promise((resolve,reject)=>{const key=++id;const timer=setTimeout(()=>{worker.terminate();reject(new Error('Worker timed out'))},30000);pending.set(key,{resolve,reject,timer});worker.postMessage({id:key,type,inputs,parameters})})},cancel(){worker.terminate();for(const request of pending.values()){clearTimeout(request.timer);request.reject(new DOMException('Cancelled','AbortError'))}pending.clear()}}}
function paint(points){const canvas=document.querySelector('#plot'),ctx=canvas.getContext('2d');ctx.clearRect(0,0,700,380);const xs=points.map(p=>p.x),ys=points.map(p=>p.y),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);for(const p of points){ctx.beginPath();ctx.arc(30+(p.x-minX)/(maxX-minX||1)*640,350-(p.y-minY)/(maxY-minY||1)*320,4,0,Math.PI*2);ctx.fillStyle='#73b8ed';ctx.fill()}}
button.onclick=async()=>{button.disabled=true;const startedAt=new Date().toISOString();const sessions=[];try{const asset=await fetch(workerUrl,{cache:"no-store"});check(asset.ok,"Production Worker asset "+workerUrl+" returned HTTP "+asset.status+"; restart the smoke server after rebuilding.");const data=Array.from({length:36},(_,i)=>({key:String(i*2+1),vector:[Math.cos(i*.35),Math.sin(i*.35),i/36+.1,i%3===0?.7:.2]}));const cases=[];for(const dimensions of [2,3]){const first=createSession(),second=createSession();sessions.push(first,second);const parameters={dimensions,neighbors:6,minDist:.1,epochs:60,seed:42};const fit=await first.request('fit',data,parameters),repeat=await second.request('fit',data,parameters);check(JSON.stringify(fit)===JSON.stringify(repeat),'Fit is not deterministic');check(fit.length===data.length&&fit.every(p=>[p.x,p.y,p.z].every(Number.isFinite)),'Invalid coordinates');if(dimensions===3)check(fit.some(p=>Math.abs(p.z)>.001),'3D collapsed to zero');const query={key:'query',vector:[.4,.8,.2,.3]},before=await first.request('transform',[query]);await first.request('transform',[{key:'other',vector:[-.2,.8,.6,.1]}]);const after=await first.request('transform',[query]);check(JSON.stringify(before)===JSON.stringify(after),'Repeated query moved after another transform');const copied=await first.request('transform',[{key:'copied',vector:data[0].vector}]);check(copied[0].x===fit[0].x&&copied[0].y===fit[0].y,'Training vector did not preserve its location');cases.push({dimensions,fitCount:fit.length,repeatFitExact:true,repeatQueryExact:true,query:before[0]});paint(fit);first.cancel();second.cancel()}
const cancel=createSession();sessions.push(cancel);const task=cancel.request('fit',data,{dimensions:3,neighbors:6,minDist:.1,epochs:300,seed:42}).then(()=>false,error=>error.name==='AbortError');cancel.cancel();check(await task,'Cancellation failed');const report={status:'PASS',startedAt,completedAt:new Date().toISOString(),worker:workerUrl,cases,cancelled:true};status.textContent=JSON.stringify(report,null,2);await fetch('/report',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(report)});}catch(error){const report={status:'FAIL',startedAt,worker:workerUrl,error:String(error)};status.textContent=JSON.stringify(report,null,2);await fetch('/report',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(report)});}finally{sessions.forEach(session=>session.cancel());button.disabled=false}};
</script></body></html>`;

const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url ?? "/", `http://127.0.0.1:${port}`).pathname;
    if (pathname === "/" && request.method === "GET") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (pathname === "/report" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) {
        body += chunk;
        if (body.length > 65536) throw new Error("Report too large");
      }
      const report = JSON.parse(body);
      await writeFile(resolve(cache, "last-report.json"), JSON.stringify(report, null, 2));
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"saved":true}');
      return;
    }
    const path = resolve(dist, `.${decodeURIComponent(pathname)}`);
    if (!path.startsWith(dist + sep) || !(await stat(path)).isFile()) {
      response.writeHead(404);
      response.end();
      return;
    }
    const types = { ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
    response.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
    createReadStream(path).pipe(response);
  } catch (error) {
    response.writeHead(500);
    response.end(String(error));
  }
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Projection Worker: http://127.0.0.1:${port}/\nArtifact: ${resolve(cache, "last-report.json")}`),
);
process.on("SIGINT", () => {
  server.close();
  process.exit(0);
});
