// The Duel du Bâton's queue on a real server (1.13.0): one challenge a day and one open at a time (two parallel ones
// make one row), slots checked, then the FIFO queue of the bearer, her two duels a day, and a challenger who no
// longer qualifies dropped. Long deadlines are set by rewriting the stored duels while the server is down.
import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {boot,stop,player,until,sleep} from "./server-helpers.mjs";
import {BD,rng} from "../web/duel.mjs";

const PORT=3978,K=5;
let dir,LOG,proc,db;
const env=()=>({NODE_OPTIONS:"--import /w/tests/stub-fetch.mjs",STUB_FETCH_LOG:LOG,POLITIGO_BATON_SPEED:String(K)});
const me=async c=>(await c.call("GET","/api/me")).json;
const bat=(c,body)=>c.call("POST","/api/baton",body);
const idOf=name=>db.prepare("SELECT id FROM players WHERE name=?").get(name).id;
const rowsOf=c=>db.prepare("SELECT * FROM baton_duels WHERE challenger=? ORDER BY id").all(idOf(c.name));
const statusOf=c=>rowsOf(c).at(-1)?.status;
async function down(fn){await stop(proc);fn();proc=await boot(PORT,dir,env());}
function edit(name,fn){
 const r=db.prepare("SELECT state FROM players WHERE name=?").get(name),S=JSON.parse(r.state);fn(S);
 db.prepare("UPDATE players SET state=? WHERE name=?").run(JSON.stringify(S),name);
}
function giveStaff(name){
 db.prepare("DELETE FROM mythics").run();
 let deaths=0;edit(name,S=>{deaths=S.deaths??0;if(!S.wardrobe.own.includes("baton"))S.wardrobe.own.push("baton");});
 db.prepare("INSERT INTO mythics(item,player_id,t,deaths,warned) VALUES('baton',?,?,?,0)").run(idOf(name),Date.now(),deaths);
}
// A scripted browser for one solo round (see tests/baton.server.test.mjs).
async function playRound(c,id,n,{acc=.9,sd=45,seed=1}={}){
 let start=null;
 for(let i=0;start==null;i++){
  const r=await bat(c,{op:"ready",id});assert.equal(r.status,200,`${c.name} ready: ${JSON.stringify(r.json)}`);
  start=r.json.round.start;if(start==null)await sleep(250);assert.ok(i<60,"the round starts");
 }
 const r0=rng(seed),g=()=>Math.sqrt(-2*Math.log(r0()||1e-9))*Math.cos(2*Math.PI*r0());
 let plan=[],up=0,first=true;
 await sleep(Math.max(0,start-Date.now()));
 for(;;){
  const u=Math.max(up,Math.floor((Date.now()-start)*K)-60),presses=plan.filter(([t])=>t>up&&t<=u);
  const r=await bat(c,{op:"play",id,n,up:u,presses,...(first?{from:0}:{})});
  assert.equal(r.status,200,`${c.name} play: ${JSON.stringify(r.json)}`);
  up=u;
  for(const [t,l] of r.json.notes){const tp=Math.round(t+g()*sd);if(r0()<acc&&tp>u)plan.push([tp,l]);}
  plan.sort((a,b)=>a[0]-b[0]);first=false;
  if(r.json.over)return r.json;
  await sleep(150);
 }
}
async function solo(c,id){for(let n=0;n<BD.rounds;n++)await playRound(c,id,n,{seed:30+n});}

function stream(c){
 const ac=new AbortController(),events=[];
 fetch(`http://127.0.0.1:${PORT}/events`,{headers:{Cookie:c.cookie},signal:ac.signal}).then(async r=>{
  const dec=new TextDecoder();let buf="";
  for await(const chunk of r.body){
   buf+=dec.decode(chunk,{stream:true});let i;
   while((i=buf.indexOf("\n\n"))>=0){const block=buf.slice(0,i);buf=buf.slice(i+2);
    const ev=/^event: (.*)$/m.exec(block)?.[1],data=/^data: (.*)$/m.exec(block)?.[1];if(ev)events.push({ev,data:data&&JSON.parse(data)});}
  }
 }).catch(()=>{});
 return {events,close:()=>ac.abort()};
}

let A,P,Q,C1,C2,C3,C4;
before(async()=>{
 dir=mkdtempSync(join(tmpdir(),"pgbq-"));LOG=join(dir,"fetch.log");writeFileSync(LOG,"");
 proc=await boot(PORT,dir,env());
 A=await player(PORT,"Porteuse A","left");P=await player(PORT,"File P","right");Q=await player(PORT,"File Q");
 C1=await player(PORT,"File C1","right");C2=await player(PORT,"File C2");C3=await player(PORT,"File C3","right");C4=await player(PORT,"File C4");
 db=new DatabaseSync(join(dir,"t.db"),{timeout:5000});
 await down(()=>{for(const c of [A,P,Q,C1,C2,C3,C4])edit(c.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
});
after(async()=>{try{db.close();}catch{}await stop(proc);});

test("one challenge a day, one open at a time; slots checked",async()=>{
 const bad=await bat(P,{op:"challenge",slots:["x"]});assert.equal(bad.status,422);assert.equal(bad.json.error,"Créneaux invalides.");
 assert.equal(rowsOf(P).length,0);
 const r=await bat(P,{op:"challenge"});assert.equal(r.status,200,JSON.stringify(r.json));
 assert.equal(rowsOf(P).length,1);assert.equal(statusOf(P),"c_play");
 assert.equal((await bat(P,{op:"challenge"})).json.error,"Ton défi est déjà en cours.");
 // yesterday's void one: today's challenge is allowed
 await down(()=>db.prepare("UPDATE baton_duels SET status='void',created=created-2*864e5 WHERE challenger=?").run(idOf(P.name)));
 assert.equal((await bat(P,{op:"challenge"})).status,200);
 // void, but today: still one a day
 await down(()=>db.prepare("UPDATE baton_duels SET status='void' WHERE challenger=?").run(idOf(P.name)));
 assert.equal((await bat(P,{op:"challenge"})).json.error,"Un défi pour le Bâton par jour : reviens demain.");
 // two parallel challenges of one player: one row
 const two=await Promise.all([bat(Q,{op:"challenge"}),bat(Q,{op:"challenge"})]);
 assert.deepEqual(two.map(x=>x.status).sort(),[200,422]);assert.equal(rowsOf(Q).length,1);
 await down(()=>db.prepare("UPDATE baton_duels SET status='void' WHERE challenger=?").run(idOf(Q.name)));
});

test("the queue: FIFO, the bearer's two a day, a challenger who no longer qualifies is dropped",async()=>{
 const id=async c=>{const r=await bat(c,{op:"challenge"});assert.equal(r.status,200,JSON.stringify(r.json));return r.json.duel.id;};
 const i1=await id(C1);await solo(C1,i1);
 assert.equal(statusOf(C1),"b_wait");
 const r1=rowsOf(C1)[0];assert.ok(Math.abs(r1.expires-(Date.now()+BD.answerMs))<60e3,"24 h to answer");
 const i2=await id(C2),i3=await id(C3);
 await Promise.all([solo(C2,i2),solo(C3,i3)]);
 assert.equal(statusOf(C2),"queued");assert.equal(statusOf(C3),"queued");
 assert.deepEqual((await me(C3)).baton.duel.queue,{pos:2,len:2});
 assert.equal((await me(A)).baton.duel.waiting,2);
 // C1 done (void): C2 takes the head; C3, queued with a stream open, keeps his own view with his new place
 await down(()=>db.prepare("UPDATE baton_duels SET status='void',resolved=? WHERE id=?").run(Date.now(),i1));
 const s3=stream(C3);
 assert.ok(await until(()=>statusOf(C2)==="b_wait",8000),"C2 at the head");
 assert.ok(await until(()=>s3.events.some(e=>e.ev==="baton"&&e.data.baton?.duel?.queue?.pos===1),5000),"C3 told his new place");
 const last=s3.events.filter(e=>e.ev==="baton"&&e.data.baton).at(-1).data.baton.duel;s3.close();
 assert.equal(last.role,"challenger");assert.deepEqual(last.queue,{pos:1,len:1});
 // C2 done: C3 waits, two heads today
 await down(()=>db.prepare("UPDATE baton_duels SET status='void',resolved=? WHERE id=?").run(Date.now(),i2));
 await sleep(1500);assert.equal(statusOf(C3),"queued");
 // C4 queues too; midnight passes for both heads; C3 no longer qualifies, C4 goes up
 const i4=await id(C4);await solo(C4,i4);assert.equal(statusOf(C4),"queued");
 await down(()=>{
  for(const i of [i1,i2]){const r=db.prepare("SELECT data FROM baton_duels WHERE id=?").get(i),d=JSON.parse(r.data);d.headAt-=2*864e5;db.prepare("UPDATE baton_duels SET data=? WHERE id=?").run(JSON.stringify(d),i);}
  edit(C3.name,S=>{S.flame.pts=100;});
 });
 assert.ok(await until(()=>statusOf(C3)==="void"&&statusOf(C4)==="b_wait",8000),"C3 dropped, C4 at the head");
});
