// Mock-venue tests for repair bot: brake persistence, DOT drop, 422 blacklist, cooldown.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
let orders=[], orderStatus=200, equity='100000';
const srv=createServer((req,res)=>{
  let b=''; req.on('data',d=>b+=d); req.on('end',()=>{
    res.setHeader('Content-Type','application/json');
    if(req.url.endsWith('/account')) return res.end(JSON.stringify({equity}));
    if(req.url.endsWith('/positions')) return res.end(JSON.stringify({items:[
      {symbol:'BTC-USD',qty:'0.5',asset_class:'crypto',instrument_type:'spot'},
      {symbol:'DOT-USD',qty:'100',asset_class:'crypto',instrument_type:'spot'}]}));
    if(req.url.endsWith('/orders')){ orders.push(JSON.parse(b)); res.statusCode=orderStatus;
      return res.end(JSON.stringify(orderStatus===200?{order:{status:'accepted',filled_qty:'0'}}:{error:'x'})); }
    res.statusCode=404; res.end('{}');
  });
});
await new Promise(r=>srv.listen(0,'127.0.0.1',r));
const port=srv.address().port, dir=mkdtempSync(join(tmpdir(),'basalt-test-')), state=join(dir,'state.json');
const today=new Date().toISOString().slice(0,10);
function run(extra={}){ return new Promise((resolve)=>{
  const env={...process.env,CT_API_KEY:'test',RACE_COMMIT8:'deadbeef',ONCE:'1',POLL_INTERVAL_SEC:'15',
    PREDICTED_API_URL:`http://127.0.0.1:${port}`,BOT_STATE_FILE:state,...extra};
  const p=spawn('node',['node/bot.mjs'],{env,cwd:new URL('.',import.meta.url).pathname});
  let out='',err=''; p.stdout.on('data',d=>out+=d); p.stderr.on('data',d=>err+=d);
  p.on('close',code=>resolve({code,out,err}));
});}
let fail=0; const check=(name,ok)=>{console.log((ok?'PASS':'FAIL'),name); if(!ok)fail++;};
// 1 brake persistence: stopped latched in state, equity recovered to 99k -> still flat sells, no buys
writeFileSync(state,JSON.stringify({day:today,open:100000,stopped:true,blacklist:{},lastOrder:{}}));
equity='99000'; orders=[]; let r=await run();
check('brake latched across restart (flat, sells only)', r.code===0 && orders.length>0 && orders.every(o=>o.side==='sell'));
check('DOT holding not in default markets -> blocks buys, no DOT order', !orders.some(o=>o.symbol==='DOT-USD'));
check('no delta field leaked to API', orders.every(o=>!('delta' in o)));
check('unique client_order_ids', new Set(orders.map(o=>o.client_order_id)).size===orders.length);
// 2 cooldown persisted: immediate rerun, brake still flat exempt -> sells again; clear stop, normal -> cooldown blocks
let st=JSON.parse(readFileSync(state)); st.stopped=false; st.open=99000; writeFileSync(state,JSON.stringify(st));
orders=[]; r=await run();
check('30m per-symbol cooldown blocks repeat orders', orders.length===0);
// 3 422 blacklist: seed lastOrder empty, orders 422, 3 runs -> blacklist, 4th run symbol skipped
orderStatus=422; equity='99000';
for(let i=0;i<3;i++){ st=JSON.parse(readFileSync(state)); st.lastOrder={}; st.stopped=true; writeFileSync(state,JSON.stringify(st)); orders=[]; r=await run(); }
st=JSON.parse(readFileSync(state));
check('422 counted + persisted', Object.values(st.blacklist).some(v=>v>=3));
st.lastOrder={}; writeFileSync(state,JSON.stringify(st)); orders=[]; r=await run();
const bl=Object.keys(st.blacklist).filter(k=>st.blacklist[k]>=3);
check('blacklisted symbols skipped', bl.length>0 && !orders.some(o=>bl.includes(o.symbol)));
srv.close(); console.log(fail?`${fail} FAIL`:'ALL PASS'); process.exit(fail?1:0);
