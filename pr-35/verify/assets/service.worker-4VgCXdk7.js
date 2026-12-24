const e=`/lib/embarjo`;function t(e){return e.slice(0,e.lastIndexOf(`/`))||`/`}function n(e,n){for(let[r,i]of Object.entries(n))e.FS.mkdirTree(t(r)),e.FS.writeFile(r,i)}async function r(e){let t=await fetch(e);if(!t.ok)throw Error(`${e} answered ${t.status}`);return await t.json()}async function i(t,i,a,o,s){let c=await(await import(
/* @vite-ignore */
i+`pyodide.mjs`)).loadPyodide({indexURL:i});s(`Pyodide ${c.version} started; loading ${o.join(`, `)}`),await c.loadPackage(o,{messageCallback:()=>void 0});let l=await r(t+`bundle/`+a.code);return n(c,Object.fromEntries(Object.entries(l).map(([t,n])=>[`${e}/${t}`,n]))),c.runPython(`import os, sys\nsys.path.insert(0, "${e}")\nos.environ["EMBARJO_RESOURCES"] = "${e}"`),c}function a(e){return JSON.parse(e.runPython(`
import json, sys, importlib.metadata as md
out = {"python": sys.version.split()[0]}
for name in ["fastapi", "starlette", "pydantic", "numpy", "pandas", "pyarrow", "xarray", "netCDF4"]:
    try:
        out[name] = md.version(name)
    except md.PackageNotFoundError:
        pass
json.dumps(out)`))}function o(e,t,n){let r=new Int32Array(e,0,2),i=e.byteLength-8,a=n;a.length>i&&(t=500,a=new TextEncoder().encode(JSON.stringify({code:`AnswerTooLarge`,description:`${n.length} bytes`}))),new Uint8Array(e,8,a.length).set(a),r[1]=t,Atomics.store(r,0,a.length+1),Atomics.notify(r,0)}const s=(e,t=[])=>self.postMessage(e,t),c=e=>s({op:`log`,text:`[service] ${e}`});let l,u,d,f,p=null;const m=[];function h(e,t,n){let r={};for(let e of n.toJs())r[e]=l.FS.readFile(e);let i={t:`run`,id:e,spec:t,folder:JSON.parse(t).folder??null,files:r};p?p.postMessage(i):m.push(i)}function g(e){p?.close(),p=null,s({op:`stop-worker`})}async function _(e){let t=new URL(e.url),n=[[`host`,t.host],...e.headers.filter(([e])=>e!==`host`)],r=await u(e.method,t.pathname+t.search,n,e.body??/* @__PURE__ */ new Uint8Array);return{status:r[0],headers:r[1],body:r[2]}}function v(e){p=e,e.onmessage=e=>{let t=e.data;t.t===`line`?d(t.id,t.line):t.t===`done`?(n(l,t.files),f(t.id)):_({method:`GET`,url:t.url,headers:[],body:null}).then(e=>o(t.buffer,e.status,e.body),e=>o(t.buffer,500,new TextEncoder().encode(String(e))))};for(let t of m.splice(0))e.postMessage(t)}async function y(e){let t=performance.now();l=await i(e.base,e.pyodide,e.manifest,e.manifest.packages.service,c);let r=async t=>{let n=await fetch(e.base+`bundle/`+t);if(!n.ok)throw Error(`${t} answered ${n.status}`);return n};n(l,await(await r(e.manifest.trips)).json()),l.FS.mkdirTree(`/data/user`);for(let t of e.manifest.userFiles)l.FS.writeFile(`/data/user/`+t,new Uint8Array(await(await r(t)).arrayBuffer()));Object.assign(self,{embarjoStartWorker:h,embarjoStopWorker:g}),l.runPython(`
import js
from pyodide.ffi import to_js
from embarjo_service.hosted import Host

host = Host(
    "/data/user",
    "${e.manifest.tripRoot}",
    js.embarjoStartWorker,
    js.embarjoStopWorker,
    hang_seconds=${e.hangSeconds},
)

async def request(method, target, headers, body):
    status, out_headers, out = await host.request(
        method, target, [tuple(h) for h in headers.to_py()], body.to_bytes()
    )
    return to_js([status, out_headers, out])

async def start():
    await host.start()
`),u=l.globals.get(`request`);let a=l.globals.get(`host`);d=a.worker_line,f=a.worker_done,await l.globals.get(`start`)(),s({op:`ready`,seconds:(performance.now()-t)/1e3})}self.onmessage=e=>{let n=e.data;if(n.op===`boot`)y(n).catch(e=>s({op:`failed`,error:String(e)}));else if(n.op===`worker-port`)v(e.ports[0]);else if(n.op===`request`)_(n.request).then(e=>s({op:`reply`,id:n.id,value:e},[e.body.buffer]),e=>s({op:`reply`,id:n.id,error:String(e)}));else if(n.op===`remove-file`)try{l.FS.unlink(n.path),s({op:`reply`,id:n.id,value:t(n.path)})}catch(e){s({op:`reply`,id:n.id,error:String(e)})}else n.op===`versions`&&s({op:`reply`,id:n.id,value:a(l)})};
//# sourceMappingURL=service.worker-4VgCXdk7.js.map