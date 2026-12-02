// What's new (web/changelog.mjs): which entries a player sees after an update, and the entries themselves (node --test).
import {test} from "node:test";
import assert from "node:assert/strict";
import {CHANGELOG,missedEntries,latestEntry,releasesUpTo} from "../web/changelog.mjs";
import {HELP,helpOf,SHEET_HELP} from "../web/help.mjs";
import {releaseOf,cmpRelease} from "../web/rules.mjs";

const fake=[{version:"1.5.0"},{version:"1.4.1"},{version:"1.4.0"},{version:"1.3.0"}];
// missedEntries reads the real CHANGELOG: swapped in place for the duration of a test.
function withLog(entries,fn){const saved=CHANGELOG.splice(0,CHANGELOG.length,...entries);try{fn();}finally{CHANGELOG.splice(0,CHANGELOG.length,...saved);}}

test("every entry is well formed, newest first, with French text and a real date",()=>{
 assert.ok(CHANGELOG.length>=1);
 const versions=CHANGELOG.map(e=>e.version);
 assert.equal(new Set(versions).size,versions.length,"no version twice");
 for(let i=0;i<CHANGELOG.length;i++){
  const e=CHANGELOG[i];
  assert.equal(releaseOf(e.version),e.version,`${e.version} is a plain release number (no "v")`);
  assert.match(e.date,/^\d{4}-\d{2}-\d{2}$/);assert.ok(Number.isFinite(Date.parse(e.date)));
  assert.ok(Array.isArray(e.added)&&Array.isArray(e.fixed)&&Array.isArray(e.changed??[])&&Array.isArray(e.admin??[]),`${e.version}: lists only`);
  assert.ok(e.added.length+(e.changed??[]).length+e.fixed.length+(e.admin??[]).length>0,`${e.version} says something`);   // a release for the organiser only: its admin lines
  for(const t of [...e.added,...(e.changed??[]),...e.fixed,...(e.admin??[])])assert.ok(typeof t==="string"&&t.length>10&&t.length<400);
  if(i)assert.ok(cmpRelease(CHANGELOG[i-1].version,e.version)>0,"newest first");
 }
});

test("a player sees each release he missed once, newest first, and never one ahead of the server",()=>withLog(fake,()=>{
 assert.deepEqual(missedEntries("1.3.0","1.5.0").map(e=>e.version),["1.5.0","1.4.1","1.4.0"]);
 assert.deepEqual(missedEntries("1.4.1","1.5.0").map(e=>e.version),["1.5.0"]);
 assert.deepEqual(missedEntries("1.5.0","1.5.0"),[],"already read");
 assert.deepEqual(missedEntries("1.3.0","1.4.0").map(e=>e.version),["1.4.0"],"an entry written ahead of the tag waits for it");
 assert.deepEqual(missedEntries("1.5.0","1.4.0"),[],"a server rolled back shows nothing");
 assert.deepEqual(missedEntries("1.4.5","1.5.0").map(e=>e.version),["1.5.0"],"a release without an entry is fine");
}));

test("an account that never read anything sees only the current release; a dev server shows nothing",()=>withLog(fake,()=>{
 assert.deepEqual(missedEntries(null,"1.5.0").map(e=>e.version),["1.5.0"]);
 assert.deepEqual(missedEntries(null,"1.4.5"),[],"no entry for this release, no history dump");
 assert.deepEqual(missedEntries("1.3.0",null),[]);assert.deepEqual(missedEntries(null,null),[]);
}));

test("the on-demand button shows this release's entry, or the newest one it knows",()=>withLog(fake,()=>{
 assert.equal(latestEntry("1.4.1").version,"1.4.1");
 assert.equal(latestEntry("1.4.5").version,"1.4.1","a release without an entry: the one before");
 assert.equal(latestEntry(null).version,"1.5.0","dev server: the newest");
 assert.equal(latestEntry("1.0.0").version,"1.5.0","older than everything: still something to show");
}));

test("the history: every release up to the server's, newest first; none written ahead of its tag",()=>withLog(fake,()=>{
 assert.deepEqual(releasesUpTo("1.4.1").map(e=>e.version),["1.4.1","1.4.0","1.3.0"]);
 assert.deepEqual(releasesUpTo("1.4.5").map(e=>e.version),["1.4.1","1.4.0","1.3.0"]);
 assert.deepEqual(releasesUpTo(null).map(e=>e.version),["1.5.0","1.4.1","1.4.0","1.3.0"],"dev server: all");
}));

test("the guide: sections well formed, numbers filled in, every link from the news and the sheets leads somewhere",()=>{
 const ids=HELP.map(h=>h.id);assert.equal(new Set(ids).size,ids.length);
 for(const h of HELP){
  assert.ok(h.title.length>3&&h.parts.length>0,h.id);
  for(const p of h.parts.flat()){assert.ok(typeof p==="string"&&p.length>10,h.id);assert.doesNotMatch(p,/undefined|NaN|\[object/,`${h.id}: ${p}`);}
 }
 for(const e of CHANGELOG)for(const id of e.help??[])assert.ok(helpOf(id),`${e.version}: help « ${id} »`);
 for(const [k,id] of Object.entries(SHEET_HELP))assert.ok(helpOf(id),`sheet ${k}: help « ${id} »`);
 // no spoiler: the guide never names what the Flamme attracts
 assert.doesNotMatch(JSON.stringify(HELP),/b[âa]ton|mythique|apprix/i);
});

test("the Collage guide: 48 h, level 3, in the 1.9.0 news, no spoiler; the série rule is explained",async()=>{
 const {readFileSync}=await import("node:fs");
 const {ITEMS}=await import("../web/wardrobe.mjs");
 const txt=h=>h.parts.flat().join(" ");
 const c=helpOf("collage");assert.ok(c);assert.match(c.title,/Collage/);
 assert.match(txt(c),/48 h/);assert.match(txt(c),/niveau 3/);assert.match(txt(c),/minuit/);assert.match(txt(c),/bénévoles/);
 assert.equal(SHEET_HELP.wall,"collage");
 const e=CHANGELOG.find(x=>x.version==="1.9.0");assert.ok(e.help.includes("collage"));
 assert.ok(e.added.some(l=>/Collage/.test(l))&&e.admin.some(l=>/Collage/.test(l)));
 assert.doesNotMatch(txt(c)+[...e.added,...e.admin].filter(l=>/Collage/.test(l)).join(" "),/b[âa]ton|ultra|mythique/i);
 const xp=txt(helpOf("xp"));assert.match(xp,/série/);assert.match(xp,/50/);assert.match(xp,/zéro/);
 assert.ok(e.fixed.some(l=>/série/.test(l)&&/50/.test(l)));
 // SOURCES.md (generated): lists the public-fact pieces, never an ultra or mythique one
 const src=readFileSync(new URL("../docs/SOURCES.md",import.meta.url),"utf8");
 assert.match(src,/## Garde-robe : pièces qui évoquent des faits publics/);
 for(const it of Object.values(ITEMS)){
  const shown=["commun","rare","epique","legendaire"].includes(it.rarity)&&it.pool!=="noel";   // the Advent outfits stay a surprise
  assert.equal(src.includes(`| ${it.name.replace(/\|/g,"\\|")} |`),shown,it.name);
 }
});
