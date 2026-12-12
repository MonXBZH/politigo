// A stranger guessing a name's password from many addresses cannot lock its owner out (the per-name cap spares the
// network the account last used), yet the guessing from other networks stays capped.
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {boot,stop,PW,INVITE} from "./server-helpers.mjs";

const call=(port,ip,path,body)=>fetch(`http://127.0.0.1:${port}${path}`,{method:"POST",headers:{"Content-Type":"application/json","X-Forwarded-For":ip},body:JSON.stringify(body)});

test("rotating addresses cannot lock the owner out of a name",{timeout:120000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),"pglock-")),port=18947,srv=await boot(port,dir);
 try{
  const reg=await call(port,"10.20.0.1","/api/register",{name:"Cible Lock",password:PW,invite:INVITE,camp:"left"});assert.equal(reg.status,201);
  for(let i=0;i<55;i++)assert.ok([401,429].includes((await call(port,`10.30.${i}.9`,"/api/login",{name:"Cible Lock",password:"mauvais"+i})).status));
  assert.equal((await call(port,"10.20.0.1","/api/login",{name:"Cible Lock",password:PW})).status,200,"the owner's network still logs in");
  assert.equal((await call(port,"10.99.9.9","/api/login",{name:"Cible Lock",password:PW})).status,429,"an unknown network is still refused");
 }finally{await stop(srv);}
});
