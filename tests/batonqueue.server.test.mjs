// The Duel du Bâton's queue on a real server (1.13.0): one challenge a day and one open at a time (two parallel ones
// make one row), slots checked, then the FIFO queue of the bearer, her two duels a day, and a challenger who no
// longer qualifies dropped. Then the bearer's choice (a booked slot, live now, the ghost), the waiting
// room and the absences. Long deadlines are set by rewriting the stored duels while the server is down.
import {test,before,after} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {boot,stop,player,until,sleep} from "./server-helpers.mjs";
import {BD,rng} from "../web/duel.mjs";

// Run in three processes (batonqueue2/3.server.test.mjs set BQ_PART) so the CI job stays under its timeout: each part resets the duels itself.
const PART=process.env.BQ_PART??"1",PORT={1:3808,2:3809,3:3807}[PART],K=20;
const T=p=>(name,fn)=>{if(PART===p)test(name,fn);};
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
  start=r.json.round.start;if(start==null)await sleep(100);assert.ok(i<60,"the round starts");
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
  await sleep(Math.round(2000/K));   // server: 12 plays a second at most; 2000 game-ms stays under BD.lookahead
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

let A,P,Q,C1,C2,C3,C4,X=[];
before(async()=>{
 dir=mkdtempSync(join(tmpdir(),"pgbq-"));LOG=join(dir,"fetch.log");writeFileSync(LOG,"");
 proc=await boot(PORT,dir,env());
 A=await player(PORT,"Porteuse A","left");P=await player(PORT,"File P","right");Q=await player(PORT,"File Q");
 C1=await player(PORT,"File C1","right");C2=await player(PORT,"File C2");C3=await player(PORT,"File C3","right");C4=await player(PORT,"File C4");
 for(let i=1;i<=6;i++)X.push(await player(PORT,"File X"+i,i%2?"left":"right"));
 db=new DatabaseSync(join(dir,"t.db"),{timeout:5000});
 await down(()=>{for(const c of [A,P,Q,C1,C2,C3,C4,...X])edit(c.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
});
after(async()=>{try{db.close();}catch{}await stop(proc);});

T("1")("one challenge a day, one open at a time; slots checked",async()=>{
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

T("1")("the queue: FIFO, the bearer's two a day, a challenger who no longer qualifies is dropped",async()=>{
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
 await sleep(800);assert.equal(statusOf(C3),"queued");
 // C4 queues too; midnight passes for both heads; C3 no longer qualifies, C4 goes up
 const i4=await id(C4);await solo(C4,i4);assert.equal(statusOf(C4),"queued");
 await down(()=>{
  for(const i of [i1,i2]){const r=db.prepare("SELECT data FROM baton_duels WHERE id=?").get(i),d=JSON.parse(r.data);d.headAt-=2*864e5;db.prepare("UPDATE baton_duels SET data=? WHERE id=?").run(JSON.stringify(d),i);}
  edit(C3.name,S=>{S.flame.pts=100;});
 });
 assert.ok(await until(()=>statusOf(C3)==="void"&&statusOf(C4)==="b_wait",8000),"C3 dropped, C4 at the head");
});

// ---- the bearer's choice (1.13.0). Each test starts from a bearer with no duel and no head today.
function patch(id,fn){const r=db.prepare("SELECT data,expires FROM baton_duels WHERE id=?").get(id),row={data:JSON.parse(r.data),expires:r.expires};fn(row);db.prepare("UPDATE baton_duels SET data=?,expires=? WHERE id=?").run(JSON.stringify(row.data),row.expires,id);}
const clear=()=>down(()=>{
 for(const r of db.prepare("SELECT id FROM baton_duels").all())patch(r.id,x=>{if(x.data.headAt)x.data.headAt-=2*864e5;});
 db.prepare("UPDATE baton_duels SET created=created-2*864e5").run();   // one challenge a day: yesterday s
 db.prepare("UPDATE baton_duels SET status='void',resolved=? WHERE status NOT IN ('void','done','lapsed','forfeit')").run(Date.now());
});
const base=()=>Math.ceil((Date.now()+BD.slotLead+120e3)/BD.slotStep)*BD.slotStep;
async function toWait(c){
 const s1=base(),r=await bat(c,{op:"challenge",slots:[s1,s1+36e5]});assert.equal(r.status,200,JSON.stringify(r.json));
 const id=r.json.duel.id;await solo(c,id);assert.equal(statusOf(c),"b_wait");return {id,s1};
}
const rowOf=id=>{const r=db.prepare("SELECT * FROM baton_duels WHERE id=?").get(id);return {...r,data:JSON.parse(r.data)};};

T("1")("a booked slot: both ready, a live duel on a fresh seed",async()=>{
 await clear();
 const c=X[0],{id,s1}=await toWait(c),soloSeed=rowOf(id).seed;
 const v=(await me(A)).baton.duel;assert.deepEqual(v.slots,[s1,s1+36e5]);assert.equal(v.cOnline,false);
 const bad=await bat(A,{op:"pick",id,slot:s1+BD.slotStep});assert.equal(bad.status,422);assert.equal(bad.json.error,"Ce créneau n'est plus possible.");
 assert.equal((await bat(c,{op:"pick",id,slot:s1})).status,422,"only the bearer chooses");
 const ok=await bat(A,{op:"pick",id,slot:s1});assert.equal(ok.status,200,JSON.stringify(ok.json));
 assert.equal(statusOf(c),"booked");assert.equal((await me(c)).baton.duel.slot,s1);
 // the bearer may not download the challenger's solo before playing it (booked, like queued)
 assert.equal((await bat(A,{op:"play",id,n:0,up:0,presses:[],from:0})).status,422,"the bearer's play in a booked duel");
 await down(()=>patch(id,x=>{x.data.slot=Date.now()+2000;}));
 assert.ok(await until(()=>statusOf(c)==="live",8000),"the room opens at the slot");
 assert.equal(rowOf(id).data.lobby,"slot");assert.deepEqual((await me(c)).baton.duel.ready,{c:false,b:false});
 // A cheer reaches the live duel even from a player whose own duel is queued behind it
 const cheerer=(async()=>{
  assert.ok(await until(()=>rowOf(id).status==="live"&&!rowOf(id).data.lobby,8000),"the live duel runs");
  const q=await bat(C4,{op:"challenge"});assert.equal(q.status,200,JSON.stringify(q.json));
  assert.equal(statusOf(C4),"c_play");   // her own open duel: duelFor(C4) would not be the live one
  return bat(C4,{op:"cheer",e:"fire",side:0});
 })();
 const [rc,rb]=await Promise.all([playRound(c,id,0,{seed:11}),playRound(A,id,0,{seed:21})]);
 assert.ok(rc.over&&rb.over);assert.equal((await cheerer).status,200,"cheer with an own open duel");
 const row=rowOf(id);assert.equal(row.mode,"live");assert.notEqual(row.seed,soloSeed);assert.equal(row.data.lobby,undefined);
});

T("1")("absent at the slot: the bearer alone, the challenger alone, nobody",async()=>{
 const room=async(c,ready)=>{
  await clear();const {id}=await toWait(c);const slot=Date.now()-11*60e3;
  await down(()=>{patch(id,x=>{x.data.lobby="slot";x.data.slot=slot;x.data.ready=ready;x.expires=Date.now()-1000;});db.prepare("UPDATE baton_duels SET status='live' WHERE id=?").run(id);});
  return {id,slot};
 };
 let x=await room(X[1],{c:false,b:true});
 assert.ok(await until(()=>statusOf(X[1])==="b_wait",8000),"the bearer alone: back to her choice");
 let row=rowOf(x.id);assert.ok(row.expires>=x.slot+BD.slotGrace);assert.equal(row.data.lobby,undefined);
 x=await room(X[2],{c:true,b:false});
 assert.ok(await until(()=>statusOf(X[2])==="lapsed",8000),"the challenger alone: lapsed");assert.ok(rowOf(x.id).resolved);
 x=await room(X[3],{c:false,b:false});
 assert.ok(await until(()=>statusOf(X[3])==="b_wait",8000),"nobody: back to her choice");assert.ok(rowOf(x.id).expires>=x.slot+BD.slotGrace);
});

T("1")("a deadline already past is never pushed beyond due + slotGrace by a declined live invite",async()=>{
 await clear();
 const c=X[5],{id}=await toWait(c);
 await down(()=>patch(id,x=>{x.data.due=Date.now()-36e5;x.expires=Date.now()+36e5;}));
 const s=stream(c);try{
  assert.ok(await until(()=>s.events.length>0),"stream open");
  assert.equal((await bat(A,{op:"pick",id,now:true})).status,200);
  assert.equal((await bat(c,{op:"answer",id,live:false})).status,200);
  const row=rowOf(id);assert.equal(row.status,"b_wait");assert.ok(row.expires<=row.data.due+BD.slotGrace,`expires ${row.expires} due ${row.data.due}`);
 }finally{s.close();}
});

T("1")("live now: the challenger accepts or declines",async()=>{
 await clear();
 const c=X[4],{id}=await toWait(c);
 const off=await bat(A,{op:"pick",id,now:true});assert.equal(off.status,422);
 const s=stream(c);try{
  assert.ok(await until(()=>s.events.length>0),"stream open");
  assert.equal((await me(A)).baton.duel.cOnline,true);
  assert.equal((await bat(A,{op:"pick",id,now:true})).status,200);assert.equal(statusOf(c),"invited");
  assert.ok(Math.abs(rowOf(id).expires-(Date.now()+BD.inviteMs))<10e3);
  assert.equal((await bat(A,{op:"answer",id,live:false})).status,422,"the challenger answers");
  assert.equal((await bat(c,{op:"answer",id,live:false})).status,200);assert.equal(statusOf(c),"b_wait");
  assert.equal((await bat(A,{op:"pick",id,now:true})).status,200);
  const r=await bat(c,{op:"answer",id,live:true});assert.equal(r.status,200,JSON.stringify(r.json));
  const row=rowOf(id);assert.equal(row.status,"live");assert.equal(row.data.lobby,"now");assert.deepEqual(row.data.ready,{c:false,b:false});
  assert.ok(Math.abs(row.expires-(Date.now()+BD.slotWait))<10e3);
  // the room holds the solo: no spectator sees it, the bearer cannot read it as a round to play
  assert.equal((await Q.call("GET","/api/baton/watch")).json.watch,null);
  const pl=await bat(A,{op:"play",id,n:BD.rounds-1,up:0,presses:[]});assert.equal(pl.status,422);assert.equal(pl.json.error,"Cette manche n'est pas en jeu.");
 }finally{s.close();}
});

T("1")("from booked, the bearer may still play the ghost",async()=>{
 await clear();
 const c=X[5],{id,s1}=await toWait(c);
 assert.equal((await bat(A,{op:"pick",id,slot:s1})).status,200);assert.equal(statusOf(c),"booked");
 assert.equal((await bat(c,{op:"ready",id})).status,422,"the challenger waits for the slot");
 const r=await bat(A,{op:"ready",id});assert.equal(r.status,200,JSON.stringify(r.json));
 assert.equal(statusOf(c),"b_play");assert.equal(rowOf(id).data.slot,undefined);
});

T("1")("a slot that falls back to the choice and is booked again reminds again",async()=>{
 await clear();
 const c=X[0],{id,s1}=await toWait(c),soon=()=>down(()=>patch(id,x=>{x.data.slot=Date.now()+5*60e3;}));
 assert.equal((await bat(A,{op:"pick",id,slot:s1})).status,200);await soon();
 assert.ok(await until(()=>rowOf(id).data.reminded===true,8000),"first reminder");
 await down(()=>{patch(id,x=>{x.data.slot=Date.now()-11*60e3;x.expires=Date.now()-1000;});db.prepare("UPDATE baton_duels SET status='live' WHERE id=?").run(id);patch(id,x=>{x.data.lobby="slot";x.data.ready={c:false,b:false};});});
 assert.ok(await until(()=>statusOf(c)==="b_wait",8000),"nobody came");assert.equal(rowOf(id).data.reminded,undefined);
 assert.equal((await bat(A,{op:"pick",id,slot:s1})).status,200);await soon();
 assert.ok(await until(()=>rowOf(id).data.reminded===true,8000),"reminded again");
});

// ---- the lapsed duel (1.13.0): the penalty, the successor, the queue behind the staff
const holder=()=>db.prepare("SELECT player_id FROM mythics WHERE item='baton'").get()?.player_id??null;
const flameOf=n=>JSON.parse(db.prepare("SELECT state FROM players WHERE name=?").get(n).state).flame.pts;
const expire=id=>patch(id,x=>{x.expires=Date.now()-1000;});

T("2")("a lapsed duel: -25 % at least 50, the staff stays",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const c=X[0],{id}=await toWait(c);
 await down(()=>expire(id));
 assert.ok(await until(()=>statusOf(c)==="lapsed",8000),"lapsed");
 const row=rowOf(id);assert.equal(row.winner,null);assert.ok(row.resolved);
 assert.ok(Math.abs(flameOf(A.name)-300)<5,`Flamme ${flameOf(A.name)}`);assert.equal(holder(),idOf(A.name));
 // The lapsed card is the two players' alone
 assert.deepEqual([(await me(c)).baton.duel?.status,(await me(c)).baton.duel?.role],["lapsed","challenger"]);
 assert.deepEqual([(await me(A)).baton.duel?.status,(await me(A)).baton.duel?.role],["lapsed","bearer"]);
 assert.equal((await me(Q)).baton.duel,null,"a spectator sees nothing of it");
 const r=await bat(c,{op:"challenge"});assert.equal(r.status,200,"the same day, a new challenge: "+JSON.stringify(r.json));
 // a low Flamme loses the 50 floor, not the quarter
 await clear();await down(()=>edit(A.name,S=>{S.flame.pts=210;}));
 const c2=X[1],w=await toWait(c2);await down(()=>expire(w.id));
 assert.ok(await until(()=>statusOf(c2)==="lapsed",8000));assert.ok(Math.abs(flameOf(A.name)-160)<5,`Flamme ${flameOf(A.name)}`);assert.equal(holder(),idOf(A.name));
});

T("2")("a lapse under 150 picks the best eligible player, never the old bearer; none: the urn",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const [sx,sy,sz]=[C1,C2,C3],c=X[2],{id}=await toWait(c);
 // sx and sy wait in the queue behind the head
 for(const w of [sx,sy]){const r=await bat(w,{op:"challenge"});assert.equal(r.status,200,JSON.stringify(r.json));await solo(w,r.json.duel.id);assert.equal(statusOf(w),"queued");}
 const sxRow=rowsOf(sx).at(-1).id,syRow=rowsOf(sy).at(-1).id,ago=ms=>Date.now()-ms;
 await down(()=>{
  edit(A.name,S=>{S.flame.pts=190;S.xp=99999;});   // the old bearer has the best score: still never chosen
  edit(sx.name,S=>{S.xp=5000;S.flame.pts=400;});edit(sy.name,S=>{S.xp=9000;S.flame.pts=400;});edit(sz.name,S=>{S.xp=9000;S.flame.pts=150;});
  const seen=db.prepare("UPDATE players SET last_seen=? WHERE name=?");seen.run(ago(36e5),sx.name);seen.run(ago(3*864e5),sy.name);seen.run(ago(0),sz.name);
  db.prepare("UPDATE activity SET ua='browser'").run();   // scripted players are "non-browser": not clean for the staff
  expire(id);
 });
 assert.ok(await until(()=>holder()===idOf(sx.name),8000),"the best eligible one holds the staff");
 assert.equal(rowOf(id).status,"lapsed");
 assert.ok((await (await A.call("GET","/api/board")).json).feed.some(e=>/a choisi/.test(e.text)&&e.text.includes(sx.name)&&e.text.includes(A.name)),"the feed says it");
 assert.equal(rowOf(sxRow).status,"void","his own challenge is void");
 assert.equal(rowOf(syRow).bearer,idOf(sx.name));
 assert.ok(await until(()=>rowOf(syRow).status==="b_wait",8000),"the queue follows: sy at the head against the new bearer");
 // nobody eligible: the urn
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=190;});giveStaff(A.name);});
 const c4=X[3],w=await toWait(c4);
 await down(()=>{db.prepare("UPDATE players SET last_seen=?").run(ago(5*864e5));expire(w.id);});
 assert.ok(await until(()=>statusOf(c4)==="lapsed"&&holder()===null,8000),"the urn");
});

T("2")("the queue follows the staff",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});for(const w of [C1,C2,C3])edit(w.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const a=await bat(C1,{op:"challenge"});await solo(C1,a.json.duel.id);assert.equal(statusOf(C1),"b_wait");
 for(const w of [C2,C3]){const r=await bat(w,{op:"challenge"});await solo(w,r.json.duel.id);assert.equal(statusOf(w),"queued");}
 // the bearer played nothing: the replay is over, the challenger wins on the real path
 const i1=a.json.duel.id;
 await down(()=>{db.prepare("UPDATE baton_duels SET status='scheduled',replay_at=?,ends_at=? WHERE id=?").run(Date.now()-2000,Date.now()-1000,i1);patch(i1,x=>{x.data.replayed=true;});});
 assert.ok(await until(()=>holder()===idOf(C1.name),8000),"C1 holds the staff");
 assert.equal(rowOf(i1).winner,idOf(C1.name));
 assert.ok(await until(()=>statusOf(C2)==="b_wait",8000),"C2 is at the head");
 for(const w of [C2,C3])assert.equal(rowsOf(w).at(-1).bearer,idOf(C1.name),`${w.name} now aims at C1`);
});

T("2")("old rows at boot: a scheduled replay is resolved, an old invited goes on",async()=>{
 // scheduled (the old model's replay still to come, the bearer played nothing): the challenger wins on the real path
 await clear();await down(()=>{for(const w of [A,X[0],X[1],X[2]])edit(w.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const {id}=await toWait(X[0]);
 await down(()=>db.prepare("UPDATE baton_duels SET status='scheduled',replay_at=?,ends_at=?,expires=NULL WHERE id=?").run(Date.now()-2000,Date.now()-1000,id));
 assert.ok(await until(()=>holder()===idOf(X[0].name),8000),"resolved at boot, the staff moved");
 assert.equal(rowOf(id).status,"done");assert.equal(rowOf(id).winner,idOf(X[0].name));
 // invited without the room (the old model): no solo played goes back to c_play, a solo played waits for the bearer
 await clear();await down(()=>giveStaff(A.name));
 const fresh=await bat(X[1],{op:"challenge"}),a=fresh.json.duel.id;assert.equal(fresh.status,200,JSON.stringify(fresh.json));
 const b=(await toWait(X[2])).id;
 await down(()=>{db.prepare("UPDATE baton_duels SET status='invited',expires=? WHERE id IN (?,?)").run(Date.now()+864e5,a,b);});
 assert.ok(await until(()=>rowOf(a).status==="c_play"&&rowOf(b).status==="b_wait",8000),"c_play without rounds, b_wait with them");
 assert.equal(rowOf(a).mode,"deferred");assert.ok(Math.abs(rowOf(a).expires-(Date.now()+BD.soloMs))<60e3);
 assert.ok(Math.abs(rowOf(b).expires-(Date.now()+BD.answerMs))<60e3,"24 h to answer");
});

// ---- review of 1.13.0
T("3")("a duel voided earlier in the same tick is not stepped back to life (the urn voids a solo under way)",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=190;});giveStaff(A.name);});
 const head=X[1],{id}=await toWait(head),y=X[4],r=await bat(y,{op:"challenge"});assert.equal(r.status,200,JSON.stringify(r.json));
 const yid=r.json.duel.id;
 // y's round is long started and silent: the referee would advance it and save the old c_play over the void
 await down(()=>{
  patch(yid,x=>{x.data.rounds[0].start=Date.now()-10e3;});
  db.prepare("UPDATE players SET last_seen=?").run(Date.now()-5*864e5);
  expire(id);
 });
 assert.ok(await until(()=>holder()===null,8000),"the staff went to the urn");
 await sleep(800);
 assert.equal(rowOf(yid).status,"void");assert.equal(rowOf(id).status,"lapsed");
});

T("3")("an old b_wait without due: the deadline is kept at the first push",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const c=X[0],{id}=await toWait(c);let exp;
 await down(()=>patch(id,x=>{delete x.data.due;delete x.data.headAt;x.expires=Date.now()+36e5;exp=x.expires;}));
 const s=stream(c);try{
  assert.ok(await until(()=>s.events.length>0),"stream open");
  assert.equal((await bat(A,{op:"pick",id,now:true})).status,200);
  assert.equal((await bat(c,{op:"answer",id,live:false})).status,200);
  assert.equal(rowOf(id).data.due,exp);
 }finally{s.close();}
});

T("3")("a bearer who came to the room still has a fresh window when the challenger stayed away late",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const c=X[2],{id}=await toWait(c);
 await down(()=>{patch(id,x=>{x.data.due=Date.now()-3*36e5;x.data.lobby="slot";x.data.slot=Date.now()-11*60e3;x.data.ready={c:false,b:true};x.expires=Date.now()-1000;});db.prepare("UPDATE baton_duels SET status='live' WHERE id=?").run(id);});
 assert.ok(await until(()=>statusOf(c)==="b_wait",8000),"back to her choice");
 await sleep(800);
 const row=rowOf(id);assert.equal(row.status,"b_wait");assert.ok(row.expires>Date.now()+BD.slotGrace/2,`expires in ${row.expires-Date.now()}`);
});

T("3")("the bearer cannot fetch the ghost of a lapsed duel",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const c=X[3],{id}=await toWait(c);
 await down(()=>expire(id));
 assert.ok(await until(()=>statusOf(c)==="lapsed",8000),"lapsed");
 const r=await bat(A,{op:"play",id,n:0,up:0,presses:[],from:0});assert.equal(r.status,422,JSON.stringify(r.json).slice(0,200));
});

T("3")("the solo's anti-cheat flags do not follow the challenger into the live duel",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const c=X[5],{id}=await toWait(c);
 await down(()=>db.prepare("UPDATE baton_duels SET flags=? WHERE id=?").run(JSON.stringify([{side:"c",name:c.name,n:0,flags:["horloge"]}]),id));
 const s=stream(c);try{
  assert.ok(await until(()=>s.events.length>0),"stream open");
  assert.equal((await bat(A,{op:"pick",id,now:true})).status,200);
  assert.equal((await bat(c,{op:"answer",id,live:true})).status,200);
  assert.equal((await bat(c,{op:"ready",id})).status,200);assert.equal((await bat(A,{op:"ready",id})).status,200);
  const row=rowOf(id);assert.equal(row.mode,"live");assert.equal(row.flags,null);
 }finally{s.close();}
});

T("3")("an anti-cheat flag holds a duel only when the flagged side won",async()=>{
 const end=async(c,side)=>{
  await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
  const {id}=await toWait(c);
  // the bearer played nothing: the solo wins on the clock
  await down(()=>{patch(id,x=>{x.expires=Date.now()-1000;});db.prepare("UPDATE baton_duels SET status='b_play',flags=? WHERE id=?").run(JSON.stringify([{side,name:"x",n:0,flags:["horloge"]}]),id);});
  assert.ok(await until(()=>!["b_play"].includes(rowOf(id).status),8000),"resolved");
  return rowOf(id).status;
 };
 assert.equal(await end(X[0],"b"),"done","a flagged loser: resolved as it stands");assert.ok(await until(()=>holder()===idOf(X[0].name),3000),"the staff moves");
 assert.equal(await end(X[1],"c"),"held","a flagged winner: held");assert.equal(holder(),idOf(A.name));
});

T("3")("a slot the challenger offered can be picked even past the bearer's 24 h",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const c=X[0],{id}=await toWait(c),far=base()+30*36e5;
 await down(()=>patch(id,x=>{x.data.slots=[far];x.expires=Date.now()+36e5;}));
 assert.deepEqual((await me(A)).baton.duel.slots,[far]);
 assert.equal((await bat(A,{op:"pick",id,slot:far})).status,200);assert.equal(statusOf(c),"booked");
});

T("3")("a challenger still sees the end of his own duel when the next one is already at the head",async()=>{
 await clear();await down(()=>{edit(A.name,S=>{S.flame.pts=400;});giveStaff(A.name);});
 const first=X[2],{id}=await toWait(first),r=await bat(X[3],{op:"challenge"});assert.equal(r.status,200,JSON.stringify(r.json));
 await solo(X[3],r.json.duel.id);assert.equal(statusOf(X[3]),"queued");
 await down(()=>db.prepare("UPDATE baton_duels SET status='done',winner=?,resolved=? WHERE id=?").run(idOf(A.name),Date.now(),id));
 assert.ok(await until(()=>statusOf(X[3])==="b_wait",8000),"the next one is at the head");
 const v=(await me(first)).baton.duel;assert.equal(v.id,id);assert.equal(v.status,"done");assert.equal(v.result.winner,"b");
});
