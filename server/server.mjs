// PolitiGo game server: accounts, the authoritative game clock, the leaderboard and the live feed.
// No dependency outside Node itself (node:http, node:sqlite, node:crypto).
import http from "node:http";
import net from "node:net";
import crypto from "node:crypto";
import {promisify} from "node:util";
import {AsyncLocalStorage} from "node:async_hooks";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,writeFileSync,lstatSync,unlinkSync,chmodSync,readdirSync,statSync} from "node:fs";
import {dirname,join} from "node:path";
import * as R from "./rules.mjs";
import * as A from "./activities.mjs";
import * as E from "./events.mjs";
import * as P from "./push.mjs";
import {createChat} from "./chat.mjs";
import {linkConfig,instanceId,startLink} from "./adminlink.mjs";
import * as W from "./wardrobe.mjs";
import * as D from "./duel.mjs";
import * as SF from "./snowfront.mjs";
import {createChallenges} from "./snowchallenges.mjs";
import * as MK from "./market.mjs";
import {createMarket,netPrefix} from "./marketstore.mjs";
import * as WL from "./wall.mjs";
import {createWall} from "./wallstore.mjs";

const env=process.env;
process.umask(0o077);
const PORT=Number(env.PORT||3000);
// Baked into the image from git describe; anything that is not a plain version string is shown as "dev".
const VERSION=/^[0-9A-Za-z._+-]{1,40}$/.test(env.POLITIGO_VERSION||"")?env.POLITIGO_VERSION:"dev";
const DB_PATH=env.DB_PATH||"/data/politigo.db";
// Invite code: POLITIGO_INVITE, "off" to close registrations, or unset for a code generated once and kept next to
// the database (same code across restarts and image updates; delete the file and restart for a new one).
const INVITE_FILE=join(dirname(DB_PATH),"invite.txt");
let INVITE=(env.POLITIGO_INVITE||"").trim(),INVITE_GENERATED=false,INVITE_NEW=false;
if(INVITE.toLowerCase()==="off")INVITE="";
else if(INVITE){
 // A short or example invite code would open the game to anyone who reads the repository: refuse to start.
 if(INVITE.length<16||INVITE==="change-moi-en-un-code-long"){
  console.error("POLITIGO_INVITE is too weak: use at least 16 random characters (and not the example value).");process.exit(1);
 }
}else{
 try{INVITE=readFileSync(INVITE_FILE,"utf8").trim();}catch(e){if(e.code!=="ENOENT")console.error(`${INVITE_FILE}: ${e.message}`);}
 if(INVITE.length<16){
  INVITE="politigo-"+crypto.randomBytes(12).toString("base64url");INVITE_NEW=true;
  // An unwritable volume must not take the game down: the code then just changes at every start (and says so).
  try{writeFileSync(INVITE_FILE,INVITE+"\n",{mode:0o600});}
  catch(e){console.error(`Invite code NOT saved (${e.message}): it will change at the next start. Set POLITIGO_INVITE to keep one.`);}
 }
 INVITE_GENERATED=true;
}
// A short label for the admin interface, which may manage several servers.
const SERVER_NAME=(env.POLITIGO_SERVER_NAME||"").normalize("NFC").replace(/\s+/g," ").replace(/[\p{Cc}\p{Cf}]/gu,"").trim().slice(0,40)||"PolitiGo";
const SPEED=Math.max(1,Math.min(3600,Number(env.POLITIGO_SPEED)||1));   // >1 only on a test server
const COOKIE_SECURE=env.COOKIE_SECURE!=="0";
// Proxies in front of us that append to X-Forwarded-For: the site's reverse proxy + this stack's nginx.
const PROXY_HOPS=Math.max(0,Number(env.PROXY_HOPS??2));
const SWEEP_MS=Number(env.SWEEP_MS||30000);
// Presence changes reach the board at most once per PRESENCE_MS: a refresh or a reconnect does not flicker, and a
// client opening and closing streams in a loop cannot make the server rebroadcast the board to everyone.
const PRESENCE_MS=Math.max(0,Number(env.PRESENCE_MS??8000));
// Every game change used to resend the whole board to every stream: now at most one board per BOARD_MS.
const BOARD_MS=Math.max(0,Number(env.BOARD_MS??1000));
const MAX_PLAYERS=Math.max(1,Number(env.MAX_PLAYERS)||50);   // a leaked invite code cannot flood the database
const SESSION_DAYS=90,BODY_LIMIT=4096,ACTION_BODY_LIMIT=16384,FEED_KEEP=200,SESSIONS_PER_PLAYER=10,SSE_PER_PLAYER=3,SSE_TOTAL=300,SSE_PER_IP=12;
// Sign-ups per address and hour: a group of friends behind one box, not a farm of accounts. Only wrong invite codes
// count against guessing; a typo in the form (name taken, short password) costs nothing.
const REG_PER_HOUR=4,REG_BAD_INVITE_PER_HOUR=5;
// Said at start: the streams the players may open together must fit within the server-wide cap.
if(MAX_PLAYERS*SSE_PER_PLAYER>SSE_TOTAL*0.8)console.warn(`MAX_PLAYERS ${MAX_PLAYERS} × ${SSE_PER_PLAYER} live streams is close to or above the server cap of ${SSE_TOTAL}: some screens may be turned away.`);
// The __Host- prefix makes the browser refuse the cookie unless it is Secure, host-only and Path=/.
const COOKIE=COOKIE_SECURE?"__Host-pg_session":"pg_session";
R.setTimeZone(env.POLITIGO_TZ||"Europe/Paris");
// Duel eligibility. The two knobs exist for tests (fresh level-1 accounts) and can only LOWER the rules' values.
const knob=(v,def)=>{const n=Number(v);return v!==undefined&&v!==""&&Number.isFinite(n)&&n>=0?Math.min(def,n):def;};
const DUEL_MIN_LEVEL=knob(env.POLITIGO_DUEL_MIN_LEVEL,R.DUEL.minLevel),DUEL_MIN_AGE=knob(env.POLITIGO_DUEL_MIN_AGE_H,R.DUEL.minAgeMs/R.H)*R.H;
// Said at every start: a test setting left on a real server opens duels to fresh accounts (and to alts).
if(DUEL_MIN_LEVEL!==R.DUEL.minLevel||DUEL_MIN_AGE!==R.DUEL.minAgeMs)console.warn(`Duel test settings active: level ${DUEL_MIN_LEVEL}+, accounts ${DUEL_MIN_AGE/R.H} h old+ (normal: ${R.DUEL.minLevel}, ${R.DUEL.minAgeMs/R.H} h).`);
// La Brocante: the duels' level, and an account age of its own (3 days), which the knob can only lower (tests).
const MARKET_MIN_AGE=knob(env.POLITIGO_MARKET_MIN_AGE_H,MK.MARKET.minAgeMs/R.H)*R.H;
if(MARKET_MIN_AGE!==MK.MARKET.minAgeMs)console.warn(`Brocante test setting active: accounts ${MARKET_MIN_AGE/R.H} h old+ (normal: ${MK.MARKET.minAgeMs/R.H} h).`);
// La Nuit du collage opens at level 3; the knob can only lower it (tests).
const WALL_LEVEL=3,WALL_MIN_LEVEL=knob(env.POLITIGO_WALL_MIN_LEVEL,WALL_LEVEL);
if(WALL_MIN_LEVEL!==WALL_LEVEL)console.warn(`Collage test setting active: level ${WALL_MIN_LEVEL}+ (normal: ${WALL_LEVEL}).`);
// The Duel du Bâton on a test server: its rounds' clock runs this many times faster.
// Never set on a real server (said at start).
const BATON_K=Math.max(1,Math.min(20,Math.floor(Number(env.POLITIGO_BATON_SPEED))||1));
if(BATON_K!==1)console.warn(`Bâton duel test setting active: clock x${BATON_K}.`);
// A turn is void past the debate, its countdown and the same grace as the solo mini-games.
// The longest turn: the clock plus every right answer's gain, the countdown and the grace.
const DUEL_LEAD_MS=R.DEBATE.intro+R.MINI_RULES.graceSeconds*1000,DUEL_TURN_MS=R.MINI.debate.ms+R.DEBATE.maxPoints*R.DEBATE.gain+DUEL_LEAD_MS;
// The server-paced debate's length. The knob exists for tests (a turn in 2 s) and can only SHORTEN it.
const DEBATE_MS=knob(env.POLITIGO_DEBATE_MS,R.MINI.debate.ms);
if(DEBATE_MS!==R.MINI.debate.ms)console.warn(`Debate test setting active: ${DEBATE_MS} ms of play (normal: ${R.MINI.debate.ms}).`);
// Seasonal events (Halloween): "auto" follows the calendar, "off" switches them off, "halloween" forces it (a test).
let EVENT_MODE=R.EVENT_MODES.includes(env.POLITIGO_EVENT)?env.POLITIGO_EVENT:"auto";
if(env.POLITIGO_EVENT&&EVENT_MODE!==env.POLITIGO_EVENT)console.error(`POLITIGO_EVENT must be one of ${R.EVENT_MODES.join(", ")}: using auto.`);
if(EVENT_MODE!=="auto")console.warn(`Seasonal event forced: ${EVENT_MODE}.`);
const eventNow=()=>R.eventAt(Date.now(),EVENT_MODE);
// The Trêve's New Year midnight (1 Jan 00:00, server time) moved to another instant, in ms: a test setting, so a
// released image refuses to start with it (it would close the Front de neige and send the toast at any time).
let NEWYEAR_AT=null;
if(env.POLITIGO_NEWYEAR_AT!==undefined&&env.POLITIGO_NEWYEAR_AT!==""){
 // The raw variable: anything but unset, empty or "dev" (even a value VERSION would show as "dev") is refused.
 const rawVersion=env.POLITIGO_VERSION??"";
 if(rawVersion!==""&&rawVersion!=="dev"){console.error("POLITIGO_NEWYEAR_AT is a test setting: refused unless POLITIGO_VERSION is unset or \"dev\". Remove it.");process.exit(1);}
 const n=Number(env.POLITIGO_NEWYEAR_AT);
 if(!Number.isSafeInteger(n)||n<=0){console.error("POLITIGO_NEWYEAR_AT must be an instant in ms since 1970.");process.exit(1);}
 NEWYEAR_AT=n;console.warn(`New Year test setting active: midnight at ${new Date(n).toISOString()}.`);
}
// La Nuit du collage's close moved to an instant, in ms: a test setting (refused on a released image, like the New Year's).
// It closes the night of that instant's day once, at that instant; the real midnights then go on as usual.
let WALL_CLOSE_AT=null;
if(env.POLITIGO_WALL_CLOSE_AT!==undefined&&env.POLITIGO_WALL_CLOSE_AT!==""){
 const rawVersion=env.POLITIGO_VERSION??"";
 if(rawVersion!==""&&rawVersion!=="dev"){console.error("POLITIGO_WALL_CLOSE_AT is a test setting: refused unless POLITIGO_VERSION is unset or \"dev\". Remove it.");process.exit(1);}
 const n=Number(env.POLITIGO_WALL_CLOSE_AT);
 if(!Number.isSafeInteger(n)||n<=0){console.error("POLITIGO_WALL_CLOSE_AT must be an instant in ms since 1970.");process.exit(1);}
 WALL_CLOSE_AT=n;console.warn(`Collage test setting active: night close at ${new Date(n).toISOString()}.`);
}
// The timed events still to come or running (the table holds them all): read by every action and every clock tick.
let EVENTS=[];
const fxOf=p=>t=>E.effectsOf(EVENTS,p.state.camp,t);
// Web Push: on unless POLITIGO_PUSH=off. The contact goes into every VAPID token, so a push service can reach the admin.
const PUSH_ON=env.POLITIGO_PUSH!=="off",PUSH_DEFAULT_CONTACT="https://github.com/MonXBZH/politigo";
let PUSH_CONTACT=(env.POLITIGO_PUSH_CONTACT||"").trim()||PUSH_DEFAULT_CONTACT;
if(!/^(mailto:|https:\/\/)[^\s]{3,200}$/.test(PUSH_CONTACT)){console.error("POLITIGO_PUSH_CONTACT must be a mailto: or https:// URL: using the default.");PUSH_CONTACT=PUSH_DEFAULT_CONTACT;}

// ===================================================================== STORAGE
// A short wait rather than an immediate "database is locked" when another process (a backup, a maintenance
// command) holds the file for a moment.
const db=new DatabaseSync(DB_PATH,{timeout:5000});
// A database created by an older version (before the umask) is made private too; another owner's file is left alone.
for(const f of [DB_PATH,DB_PATH+"-wal",DB_PATH+"-shm"]){try{chmodSync(f,0o600);}catch{}}
// Two servers opening the same file at once (a restart overlapping the old process, the tests): switching to WAL and
// creating the schema can answer "database is locked" at once, without the busy wait. Every statement below is
// idempotent, so it is simply run again for a few seconds.
function bootExec(sql){
 const end=Date.now()+10e3,pause=new Int32Array(new SharedArrayBuffer(4));
 for(;;){try{db.exec(sql);return;}catch(e){if(![5,6].includes(e.errcode)||Date.now()>end)throw e;Atomics.wait(pause,0,0,25+Math.floor(Math.random()*50));}}
}
bootExec(`PRAGMA journal_mode=WAL;PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS players(id INTEGER PRIMARY KEY,name TEXT NOT NULL,name_key TEXT NOT NULL UNIQUE,pass TEXT NOT NULL,
 created INTEGER NOT NULL,state TEXT NOT NULL,score INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL,seen_version TEXT);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS feed(id INTEGER PRIMARY KEY,t INTEGER NOT NULL,player TEXT NOT NULL,kind TEXT NOT NULL,text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS duels(id INTEGER PRIMARY KEY,game TEXT NOT NULL,
 challenger INTEGER NOT NULL,defender INTEGER NOT NULL,
 seed INTEGER NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,c_started INTEGER,c_score INTEGER,d_started INTEGER,d_score INTEGER,
 expires INTEGER,resolved INTEGER,winner INTEGER,paid INTEGER NOT NULL DEFAULT 0,sday INTEGER,rday INTEGER);
CREATE INDEX IF NOT EXISTS duels_challenger ON duels(challenger);
CREATE INDEX IF NOT EXISTS duels_defender ON duels(defender);
CREATE INDEX IF NOT EXISTS duels_status ON duels(status);
CREATE TABLE IF NOT EXISTS push_subs(id INTEGER PRIMARY KEY,player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
 endpoint TEXT NOT NULL UNIQUE,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS push_subs_player ON push_subs(player_id);
CREATE TABLE IF NOT EXISTS admin_log(id INTEGER PRIMARY KEY,t INTEGER NOT NULL,via TEXT NOT NULL,cmd TEXT NOT NULL,target TEXT,detail TEXT);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,type TEXT NOT NULL,name TEXT NOT NULL,msg TEXT NOT NULL,params TEXT NOT NULL,starts INTEGER NOT NULL,ends INTEGER NOT NULL,
 who TEXT NOT NULL,rep TEXT NOT NULL,push INTEGER NOT NULL,remind INTEGER NOT NULL,author TEXT,stopped INTEGER NOT NULL DEFAULT 0,started INTEGER NOT NULL DEFAULT 0,reminded INTEGER NOT NULL DEFAULT 0,
 closed INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS schedules(id INTEGER PRIMARY KEY,text TEXT NOT NULL,target TEXT NOT NULL,kind TEXT NOT NULL,at INTEGER,time TEXT,days TEXT,
 until INTEGER,next INTEGER,last INTEGER,enabled INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS activity(player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,t INTEGER NOT NULL,kind TEXT NOT NULL,live INTEGER NOT NULL,ua TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS activity_player ON activity(player_id,t);
CREATE INDEX IF NOT EXISTS activity_t ON activity(t);
CREATE TABLE IF NOT EXISTS mini_scores(id INTEGER PRIMARY KEY,player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,t INTEGER NOT NULL,
 game TEXT NOT NULL,score INTEGER,secs REAL,errors INTEGER,flags TEXT);
CREATE INDEX IF NOT EXISTS mini_scores_player ON mini_scores(player_id,t);
CREATE INDEX IF NOT EXISTS mini_scores_t ON mini_scores(t);
CREATE TABLE IF NOT EXISTS tombstones(name_key TEXT PRIMARY KEY,created INTEGER NOT NULL,deleted INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS admin_acks(key TEXT PRIMARY KEY,t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS mythics(item TEXT PRIMARY KEY,player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,t INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS baton_duels(id INTEGER PRIMARY KEY,challenger INTEGER REFERENCES players(id) ON DELETE CASCADE,bearer INTEGER REFERENCES players(id) ON DELETE CASCADE,
 seed INTEGER NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER,data TEXT NOT NULL DEFAULT '{}',replay_at INTEGER,ends_at INTEGER,
 resolved INTEGER,winner INTEGER,flags TEXT);
CREATE INDEX IF NOT EXISTS baton_duels_status ON baton_duels(status);`);
// Duels from before the server-paced debate: its turn state, the per-turn flags, what the result changed (to annul
// it), when each side first answered and finished (the multi-account signals), the challenger's errors (the tie-break).
for(const [col,type] of [["turn","TEXT"],["flags","TEXT"],["fx","TEXT"],["c_first","INTEGER"],["d_first","INTEGER"],["c_done","INTEGER"],["c_errors","INTEGER"]]){
 if(db.prepare("PRAGMA table_info(duels)").all().some(c=>c.name===col))continue;
 try{db.exec(`ALTER TABLE duels ADD COLUMN ${col} ${type}`);}catch(e){if(!/duplicate column/i.test(e.message))throw e;}
}
// Duels outlive a deleted account (1.7.1): its rival keeps their record and the day's counts (challenges sent, wins
// paid), until the usual purge. The table of an older version took them along (ON DELETE CASCADE): it is rebuilt
// without the link, once, in one transaction; another process starting on the same file waits, then finds it done.
// The ids stay (an id is never given twice, see insertPlayer); an older version names the gone player "?".
{const linked=()=>db.prepare("PRAGMA foreign_key_list(duels)").all().length>0;
 if(linked()){
  db.exec("BEGIN IMMEDIATE");
  try{
   if(linked()){
    const sql=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='duels'").get().sql;
    const bare=sql.replace(/\s+REFERENCES\s+"?players"?\s*\(\s*"?id"?\s*\)(\s+ON\s+(DELETE|UPDATE)\s+(CASCADE|SET NULL|SET DEFAULT|RESTRICT|NO ACTION))*/gi,"")
     .replace(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?"?duels"?\s*\(/i,"CREATE TABLE duels_new(");
    if(/REFERENCES/i.test(bare)||!bare.startsWith("CREATE TABLE duels_new("))console.error("duels: unexpected schema, left as it is (a deleted account still takes its duels along)");
    else db.exec(`DROP TABLE IF EXISTS duels_new;${bare};INSERT INTO duels_new SELECT * FROM duels;DROP TABLE duels;ALTER TABLE duels_new RENAME TO duels;
     CREATE INDEX IF NOT EXISTS duels_challenger ON duels(challenger);CREATE INDEX IF NOT EXISTS duels_defender ON duels(defender);CREATE INDEX IF NOT EXISTS duels_status ON duels(status);`);
   }
   db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e;}
 }
}
// The admin log names who acted from the web console (the owner: NULL, a moderator: their name).
if(!db.prepare("PRAGMA table_info(admin_log)").all().some(c=>c.name==="actor")){
 try{db.exec("ALTER TABLE admin_log ADD COLUMN actor TEXT");}catch(e){if(!/duplicate column/i.test(e.message))throw e;}
}
// Databases from before the changelog (or the suspensions) lack the column: NULL means "has read nothing yet".
// Another process starting on the same file at the same moment may have added it first: that is fine too.
for(const [col,type] of [["seen_version","TEXT"],["suspended","INTEGER NOT NULL DEFAULT 0"],["last_seen","INTEGER"],["protected","INTEGER NOT NULL DEFAULT 0"],["abandon_ignored","INTEGER NOT NULL DEFAULT 0"],["net_fp","TEXT"]]){
 if(db.prepare("PRAGMA table_info(players)").all().some(c=>c.name===col))continue;
 try{db.exec(`ALTER TABLE players ADD COLUMN ${col} ${type}`);}catch(e){if(!/duplicate column/i.test(e.message))throw e;}
}
// The reaction delay (1.7.1): ms from what the server itself set off (a letter in, a mission over, a visit's window,
// midnight's free draw, a challenge) to the action; NULL when nothing did. An older version names its columns, so it
// writes its rows without it and never reads it. Another process starting on the same file may have added it first.
if(!db.prepare("PRAGMA table_info(activity)").all().some(c=>c.name==="lag")){
 try{db.exec("ALTER TABLE activity ADD COLUMN lag INTEGER");}catch(e){if(!/duplicate column/i.test(e.message))throw e;}
}
// No connection date was kept before: those accounts count from the first boot that has the column.
db.prepare("UPDATE players SET last_seen=? WHERE last_seen IS NULL").run(Date.now());
// The staff's bearer: their death count when they got it (a death sends it back to the urn) and the low-Flamme warning.
for(const col of ["deaths","warned"]){
 if(db.prepare("PRAGMA table_info(mythics)").all().some(c=>c.name===col))continue;
 try{db.exec(`ALTER TABLE mythics ADD COLUMN ${col} INTEGER`);}catch(e){if(!/duplicate column/i.test(e.message))throw e;}
}
// The events' announcements (1.7.1): own texts, the reminders asked and those already sent. A reminder of 1.7.0 was 15 minutes.
// Another process starting on the same file waits for the lock, then finds the work done.
{const done=()=>db.prepare("PRAGMA table_info(events)").all().some(c=>c.name==="reminds");
 if(!done()){
  db.exec("BEGIN IMMEDIATE");
  try{
   if(!done()){
    db.exec("ALTER TABLE events ADD COLUMN ann TEXT;ALTER TABLE events ADD COLUMN rtext TEXT;ALTER TABLE events ADD COLUMN reminds TEXT NOT NULL DEFAULT '[]';ALTER TABLE events ADD COLUMN sent TEXT NOT NULL DEFAULT '[]';");
    db.exec("UPDATE events SET reminds='[15]',sent=CASE WHEN reminded=1 THEN '[15]' ELSE '[]' END WHERE remind=1;");
   }
   db.exec("COMMIT");
  }catch(e){db.exec("ROLLBACK");throw e;}
 }
}
// Settings changed from the admin interface win over the environment and the files, from then on.
const getSetting=k=>db.prepare("SELECT value FROM settings WHERE key=?").get(k)?.value??null;
const setSetting=(k,v)=>db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k,v);
// The Front de neige's tables (snowfront.mjs). A player is paid for the camp he fought for; a deleted one is skipped.
const front=SF.createSnowFront(db,{exists:id=>players.has(id)});
let INVITE_SOURCE=env.POLITIGO_INVITE?"env":"file";
{const v=getSetting("invite");if(v&&v.length>=16){INVITE=v;INVITE_SOURCE="admin";INVITE_GENERATED=false;}}
let REG_OPEN=getSetting("registrations")!=="closed";
// Chat rooms are off until the admin opens them. POLITIGO_CHAT (on | global | camp | off) only sets the starting point
// while the settings are absent: handy for tests and a first deployment, the admin's choice wins afterwards.
const CHAT_ENV=["on","global","camp"].includes(env.POLITIGO_CHAT)?env.POLITIGO_CHAT:"off";
if(env.POLITIGO_CHAT&&CHAT_ENV!==env.POLITIGO_CHAT)console.error("POLITIGO_CHAT must be one of on, global, camp, off: using off.");
const chatOn=(key,room)=>{const v=getSetting(key);return v===null?CHAT_ENV==="on"||CHAT_ENV===room:v==="on";};
const CHAT={global:chatOn("chat_global","global"),camp:chatOn("chat_camp","camp")};
const chatRooms=()=>({global:CHAT.global,camp:CHAT.camp});
{const v=getSetting("event");if(R.EVENT_MODES.includes(v)&&v!==EVENT_MODE){EVENT_MODE=v;console.warn(`Seasonal event set by the admin: ${v}.`);}}
const RELEASE=R.releaseOf(VERSION);   // "1.3.0" for v1.3.0-3-gabc1234, null on a dev server
// When this release first ran here (1.7.1): a very active account that has not opened its "what's new" since is a
// weak hint for the bot report (the page shows it on its first load). Two processes starting together write the same.
let RELEASE_AT=null;
if(RELEASE){try{const s=JSON.parse(getSetting("release_at")||"null");
 if(s?.v===RELEASE&&Number.isFinite(s.t))RELEASE_AT=s.t;else{RELEASE_AT=Date.now();setSetting("release_at",JSON.stringify({v:RELEASE,t:RELEASE_AT}));}}
 catch(e){console.error("release_at:",e.message);}}
const q={
 // An id is never given twice: SQLite would reuse the highest one once deleted, and a moderator's record names players by id.
 insertPlayer:db.prepare("INSERT INTO players(id,name,name_key,pass,created,state,score,updated,seen_version) VALUES((SELECT MAX(COALESCE(MAX(id),0),?)+1 FROM players),?,?,?,?,?,?,?,?)"),
 savePlayer:db.prepare("UPDATE players SET state=?,score=?,updated=? WHERE id=?"),
 playerByKey:db.prepare("SELECT id,pass FROM players WHERE name_key=?"),
 deletePlayer:db.prepare("DELETE FROM players WHERE id=?"),
 allPlayers:db.prepare("SELECT id,name,created,state,seen_version,suspended,last_seen,protected,abandon_ignored,net_fp FROM players"),
 setNetFp:db.prepare("UPDATE players SET net_fp=? WHERE id=?"),
 setLastSeen:db.prepare("UPDATE players SET last_seen=?,abandon_ignored=0 WHERE id=?"),
 setProtected:db.prepare("UPDATE players SET protected=? WHERE id=?"),
 setIgnored:db.prepare("UPDATE players SET abandon_ignored=? WHERE id=?"),
 feedAuthor:db.prepare("SELECT player FROM feed WHERE id=?"),
 insertSession:db.prepare("INSERT INTO sessions(token_hash,player_id,expires) VALUES(?,?,?)"),
 session:db.prepare("SELECT player_id FROM sessions WHERE token_hash=? AND expires>?"),
 deleteSession:db.prepare("DELETE FROM sessions WHERE token_hash=?"),
 purgeSessions:db.prepare("DELETE FROM sessions WHERE expires<=?"),
 trimSessions:db.prepare("DELETE FROM sessions WHERE player_id=? AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE player_id=? ORDER BY expires DESC LIMIT ?)"),
 countPlayers:db.prepare("SELECT COUNT(*) AS n FROM players"),
 setSeen:db.prepare("UPDATE players SET seen_version=? WHERE id=?"),
 setKey:db.prepare("UPDATE players SET name_key=? WHERE id=?"),
 setPass:db.prepare("UPDATE players SET pass=? WHERE id=?"),
 deleteSessionsOf:db.prepare("DELETE FROM sessions WHERE player_id=?"),
 listPlayers:db.prepare("SELECT id,name,created,updated,suspended FROM players ORDER BY name_key"),
 insertFeed:db.prepare("INSERT INTO feed(t,player,kind,text) VALUES(?,?,?,?)"),
 recentFeed:db.prepare("SELECT id,t,player,kind,text FROM feed ORDER BY id DESC LIMIT ?"),
 deleteFeed:db.prepare("DELETE FROM feed WHERE id=?"),
 setSuspended:db.prepare("UPDATE players SET suspended=? WHERE id=?"),
 rename:db.prepare("UPDATE players SET name=?,name_key=? WHERE id=?"),
 updatedOf:db.prepare("SELECT updated FROM players WHERE id=?"),
 sessionsOf:db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE player_id=? AND expires>?"),
 countSubs:db.prepare("SELECT COUNT(*) AS n FROM push_subs"),
 countSubsOf:db.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE player_id=?"),
 lastDuelsOf:db.prepare("SELECT * FROM duels WHERE challenger=? OR defender=? ORDER BY id DESC LIMIT 10"),
 openDuelsOf:db.prepare("SELECT * FROM duels WHERE (challenger=? OR defender=?) AND status IN ('c_play','pending','d_play')"),
 openDuels:db.prepare("SELECT * FROM duels WHERE status IN ('c_play','pending','d_play') ORDER BY id DESC LIMIT 500"),
 insertAudit:db.prepare("INSERT INTO admin_log(t,via,cmd,target,detail,actor) VALUES(?,?,?,?,?,?)"),
 announces:db.prepare("SELECT t,via,target,detail,actor FROM admin_log WHERE cmd IN ('announce','schedule') ORDER BY id DESC LIMIT 50"),
 insertActivity:db.prepare("INSERT INTO activity(player_id,t,kind,live,ua) VALUES(?,?,?,?,?)"),
 setLag:db.prepare("UPDATE activity SET lag=? WHERE rowid=?"),
 lastAnswer:db.prepare("SELECT MAX(t) AS t FROM activity WHERE player_id=? AND kind='mailAnswer' AND lag IS NOT NULL AND rowid<>?"),
 purgeActivity:db.prepare("DELETE FROM activity WHERE t<?"),
 activitySince:db.prepare("SELECT player_id,t,kind,live,ua,lag FROM activity WHERE t>? ORDER BY player_id,t"),
 activityOf:db.prepare("SELECT player_id,t,kind,live,ua,lag FROM activity WHERE player_id=? AND t>? ORDER BY t"),
 activeSince:db.prepare("SELECT DISTINCT player_id AS id FROM activity WHERE t>?"),
 eventsOpen:db.prepare("SELECT * FROM events WHERE closed=0 ORDER BY starts"),
 eventsAll:db.prepare("SELECT * FROM events ORDER BY starts DESC LIMIT 200"),
 eventOne:db.prepare("SELECT * FROM events WHERE id=?"),
 eventInsert:db.prepare("INSERT INTO events(type,name,msg,params,starts,ends,who,rep,push,remind,ann,rtext,reminds,author,created) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
 eventEdit:db.prepare("UPDATE events SET type=?,name=?,msg=?,params=?,starts=?,ends=?,who=?,rep=?,push=?,remind=?,ann=?,rtext=?,reminds=? WHERE id=? AND started=0 AND closed=0"),
 eventUnsent:db.prepare("UPDATE events SET reminded=0,sent='[]' WHERE id=?"),
 eventTimes:db.prepare("UPDATE events SET starts=?,ends=? WHERE id=?"),
 eventStopped:db.prepare("UPDATE events SET ends=?,stopped=1,rep='' WHERE id=?"),
 eventDelete:db.prepare("DELETE FROM events WHERE id=? AND started=0 AND closed=0"),
 eventStarted:db.prepare("UPDATE events SET started=1 WHERE id=?"),
 eventSent:db.prepare("UPDATE events SET sent=? WHERE id=?"),
 eventClosed:db.prepare("UPDATE events SET closed=1 WHERE id=?"),
 schedules:db.prepare("SELECT * FROM schedules ORDER BY id"),
 schedule:db.prepare("SELECT * FROM schedules WHERE id=?"),
 dueSchedules:db.prepare("SELECT * FROM schedules WHERE enabled=1 AND next IS NOT NULL AND next<=?"),
 insertSchedule:db.prepare("INSERT INTO schedules(text,target,kind,at,time,days,until,next,last,enabled,created) VALUES(?,?,?,?,?,?,?,?,NULL,1,?)"),
 scheduleRan:db.prepare("UPDATE schedules SET next=?,last=COALESCE(?,last),enabled=? WHERE id=?"),
 scheduleToggle:db.prepare("UPDATE schedules SET enabled=?,next=? WHERE id=?"),
 deleteSchedule:db.prepare("DELETE FROM schedules WHERE id=?"),
 // The announcements planned for one player go with their account (they would fail every day after).
 deleteSchedulesTo:db.prepare("DELETE FROM schedules WHERE json_valid(target) AND json_extract(target,'$.kind')='player' AND json_extract(target,'$.id')=?"),
 countSchedules:db.prepare("SELECT COUNT(*) AS n FROM schedules"),
 trimFeed:db.prepare("DELETE FROM feed WHERE id<=(SELECT id FROM feed ORDER BY id DESC LIMIT 1 OFFSET ?)"),
 insertDuel:db.prepare("INSERT INTO duels(game,challenger,defender,seed,status,created,c_started,sday) VALUES(?,?,?,?,'c_play',?,?,?)"),
 duel:db.prepare("SELECT * FROM duels WHERE id=?"),
 // Open ones first, then the newest: the list never hides a duel waiting for an answer. The defender only hears of
 // a duel once the challenger has a score (one still being played, or voided, was never sent).
 duelsOf:db.prepare("SELECT * FROM duels WHERE challenger=? OR (defender=? AND status NOT IN ('c_play','void')) ORDER BY status IN ('c_play','pending','d_play') DESC,id DESC LIMIT 20"),
 // What limits a new challenge: open duels and those created within the window, in either direction.
 recentDuelsOf:db.prepare("SELECT challenger,defender,status FROM duels WHERE (challenger=? OR defender=?) AND (status IN ('c_play','pending','d_play') OR created>?)"),
 sentOn:db.prepare("SELECT COUNT(*) AS n FROM duels WHERE challenger=? AND sday=?"),
 // An annulled win still used its slot: annulling a cheater's duel does not free one for the same day.
 paidWinsOn:db.prepare("SELECT COUNT(*) AS n FROM duels WHERE winner=? AND paid=1 AND rday=? AND status IN ('done','annulled')"),
 // Every win as the defender counts, paid or not: past DUEL.defWinsPerDay a defence pays nothing at all.
 defWinsOn:db.prepare("SELECT COUNT(*) AS n FROM duels WHERE winner=? AND defender=? AND rday=? AND status IN ('done','annulled')"),
 duelPending:db.prepare("UPDATE duels SET status='pending',c_score=?,c_errors=?,expires=?,c_done=?,turn=NULL WHERE id=? AND status='c_play'"),
 duelAccept:db.prepare("UPDATE duels SET status='d_play',d_started=?,turn=NULL WHERE id=? AND status='pending'"),
 duelClose:db.prepare("UPDATE duels SET status=?,resolved=?,rday=?,turn=NULL WHERE id=? AND status=?"),
 duelDone:db.prepare("UPDATE duels SET status='done',d_score=?,resolved=?,winner=?,paid=?,rday=?,turn=NULL WHERE id=? AND status='d_play'"),
 // A turn's state is written before each reply, only while it is still that turn: a restart resumes it, never replays it.
 duelTurn:db.prepare("UPDATE duels SET turn=? WHERE id=? AND status=?"),
 firstC:db.prepare("UPDATE duels SET c_first=COALESCE(c_first,?) WHERE id=?"),
 firstD:db.prepare("UPDATE duels SET d_first=COALESCE(d_first,?) WHERE id=?"),
 duelFlags:db.prepare("UPDATE duels SET flags=? WHERE id=?"),
 duelSetFx:db.prepare("UPDATE duels SET fx=? WHERE id=?"),
 duelAnnul:db.prepare("UPDATE duels SET status='annulled',paid=0 WHERE id=? AND status='done'"),
 turnDuels:db.prepare("SELECT * FROM duels WHERE turn IS NOT NULL AND status IN ('c_play','d_play')"),
 duelsSince:db.prepare("SELECT id,challenger,defender,status,created,c_first,c_done,d_started,d_first,winner,c_score,d_score FROM duels WHERE created>? ORDER BY id"),
 purgeDuels:db.prepare("DELETE FROM duels WHERE status NOT IN ('c_play','pending','d_play') AND COALESCE(resolved,created)<?"),
 insertMini:db.prepare("INSERT INTO mini_scores(player_id,t,game,score,secs,errors,flags) VALUES(?,?,?,?,?,?,?)"),
 purgeMini:db.prepare("DELETE FROM mini_scores WHERE t<?"),
 miniOf:db.prepare("SELECT player_id,t,game,score,secs,errors,flags FROM mini_scores WHERE player_id=? AND t>? ORDER BY t"),
 miniSince:db.prepare("SELECT player_id,t,game,score,secs,errors,flags FROM mini_scores WHERE t>? ORDER BY player_id,t"),
 tombstone:db.prepare("INSERT INTO tombstones(name_key,created,deleted) VALUES(?,?,?) ON CONFLICT(name_key) DO UPDATE SET created=excluded.created,deleted=excluded.deleted"),
 tombstoneOf:db.prepare("SELECT created,deleted FROM tombstones WHERE name_key=?"),
 purgeTombstones:db.prepare("DELETE FROM tombstones WHERE deleted<?"),
 ack:db.prepare("INSERT INTO admin_acks(key,t) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET t=excluded.t"),
 acks:db.prepare("SELECT key FROM admin_acks"),
 purgeAcks:db.prepare("DELETE FROM admin_acks WHERE t<?"),
 flaggedDuels:db.prepare("SELECT id,challenger,defender,created,flags FROM duels WHERE flags IS NOT NULL AND created>? AND status<>'annulled' ORDER BY id DESC LIMIT 200"),
 deleteFeedOf:db.prepare("DELETE FROM feed WHERE player=?"),
 // A turn being played (its state written) is closed by its own clock instead.
 staleDuels:db.prepare("SELECT * FROM duels WHERE (status='c_play' AND c_started<? AND turn IS NULL) OR (status='d_play' AND d_started<? AND turn IS NULL) OR (status='pending' AND expires<=?)"),
 upsertSub:db.prepare("INSERT INTO push_subs(player_id,endpoint,p256dh,auth,created) VALUES(?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET player_id=excluded.player_id,p256dh=excluded.p256dh,auth=excluded.auth,created=excluded.created"),
 trimSubs:db.prepare("DELETE FROM push_subs WHERE player_id=? AND id NOT IN (SELECT id FROM push_subs WHERE player_id=? ORDER BY created DESC,id DESC LIMIT ?)"),
 deleteSub:db.prepare("DELETE FROM push_subs WHERE endpoint=? AND player_id=?"),
 deleteSubId:db.prepare("DELETE FROM push_subs WHERE id=?"),
 // The player whose own duel turn is running (not yet closed by the clock).
 playingDuel:db.prepare("SELECT 1 FROM duels WHERE (challenger=? AND status='c_play' AND c_started>=?) OR (defender=? AND status='d_play' AND d_started>=?) LIMIT 1"),
 subsOf:db.prepare("SELECT id,endpoint,p256dh,auth FROM push_subs WHERE player_id=?"),
 subbedIds:db.prepare("SELECT DISTINCT player_id AS id FROM push_subs"),
 // One unique row per mythic item: the INSERT that changes a row is the one and only win, however many draws race.
 mythicOf:db.prepare("SELECT player_id,t,deaths,warned FROM mythics WHERE item=?"),
 mythics:db.prepare("SELECT item,player_id,t FROM mythics"),
 claimMythic:db.prepare("INSERT OR IGNORE INTO mythics(item,player_id,t,deaths,warned) VALUES(?,?,?,?,0)"),
 freeMythic:db.prepare("DELETE FROM mythics WHERE item=? AND player_id=?"),
 freeMythicsOf:db.prepare("DELETE FROM mythics WHERE player_id=?"),
 // Duels won and lost per player (finished, not annulled, a winner), for the board: one grouped pass per board.
 duelTally:db.prepare(`SELECT id,SUM(w) AS dw,SUM(l) AS dl FROM (SELECT challenger AS id,winner=challenger AS w,winner=defender AS l FROM duels WHERE status='done' AND winner IS NOT NULL
  UNION ALL SELECT defender,winner=defender,winner=challenger FROM duels WHERE status='done' AND winner IS NOT NULL) GROUP BY id`),
};

// Players live in memory (a group of friends, not a nation); every change is written through.
// After a downtime every clock is put back on the real hour, skipping (not playing) the time the server was
// off: day and night stay true, and nobody's companion dies or even gets hungry because of a maintenance.
const players=new Map();
// The host clock is checked against the last save before any game clock moves: a container started before its
// time sync must neither throw every game into the future nor, once corrected, replay hours (and kill).
// Refusing to start is safe: the container is restarted until the clock is right, and no game is touched.
{
 const newest=Number(db.prepare("SELECT MAX(updated) AS t FROM players").get().t)||0,off=newest?Date.now()-newest:0;
 if(env.POLITIGO_TRUST_CLOCK!=="1"&&(off<-5*60e3||off>366*864e5)){
  console.error(`Host clock looks wrong: it says ${new Date().toISOString()}, the last save was at ${new Date(newest).toISOString()}. `+
   "Not starting, so that no game clock is damaged. Fix the server's time sync (or set POLITIGO_TRUST_CLOCK=1 if this date is right).");
  process.exit(1);
 }
}
{
 const now=Date.now();let resynced=0,longest=0;
 for(const row of q.allPlayers.all()){
  let state=null,why="",camp="left";
  try{const raw=JSON.parse(row.state);if(R.CAMPS.includes(raw?.camp))camp=raw.camp;state=R.sanitize(raw,now);}catch(e){why=e.message;}
  if(!state){
   // The unreadable row is kept aside before the fresh game overwrites it, so a bug never silently erases a game.
   const backup=join(dirname(DB_PATH),`state-${row.id}-${now}.bad.json`);
   try{writeFileSync(backup,row.state,{mode:0o600});}
   catch(e){console.error(`player ${row.id}: unreadable state (${why||"rejected"}) and NO backup possible (${e.message}): left untouched, not loaded (this player cannot sign in until it is repaired)`);continue;}
   console.error(`player ${row.id}: unreadable state (${why||"rejected"}), saved to ${backup}, restarting their game`);
   state=R.newGame(camp,now);
  }
  try{
   const skipped=R.resync(state,now,row.suspended?"suspension":"");if(skipped>0){resynced++;longest=Math.max(longest,skipped);}
   if(skipped>7*864e5)console.log(`player ${row.id}: ${Math.round(skipped/864e5)} days skipped`);
   // Ahead of real time on a real-time server: left as is (no replay), but said, since it should not happen.
   if(SPEED===1&&state.vclock-now>10*60e3)console.error(`player ${row.id}: game clock ${Math.round((state.vclock-now)/60e3)} min ahead of real time`);
  }catch(e){console.error(`player ${row.id}: clock not resynced`,e);state.lastReal=now;}
  players.set(row.id,{id:row.id,name:row.name,created:row.created,state,seen:row.seen_version??null,suspended:!!row.suspended,lastSeen:row.last_seen,protected:!!row.protected,ignored:!!row.abandon_ignored,netFp:row.net_fp||""});
 }
 if(longest>=60000)console.log(`Clocks back on the real hour: ${resynced} player(s), up to ${Math.round(longest/60000)} min skipped, gauges untouched.`);
}
function persist(p){q.savePlayer.run(JSON.stringify(p.state),R.score(p.state),Date.now(),p.id);p.saved=Date.now();}
// A change runs on a copy and only replaces the live state once it is written: a failed write (full disk)
// leaves memory and database in step, and the player simply sees an error. The clock merely moving on
// (no new hour, nothing logged) stays in memory, and is written at least every few minutes.
const SAVE_EVERY=5*60*1000;
function update(p,fn){
 const before=p.state,jn=before.jn;p.state=structuredClone(before);
 let out;
 try{
  out=fn(p.state);
  if(out===false&&p.state.jn===jn){if(Date.now()-(p.saved||0)>SAVE_EVERY)persist(p);return out;}
  persist(p);
 }catch(e){p.state=before;throw e;}
 try{const feed=newFeedEntries(p,jn);if(feed.length)broadcast("feed",feed);pushMe(p);publishBoard();}
 catch(e){console.error(`player ${p.id}: announce failed`,e);}
 try{batonCheck(p);}catch(e){console.error(`player ${p.id}: Bâton check failed`,e);}   // a death, a dying Flamme: back to the urn
 return out;
}

// ===================================================================== SECURITY HELPERS
const sha256=s=>crypto.createHash("sha256").update(s).digest("hex");
// Every random draw of the game (stresses, the debate's seed, the games' ids) from the OS, not a guessable Math.random.
const rand=()=>crypto.randomInt(0,2**48-1)/2**48;
const SCRYPT={N:1<<15,r:8,p:1,maxmem:64*1024*1024};
// Asynchronous scrypt: a login (~100 ms of hashing) never freezes the game clock or the live streams.
const scryptRaw=promisify(crypto.scrypt);
// Each hash takes 32 MB: at most HASH_MAX run at once, the others wait in a bounded line (HASH_QUEUE, HASH_WAIT_MS)
// instead of being turned away. One hash at a time per address (its others wait their turn, HASH_PER_IP in line at
// most), and a request for a name that exists goes first: a flood of logins for made-up names (which still pay the
// dummy hash, for the timing) cannot starve the real players.
const HASH_MAX=4,HASH_QUEUE=32,HASH_WAIT_MS=10000,HASH_PER_IP=4;
const hashActive=new Map(),hashLine=[];   // ip -> running hashes; waiting {ip,prio,go,timer}
let hashing=0;
const BUSY="Serveur occupé, réessaie dans un instant.";
function hashNext(){
 while(hashing<HASH_MAX){
  const free=w=>!hashActive.get(w.ip);
  const i=hashLine.findIndex(w=>w.prio&&free(w)),j=i>=0?i:hashLine.findIndex(free);
  if(j<0)return;
  const [w]=hashLine.splice(j,1);clearTimeout(w.timer);w.go();
 }
}
function hashSlot(ip,prio){
 if(hashLine.filter(w=>w.ip===ip).length>=HASH_PER_IP)return Promise.reject(new HttpError(503,BUSY));
 if(hashLine.length>=HASH_QUEUE){
  // A full line makes room for a real name by turning away the newest made-up one.
  const k=prio?hashLine.findLastIndex(w=>!w.prio):-1;if(k<0)return Promise.reject(new HttpError(503,BUSY));
  const [out]=hashLine.splice(k,1);clearTimeout(out.timer);out.no();
 }
 return new Promise((ok,ko)=>{
  const w={ip,prio,go:()=>{hashing++;hashActive.set(ip,(hashActive.get(ip)||0)+1);ok();},no:()=>ko(new HttpError(503,BUSY))};
  w.timer=setTimeout(()=>{const k=hashLine.indexOf(w);if(k>=0)hashLine.splice(k,1);ko(new HttpError(503,BUSY));},HASH_WAIT_MS);w.timer.unref?.();
  hashLine.push(w);hashNext();
 });
}
// who: {ip, prio}; the server's own hashes (start-up, admin) use their own line.
async function scrypt(pw,salt,who={ip:"server",prio:true}){
 const ip=String(who.ip||"?");await hashSlot(ip,!!who.prio);
 try{return await scryptRaw(pw,salt,64,SCRYPT);}
 finally{hashing--;const n=(hashActive.get(ip)||1)-1;if(n)hashActive.set(ip,n);else hashActive.delete(ip);hashNext();}
}
async function hashPassword(pw,who){
 const salt=crypto.randomBytes(16);
 return `scrypt$${salt.toString("base64")}$${(await scrypt(pw,salt,who)).toString("base64")}`;
}
const DUMMY_HASH=await hashPassword("timing-equaliser");
async function checkPassword(pw,stored,who){
 const [kind,salt,hash]=String(stored).split("$");
 if(kind!=="scrypt"||!salt||!hash)return false;
 const got=await scrypt(pw,Buffer.from(salt,"base64"),who),want=Buffer.from(hash,"base64");
 return got.length===want.length&&crypto.timingSafeEqual(got,want);
}
const sameSecret=(a,b)=>crypto.timingSafeEqual(Buffer.from(sha256(a)),Buffer.from(sha256(b)));
// Names: 3 to 20 Latin letters (accents welcome), digits, spaces, dots, dashes or underscores; starts and ends
// with a letter or digit. Latin only, so that a Cyrillic "о" cannot pass for an "o" on the leaderboard.
// Latin-1 and Latin Extended-A letters only, without the dotless ı, ĸ, ŉ and the long ſ: the IPA and small-capital
// lookalikes ("Mɑrine", "Marıne") are refused.
const NAME_RE=/^[A-Za-z0-9À-ÖØ-öø-ÿĀ-İĲ-ķĹ-ňŊ-ž][A-Za-z0-9À-ÖØ-öø-ÿĀ-İĲ-ķĹ-ňŊ-ž ._-]{1,18}[A-Za-z0-9À-ÖØ-öø-ÿĀ-İĲ-ķĹ-ňŊ-ž]$/u;
const cleanName=n=>typeof n==="string"?n.normalize("NFC").trim().replace(/\s+/g," "):"";
// The uniqueness key ignores case and accents: "Chloé" and "chloe" are the same player.
const nameKey=n=>n.normalize("NFKD").replace(/\p{M}/gu,"").toLocaleLowerCase("fr");
// The organiser's announcements sign the feed "Annonce officielle": no player may pass for them.
// Lookalikes count as the letter they mimic (0 and Ø for o; 1, i, I and ł for l; 3 for e, 4 for a, ŋ, đ, œ), spaces and
// signs not at all; both words anywhere in the name ("Annonces officielles", "Officiel annonce") are refused too.
const lookalike=s=>s.replace(/œ/g,"oe").replace(/[0ø]/g,"o").replace(/[1ił]/g,"l").replace(/3/g,"e").replace(/4/g,"a").replace(/ŋ/g,"n").replace(/đ/g,"d").replace(/[^a-z]/g,"");
// The game's own name signs its news in the feed (the Front de neige, the Bâton): no player may take it either.
const RESERVED_WORDS=["annonce","officiel"].map(lookalike),RESERVED_GAME=lookalike("politigo");
const reservedName=n=>{const k=lookalike(nameKey(n));return RESERVED_WORDS.every(w=>k.includes(w))||k.includes(RESERVED_GAME);};
// Keys written by an older version are brought up to date (a clash keeps the older key).
for(const p of players.values()){try{q.setKey.run(nameKey(p.name),p.id);}catch(e){console.error(`player ${p.id}: name key not updated (${e.message})`);}}

// The client address is the entry the site's reverse proxy appended (spoofed entries sit before it).
// A shorter chain than expected means a proxy was skipped: fall back to the socket, never to a client-written entry.
// Only a real address is taken from the header: it names the rate-limit buckets, and a 7 kB entry would make each one heavy.
function clientIp(req){
 const parts=String(req.headers["x-forwarded-for"]||"").split(",").map(s=>s.trim()).filter(Boolean);
 const ip=PROXY_HOPS&&parts.length>=PROXY_HOPS?parts[parts.length-PROXY_HOPS]:null;
 return (ip&&ip.length<=45&&net.isIP(ip)?ip:null)||req.socket.remoteAddress||"?";
}
const buckets=new Map();
function limited(key,max,windowMs){
 const now=Date.now();let b=buckets.get(key);
 if(!b||b.reset<=now){b={count:0,reset:now+windowMs};buckets.set(key,b);}
 return ++b.count>max;
}
setInterval(()=>{const now=Date.now();for(const [k,b] of buckets)if(b.reset<=now)buckets.delete(k);q.purgeSessions.run(now);},10*60*1000).unref();

// ===================================================================== HTTP PLUMBING
class HttpError extends Error{constructor(status,message){super(message);this.status=status;}}
function send(res,status,body,headers={}){
 const data=JSON.stringify(body);
 res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...headers});
 res.end(data);
}
// Cross-site requests are refused twice over: SameSite=Lax cookies, and POSTs must be JSON from our own origin.
// The Origin must name this site. A proxy that forwards Host without its port (nginx's $host) is accepted
// as long as the host name itself matches.
function checkOrigin(req){
 const origin=req.headers.origin;
 if(origin){
  let o=null;try{o=new URL(origin);}catch{}
  const host=String(req.headers.host||"");
  if(!o||!(o.host===host||(!host.includes(":")&&o.hostname===host)))throw new HttpError(403,"Origine refusée.");
 }
}
// limit: 4 KiB for every route; POST /api/action alone asks for ACTION_BODY_LIMIT (a snowball fight sends up to 400 taps).
async function readJson(req,limit=BODY_LIMIT){
 if(!/^application\/json\s*(;|$)/i.test(String(req.headers["content-type"]||"")))throw new HttpError(415,"JSON attendu.");
 checkOrigin(req);
 let size=0;const chunks=[];
 for await(const c of req){size+=c.length;if(size>limit)throw new HttpError(413,"Requête trop grosse.");chunks.push(c);}
 try{const v=JSON.parse(Buffer.concat(chunks).toString("utf8")||"{}");if(!v||typeof v!=="object"||Array.isArray(v))throw 0;return v;}
 catch{throw new HttpError(400,"JSON invalide.");}
}
function cookies(req){
 const out={};for(const part of String(req.headers.cookie||"").split(";")){const i=part.indexOf("=");if(i>0)out[part.slice(0,i).trim()]=part.slice(i+1).trim();}return out;
}
function sessionCookie(token,maxAge){
 return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${COOKIE_SECURE?"; Secure":""}`;
}
function startSession(playerId){
 const token=crypto.randomBytes(32).toString("base64url");
 q.insertSession.run(sha256(token),playerId,Date.now()+SESSION_DAYS*864e5);
 q.trimSessions.run(playerId,playerId,SESSIONS_PER_PLAYER);          // the oldest devices are signed out
 return sessionCookie(token,SESSION_DAYS*86400);
}
function auth(req){
 const token=cookies(req)[COOKIE];
 const row=token&&q.session.get(sha256(token),Date.now());
 const p=row&&players.get(row.player_id);
 if(!p)throw new HttpError(401,"Connexion requise.");
 if(p.suspended)throw new HttpError(403,SUSPENDED);   // sessions are deleted at suspension: this is the belt and braces
 touchSeen(p,Date.now(),clientIp(req));
 return p;
}
// The last connection, for the console alone: at most one write an hour per player. Coming back clears an "ignored".
const SEEN_EVERY=36e5;
// "Same network" (La Brocante): one HMAC-SHA256 of the network of the player's last address (netPrefix: the IPv4, or the
// IPv6 /64) under a key made once and kept in a 0600 file next to the database, never in it: a copy of the database
// carries the fingerprints, not their key. Never the address itself, never a history, never sent to anyone; "" when unknown.
const NETKEY_FILE=join(dirname(DB_PATH),"netkey.txt");
function loadNetKey(){
 const temp=why=>{console.error(`${NETKEY_FILE}: ${why}, using a temporary key ("same network" fingerprints change at every start)`);return crypto.randomBytes(32);};
 const read=()=>{const k=readFileSync(NETKEY_FILE,"utf8").trim();return /^[0-9a-f]{64}$/.test(k)?Buffer.from(k,"hex"):null;};
 // A file that is there but damaged is left untouched (it may be repaired by hand).
 try{return read()??temp("no usable key (file left untouched)");}catch(e){if(e.code!=="ENOENT")return temp(e.message);}
 // Created with O_EXCL: of two processes starting together, one writes it and both read the same key back.
 try{writeFileSync(NETKEY_FILE,crypto.randomBytes(32).toString("hex")+"\n",{mode:0o600,flag:"wx"});}catch(e){if(e.code!=="EEXIST")return temp(`not saved (${e.message})`);}
 try{return read()??temp("no usable key after creation");}catch(e){return temp(e.message);}
}
const NET_KEY=loadNetKey();
// The 1.9.0 betas kept the key in the settings: gone (the fingerprints made with it are rewritten at the next login or hour).
try{db.prepare("DELETE FROM settings WHERE key='netkey'").run();}catch(e){console.error("legacy network key not deleted:",e.message);}
function netFp(ip){const n=netPrefix(ip);return n?crypto.createHmac("sha256",NET_KEY).update(n).digest("hex"):"";}
const sameNet=(a,b)=>!!a&&!!b&&a===b;
function noteNet(p,ip){
 try{const f=netFp(ip);if(!f||p.netFp===f)return;q.setNetFp.run(f,p.id);p.netFp=f;}
 catch(e){console.error(`player ${p.id}: network not saved (${e?.code||e?.name})`);}   // neither the address nor the fingerprint is logged
}
function touchSeen(p,now=Date.now(),ip=null){
 if(now-(p.lastSeen??0)<SEEN_EVERY)return;
 if(ip)noteNet(p,ip);
 p.lastSeen=now;p.ignored=false;
 try{q.setLastSeen.run(now,p.id);}catch(e){console.error(`player ${p.id}: last connection not saved`,e);}
}
const SUSPENDED="Compte suspendu par l'organisation.";

// ===================================================================== GAME: TICKS, FEED, LEADERBOARD
const FEED_KINDS=new Set(["new","evolve","legend","death","stress","pong","mini"]);
function newFeedEntries(p,jnBefore){
 const fresh=p.state.journal.filter(j=>j.n>jnBefore&&FEED_KINDS.has(j.k)&&(j.k!=="pong"||j.d?.score>=8)&&(j.k!=="mini"||j.d?.great===true)).reverse();
 const out=[];
 for(const j of fresh){const e={t:Date.now(),player:p.name,kind:j.k,text:j.text};q.insertFeed.run(e.t,e.player,e.kind,e.text);out.push(e);}
 if(out.length)q.trimFeed.run(FEED_KEEP);
 return out;
}
// Online = at least one open live stream. Only this boolean is shown: no last-seen time.
const onlineIds=()=>new Set([...clients].map(c=>c.playerId));
const isOnline=id=>[...clients].some(c=>c.playerId===id);
function boardRows(){
 const on=onlineIds(),tally=new Map(q.duelTally.all().map(r=>[r.id,r]));
 // The Colleur de la semaine wears his title on his card the whole following week.
 let colleur=null;try{colleur=WS.title(Date.now())?.playerId??null;}catch(e){console.error("board, wall title:",e);}
 return [...players.values()].filter(p=>!p.suspended).map(p=>{const S=p.state,worn=S.wardrobe?.worn,t=tally.get(p.id);return {
  name:p.name,camp:S.camp,candidate:R.person(S).name,lvl:S.lvl,score:R.score(S),form:S.form,
  streak:S.streak,bestStreak:S.bestStreak,deaths:S.deaths,asleep:R.isAsleep(S),online:on.has(p.id),
  // What the portraits wear, and the duel record of the last month (closed duels are purged after 30 days).
  outfit:worn?.outfit??null,object:worn?.object??null,dw:Number(t?.dw??0),dl:Number(t?.dl??0),...(p.id===colleur?{wallTitle:true}:{})};})
 .sort((a,b)=>b.score-a.score||b.lvl-a.lvl||a.name.localeCompare(b.name,"fr"));
}
const clients=new Set();         // live SSE connections: {res, playerId}
let lastBoard="";
// A stream that broke or was ended is skipped: one dead socket never takes the server down.
function sse(res,event,data){
 if(res.writableEnded||res.destroyed)return;
 try{res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);}catch{res.destroy();}
}
// A player's last stream closing takes them offline on everyone's board ("quiet": the caller handles it, or nobody cares).
function closeStream(c,quiet=false){
 clearInterval(c.ping);const was=clients.delete(c);if(!c.res.writableEnded)c.res.end();
 if(was&&!quiet&&!isOnline(c.playerId))presenceChanged();
}
// One trailing board publish for every presence change within PRESENCE_MS; nothing goes out if it all cancelled out.
let presenceTimer=null;
function presenceChanged(){
 if(presenceTimer)return;
 presenceTimer=setTimeout(()=>{presenceTimer=null;try{flushBoard();}catch(e){console.error("board on presence change:",e);}},PRESENCE_MS);
 presenceTimer.unref?.();
}
function broadcast(event,data){for(const c of clients)sse(c.res,event,data);}
function pushMe(p){if(![...clients].some(c=>c.playerId===p.id))return;const data=mePayload(p);for(const c of clients)if(c.playerId===p.id)sse(c.res,"me",data);}
// A change only marks the board dirty: one board goes out per BOARD_MS whatever the number of actions, so forty
// quick actions no longer cost forty boards to every stream. force: now (a player removed, suspended).
let boardTimer=null;
function publishBoard(force=false){
 if(force){clearTimeout(boardTimer);boardTimer=null;return flushBoard();}
 if(boardTimer)return false;
 boardTimer=setTimeout(()=>{boardTimer=null;try{flushBoard();}catch(e){console.error("board:",e);}},BOARD_MS);boardTimer.unref?.();
 return false;
}
// True when the board changed and was sent to every stream.
function flushBoard(){
 const rows=boardRows(),json=JSON.stringify(rows);
 if(json!==lastBoard){lastBoard=json;broadcast("board",rows);return true;}
 return false;
}
// The debate's seed deals its answers: it never leaves the server (the other games' seeds only shape what is drawn).
const publicState=S=>S.mini?.k==="debate"&&"seed" in S.mini?{...S,mini:Object.fromEntries(Object.entries(S.mini).filter(([k])=>k!=="seed"))}:S;
function mePayload(p){return {name:p.name,state:publicState(p.state),speed:SPEED,tz:R.timeZone(),serverNow:Date.now(),event:EVENT_MODE,events:publicEvents(Date.now()),version:VERSION,release:RELEASE,seenVersion:p.seen??null,chat:chatRooms(),urnHint:urnHintOf(p),baton:batonWon?batonView(p):null,marketNew:marketNewOf(p,Date.now()),marketListed:marketListedOf(p),wallLeft:wallLeftOf(p,Date.now()),...noelView(p,Date.now())};}

// ===================================================================== TRÊVE: THE FRONT DE NEIGE AND THE NEW YEAR TOAST
// Every snowball fight the server replayed adds its score to its player's camp (snowfront.mjs), unless flagged as a
// bot (or over 160 points, "plafond"), begun outside the Trêve, or begun at/after New Year's midnight: the start
// decides, so a fight begun at 23:59 and ended after midnight counts. 120 points a fight at most, 400 a player a
// server day (the day of the fight's start; snowfront.mjs keeps it with the add). The closing waits for those fights
// (their longest life is the judge's expiry).
const SNOW_LIVE_MS=(R.MINI.snowball.ms/1000+R.MINI_RULES.graceSeconds)*1000+1000;
const SNOW_BOT_FLAGS=new Set(["taps_rapides","precision","reflexe","plafond"]);
const FRONT_EVERY=10e3,FRONT_PRIZE=3,TOAST_TEXT="🥂 Bonne année ! Toute la République trinque, gauche et droite réunies. Viens lever ton verre !";
const nyYear=now=>SF.frontYear(now,NEWYEAR_AT),nyClosing=y=>SF.closingAt(y,NEWYEAR_AT);
function frontView(now){const y=nyYear(now),t=front.totals(y);return {left:t.left,right:t.right,closed:now>=nyClosing(y)};}
// In /api/me, only while the theme is on (the console's "off" cuts the whole season): the counter; the toast, live
// during its five minutes (newYear.live), then until 2 Jan 00:00 for the banner's « Revoir » (live:false, newYearBanner).
function noelView(p,now){
 const o={};
 try{
  if(!R.isNoel(eventNow()))return o;
  o.snowFront=frontView(now);
  const w=SF.newYearWindow(now,NEWYEAR_AT);
  if(w.on||w.banner)o.newYear={...newYearView(p,now),live:w.on};
  if(w.banner)o.newYearBanner=true;
 }catch(e){console.error(`player ${p.id}: Trêve view`,e);}
 return o;
}
// Up to 4 names drawn among those online (not the player): a draw stable for each viewer through the toast (a hash of
// the year, the viewer and the name's owner), so the scene does not reshuffle at every push. Then a count of the other
// players seen in the last 24 h. The Front's result once anybody fought.
function newYearView(p,now){
 const y=nyYear(now),on=onlineIds();
 const names=[...on].filter(id=>id!==p.id).map(id=>players.get(id)).filter(o=>o&&!o.suspended)
  .map(o=>({o,k:sha256(`${y}:${p.id}:${o.id}`)})).sort((a,b)=>a.k<b.k?-1:a.k>b.k?1:0).slice(0,4).map(x=>x.o);
 const listed=new Set(names.map(o=>o.id));let others=0;
 for(const o of players.values())if(o.id!==p.id&&!o.suspended&&!listed.has(o.id)&&(on.has(o.id)||(o.lastSeen??0)>=now-24*R.H))others++;
 const t=front.result(y)??front.totals(y);
 return {names:names.map(o=>o.name),others,front:t.left+t.right>0?{winner:SF.winnerOf(t),left:t.left,right:t.right}:null,until:SF.toastEnd(y,NEWYEAR_AT)};
}
// From /api/action, with the rules' hidden audit of an accepted fight. Returns the points added to the Front (capped:
// maybe fewer than the score, 0 past the day's allowance), or false when the fight does not count. The miniEnd reply
// says both (front, frontPts): the browser tells the player how many of his points counted, only when they did.
function frontAdd(p,a){
 if(a.noel!==true||!Number.isFinite(a.start)||!Number.isSafeInteger(a.score)||a.score<0)return false;
 if(Array.isArray(a.flags)&&a.flags.some(f=>SNOW_BOT_FLAGS.has(f)))return false;
 const y=nyYear(a.start);if(a.start>=nyClosing(y))return false;
 const pts=front.put(y,p.state.camp,p.id,a.score,R.dayKey(Math.floor(a.start/R.H)));if(pts===null)return false;
 frontChanged();return pts;
}
// The open screens hear the counter through the "snowFront" event ({left,right,closed}), at most once per FRONT_EVERY.
let frontSent=0,frontTimer=null;
function frontChanged(){
 if(frontTimer)return;
 frontTimer=setTimeout(()=>{frontTimer=null;frontSent=Date.now();
  try{if(R.isNoel(eventNow()))broadcast("snowFront",frontView(frontSent));}catch(e){console.error("snowFront broadcast:",e);}},Math.max(0,frontSent+FRONT_EVERY-Date.now()));
 frontTimer.unref?.();
}
// Every 10 s. First a Front an earlier year left open (a server down through January): closed at once. Then, from
// 1 Jan 00:00, once a year the toast (to every subscribed device, only during its five minutes, so a server down at
// midnight does not wish a late "come and raise your glass", and only while the theme is on), and once a year the closing.
function newYearTick(now=Date.now()){
 const y=nyYear(now),at=nyClosing(y),stale=front.lastOpen();
 if(stale!==null&&stale<y&&now>=nyClosing(stale))closeFront(stale,now);
 if(now<at)return;
 if(R.isNoel(eventNow())&&getSetting("newyear_sent")!==String(y)){
  setSetting("newyear_sent",String(y));   // first: a crash right after loses the toast rather than sending it twice
  if(now<SF.toastEnd(y,NEWYEAR_AT)){
   let n=0;
   for(const {id} of q.subbedIds.all()){const o=players.get(id);if(o&&!o.suspended){notify(id,{title:"PolitiGo",body:TOAST_TEXT,tag:"newyear",url:"/"});n++;}}
   console.log(`New Year toast pushed to ${n} player(s)`);
  }
 }
 if(getSetting("snowfront_closed")!==String(y)&&!fightsBefore(at,now))closeFront(y,now);
}
const fightsBefore=(at,now)=>[...players.values()].some(p=>{const m=p.state.mini;return m?.k==="snowball"&&m.noel===true&&m.t<at&&now-m.t<=SNOW_LIVE_MS;});
// The result, the bulletins and the "closed" setting in ONE transaction: a crash or an error pays everybody or nobody,
// and the next tick retries; the live states are put back on an error. The feed line and the admin log come after.
const nfFr=new Intl.NumberFormat("fr-FR");
function closeFront(y,now){
 const keep=new Map();let res,paid=0;
 batonBusy=true;db.exec("BEGIN");
 try{
  res=front.close(y,now);
  for(const id of res.paid){
   const p=players.get(id);if(!p||p.suspended)continue;
   keep.set(id,p.state);let credited=false;
   update(p,S=>{const w=S.wardrobe;if(!w)return false;credited=true;const b=Number.isFinite(w.bulletins)?w.bulletins:0;w.bulletins=Math.min(9999,b+FRONT_PRIZE);
    R.logEntry(S,"snowfront",res.winner==="tie"?`❄️ Le Front de neige est tombé : égalité, les deux camps l'emportent. +${FRONT_PRIZE} bulletins.`
     :`❄️ Le Front de neige est tombé : ton camp l'emporte. +${FRONT_PRIZE} bulletins.`,{bulletins:FRONT_PRIZE});});
   if(credited)paid++;   // exact: a player without a wardrobe is not paid, so not counted
  }
  setSetting("snowfront_closed",String(y));
  db.exec("COMMIT");
 }catch(e){
  try{db.exec("ROLLBACK");}catch{}
  for(const [id,s] of keep){const p=players.get(id);if(p)p.state=s;}
  console.error(`Front de neige ${y} NOT closed (retried in 10 s):`,e);return;
 }finally{batonBusy=false;}
 const {winner,left,right}=res;
 console.log(`Front de neige ${y} closed: left ${left}, right ${right}, ${paid} player(s) paid`);
 if(R.isNoel(eventNow()))try{broadcast("snowFront",frontView(now));}catch(e){console.error("snowFront broadcast:",e);}
 if(!left&&!right&&!res.paid.length)return;   // nobody fought: nothing to tell
 const nf=n=>nfFr.format(n).replace(/\u202f/g,"\u00a0");   // grouped by thousands, as the client's frontLine (noelui.mjs)
 const text=winner==="tie"?`❄️ Le Front de neige est tombé : égalité parfaite, ${nf(left)} partout.`
  :`❄️ Le Front de neige est tombé : la ${winner==="left"?"Gauche":"Droite"} l'emporte (${nf(Math.max(left,right))} contre ${nf(Math.min(left,right))}).`;
 feedLine("PolitiGo","snowfront",text);
 audit("server","noel-front",String(y),`Gauche ${left} · Droite ${right} · ${winner==="tie"?"égalité":winner==="left"?"la Gauche gagne":"la Droite gagne"} · +${FRONT_PRIZE} bulletins à ${paid} joueur${paid>1?"s":""}`);
}
setInterval(()=>{try{newYearTick();}catch(e){console.error("New Year tick:",e);}},10e3).unref();

// ===================================================================== TRÊVE: THE SNOWBALL CHALLENGES (snowchallenges.mjs)
// A validated, unflagged, ordinary fight can be re-dealt to another player within SNOWCH_LAUNCH_MS: its seed and score
// are those the server kept when the fight ended (in memory: a restart only loses the right to launch from it), never
// the body's. The defender plays it through snowStart {challenge:id}; the best score takes +10 moral, a tie +5 each.
// A fight flagged as a bot counts 0 for the challenge. Never XP, never FM. Open ones expire after 24 h (plus a fight's
// longest life, so a fight begun in time still finishes), and are all cancelled once the theme is over. A challenge
// is played once: the defender's first start puts it in play (its game's id kept); a game refused, or never ended
// within its longest life, closes it at 0 for the defender. Both players need the duels' level to launch one.
const SNOWCH_LAUNCH_MS=knob(env.POLITIGO_SNOW_CHALLENGE_MS,10*60e3);
if(SNOWCH_LAUNCH_MS!==10*60e3)console.warn(`Snow challenge test setting active: launched within ${SNOWCH_LAUNCH_MS} ms of the fight (normal: 10 min).`);
const snowCh=createChallenges(db),SNOWCH_WIN=10,SNOWCH_TIE=5;
const snowGames=new Map();   // playerId -> {gameId,seed,score,bot,ch,t}: their last validated ordinary fight (a reply never enters)
const snowReplies=new Map();   // playerId -> {gameId,t}: their last reply to a challenge, only to tell why it cannot be re-dealt
const isBotFight=flags=>Array.isArray(flags)&&flags.some(f=>SNOW_BOT_FLAGS.has(f));
// A challenge id from a body: a positive whole number, or its decimal string.
const snowChId=v=>Number.isSafeInteger(v)&&v>0?v:typeof v==="string"&&/^[1-9][0-9]{0,14}$/.test(v)?Number(v):null;
const sseTo=(id,ev,data)=>{for(const c of clients)if(c.playerId===id)sse(c.res,ev,data);};
// /api/action snowStart {challenge:id}: the rules' opts.challenge, only for its defender, while it is open, in time,
// and its challenger still plays. Otherwise refused before anything is spent. Once its game started, never again.
function snowChallengeOpts(p,v,now){
 const id=snowChId(v),r=id&&snowCh.get(id),c=r&&players.get(r.challenger);
 if(r&&r.defender===p.id&&r.status==="playing")throw new HttpError(422,"Ce défi est déjà en cours.");
 if(!r||r.defender!==p.id||r.status!=="open"||now>=r.expires||!c||c.suspended)throw new HttpError(422,"Ce défi n'est plus ouvert.");
 return {id:String(r.id),seed:r.seed};
}
// From /api/action, with the rules' hidden audit of any snowball fight (ok: validated). started: S.mini before it ended.
// A challenge's game refused closes the challenge at 0 for the defender.
function snowChEnded(p,a,ok,started,now){
 const ch=typeof a.ch==="string",flags=Array.isArray(a.flags)?a.flags:[];
 if(!ok||!Number.isSafeInteger(a.score)||a.score<0){if(ch)snowChFinish(p,a.ch,started,0,flags,now,null);return;}
 if(started&&typeof started.id==="string"&&started.seed===a.seed&&started.t===a.start)
  {if(ch)snowReplies.set(p.id,{gameId:started.id,t:now});   // a reply never replaces the fight one may still dare from
   else snowGames.set(p.id,{gameId:started.id,seed:a.seed,score:a.score,bot:isBotFight(flags),ch:false,t:now});}
 if(ch)snowChFinish(p,a.ch,started,isBotFight(flags)?0:a.score,flags,now,a.score);
}
// Only the game that put the challenge in play ends it.
function snowChFinish(p,chId,started,sc,flags,now,raw){
 const r=snowCh.get(snowChId(chId));
 if(!r||r.defender!==p.id||r.status!=="playing"||r.dGame!==started?.id)return;
 snowChClose(r,sc,flags,now,raw);
}
// The result, paid to both sides (from a game ended, or from the tick: a game never ended counts 0).
function snowChClose(r,sc,flags,now,raw=null){
 const res=snowCh.finish(r.id,sc,now,flags,raw);if(!res)return;
 const pay=(id,moral,text)=>{
  const pl=players.get(id);if(!pl)return;
  try{update(pl,S=>{if(!pl.suspended)R.advance(S,now,SPEED,rand,fxOf(pl));if(moral)S.moral=R.clamp(S.moral+moral);R.logEntry(S,"snowch",text,{id:r.id,moral});});}
  catch(e){console.error(`snow challenge ${r.id}: result NOT applied to player ${id}`,e);}
  notify(id,{title:"PolitiGo",body:text,tag:`snowch-${r.id}`,url:"/"});
  sseTo(id,"snowChallenge",{kind:"done",id:r.id});
 };
 if(res.tie){
  pay(r.challenger,SNOWCH_TIE,`❄️ Défi de neige : égalité avec ${nameOf(r.defender)}, ${sc} partout. Moral +${SNOWCH_TIE}.`);
  pay(r.defender,SNOWCH_TIE,`❄️ Défi de neige : égalité avec ${nameOf(r.challenger)}, ${sc} partout. Moral +${SNOWCH_TIE}.`);
  return;
 }
 const w=res.winner,l=w===r.challenger?r.defender:r.challenger,ws=Math.max(sc,r.score),ls=Math.min(sc,r.score);
 pay(w,SNOWCH_WIN,`❄️ Défi de neige : tu bats ${nameOf(l)}, ${ws} à ${ls}. Moral +${SNOWCH_WIN}.`);
 pay(l,0,`❄️ Défi de neige : ${nameOf(w)} l'emporte, ${ws} à ${ls}.`);
}
// A deleted or suspended player: nothing open touches them any more; the other side's screens are told.
function snowChCancelOf(id,now){
 for(const c of snowCh.cancelOf(id,now)){const r=snowCh.get(c);if(r)sseTo(r.challenger===id?r.defender:r.challenger,"snowChallenge",{kind:"cancelled",id:c});}
 snowGames.delete(id);snowReplies.delete(id);
}
// From chores (and at once when the console changes the theme): the end of the theme cancels everything open
// (idempotent: nothing open, nothing done), the overdue expire, the ones whose game is over without an end close at
// 0 for the defender, the launch rights past their window go.
function snowChTick(now){
 if(!R.isNoel(eventNow())){const n=snowCh.cancelAll(now).length;if(n)console.log(`Trêve over: ${n} snow challenge(s) cancelled`);}
 snowCh.expire(now-SNOW_LIVE_MS);
 for(const id of snowCh.playingDue(now-SNOW_LIVE_MS)){const r=snowCh.get(id);if(r)try{snowChClose(r,0,[],now);}catch(e){console.error(`snow challenge ${id}: not closed`,e);}}
 for(const [id,g] of snowGames)if(now-g.t>SNOWCH_LAUNCH_MS)snowGames.delete(id);
 for(const [id,g] of snowReplies)if(now-g.t>SNOWCH_LAUNCH_MS)snowReplies.delete(id);
 snowCh.purge(now-30*864e5);
}
// POST /api/snow/challenge {to:name, gameId}.
async function snowChallengeRoute(req,res){
 const p=auth(req);
 if(limited("snowch:"+p.id,10,60e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 if(!R.isNoel(eventNow()))throw new HttpError(422,"Les défis de neige ont lieu seulement pendant la Trêve des confiseurs.");
 if(typeof b.to!=="string"||typeof b.gameId!=="string"||!b.gameId||b.gameId.length>40)throw new HttpError(400,"Défi : le pseudo du joueur (to) et la partie (gameId).");
 const lowLevel=`Les défis s'ouvrent au niveau ${DUEL_MIN_LEVEL}.`;
 if(p.state.lvl<DUEL_MIN_LEVEL)throw new HttpError(422,lowLevel);
 const now=Date.now(),g=snowGames.get(p.id);
 if(snowReplies.get(p.id)?.gameId===b.gameId)throw new HttpError(422,"Une partie de défi ne se relance pas.");
 if(!g||g.gameId!==b.gameId)throw new HttpError(422,"Cette partie ne peut pas servir de défi : joue d'abord une partie de bataille.");
 if(g.bot)throw new HttpError(422,"Cette partie ne peut pas servir de défi.");
 if(now-g.t>SNOWCH_LAUNCH_MS)throw new HttpError(422,"Trop tard : un défi se lance dans les 10 minutes qui suivent la partie.");
 const row=q.playerByKey.get(nameKey(cleanName(b.to).slice(0,40))),o=row&&players.get(row.id);
 if(!o||o.suspended)throw new HttpError(422,"Joueur introuvable.");
 if(o.id!==p.id&&o.state.lvl<DUEL_MIN_LEVEL)throw new HttpError(422,lowLevel);
 let id;
 try{({id}=snowCh.open({challenger:p.id,defender:o.id,seed:g.seed,score:g.score,now}));}catch(e){throw new HttpError(422,e.message);}
 logActivity(p,req,"snowChallenge");
 notify(o.id,{title:"PolitiGo",body:`❄️ ${p.name} te défie aux boules de neige (${g.score} points). Tu as 24 h.`,tag:`snowch-${id}`,url:"/"});
 sseTo(o.id,"snowChallenge",{kind:"new",id});
 return send(res,200,{ok:true,challenge:{id,to:o.name,score:g.score,expires:snowCh.get(id).expires}});
}
// GET /api/snow/challenges: the player's own, received (open, in time, from a challenger still playing) and sent
// (open, or closed within 24 h, with its result).
function snowChallengesView(p,now){
 const outcome=r=>r.winner===null?"tie":r.winner===p.id?"win":"loss";
 return {
  received:snowCh.forDefender(p.id,now).filter(r=>{const c=players.get(r.challenger);return c&&!c.suspended;})
   .map(r=>({id:r.id,from:nameOf(r.challenger),score:r.score,expires:r.expires})),
  sent:snowCh.forChallenger(p.id,now).map(r=>({id:r.id,to:nameOf(r.defender),status:r.status,expires:r.expires,
   ...(r.status==="done"?{result:{mine:r.score,theirs:r.dScore,outcome:outcome(r)}}:{})})),
 };
}
// The clock runs for everyone, connected or not: needs drain and deaths happen while the page is closed.
loadEvents();
setInterval(()=>{try{eventsTick(Date.now());}catch(e){console.error("events tick:",e);}},1000).unref();
setInterval(()=>{
 const now=Date.now(),hold=q.mythicOf.get(MYTHIC)?.player_id;
 for(const p of players.values()){
  // One broken player (or a full disk) is logged and skipped; it must not stop everyone else's clock.
  if(p.suspended)continue;   // frozen: their companion neither lives nor dies until the suspension is lifted
  // A letter comes in mid-hour: it counts as a change, or an open screen would only see it after the player's next action.
  try{update(p,S=>{const l=S.mail?.letter?.id,w=A.lettersWaiting(S);return R.advance(S,now,SPEED,rand,fxOf(p))||S.mail?.letter?.id!==l||A.lettersWaiting(S)!==w;});missionDue(p);if(p.id===hold)batonCheck(p,now);}
  catch(e){console.error(`sweep, player ${p.id}:`,e);}
 }
 try{sweepSchedules(now);}catch(e){console.error("sweep, schedules:",e);}
 if(now-lastChores>=60e3){lastChores=now;try{chores(now);}catch(e){console.error("sweep, chores:",e);}}
 try{sweepDuels(now);}catch(e){console.error("sweep, duels:",e);}
 try{chat.sweep(now);}catch(e){console.error("sweep, chat:",e);}
 try{wallTick(now);}catch(e){console.error("sweep, wall:",e);}
 try{flushDeferred();}catch(e){console.error("sweep, deferred pushes:",e);}   // games that expired or were closed above
 lastSweep=now;
},SWEEP_MS).unref();
let lastSweep=Date.now(),lastChores=0;

// ===================================================================== DUELS AND NOTIFICATIONS
// The key is made once and kept next to the database: browsers subscribed with it keep working across restarts.
const VAPID_FILE=join(dirname(DB_PATH),"vapid.json");
let VAPID=null;
if(PUSH_ON){try{VAPID=P.loadVapid(VAPID_FILE);}catch(e){console.error(`notifications disabled: ${e.message}`);}}
// Nothing pops up in the middle of a game: a player in a Pong, a mini-game or their own duel turn gets their
// pushes once it is over (after their next action or duel request, or the sweep once the game expired).
// Kept in memory only: a restart loses at most the few pushes held during a game (a minute or two).
const DEFER_MAX=5,deferred=new Map();   // playerId -> [payload], one per tag, oldest first
function inGame(p,now=Date.now()){
 if(p.state.pong||p.state.mini)return true;
 const cut=now-DUEL_TURN_MS;return !!q.playingDuel.get(p.id,cut,p.id,cut);
}
function notify(playerId,payload){
 if(!VAPID)return;
 const p=players.get(playerId);if(!p)return;
 let busy=false;try{busy=inGame(p);}catch(e){console.error(`push, player ${playerId}: ${e.message}`);}
 if(!busy)return pushNow(playerId,payload);
 const list=(deferred.get(playerId)??[]).filter(x=>!payload.tag||x.tag!==payload.tag);
 list.push(payload);if(list.length>DEFER_MAX)list.shift();deferred.set(playerId,list);
}
// Sends what was held for every player who is out of their game (or gone: dropped).
function flushDeferred(){
 for(const [id,list] of [...deferred]){
  const p=players.get(id);if(!p){deferred.delete(id);continue;}
  try{if(inGame(p))continue;}catch(e){console.error(`push, player ${id}: ${e.message}`);continue;}
  deferred.delete(id);for(const x of list)pushNow(id,x);
 }
}
// Fire and forget: a slow, failing or vanished push service never delays nor breaks a request.
function pushNow(playerId,payload){
 let subs=[];try{subs=q.subsOf.all(playerId);}catch(e){console.error(`push, player ${playerId}: ${e.message}`);return;}
 for(const s of subs){
  P.sendPush(s,payload,{vapid:VAPID,contact:PUSH_CONTACT})
   .then(st=>{if((VAPID.temp?[404,410]:[401,403,404,410]).includes(st))q.deleteSubId.run(s.id);else if(st>=400)console.error(`push, player ${playerId}: status ${st}`);})
   .catch(e=>console.error(`push, player ${playerId}: ${e.message}`));
 }
}
const OPEN_DUEL=new Set(["c_play","pending","d_play"]);
const dayNow=now=>R.dayKey(Math.floor(now/R.H));
// A duel outlives a deleted account: its row keeps the id, the name is gone.
const GONE="Compte supprimé",nameOf=id=>players.get(id)?.name??GONE;
// Only the two players hear about their duel; each is told the other's name and their own role.
function duelEvent(d,kind,to){
 for(const id of to){const mine=id===d.challenger,data={id:d.id,kind,role:mine?"challenger":"defender",vs:nameOf(mine?d.defender:d.challenger)};for(const c of clients)if(c.playerId===id)sse(c.res,"duel",data);}
}
// Duel and wardrobe news go straight to the public feed (the journal's entries are private: they show the gauges).
function feedLine(player,kind,text){
 try{const e={t:Date.now(),player,kind,text};q.insertFeed.run(e.t,e.player,e.kind,e.text);q.trimFeed.run(FEED_KEEP);broadcast("feed",[e]);}
 catch(e){console.error(`${kind} feed:`,e);}
}
const duelFeed=(player,text)=>feedLine(player,"duel",text);
// An outcome lands like any other change: clock brought up to date, written, pushed to the player's screens.
// A player who deleted their account in the meantime is simply skipped.
// Returns what really changed ({xp,lvl,moral,energy}, after the floors), kept with the duel so the admin can annul it.
function duelFx(id,res,opts,now){
 const pl=players.get(id);if(!pl)return null;
 opts={...opts,mult:fxOf(pl)(now).duelMult};
 let fx=null;
 try{update(pl,S=>{R.advance(S,now,SPEED,rand,fxOf(pl));const b={xp:S.xp,lvl:S.lvl,moral:S.moral,energy:S.energy},ok=R.duelApply(S,res,opts);
  fx={xp:S.xp-b.xp,lvl:S.lvl-b.lvl,moral:S.moral-b.moral,energy:S.energy-b.energy};return ok;});}
 catch(e){fx=null;console.error(`duel result "${res}" NOT applied to player ${id} (the duel itself is closed):`,e);}
 return fx;
}
// The rules' own check (asleep, level), at the level this server is configured for.
const playBlock=S=>R.duelBlock(S,DUEL_MIN_LEVEL);
// Why this player cannot challenge anybody right now ("" when they can).
function selfWhy(p,now){
 return playBlock(p.state)||(now-p.created<DUEL_MIN_AGE?"Ton compte est trop récent pour les duels":"")
  ||(q.sentOn.get(p.id,dayNow(now)).n>=R.DUEL.perDay+fxOf(p)(now).duels?"Plus de défis aujourd'hui":"");
}
// The players p is already tied to: an open duel, or one started within the window, in either direction.
function duelTies(p,now){
 const open=new Set(),recent=new Set();
 for(const d of q.recentDuelsOf.all(p.id,p.id,now-R.DUEL.window)){const o=d.challenger===p.id?d.defender:d.challenger;(OPEN_DUEL.has(d.status)?open:recent).add(o);}
 return {open,recent};
}
function targetWhy(o,ties,now){
 if(o.state.lvl<DUEL_MIN_LEVEL)return `Niveau ${DUEL_MIN_LEVEL} minimum`;
 if(now-o.created<DUEL_MIN_AGE)return "Compte trop récent";
 if(ties.open.has(o.id))return "Duel déjà en cours";
 if(ties.recent.has(o.id))return "Déjà un duel entre vous il y a moins de 24 h";
 return "";
}
function duelOpponents(p,now){
 const self=selfWhy(p,now),ties=duelTies(p,now),on=onlineIds();
 return [...players.values()].filter(o=>o.id!==p.id&&!o.suspended).map(o=>{const S=o.state,why=self||targetWhy(o,ties,now);
  return {name:o.name,camp:S.camp,lvl:S.lvl,candidate:R.person(S).name,ok:!why,why,online:on.has(o.id)};})
  .sort((a,b)=>b.online-a.online||a.name.localeCompare(b.name,"fr"));   // online first
}
// One duel as its player sees it. The challenger's score stays hidden from the defender until the end.
function duelView(d,me){
 const mineC=d.challenger===me,done=d.status==="done";
 const res=done?(d.winner===null?"tie":d.winner===me?"win":"loss"):mineC&&(d.status==="refused"||d.status==="expired")?"chicken":null;
 return {id:d.id,role:mineC?"challenger":"defender",vs:nameOf(mineC?d.defender:d.challenger),status:d.status,
  mine:(mineC?d.c_score:d.d_score)??null,theirs:done?(mineC?d.d_score:d.c_score)??null:null,res,created:d.created,expires:d.expires??null};
}
// The defender has played (or forfeited with 0): scores compared, then errors (the fewer the better: two good players
// both reach the cap), both candidates changed, the feed told. A forfeit or a duel from before the tie-break has no
// errors to compare. Returns the result from the defender's view, or null when the duel was already over.
function resolveDuel(d,dScore,now,dErrors=null){
 const c=d.c_score??0,cE=d.c_errors??null,gap=c-dScore||(cE===null||dErrors===null?0:dErrors-cE),w=gap>0?d.challenger:gap<0?d.defender:null,day=dayNow(now);
 const by=c===dScore?", avec moins d'erreurs":"";
 // Paid: within the day's paid wins, and for a defender within DUEL.defWinsPerDay wins (an alt challenging its main
 // account all day long pays nothing past that).
 const paid=w!==null&&R.duelPaid(q.paidWinsOn.get(w,day).n,q.defWinsOn.get(w,w,day).n,w===d.defender)?1:0;
 if(!q.duelDone.run(dScore,now,w,paid,day,d.id).changes)return null;
 const cn=nameOf(d.challenger),dn=nameOf(d.defender),view=id=>w===null?"tie":w===id?"win":"loss";
 const fx={c:duelFx(d.challenger,view(d.challenger),{vs:dn,mine:c,theirs:dScore,paid:!!paid},now),
  d:duelFx(d.defender,view(d.defender),{vs:cn,mine:dScore,theirs:c,paid:!!paid},now)};
 try{q.duelSetFx.run(JSON.stringify(fx),d.id);}catch(e){console.error(`duel ${d.id}: effects not recorded`,e);}
 duelFeed(w===d.defender?dn:cn,w===null?`Match nul entre ${cn} et ${dn} au Débat chrono, ${c} partout.`
  :w===d.challenger?`${cn} bat ${dn} au Débat chrono, ${c} à ${dScore}${by}.`:`${dn} bat ${cn} au Débat chrono, ${dScore} à ${c}${by}.`);
 duelEvent(d,"resolved",[d.challenger,d.defender]);
 notify(d.challenger,{title:"Duel terminé",tag:`duel-${d.id}`,url:"/",body:w===null?`${dn} a relevé ton défi : match nul, ${c} partout.`
  :w===d.challenger?`${dn} a relevé ton défi : tu gagnes ${c} à ${dScore}${by} !`:`${dn} a relevé ton défi : tu perds ${c} à ${dScore}${c===dScore?", avec plus d'erreurs":""}.`});
 return view(d.defender);
}
// Refused or left to expire: the challenger keeps a small consolation, the defender's game is untouched.
function closeDuel(d,status,now){
 if(!q.duelClose.run(status,now,dayNow(now),d.id,"pending").changes)return false;
 duelFx(d.challenger,"chicken",{vs:nameOf(d.defender)},now);
 duelEvent(d,status,[d.challenger,d.defender]);
 notify(d.challenger,{title:"Duel terminé",tag:`duel-${d.id}`,url:"/",body:`${nameOf(d.defender)} ${status==="refused"?"a esquivé":"n'a pas répondu à"} ton défi : moral +${R.DUEL.chicken.moral}.`});
 return true;
}
// Turns nobody finished and challenges nobody answered are closed by the clock; so are the debates whose time ran out
// with nobody asking any more (what was scored counts), a few seconds after the whistle: the page asking for its
// result right at the end gets it, instead of finding the turn already closed.
const TURN_GRACE=3000;
function sweepDuels(now){
 const cut=now-DUEL_TURN_MS;
 for(const d of q.staleDuels.all(cut,cut,now)){
  try{
   if(d.status==="c_play"){if(q.duelClose.run("void",now,dayNow(now),d.id,"c_play").changes)duelEvent(d,"void",[d.challenger]);}
   else if(d.status==="d_play")resolveDuel(d,0,now);
   else closeDuel(d,"expired",now);
  }catch(e){console.error(`sweep, duel ${d.id}:`,e);}
 }
 for(const d of q.turnDuels.all()){
  try{
   const tn=turnOf(d);
   if(!tn){q.duelTurn.run(null,d.id,d.status);continue;}   // unreadable: left to the turn limit above
   const p=players.get(d.status==="c_play"?d.challenger:d.defender);
   if(p&&debateOver(tn.st,now-TURN_GRACE))duelFinish(p,d,tn,now);
  }catch(e){console.error(`sweep, duel turn ${d.id}:`,e);}
 }
 for(const [id,tn] of [...soloTurns]){
  try{
   const p=players.get(id);
   if(!p||p.suspended||miniKey(p.state.mini)!==tn.t){soloTurns.delete(id);continue;}
   if(debateOver(tn.st,now-TURN_GRACE))soloFinish(p,tn,now);
  }catch(e){soloTurns.delete(id);console.error(`sweep, debate of player ${id}:`,e);}
 }
}

// ---- The Débat chrono, solo and duel, is paced by the server: the browser asks for one question at a time and
// answers it, and never sees the seed, the deal nor which answer is right (a script that knew them won every duel
// 37 to 0). A turn lives in memory for a solo game (a restart ends it, like an expiry) and in its duel row for a duel
// (written before every reply: a restart resumes the turn, never replays it).
const soloTurns=new Map();   // playerId -> {t: the game it belongs to, st: the rules' turn state, q: the question on screen}
const miniKey=m=>m&&m.k==="debate"?m.id??m.t??m.t0??null:null;
const debateLeft=(st,now)=>st.t0==null?DEBATE_MS:Math.max(0,DEBATE_MS-st.lost-(now-st.t0));
const debateOver=(st,now)=>st.t0!=null&&(debateLeft(st,now)<=0||R.debateDone(st,now));
const turnOf=d=>{try{const t=d.turn&&JSON.parse(d.turn);return t&&t.st?t:null;}catch{return null;}};
// One step: the answer to the question on screen (counted only while time is left), then the next question.
function debateStep(tn,choice,now,idx){
 let ans={right:null};
 if(choice!==undefined){
  if(choice!==0&&choice!==1&&choice!==2)throw new HttpError(400,"Réponse inconnue.");
  if(!tn.q)throw new HttpError(400,"Aucune question à l'écran.");
  if(!debateOver(tn.st,now)){
   // Too fast to have been read, or a retried request (idx): ignored by the rules, the same question stays on screen.
   const before=tn.st.idx,a=R.debateAnswer(tn.st,choice,now,Number.isInteger(idx)?idx:undefined);
   if(!a)throw new HttpError(400,"Aucune question à l'écran.");
   ans={right:a.right??null,...(a.miss?{miss:a.miss}:{}),...(a.ignored?{ignored:true}:{})};
   if(tn.st.idx!==before)tn.q=null;
  }
 }
 const done=debateOver(tn.st,now);
 if(!done&&!tn.q){const v=R.debateReveal(tn.st,now);if(v)tn.q={idx:v.idx,text:v.text,answers:v.answers};}
 return {...ans,done};
}
const debateReply=(tn,step,now)=>{const {done,...ans}=step;
 return {ok:true,q:done?null:tn.q,points:Math.min(tn.st.points,R.DEBATE.maxPoints),errors:tn.st.errors,leftMs:debateLeft(tn.st,now),done,...ans};};
function soloFinish(p,tn,now){
 soloTurns.delete(p.id);
 const res=R.debateResult(tn.st),ours=miniKey(p.state.mini)===tn.t,t=p.state.mini?.t??p.state.mini?.t0??now;
 const r=update(p,S=>R.debateFinish(S,tn.st,{now,speed:SPEED,random:rand,boost:fxOf(p)}));
 if(ours)recordMini(p,{game:"debate",score:res.points,secs:(now-t)/1000,errors:res.errors,flags:[...new Set([...(res.flags||[]),...(r.audit?.flags||[])])]},now);
 if(deferred.size)flushDeferred();
 const {audit:_,...out}=r;
 return {...out,score:res.points,errors:res.errors};
}
// A turn's end: the score is the server's, its flags are kept with the duel (and logged for the admin).
function duelFinish(p,d,tn,now){
 const mineC=d.challenger===p.id,res=R.debateResult(tn.st);
 // Kept with the mini-games too: a duel turn weighs in the bot report (full scores, constant scores, flags).
 recordMini(p,{game:"duel",score:res.points,secs:tn.st.t0===null?null:(now-tn.st.t0)/1000,errors:res.errors,flags:res.flags},now);
 if(res.flags?.length){
  let all=[];try{all=JSON.parse(d.flags||"[]");}catch{}
  all.push({side:mineC?"c":"d",name:p.name,flags:res.flags});
  try{q.duelFlags.run(JSON.stringify(all),d.id);}catch(e){console.error(`duel ${d.id}: flags not recorded`,e);}
  audit("server","duel-flag",`#${d.id}`,`duel #${d.id} signalé : ${p.name} (${res.flags.join(", ")})`);
 }
 if(mineC){
  if(!q.duelPending.run(res.points,res.errors,now+R.DUEL.window,now,d.id).changes)throw new HttpError(422,"Ce n'est pas ton tour de jouer.");
  const dn=nameOf(d.defender);
  duelFeed(p.name,`${p.name} défie ${dn} au Débat chrono.`);
  duelEvent(d,"challenged",[d.defender]);
  notify(d.defender,{title:"Défi reçu !",body:`${p.name} te défie au Débat chrono. Tu as 24 h pour relever le défi.`,tag:`duel-${d.id}`,url:"/"});
  return {score:res.points,errors:res.errors,status:"pending",mine:res.points,theirs:null,res:null};
 }
 const out=resolveDuel(d,res.points,now,res.errors);
 if(out===null)throw new HttpError(422,"Ce duel est déjà terminé.");
 return {score:res.points,errors:res.errors,status:"done",mine:res.points,theirs:d.c_score??0,res:out};
}
// One step of a duel turn, for the player whose turn it is.
function duelStep(p,d,choice,now,idx){
 const mineC=d.challenger===p.id,status=mineC?"c_play":"d_play";
 if(d.status!==status)throw new HttpError(422,"Ce n'est pas ton tour de jouer.");
 let tn=turnOf(d);
 if(!tn){
  // The first question must come within the countdown and the grace, or the turn is over (as the sweep would say).
  if(now-(mineC?d.c_started:d.d_started)>DUEL_LEAD_MS){
   if(mineC){if(q.duelClose.run("void",now,dayNow(now),d.id,"c_play").changes)duelEvent(d,"void",[p.id]);}
   else resolveDuel(d,0,now);
   throw new HttpError(422,"Trop tard : ce tour est terminé.");
  }
  tn={st:R.debateNew(d.seed,p.state.camp,{count:R.QUESTIONS.length,now,id:d.id}),q:null};   // a duel deals from QUESTIONS alone
 }
 const step=debateStep(tn,choice,now,idx);
 if(choice!==undefined)(mineC?q.firstC:q.firstD).run(now,d.id);
 if(step.done)return {tn,step,result:duelFinish(p,d,tn,now)};
 if(!q.duelTurn.run(JSON.stringify(tn),d.id,status).changes)throw new HttpError(422,"Ce n'est pas ton tour de jouer.");
 return {tn,step};
}
// POST /api/debate {op:"next", ref:"solo"|duel id, choice?:0|1|2}: answers the question on screen (if any) and shows
// the next one; the reply that ends the game carries its result.
async function debateRoute(req,res){
 const p=auth(req);if(limited("debate:"+p.id,6,1000))throw new HttpError(429,"Doucement : une réponse à la fois.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 if(b.op!=="next")throw new HttpError(400,"Opération inconnue.");
 const now=Date.now(),choice=b.choice??undefined;
 if(b.choice===undefined||b.choice===null)logActivity(p,req,"debate:next");   // one line per question shown would drown the log
 if(b.ref==="solo"){
  update(p,S=>R.advance(S,now,SPEED,rand,fxOf(p)));
  const tn=soloTurns.get(p.id);
  if(!tn||miniKey(p.state.mini)!==tn.t){soloTurns.delete(p.id);throw new HttpError(422,"Aucun débat en cours.");}
  const step=debateStep(tn,choice,now,b.idx);
  if(!step.done)return send(res,200,debateReply(tn,step,now));
  const result=soloFinish(p,tn,now);
  return send(res,200,{...debateReply(tn,step,now),result,me:mePayload(p)});
 }
 const d=Number.isSafeInteger(b.ref)&&q.duel.get(b.ref);
 if(!d||(d.challenger!==p.id&&d.defender!==p.id))throw new HttpError(422,"Duel introuvable.");
 const {tn,step,result}=duelStep(p,d,choice,now,b.idx);
 return send(res,200,{...debateReply(tn,step,now),...(result?{result,me:mePayload(p)}:{})});
}
async function duelRoute(req,res){
 const p=auth(req);if(limited("duel:"+p.id,30,60e3))throw new HttpError(429,"Doucement : trop de duels d'un coup.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 const row=logActivity(p,req,"duel:"+(typeof b.op==="string"?b.op:"?"));
 const now=Date.now(),refuse=m=>new HttpError(422,m.endsWith(".")?m:m+".");
 if(b.op==="challenge"){
  update(p,S=>R.advance(S,now,SPEED,rand,fxOf(p)));
  const row=typeof b.name==="string"&&q.playerByKey.get(nameKey(cleanName(b.name).slice(0,40))),o=row&&players.get(row.id);
  if(!o||o.id===p.id||o.suspended)throw refuse("Adversaire introuvable.");
  const why=selfWhy(p,now)||targetWhy(o,duelTies(p,now),now);if(why)throw refuse(why);
  // The seed stays here: the turn is played through /api/debate.
  const seed=crypto.randomInt(0,2**32),{lastInsertRowid}=q.insertDuel.run(R.DUEL.game,p.id,o.id,seed,now,now,dayNow(now));
  return send(res,200,{ok:true,duel:{id:Number(lastInsertRowid)},me:mePayload(p)});
 }
 // The picks a browser used to send are gone: a page from before the server-paced debate is told to reload.
 if(b.op==="submit")throw new HttpError(410,"Le Débat chrono se joue maintenant question par question : recharge la page.");
 if(!["accept","refuse"].includes(b.op))throw new HttpError(400,"Opération inconnue.");
 const d=Number.isSafeInteger(b.id)&&q.duel.get(b.id);
 if(!d||(d.challenger!==p.id&&d.defender!==p.id))throw refuse("Duel introuvable.");
 if(d.defender!==p.id||d.status!=="pending")throw refuse("Ce défi n'attend pas ta réponse.");
 if(b.op==="refuse"){closeDuel(d,"refused",now);return send(res,200,{ok:true,me:mePayload(p)});}
 if(now>=d.expires){closeDuel(d,"expired",now);throw refuse("Ce défi a expiré.");}
 update(p,S=>R.advance(S,now,SPEED,rand,fxOf(p)));
 const e=playBlock(p.state);if(e)throw refuse(e);
 q.duelAccept.run(now,d.id);setLag(row,now-(d.c_done??d.created));   // received: once the challenger played
 return send(res,200,{ok:true,duel:{id:d.id},me:mePayload(p)});
}
async function pushRoute(req,res,path){
 const p=auth(req),off=path==="/api/push/unsubscribe";
 if(limited((off?"unpush:":"push:")+p.id,20,600e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 // Endpoints are stored in one spelling (case, default port), so one browser is one row.
 const ep=P.canonicalEndpoint(b.endpoint);
 // Unsubscribing always works (even with notifications turned off since): only the caller's own row goes.
 if(off){if(!ep)throw new HttpError(400,"Abonnement inconnu.");q.deleteSub.run(ep,p.id);return send(res,200,{ok:true});}
 if(!VAPID)throw new HttpError(404,"Notifications désactivées sur ce serveur.");
 const keys=P.validKeys(b.keys);
 if(!P.validEndpoint(ep)||!keys)throw new HttpError(400,"Abonnement refusé.");
 // An endpoint belongs to one browser: signed in as someone else, it follows the new player. Five devices at most.
 q.upsertSub.run(p.id,ep,keys.p256dh,keys.auth,Date.now());q.trimSubs.run(p.id,p.id,5);
 return send(res,200,{ok:true});
}

// ===================================================================== THE BÂTON DE FEU (one mythic item, one bearer)
// The rules roll for it (web/wardrobe.mjs); the server says whether it is still in the urn and whether this player
// deserves a chance, and owns the one row that makes a win real. No await between the roll and that row.
const MYTHIC="baton",CLEAN_MS=60e3,cleanCache=new Map();   // playerId -> {t,clean,bot}: the bot report is costly, draws come in bursts
// Clean: a bot score under BOT_ALERT, under NON_BROWSER of the actions sent by something else than a browser (a script
// scores only 40 on its own), none of their duel turns flagged by the anti-cheat within 14 days, nor their part of a
// Bâton duel (baton_duels: a held or annulled one; one the organiser accepted as it stands no longer counts).
// mythicWhy: why not, in French for the admin's player sheet ("" when clean). Automatic, shown, never told the player.
function mythicWhy(p,now){
 const c=cleanCache.get(p.id);if(c&&now-c.t<CLEAN_MS)return c.why;
 const rep=reportOf(p,now),bot=rep.score,why=[],cut=now-14*864e5;
 if(rep.alert)why.push(`score de bot ${bot}/100, sur ${rep.families.length} familles d'indices`);   // as the alert: one family alone is never enough
 if(rep.nonBrowserShare>NON_BROWSER)why.push(`${pct(rep.nonBrowserShare)} des actions hors navigateur`);
 const duel=q.flaggedDuels.all(cut).find(d=>flagsOf(d).some(x=>(x.side==="d"?d.defender:d.challenger)===p.id));
 if(duel)why.push(`tour de duel #${duel.id} signalé par l'anti-triche`);
 const bd=bq.flaggedOf.all(cut,p.id,p.id).map(bLoad).find(d=>!["done","forfeit"].includes(d.status)&&d.fl.some(x=>(x.side==="b"?d.bearer:d.challenger)===p.id));
 if(bd)why.push(`duel du Bâton #${bd.id} signalé par l'anti-triche (${[...new Set(bd.fl.flatMap(x=>x.flags||[]))].join(", ")})`);
 const s=why.join(" ; ");cleanCache.set(p.id,{t:now,clean:!s,bot,why:s});return s;
}
const mythicClean=(p,now)=>!mythicWhy(p,now);
// opts.mythic for the rules. clean is a getter, worked out only for an otherwise eligible player. won.v: a claim landed.
function mythicOpts(p,now,won={}){
 const available=!q.mythicOf.get(MYTHIC),ageDays=(now-p.created)/864e5;
 return {available,ageDays,get clean(){return available&&ageDays>=W.MYTHIC.minDays&&(p.state.flame?.pts||0)>=W.MYTHIC.minFlame&&mythicClean(p,now);},
  claim:()=>{const ok=q.claimMythic.run(MYTHIC,p.id,now,p.state.deaths??0).changes===1;if(ok)won.v=true;return ok;}};
}
// The merguez smell over the urn (eligible right now), for the player's own screen only.
function urnHintOf(p){try{return typeof W.urnHint==="function"&&!p.suspended?!!W.urnHint(p.state,{now:Date.now(),mythic:mythicOpts(p,Date.now())}):false;}catch{return false;}}
// The staff found its bearer: the feed, every open screen, every other subscribed player, the admin's alerts and log.
function mythicWon(p,now){
 const pts=Math.floor(p.state.flame?.pts??0),days=Math.floor((now-p.created)/864e5),bot=cleanCache.get(p.id)?.bot??null;
 markWon();
 feedLine(p.name,"mythic","🔥 brandit désormais le Bâton de feu des Apprix.");
 broadcast("mythic",{name:p.name,camp:p.state.camp});batonChanged(null);
 const body=`🔥 Le Bâton de feu des Apprix a trouvé son maître : ${p.name} !`;
 for(const {id} of q.subbedIds.all()){const o=players.get(id);if(o&&id!==p.id&&!o.suspended)notify(id,{title:"PolitiGo",body,tag:"mythic",url:"/"});}
 audit("server","mythic",p.name,`Bâton de feu gagné : Flamme ${pts} · compte de ${days} jours · score de bot ${bot??"?"}/100`);
 console.log(`player ${p.id} won the Bâton de feu`);
}
// What a draw says in the public feed: the mythic above, the camp's ultra rare outfit, the other party's card.
function drawNews(p,r,won,now){
 if(r.mythic&&won)return mythicWon(p,now);
 const left=p.state.camp==="left";
 if(r.item?.rarity==="ultra")feedLine(p.name,"ultra",left?`☭ ${p.name} a rejoint le Soviet suprême !`:`👑 ${p.name} s'est fait sacrer à Reims !`);
 if(r.transfuge)feedLine(p.name,"transfuge",`🃏 ${p.name} a pioché la carte du parti d'en face : transfuge en vue ?`);
}
// A finished mission is announced once (held during a game, like the duel pushes); notified is written first, so a
// failed write retries at the next sweep instead of pushing twice.
function missionDue(p){
 const m=p.state.missions?.cur;
 if(!m||m.notified||!(m.end<=p.state.vclock))return;
 update(p,S=>{if(S.missions?.cur)S.missions.cur.notified=true;});
 notify(p.id,{title:"PolitiGo",body:"Mission terminée : son rapport t'attend.",tag:"mission",url:"/"});
}

// ===================================================================== THE DUEL DU BÂTON (the staff changes hands)
// Anyone with a bright Flamme may challenge the bearer: the challenger plays his three rounds now (solo), then queues
// for the bearer; once he is first in line she has 24 h to book a live slot, accept live now or play against his ghost.
// Silence lapses the duel (she loses Flamme, the staff stays); the result is public at once and replays are fetched on demand. web/duel.mjs deals the charts and referees; this side only keeps the clock,
// takes the presses in small batches (never ahead of time, never rewriting the past) and reveals the chart a few
// seconds ahead. A round's times are ms from its start; BATON_K speeds the clock on a test server only.
const BD=D.BD,BATON_OPEN=["invited","live","c_play","queued","b_wait","booked","b_play","scheduled","held"],PLAYING=new Set(["live","c_play","b_play"]);
// The duel that engages the bearer (one at a time). "scheduled" (the old model's replay) stays in BATON_OPEN only so that batonStep resolves it at boot.
const HEAD=["b_wait","booked","invited","live","b_play","held"],IN=l=>l.map(s=>`'${s}'`).join(",");
const SILENT_MS=2000,BATON_TICK=500;   // a side silent for 2 s is taken as pressing nothing; the referee's own pace
const bq={
 insert:db.prepare("INSERT INTO baton_duels(challenger,bearer,seed,mode,status,created,expires,data) VALUES(?,?,?,?,?,?,?,?)"),
 get:db.prepare("SELECT * FROM baton_duels WHERE id=?"),
 open:db.prepare(`SELECT * FROM baton_duels WHERE status IN (${IN(BATON_OPEN)}) ORDER BY id`),
 // What a screen shows: the player's own open duel, else the head, else the last one resolved within 24 h.
 mineOpen:db.prepare(`SELECT * FROM baton_duels WHERE status IN (${IN(BATON_OPEN)}) AND (challenger=? OR (bearer=? AND status IN (${IN(HEAD)}))) ORDER BY id LIMIT 1`),
 live:db.prepare("SELECT * FROM baton_duels WHERE status='live' AND json_extract(data,'$.lobby') IS NULL ORDER BY id LIMIT 1"),
 head:db.prepare(`SELECT * FROM baton_duels WHERE status IN (${IN(HEAD)}) ORDER BY id LIMIT 1`),
 // A lapsed duel stays on screen 24 h for its two players alone.
 lapsedOf:db.prepare("SELECT * FROM baton_duels WHERE status='lapsed' AND resolved>? AND (challenger=? OR bearer=?) ORDER BY id DESC LIMIT 1"),
 recent:db.prepare("SELECT * FROM baton_duels WHERE resolved>? AND status NOT IN ('void','lapsed','annulled') ORDER BY id DESC LIMIT 1"),
 endedOf:db.prepare("SELECT * FROM baton_duels WHERE resolved>? AND challenger=? AND status IN ('done','held','forfeit') ORDER BY id DESC LIMIT 1"),
 replays:db.prepare("SELECT * FROM baton_duels WHERE status IN ('done','held') AND resolved>? ORDER BY resolved DESC,id DESC LIMIT ?"),
 queuedFor:db.prepare("SELECT * FROM baton_duels WHERE status='queued' AND bearer=? ORDER BY id"),
 headsOf:db.prepare("SELECT json_extract(data,'$.headAt') AS t FROM baton_duels WHERE bearer=? AND json_extract(data,'$.headAt')>?"),
 save:db.prepare("UPDATE baton_duels SET mode=?,status=?,seed=?,expires=?,data=?,replay_at=?,ends_at=?,resolved=?,winner=?,flags=? WHERE id=?"),
 // One challenge a day per player, whatever its end (a lapsed one does not count).
 recentOf:db.prepare("SELECT created FROM baton_duels WHERE challenger=? AND status<>'lapsed' AND created>?"),
 of:db.prepare("SELECT * FROM baton_duels WHERE challenger=? OR bearer=? ORDER BY id DESC LIMIT 5"),
 held:db.prepare("SELECT * FROM baton_duels WHERE status='held' ORDER BY id DESC LIMIT 50"),
 flaggedOf:db.prepare("SELECT * FROM baton_duels WHERE flags IS NOT NULL AND created>? AND (challenger=? OR bearer=?) ORDER BY id DESC LIMIT 20"),
 // The queue follows the staff: the waiting challengers now aim at the new bearer.
 rebear:db.prepare("UPDATE baton_duels SET bearer=? WHERE id=?"),
 waiting:db.prepare("SELECT * FROM baton_duels WHERE status IN ('c_play','queued') AND bearer=? ORDER BY id"),
 move:db.prepare("UPDATE mythics SET player_id=?,t=?,deaths=?,warned=0 WHERE item=? AND player_id=?"),
 setDeaths:db.prepare("UPDATE mythics SET deaths=? WHERE item=?"),
 setWarned:db.prepare("UPDATE mythics SET warned=? WHERE item=?"),
};
// Nothing of the duel shows before the staff was won once (no spoiler); public through the feed from then on.
let batonWon=getSetting("baton_won")==="1"||!!q.mythicOf.get(MYTHIC);
function markWon(){if(batonWon)return;batonWon=true;try{setSetting("baton_won","1");}catch(e){console.error("baton_won:",e);}}
const bLoad=row=>{
 if(!row)return null;let data={},fl=[];
 try{data=JSON.parse(row.data||"{}")||{};}catch{}try{fl=JSON.parse(row.flags||"[]");if(!Array.isArray(fl))fl=[];}catch{}
 return {...row,data,fl};
};
const bSave=d=>bq.save.run(d.mode,d.status,d.seed,d.expires??null,JSON.stringify(d.data),d.replay_at??null,d.ends_at??null,d.resolved??null,d.winner??null,d.fl.length?JSON.stringify(d.fl):null,d.id);
const chartCache=new Map();
function notesOf(d,n){const k=`${d.seed}:${n}`;let c=chartCache.get(k);if(!c){if(chartCache.size>12)chartCache.clear();c=D.chart(D.roundSeed(d.seed,n)).notes;chartCache.set(k,c);}return c;}
const newRound=()=>({c:[],b:[],cUp:0,bUp:0,start:null,over:null,k:0});
const rtOf=(r,now)=>(now-r.start)*BATON_K;
const byT=l=>[...l].sort((a,b)=>a[0]-b[0]);
const winsOf=data=>{const w=[0,0];for(const r of data.rounds||[])if(r.over?.w===0||r.over?.w===1)w[r.over.w]++;return w;};
const roundsOf=data=>(data.rounds||[]).map(r=>({c:byT(r.c||[]),b:byT(r.b||[])}));
const verdictOf=d=>D.verdict(d.seed,roundsOf(d.data));
const playersOf=d=>d.status==="c_play"?[d.challenger]:d.status==="b_play"?[d.bearer]:[d.challenger,d.bearer];
const sideKey=(d,n,side)=>`${d.id}:${n}:${side}`;
// In memory only: when each side last sent a batch, and what each reply already gave (a reload asks again with from:0).
const bSeen=new Map(),bCursor=new Map(),bLive={id:null,n:-1,notes:-Infinity,up:-1};
const stripBaton=S=>{const w=S.wardrobe;if(!w)return;if(Array.isArray(w.own))w.own=w.own.filter(x=>x!==MYTHIC);if(w.worn?.object===MYTHIC)w.worn.object=null;};
function batonTo(ids,data){const want=new Set(ids);for(const c of clients)if(want.has(c.playerId))sse(c.res,"baton",data);}
function pushOthers(except,body,tag){for(const {id} of q.subbedIds.all()){const o=players.get(id);if(o&&!except.includes(id)&&!o.suspended)notify(id,{title:"PolitiGo",body,tag,url:"/"});}}
// Every change: the two players and the bearer get their own view, every other screen the public one.
function batonChanged(d){
 if(!batonWon)return;
 const pub={kind:"state",baton:batonView(null)},own=new Map(),hold=q.mythicOf.get(MYTHIC)?.player_id;
 // Every challenger with a duel open (queued, soloing...) keeps his own view: his place in line moves when others do.
 const want=new Set([d?.challenger,d?.bearer,hold,...bq.open.all().map(r=>r.challenger)]);
 for(const c of clients){
  const id=c.playerId,p=want.has(id)&&players.get(id);   // views only for who is connected
  if(p&&!own.has(id))own.set(id,{kind:"state",baton:batonView(p)});
  sse(c.res,"baton",own.get(id)??pub);
 }
}
// The player's own conditions to challenge ("" when met).
function canChallenge(p,now=Date.now()){
 if(p.state.lvl<DUEL_MIN_LEVEL)return `Les duels s'ouvrent au niveau ${DUEL_MIN_LEVEL}.`;
 if(now-p.created<DUEL_MIN_AGE)return "Ton compte est trop récent pour les duels.";
 if((p.state.flame?.pts??0)<BD.minFlame)return `Ta Flamme doit atteindre ${BD.minFlame} pour défier le porteur.`;
 return "";
}
// Why p cannot challenge the bearer right now ("" when he can).
function batonWhy(p,now=Date.now()){
 const h=players.get(q.mythicOf.get(MYTHIC)?.player_id);
 if(!h)return "Le Bâton de feu est dans l'urne.";
 if(h.id===p.id)return "Tu portes déjà le Bâton.";
 const own=canChallenge(p,now);if(own)return own;
 if(h.suspended)return "Le porteur ne peut pas être défié pour l'instant.";
 if(bq.mineOpen.get(p.id,-1))return "Ton défi est déjà en cours.";
 if(bq.recentOf.all(p.id,now-2*864e5).some(r=>dayNow(r.created)===dayNow(now)))return "Un défi pour le Bâton par jour : reviens demain.";
 return "";
}
// When no duel is at the head and the bearer has a place left today, the oldest queued challenger who still qualifies
// takes it (the others are dropped without penalty). Called at every tick and after every end of duel.
function batonPromote(now){
 const hold=q.mythicOf.get(MYTHIC)?.player_id;if(hold==null||bq.head.get())return;
 if(bq.headsOf.all(hold,now-2*864e5).filter(r=>dayNow(r.t)===dayNow(now)).length>=BD.perDay)return;
 for(const row of bq.queuedFor.all(hold)){
  const d=bLoad(row),c=players.get(d.challenger);
  if(!c||c.suspended||canChallenge(c,now)){voidBaton(d,now);continue;}
  d.status="b_wait";d.data.headAt=now;d.data.due=d.expires=now+BD.answerMs;bSave(d);batonChanged(d);
  notify(d.bearer,{title:"PolitiGo",body:`⚔️ ${c.name} te défie pour le Bâton de feu : choisis un créneau ou joue contre son fantôme, tu as ${BD.answerMs/36e5} h.`,tag:"baton",url:"/"});
  return;
 }
}
// The duel running live out of its room, whoever is looking.
const liveDuel=()=>bLoad(bq.live.get())||null;
function duelFor(p,now=Date.now()){
 // The challenger sees the end of his own duel for an hour, even when the next one is already at the head.
 return (p&&bq.mineOpen.get(p.id,p.id))||(p&&bq.endedOf.get(now-36e5,p.id))||bq.head.get()||(p&&bq.lapsedOf.get(now-864e5,p.id,p.id))||bq.recent.get(now-864e5)||null;
}
// The duel as p sees it (p null: every other screen). A resolved duel's result is public at once; the replay is fetched on demand.
function queueOf(d,role){
 if(role==="bearer")return {waiting:bq.queuedFor.all(d.bearer).length};
 if(role!=="challenger"||!["queued","c_play"].includes(d.status))return {};
 const ids=bq.queuedFor.all(d.bearer).map(r=>r.id),i=ids.indexOf(d.id),len=i<0?ids.length+1:ids.length;
 return {queue:{pos:i<0?len:i+1,len}};
}
function duelPublic(d,p,now){
 if(!d||!(BATON_OPEN.includes(d.status)||(d.resolved&&now-d.resolved<864e5)))return null;
 const role=!p?null:p.id===d.challenger?"challenger":p.id===d.bearer?"bearer":"spectator";
 const pub=d.mode==="live"||["done","held","forfeit"].includes(d.status),hers=role==="bearer"&&d.status==="b_play";
 let result=null;const cur=d.data.rounds?.[d.data.n??0];
 if((d.status==="done"||d.status==="forfeit")&&d.winner!=null)result={winner:d.winner===d.challenger?"c":"b",how:d.status==="forfeit"?"forfeit":"duel"};
 return {id:d.id,mode:d.mode,status:d.status,...(role?{role}:{}),c:nameOf(d.challenger),b:nameOf(d.bearer),expires:d.expires??null,
  replayAt:d.replay_at??null,endsAt:d.ends_at??null,n:d.data.n??0,wins:pub||hers?winsOf(d.data):null,result,
  // The round under way, for its players alone: a reload, on any device, shows the time it really has left.
  ...(role==="challenger"||role==="bearer"?{roundStart:cur?.start!=null&&!cur.over?cur.start:null}:{}),
  ...queueOf(d,role),
  // The bearer's choice (slots still bookable, is the challenger here) then the booked slot and the waiting room.
  ...(role==="bearer"&&d.status==="b_wait"?{slots:(d.data.slots||[]).filter(t=>t>=now+BD.slotPickLead),cOnline:onlineIds().has(d.challenger)}:{}),
  ...(d.data.slot!=null?{slot:d.data.slot}:{}),...(d.data.lobby?{lobby:d.data.lobby,ready:d.data.ready}:{})};
}
function batonView(p,now=Date.now()){
 const row=q.mythicOf.get(MYTHIC),h=row&&players.get(row.player_id),mine=!!p&&!!h&&h.id===p.id;
 const out={holder:h?{name:h.name,camp:h.state.camp}:null,mine};
 if(mine){out.flame=Math.floor(p.state.flame?.pts??0);out.warn=out.flame<BD.warnFlame;}
 else if(p&&h)out.can=batonWhy(p,now);
 out.duel=duelPublic(bLoad(duelFor(p,now)),p,now);
 const lv=liveDuel();out.live=lv?{c:nameOf(lv.challenger),b:nameOf(lv.bearer)}:null;   // a queued player's own duel hides it from duelFor
 out.replays=bq.replays.all(now-BD.replaysDays*864e5,BD.replaysShown).map(r=>({id:r.id,c:nameOf(r.challenger),b:nameOf(r.bearer),resolved:r.resolved,live:r.mode==="live"}));
 return out;
}
function batonFlag(d,side,n,flags){
 const name=nameOf(side==="c"?d.challenger:d.bearer),have=d.fl.find(x=>x.side===side&&x.n===n),fresh=flags.filter(f=>!have?.flags.includes(f));
 if(!fresh.length)return;
 if(have)have.flags.push(...fresh);else d.fl.push({side,name,n,flags:[...fresh]});
 audit("server","baton-flag",`#${d.id}`,`duel du Bâton #${d.id} signalé : ${name}, manche ${n+1} (${fresh.join(", ")})`);
}
function startRound(d,now){
 const r=d.data.rounds[d.data.n];r.start=now+Math.round(BD.countdown/BATON_K);d.data.ready={c:false,b:false};
 if(d.status==="live")d.expires=null;
 batonTo(playersOf(d),{kind:"round",n:d.data.n,start:r.start,now});
}
// The round in play, refereed as far as both sides are known: the flame reached somebody, or the whistle (solo: the
// whistle only). What is judged is frozen: a press arriving later for that stretch is dropped, so the recordings
// replay exactly as it was refereed. Returns true when the round just ended.
function batonReferee(d,now){
 const data=d.data,n=data.n,r=data.rounds?.[n];
 if(!PLAYING.has(d.status)||!r||r.start==null||r.over||now<r.start)return false;
 const rt=rtOf(r,now),solo=d.status==="c_play";
 const eff=s=>{const up=r[s+"Up"]??0,seen=bSeen.get(sideKey(d,n,s))??r.start;return now-seen>SILENT_MS?Math.max(up,rt-SILENT_MS*BATON_K):up;};
 const known=d.status==="live"?Math.min(eff("c"),eff("b")):eff(solo?"c":"b");
 const k=Math.floor(rt>=BD.round+3000?BD.round:Math.min(BD.round,known-50));
 if(k<=r.k)return false;
 r.k=k;
 const notes=notesOf(d,n),s=D.sim(notes,[byT(r.c),byT(r.b)],{upTo:k,solo});
 const over=solo?(k>=BD.round?{w:null,t:BD.round,how:"time"}:null):s.over;
 if(!over){bSave(d);return false;}
 r.over=over;r.c=byT(r.c);r.b=byT(r.b);
 for(const side of solo?["c"]:d.status==="live"?["c","b"]:["b"]){const f=D.flagsOf(s.stats[side==="c"?0:1],r[side],notes);if(f.length)batonFlag(d,side,n,f);}
 const wins=winsOf(data),decided=!solo&&(wins[0]>=BD.wins||wins[1]>=BD.wins);
 batonTo(playersOf(d),solo?{kind:"over",n}:{kind:"over",n,w:over.w,wins});
 if(solo){if(n<BD.rounds-1)data.n++;else{d.status="queued";d.expires=null;}}
 else if(!decided){data.n++;if(d.status==="live"){data.ready={c:false,b:false};d.expires=now+BD.inviteMs;}}
 if(d.status==="queued"){bSave(d);batonChanged(d);batonPromote(now);}
 else if(decided)batonResolve(d,now);
 else bSave(d);
 return true;
}
// The end of a duel: any anti-cheat flag holds it for an admin (judged: applied as it stands); otherwise the staff
// moves, or the bearer has defended it; then the queue moves on.
function batonResolve(d,now,judged=false){
 // Only a flagged winner is held: a flagged loser got nothing from it (and could otherwise freeze the queue on purpose).
 const win=verdictOf(d).winner===0?"c":"b";
 if(d.fl.some(x=>x.side===win)&&!judged){
  d.status="held";d.resolved=now;d.expires=null;bSave(d);
  audit("server","baton-held",`#${d.id}`,`${nameOf(d.challenger)} contre ${nameOf(d.bearer)} : en attente d'un arbitrage`);
  return batonChanged(d);
 }
 const cWins=verdictOf(d).winner===0;
 d.status="done";d.winner=cWins?d.challenger:d.bearer;d.resolved=now;d.expires=null;bSave(d);
 const cn=nameOf(d.challenger),bn=nameOf(d.bearer);
 if(cWins){try{transferBaton(d.bearer,d.challenger,now);}catch(e){console.error(`baton duel ${d.id}: the staff did NOT move`,e);}}
 else{feedLine(bn,"baton",`🛡️ ${bn} a défendu le Bâton de feu face à ${cn}.`);notify(d.challenger,{title:"PolitiGo",body:`🛡️ ${bn} a défendu le Bâton de feu face à toi.`,tag:"baton",url:"/"});}
 batonChanged(d);
 batonPromote(now);
}
function voidBaton(d,now,feed){
 d.status="void";d.resolved=now;d.expires=null;bSave(d);
 if(feed)feedLine(nameOf(d.challenger),"baton",feed);
 batonChanged(d);
}
// The winner takes the staff from the loser, in one transaction (the row and both wardrobes); he chooses to wear it.
let batonBusy=false;
function transferBaton(from,to,now,how="duel"){
 const f=players.get(from),t=players.get(to);if(!t)throw new Error(`player ${to} is gone`);
 const keep=[f?.state,t.state];batonBusy=true;
 db.exec("BEGIN");
 try{
  if(!bq.move.run(to,now,t.state.deaths??0,MYTHIC,from).changes)throw new Error("the staff is not with the loser any more");
  if(f)update(f,stripBaton);
  update(t,S=>{const w=S.wardrobe;if(!w)return;if(!Array.isArray(w.own))w.own=[];if(!w.own.includes(MYTHIC))w.own.push(MYTHIC);});
  db.exec("COMMIT");
 }catch(e){try{db.exec("ROLLBACK");}catch{}if(f)f.state=keep[0];t.state=keep[1];throw e;}
 finally{batonBusy=false;}
 cleanCache.delete(from);
 const fn=f?.name??"?";
 const pick=how==="successor";
 feedLine(t.name,"mythic",pick?`🔥 Le Bâton de feu a choisi ${t.name} : ${fn} l'a laissé s'éteindre.`:`⚔️ ${t.name} a arraché le Bâton de feu des Apprix à ${fn} !`);
 broadcast("mythic",{name:t.name,camp:t.state.camp,from:fn});
 pushOthers([to],pick?`🔥 Le Bâton de feu a choisi ${t.name} : ${fn} l'a laissé s'éteindre.`:`⚔️ Le Bâton de feu a changé de mains : ${t.name} l'a arraché à ${fn} !`,"mythic");
 audit("server",pick?"mythic-successor":"mythic-transfer",t.name,`Bâton de feu ${pick?"passé par le choix du Bâton":"arraché"} à ${fn} : Flamme ${Math.floor(t.state.flame?.pts??0)} · compte de ${Math.floor((now-t.created)/864e5)} jours`);
 console.log(`player ${to} took the Bâton de feu from player ${from} (${how})`);
 // The new bearer's own challenge is void; the others now aim at him.
 for(const row of bq.waiting.all(from)){try{if(row.challenger===to)voidBaton(bLoad(row),now);else bq.rebear.run(to,row.id);}catch(e){console.error(`baton duel ${row.id}:`,e);}}
 batonChanged(null);
 batonCheck(t,now);
}
// Back in the urn (death, Flamme under 150, the owner's reset, the bearer's account deleted): any open duel is void.
const RELEASE_WHY={death:"mort politique du porteur",flame:`Flamme du porteur sous ${BD.keepFlame}`,reset:"remis dans l'urne par l'organisation",deleted:"compte du porteur supprimé"};
function releaseBaton(pid,why,via="server"){
 const row=q.mythicOf.get(MYTHIC);if(!row||row.player_id!==pid)return false;
 const p=players.get(pid),now=Date.now(),name=p?.name??`#${pid}`;
 // The row and the wardrobe together: never a bearer-less staff still worn.
 const keep=p?.state;batonBusy=true;db.exec("BEGIN");
 try{q.freeMythic.run(MYTHIC,pid);if(p&&why!=="deleted")update(p,stripBaton);db.exec("COMMIT");}
 catch(e){try{db.exec("ROLLBACK");}catch{}if(p)p.state=keep;console.error(`player ${pid}: the staff NOT put back in the urn`,e);return false;}
 finally{batonBusy=false;}
 cleanCache.delete(pid);
 for(const r of bq.open.all()){try{voidBaton(bLoad(r),now);}catch(e){console.error(`baton duel ${r.id}:`,e);}}
 // A deleted account's lines leave the feed with it: this one does not name them.
 feedLine(why==="deleted"?"PolitiGo":name,"mythic","🔥 La flamme s'est éteinte : le Bâton de feu retourne dans l'urne…");
 pushOthers([pid],"🔥 Le Bâton de feu attend un nouveau maître…","mythic");
 broadcast("baton",{kind:"freed"});batonChanged(null);
 audit(via,why==="reset"?"mythic-reset":"mythic-release",name,`Bâton de feu remis dans l'urne : ${RELEASE_WHY[why]}`);
 console.log(`Bâton de feu back in the urn (${why}, player ${pid})`);
 return true;
}
// After every change of the bearer's game, and at every sweep: a death or a dying Flamme sends the staff back; under
// warnFlame she is warned once (again only after climbing back).
function batonCheck(p,now=Date.now()){
 if(batonBusy)return;
 const row=q.mythicOf.get(MYTHIC);if(!row||row.player_id!==p.id)return;
 const deaths=p.state.deaths??0,pts=p.state.flame?.pts??0;
 if(row.deaths==null){bq.setDeaths.run(deaths,MYTHIC);row.deaths=deaths;}   // a win from before the column
 if(deaths>row.deaths)return releaseBaton(p.id,"death");
 if(pts<BD.keepFlame)return releaseBaton(p.id,"flame");
 if(pts<BD.warnFlame&&!row.warned){
  bq.setWarned.run(1,MYTHIC);batonTo([p.id],{kind:"warn",flame:Math.floor(pts)});
  notify(p.id,{title:"PolitiGo",body:`🔥 La flamme du Bâton vacille : sous ${BD.keepFlame} de Flamme, il retourne dans l'urne.`,tag:"baton",url:"/"});
 }else if(pts>=BD.warnFlame&&row.warned)bq.setWarned.run(0,MYTHIC);
}
// Back to the bearer's choice (a room nobody filled, a live declined): her own deadline, at least BD.slotGrace left.
function backToWait(d,now,why){
 const here=d.data.ready?.b;   // she came to the room: the challenger's absence must not cost her
 d.status="b_wait";delete d.data.lobby;delete d.data.slot;delete d.data.reminded;d.data.ready={c:false,b:false};{const due=d.data.due??now;d.expires=Math.max(due,Math.min(now,due)+BD.slotGrace);}   // never more than due + slotGrace: no farming "now" invites past the deadline
 if(here)d.expires=Math.max(d.expires,now+BD.slotGrace);
 bSave(d);batonChanged(d);notify(d.bearer,{title:"PolitiGo",body:`⚔️ ${why} Choisis un autre créneau ou joue contre son fantôme.`,tag:"baton",url:"/"});
}
// The bearer did not answer in time (or missed her slot): the duel lapses, she loses a quarter of her Flamme (at least 50).
// Under keepFlame the staff goes to the best eligible player seen lately, else the urn; batonBusy keeps batonCheck from
// sending it to the urn before we have looked for a successor.
function batonLapse(d,now){
 d.status="lapsed";d.winner=null;d.resolved=now;d.expires=null;bSave(d);
 const b=players.get(d.bearer),bn=nameOf(d.bearer),cn=nameOf(d.challenger);let lost=0,left=Infinity;
 if(b&&q.mythicOf.get(MYTHIC)?.player_id===b.id){
  const keep=b.state;batonBusy=true;
  try{update(b,S=>{const was=S.flame?.pts??0;if(!S.flame)return false;S.flame.pts=D.lapseFlame(was);lost=Math.round(was-S.flame.pts);left=S.flame.pts;});}
  catch(e){b.state=keep;console.error(`baton duel ${d.id}: the penalty failed`,e);}
  finally{batonBusy=false;}
 }
 if(lost)notify(d.bearer,{title:"PolitiGo",body:`⏳ Duel caduc : −${lost} de Flamme.`,tag:"baton",url:"/"});
 notify(d.challenger,{title:"PolitiGo",body:`⏳ ${bn} n'a pas répondu : le duel est caduc, tu peux relancer un défi.`,tag:"baton",url:"/"});
 feedLine(cn,"baton",`⏳ ${bn} n'a pas répondu au défi de ${cn} : duel caduc, le Bâton de feu reste en place.`);
 if(left<BD.keepFlame){
  const cands=[...players.values()].filter(o=>o.id!==d.bearer&&!o.suspended&&now-(o.lastSeen??0)<=BD.successorSeen&&!canChallenge(o,now)).map(o=>({id:o.id,score:R.score(o.state),created:o.created}));
  let moved=false;
  for(const id of D.successorsOf(cands)){
   if(!mythicClean(players.get(id),now))continue;
   try{transferBaton(d.bearer,id,now,"successor");moved=true;}catch(e){console.error(`baton duel ${d.id}: no successor`,e);}
   break;
  }
  if(!moved)releaseBaton(d.bearer,"flame");
 }
 batonChanged(d);batonPromote(now);
}
function lobbyOpen(d,lobby,at){d.status="live";d.data.lobby=lobby;d.data.ready={c:false,b:false};d.expires=at+BD.slotWait;bSave(d);batonChanged(d);}
// Both are in the room: a fresh seed (the challenger's solo is not replayed) and the live duel proper.
function lobbyStart(d){
 d.seed=crypto.randomInt(0,2**32);d.data.rounds=Array.from({length:BD.rounds},newRound);d.data.n=0;d.mode="live";delete d.data.lobby;d.fl=[];   // the solo's flags were not the live duel's
 for(const m of [bSeen,bCursor])for(const k of [...m.keys()])if(k.startsWith(d.id+":"))m.delete(k);
}
function batonReady(p,d,now){
 const side=p.id===d.challenger?"c":"b",data=d.data;
 // The bearer's first ready opens her part: the challenger's rounds stay, hers start afresh, 20 minutes for all.
 if((d.status==="b_wait"||d.status==="booked")&&side==="b"){
  if(d.status==="booked")notify(d.challenger,{title:"PolitiGo",body:`⚔️ ${p.name} joue finalement contre ton fantôme.`,tag:"baton",url:"/"});
  delete data.slot;delete data.lobby;
  d.status="b_play";d.expires=now+BD.playMs;data.n=0;data.ready={c:false,b:false};
  for(const r of data.rounds){r.start=null;r.over=null;r.k=0;r.b=[];r.bUp=0;r.cUp=BD.round;}
  bSave(d);batonChanged(d);
 }
 if(!(d.status==="live"||(d.status==="c_play"&&side==="c")||(d.status==="b_play"&&side==="b")))
  throw new HttpError(422,d.status==="invited"?"Le direct n'a pas encore été accepté.":BATON_OPEN.includes(d.status)?"Ce n'est pas ton tour de jouer.":"Ce duel est terminé.");
 const r=data.rounds[data.n];
 if(r.start==null||data.lobby){   // in the room the rounds still on the row are the solo's
  if(d.status!=="live")startRound(d,now);
  else{
   data.ready[side]=true;
   if(data.ready.c&&data.ready.b){const was=!!data.lobby;if(was)lobbyStart(d);startRound(d,now);if(was){bSave(d);batonChanged(d);}}   // the room became the live duel: tell both
   else if(!data.lobby)d.expires=Math.min(d.expires??Infinity,now+Math.round(60e3/BATON_K));
   if(data.lobby)batonChanged(d);   // the other sees you are here
  }
  bSave(d);
 }
 return {n:data.lobby?0:data.n,start:data.lobby?null:data.rounds[data.n].start,now};
}
// One batch: the sender's presses since the last one and how far into the round they have played (up).
function batonPlay(p,d,b,now,req){
 const side=p.id===d.challenger?"c":"b",other=side==="c"?"b":"c",data=d.data,n=b.n;
 if(!Number.isInteger(n)||n<0||n>=BD.rounds)throw new HttpError(400,"Manche inconnue.");
 const r=data.rounds?.[n],key=sideKey(d,n,side);
 // A deferred duel keeps each side to its own part: the challenger never hears how the bearer did before the replay.
 if(!r||d.data.lobby||(d.mode==="deferred"&&!(side==="c"?["c_play","queued","b_wait"]:["b_play","done","held","forfeit"]).includes(d.status)))throw new HttpError(422,"Cette manche n'est pas en jeu.");
 const playing=d.status==="live"||(d.status==="c_play"&&side==="c")||(d.status==="b_play"&&side==="b");
 if(!r.over){
  if(!playing||n!==data.n)throw new HttpError(422,"Cette manche n'est pas en jeu.");
  if(r.start==null)throw new HttpError(422,"La manche n'a pas commencé.");
  const rt=rtOf(r,now),up=b.up,list=D.cleanPresses(b.presses);
  if(!Number.isFinite(up)||up<0||up>BD.round+5000||!list)throw new HttpError(400,"Touches illisibles.");
  const prev=r[side+"Up"]??0;
  // No future (ahead of the server's clock): flagged. Going back on what was declared played is refused, and presses
  // older than that are dropped without a flag: the page resends a batch whose reply it never got (a flaky network).
  if(up>Math.max(0,rt)+400||list.some(([t])=>t>up)){batonFlag(d,side,n,["horloge"]);bSave(d);throw new HttpError(422,"Rythme incohérent.");}
  if(up<prev)throw new HttpError(422,"Rythme incohérent.");
  if(r[side].length+list.length>BD.maxPresses)throw new HttpError(422,"Trop de touches.");
  if(b.from===0||!bCursor.has(key)){if(!bCursor.has(key))logActivity(p,req,"baton:play");bCursor.set(key,{notes:0,opp:0});}   // one line per round, not per batch
  for(const x of list)if(x[0]>r.k&&x[0]>=prev-50)r[side].push(x);
  r[side+"Up"]=Math.round(up);bSeen.set(key,now);
  if(!batonReferee(d,now))bSave(d);
 }else if(b.from===0||!bCursor.has(key))bCursor.set(key,{notes:0,opp:0});
 const cur=bCursor.get(key),rt=r.start==null?0:Math.round(rtOf(r,now)),notes=notesOf(d,n),out=[],opp=[];
 while(cur.notes<notes.length&&notes[cur.notes][0]<=rt+BD.lookahead)out.push(notes[cur.notes++]);
 if(d.mode==="live"){const l=r[other];while(cur.opp<l.length)opp.push(l[cur.opp++]);}
 else if(side==="b"){const l=r.c;while(cur.opp<l.length&&l[cur.opp][0]<=rt+300)opp.push(l[cur.opp++]);}   // the ghost, played at its time
 let over=null;
 if(r.over){
  const solo=r.over.w==null,next=PLAYING.has(d.status)&&data.n>n;
  over={...r.over,wins:solo?null:winsOf(data),next};
 }
 return {now,rt,notes:out,opp,over};
}
// The spectators' stream of a live round, BD.spectatorDelay behind (never anything the players do not have yet).
function batonSpectate(d,now){
 let m=d.data.n,r=d.data.rounds[m];
 if((r.start==null||now<r.start)&&m>0){m--;r=d.data.rounds[m];}
 if(!r||r.start==null||now<r.start)return;
 if(bLive.id!==d.id||bLive.n!==m)Object.assign(bLive,{id:d.id,n:m,notes:-Infinity,up:-1});
 const up=Math.min(r.over?r.over.t:BD.round,Math.floor(rtOf(r,now)-BD.spectatorDelay));
 if(up<0||up<=bLive.up)return;
 const notes=notesOf(d,m).filter(([t])=>t>bLive.notes&&t<=up+BD.lookahead),pick=l=>l.filter(([t])=>t>bLive.up&&t<=up);
 broadcast("batonLive",{id:d.id,n:m,start:r.start,up,notes,c:pick(r.c),b:pick(r.b)});
 bLive.notes=up+BD.lookahead;bLive.up=up;
}
// GET /api/baton/watch: with an id, the replay of a duel resolved within BD.replaysDays; without, the live round so far (delayed). Never a seed before the end.
function batonWatch(now,id){
 if(id!=null){
  const r=bq.get.get(id),d=r&&bLoad(r);
  if(!d||!(["done","held"].includes(d.status))||!(d.resolved>now-BD.replaysDays*864e5))return null;
  return {kind:"replay",id:d.id,c:nameOf(d.challenger),b:nameOf(d.bearer),status:d.status,seed:d.seed,rounds:roundsOf(d.data),live:d.mode==="live"};
 }
 const d=bLoad(duelFor(null,now));if(!d||d.data.lobby)return null;   // the room still holds the solo: nothing to watch yet
 const who={id:d.id,c:nameOf(d.challenger),b:nameOf(d.bearer)};
 if(d.status==="live"){
  // The round the stream is on: the one just over keeps going, BD.spectatorDelay late, until the next one starts.
  let n=d.data.n,r=d.data.rounds[n];if((r.start==null||now<r.start)&&n>0){n--;r=d.data.rounds[n];}
  const on=r.start!=null&&now>=r.start,up=on?Math.min(r.over?r.over.t:BD.round,Math.floor(rtOf(r,now)-BD.spectatorDelay)):-1;
  return {kind:"live",...who,n,start:r.start,now,wins:winsOf(d.data),delay:BD.spectatorDelay,up,
   notes:on?notesOf(d,n).filter(([t])=>t<=up+BD.lookahead):[],presses:{c:byT(r.c).filter(([t])=>t<=up),b:byT(r.b).filter(([t])=>t<=up)}};
 }
 return null;
}
// The clock of the open duel: expiries, the rounds nobody is sending to any more, the spectators.
function batonStep(d,now){
 const data=d.data,r=data.rounds?.[data.n];
 if(d.status==="invited"&&data.lobby)return now>=d.expires?backToWait(d,now,`${nameOf(d.challenger)} n'a pas répondu au direct.`):undefined;
 if(d.status==="booked"){
  const t=data.slot;
  if(now>=t)return lobbyOpen(d,"slot",t);
  if(now>=t-BD.slotRemind&&!data.reminded){data.reminded=true;bSave(d);for(const id of [d.challenger,d.bearer])notify(id,{title:"PolitiGo",body:"⚔️ Ton duel pour le Bâton de feu commence dans 10 minutes : entre dans la salle d'attente.",tag:"baton",url:"/"});}
  return;
 }
 if(d.status==="live"&&data.lobby){
  if(now<d.expires)return;
  if(data.lobby==="slot"&&data.ready.c&&!data.ready.b)return batonLapse(d,now);
  return backToWait(d,now,data.lobby==="slot"&&data.ready.b?`${nameOf(d.challenger)} n'est pas venu au créneau.`:"Le direct n'a pas eu lieu.");
 }
 // An invitation without the room is the old model's: his solo played, it waits for the bearer; else he plays it first.
 if(d.status==="invited"){
  if(data.rounds?.length&&data.rounds.every(x=>x.over)){d.status="b_wait";data.headAt=now;data.due=d.expires=now+BD.answerMs;}
  else{d.status="c_play";d.mode="deferred";d.expires=now+BD.soloMs;}
  bSave(d);return batonChanged(d);
 }
 if(d.status==="c_play"&&now>=d.expires)return voidBaton(d,now,`${nameOf(d.challenger)} a abandonné son défi.`);
 if(d.status==="b_wait"&&now>=d.expires)return batonLapse(d,now);
 if(d.status==="b_play"&&now>=d.expires)return batonResolve(d,now);   // what she did not play counts as nothing
 if(d.status==="scheduled")return batonResolve(d,now);   // the old model's replay still to come
 if(d.status==="live"&&r&&r.start==null&&d.expires!=null&&now>=d.expires){startRound(d,now);bSave(d);return;}
 if(PLAYING.has(d.status)){batonReferee(d,now);if(d.status==="live")batonSpectate(d,now);return;}
}
function batonTick(now){
 // Steps first: an old "scheduled" row is resolved before the queue is promoted.
 for(const {id} of bq.open.all()){const row=bq.get.get(id);if(!BATON_OPEN.includes(row.status))continue;try{batonStep(bLoad(row),now);}catch(e){console.error(`baton duel ${row.id}:`,e);}}
 batonPromote(now);
 // Cursors of duels no longer open are dropped.
 if(bCursor.size>64){const open=new Set(bq.open.all().map(r=>r.id));for(const m of [bCursor,bSeen])for(const k of m.keys())if(!open.has(Number(k.split(":")[0])))m.delete(k);}
}
setInterval(()=>{try{batonTick(Date.now());}catch(e){console.error("baton tick:",e);}},BATON_TICK).unref();
// Cheers are counted and sent once a second, one event per kind and side: the fan-out does not grow with the accounts.
const cheerNow=new Map();let cheerTimer=null;
function cheerAdd(e,side){
 const k=`${e}|${side}`;cheerNow.set(k,(cheerNow.get(k)||0)+1);
 cheerTimer??=setTimeout(()=>{cheerTimer=null;for(const [k,n] of cheerNow){const [e,side]=k.split("|");broadcast("batonCheer",{e,side:Number(side),n});}cheerNow.clear();},1000).unref();
}
// POST /api/baton {op,...}: challenge, answer, ready, play, cheer. Every reply carries the player's view.
async function batonRoute(req,res){
 const p=auth(req);
 if(!batonWon)throw new HttpError(400,"Opération inconnue.");   // no spoiler, even through the API
 if(limited("batonall:"+p.id,20,1000))throw new HttpError(429,"Doucement : trop de requêtes.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 const op=typeof b.op==="string"?b.op:"?",now=Date.now(),refuse=m=>new HttpError(422,m.endsWith(".")?m:m+".");
 if(op==="play"?limited("batonplay:"+p.id,12,1000):op==="cheer"?limited("batoncheer:"+p.id,3,1000):limited("baton:"+p.id,30,60e3))
  throw new HttpError(429,op==="cheer"?"Doucement : trois encouragements par seconde.":"Doucement : réessaie dans un instant.");
 // A batch every 250 ms would drown the activity log (and look like a bot): play is logged once per round, cheers once per 10 s.
 if(op!=="play"&&(op!=="cheer"||!limited("batoncheerlog:"+p.id,1,10e3)))logActivity(p,req,"baton:"+op);
 const done=extra=>send(res,200,{ok:true,...extra,baton:batonView(p,Date.now())});
 if(op==="challenge"){
  const slots=D.slotsOf(b.slots,now);if(slots===null)throw refuse("Créneaux invalides.");
  update(p,S=>R.advance(S,now,SPEED,rand,fxOf(p)));
  const why=batonWhy(p,now);if(why)throw refuse(why);
  const h=players.get(q.mythicOf.get(MYTHIC).player_id);
  const data={rounds:Array.from({length:BD.rounds},newRound),n:0,ready:{c:false,b:false},...(slots?.length?{slots}:{})};
  const {lastInsertRowid}=bq.insert.run(p.id,h.id,crypto.randomInt(0,2**32),"deferred","c_play",now,now+BD.soloMs,JSON.stringify(data));
  const d=bLoad(bq.get.get(Number(lastInsertRowid)));
  feedLine(p.name,"baton",`⚔️ ${p.name} défie ${h.name} pour le Bâton de feu.`);
  batonChanged(d);
  return done({duel:{id:d.id}});
 }
 if(op==="cheer"){
  if(!BD.cheers.includes(b.e)||(b.side!==0&&b.side!==1))throw new HttpError(400,"Encouragement inconnu.");
  // the live duel, whatever the caller's own one (duelFor would prefer hers)
  const on=!!liveDuel();
  if(!on)throw refuse("Aucun duel à encourager pour l'instant.");
  cheerAdd(b.e,b.side);
  return done({});
 }
 if(!["pick","answer","ready","play"].includes(op))throw new HttpError(400,"Opération inconnue.");
 const d=Number.isSafeInteger(b.id)&&bLoad(bq.get.get(b.id));
 if(!d||(d.challenger!==p.id&&d.bearer!==p.id))throw refuse("Duel introuvable.");
 if(op==="answer"){
  if(typeof b.live!=="boolean")throw new HttpError(400,"live : true ou false.");
  if(d.challenger!==p.id||d.status!=="invited")throw refuse("Ce défi n'attend pas ta réponse.");
  if(b.live){lobbyOpen(d,"now",now);notify(d.bearer,{title:"PolitiGo",body:`⚡ ${p.name} a accepté le direct : rejoins l'arène, tu as 10 min.`,tag:"baton",url:"/"});}else backToWait(d,now,`${p.name} préfère le fantôme.`);
  return done({});
 }
 if(op==="pick"){
  if(d.bearer!==p.id||d.status!=="b_wait")throw refuse("Ce défi n'attend pas ton choix.");
  d.data.due??=d.expires;   // a duel from before 1.13 has no due: its deadline is the cap backToWait keeps
  if(b.now===true){
   if(!onlineIds().has(d.challenger))throw refuse("Ton adversaire n'est pas en ligne.");
   d.status="invited";d.data.lobby="now";d.expires=now+BD.inviteMs;bSave(d);batonChanged(d);
   batonTo([d.challenger],{kind:"invite",id:d.id,b:p.name});
   notify(d.challenger,{title:"PolitiGo",body:`⚔️ ${p.name} propose le duel pour le Bâton de feu en direct, maintenant.`,tag:"baton",url:"/"});
  }else{
   const t=b.slot;
   if(!d.data.slots?.includes(t)||t<now+BD.slotPickLead)throw refuse("Ce créneau n'est plus possible.");
   d.status="booked";d.data.slot=t;d.expires=t;bSave(d);batonChanged(d);
   notify(d.challenger,{title:"PolitiGo",body:`⚔️ ${p.name} a choisi un créneau pour le duel du Bâton de feu : ${new Date(t).toLocaleString("fr-FR",{timeZone:R.timeZone(),weekday:"long",hour:"2-digit",minute:"2-digit"})}.`,tag:"baton",url:"/"});
  }
  return done({});
 }
 if(op==="ready")return done({round:batonReady(p,d,now)});
 return done(batonPlay(p,d,b,now,req));
}

// ===================================================================== CHAT (server/chat.mjs)
const chat=createChat({db,dataDir:dirname(DB_PATH),players,clients,sse,auth,limited,HttpError,send,readJson,checkOrigin,clientIp,rooms:chatRooms});

// ===================================================================== LA BROCANTE (market.mjs: the rules, marketstore.mjs: the rows)
// The items stay in each wardrobe (the truth); listings and offers only describe them. A trade is checked in full, then
// written in one transaction: both games, the listing traded, the offers closed, the day's counts, the history. Nothing
// awaits between the checks and the COMMIT: of two requests for one listing, the second finds it gone.
const M=createMarket(db);
const MK_GONE="Cette annonce n'est plus disponible.",MK_GONE_O="Cette offre n'est plus disponible.",MK_OFFERS_SHOWN=20,MK_OFFERS_DAY=10,MK_LISTINGS_DAY=10;
// A visit of the Brocante is written at most every 30 s; /api/me's count is kept 10 s; the board's live refresh is
// one trailing event per 3 s whatever the number of changes.
const MK_SEEN_WRITE=30e3,MK_NEW_MS=10e3,MK_BOARD_MS=3e3;
// "" when this player may trade now. tradeBlock weighs the age against the rules' 3 days: a lowered knob shifts it.
function marketBlock(p,now){
 return MK.tradeBlock(p.state,{minLevel:DUEL_MIN_LEVEL,ageMs:now-p.created+MK.MARKET.minAgeMs-MARKET_MIN_AGE,today:M.today(p.id,dayNow(now))});
}
// An author whose listings are off the board: gone, suspended, away 14 days, or unable to trade now (level, age, the
// day's limit). Hidden, never closed: they come back with the author. To a taker, the same answer as a gone listing.
function authorHidden(o,now){return !o||o.suspended||(o.lastSeen??0)<now-MK.MARKET.awayMs||!!marketBlock(o,now);}
const mkWho=id=>{const o=players.get(id);return {name:o?.name??GONE,camp:o?.state.camp??null};};
const itemName=id=>W.ITEMS[id]?.name??id,itemNames=ids=>ids.map(itemName).join(", ");
// "Chasuble syndicale, Mégaphone et 4 bulletins".
function giveText(g){
 const parts=g.items.map(itemName);if(g.bulletins)parts.push(`${g.bulletins} bulletin${g.bulletins>1?"s":""}`);
 return parts.length>1?`${parts.slice(0,-1).join(", ")} et ${parts.at(-1)}`:parts[0]??"rien";
}
const deName=n=>/^[aeiouyhàâäéèêëîïôöûüœ]/i.test(n)?`d'${n}`:`de ${n}`;
// What a player gives (a listing, an offer, a take), with the reason a malformed one is refused. Never names what is excluded.
function readGive(x,needItem){
 const bad="Choisis ce que tu donnes.";
 if(!x||typeof x!=="object"||Array.isArray(x)||(x.items!==undefined&&!Array.isArray(x.items)))throw new HttpError(422,bad);
 const items=[...new Set(x.items??[])],b=x.bulletins??0,max=MK.MARKET.maxItems;
 if(items.length>max||(needItem&&!items.length))throw new HttpError(422,`Choisis de 1 à ${max} objets.`);
 if(items.some(i=>typeof i!=="string"||!Object.hasOwn(W.ITEMS,i)))throw new HttpError(422,"Objet inconnu.");
 if(!items.every(MK.tradable))throw new HttpError(422,"Certains objets très rares ne s'échangent pas.");
 if(!Number.isInteger(b)||b<0||b>MK.MARKET.maxBulletins)throw new HttpError(422,`Bulletins : de 0 à ${MK.MARKET.maxBulletins} par côté.`);
 const g=MK.cleanGive({items,bulletins:b},{needItem});if(!g)throw new HttpError(422,bad);
 return g;
}
// A listing that offers an item no longer tradable (the catalogue changed), or that cannot be read: gone for good.
const mkDead=l=>!Array.isArray(l?.give?.items)||!l.give.items.every(MK.tradable);
// Closed, its author and offerers told; never throws (it runs while a board is read).
function mkCloseDead(l){
 try{const who=M.closeListing(l.id);if(who){marketCast([l.player_id,...who],"mine");marketBoardChanged();}}
 catch(e){console.error(`market: listing ${l.id} not closed`,e);}
}
// A listing is on the board when its author is, still holds what it offers (else refused at the take) and does not ask
// by name for something already his (a draw, a gift: it could never be taken). Hidden, not closed; a dead one is closed.
function listingShown(l,ok,now){
 if(mkDead(l)){mkCloseDead(l);return false;}
 if(!ok.has(l.player_id))ok.set(l.player_id,!authorHidden(players.get(l.player_id),now));
 if(!ok.get(l.player_id))return false;
 const S=players.get(l.player_id).state,w=l.want;
 return !MK.missing(S,l.give)&&!(w?.kind==="items"&&Array.isArray(w.items)&&MK.dupes(S,w.items).length);
}
const listingOut=(l,mine)=>({id:l.id,author:mkWho(l.player_id),give:l.give,want:l.want,created:l.created,mine});
// The board (others' visible listings), mine with their pending offers, my offers (pending, and the latest decided).
function marketView(p,now){
 const seen=Number(p.state.marketSeen)||0,open=M.openListings(),ok=new Map();
 const live=id=>{const o=players.get(id);return !!o&&!o.suspended;};
 const board=open.filter(l=>l.player_id!==p.id&&listingShown(l,ok,now)).map(l=>listingOut(l,false));
 const mine=open.filter(l=>l.player_id===p.id).map(l=>({...listingOut(l,true),
  offers:M.pendingOffersOn(l.id).filter(o=>live(o.player_id)).map(o=>({id:o.id,from:mkWho(o.player_id),give:o.give,created:o.created}))}));
 const offers=M.offersBy(p.id,MK_OFFERS_SHOWN).map(o=>{const l=M.listing(o.listing_id);
  return {id:o.id,listingId:o.listing_id,give:o.give,status:o.status,created:o.created,listing:l?{author:mkWho(l.player_id),give:l.give,want:l.want}:null};});
 return {board,mine,offers,block:marketBlock(p,now),today:M.today(p.id,dayNow(now)),newCount:board.filter(l=>l.created>seen).length};
}
// For /api/me: the visible listings by others since the last visit of the Brocante (0 rather than a broken payload).
// Kept MK_NEW_MS per player; forgotten at the player's visit and at every change of the board.
const mkNew=new Map();   // playerId -> {t,n}
function marketNewOf(p,now){
 const c=mkNew.get(p.id);if(c&&now>=c.t&&now-c.t<MK_NEW_MS)return c.n;
 try{
  const seen=Number(p.state.marketSeen)||0,ok=new Map();
  const n=M.openListings().filter(l=>l.player_id!==p.id&&l.created>seen&&listingShown(l,ok,now)).length;
  mkNew.set(p.id,{t:now,n});return n;
 }catch{return 0;}
}
// For /api/me: my items in my open listings (the Garde-robe's « En vitrine »); [] rather than a broken payload.
function marketListedOf(p){try{return [...new Set(M.openOf(p.id).flatMap(l=>l.give?.items??[]))];}catch{return [];}}
// Live: "kind" to the players concerned, at once.
function marketCast(ids,kind){const to=new Set(ids);for(const c of clients)if(to.has(c.playerId))sse(c.res,"market",{kind});}
// The board changed: every screen hears it once, MK_BOARD_MS after the first change (the ones in between ride along).
let mkBoardTimer=null;
function marketBoardChanged(){
 mkNew.clear();
 if(mkBoardTimer)return;
 mkBoardTimer=setTimeout(()=>{mkBoardTimer=null;try{broadcast("market",{kind:"board"});}catch(e){console.error("market board:",e);}},MK_BOARD_MS);mkBoardTimer.unref?.();
}
const marketPush=(id,text)=>notify(id,{title:"PolitiGo",body:`🧺 Brocante : ${text}`,tag:"market",url:"/"});
// The trade itself: the author gives the listing, the taker (or the offerer) gives tGives. Every condition is checked
// again here, then both games and the rows move in one transaction; on any error nothing moved (both states restored).
function doTrade(l,o,taker,tGives,now){
 const author=players.get(l.player_id),cur=M.listing(l.id);
 if(!author||author.suspended||!players.has(taker.id)||taker.suspended||cur?.status!=="open")throw new HttpError(409,MK_GONE);
 if(author.id===taker.id)throw new HttpError(422,"C'est ta propre annonce.");
 if(o&&(M.offerOf(o.id)?.status!=="pending"||o.listing_id!==l.id))throw new HttpError(409,MK_GONE_O);
 if(mkDead(cur)){mkCloseDead(cur);throw new HttpError(409,MK_GONE);}   // closed before any write, never written then rolled back
 if(marketBlock(author,now)||marketBlock(taker,now))throw new HttpError(422,"Échange impossible pour l'instant.");
 const aGives=cur.give;
 // The author no longer holds it (never through the game: a state reset on load): closed when an item is gone.
 if(MK.missing(author.state,aGives)){
  const lost=aGives.items.filter(i=>!author.state.wardrobe.own.includes(i));
  if(lost.length){try{const c=M.closeUsing(author.id,lost);marketCast([author.id,...c.told],"mine");marketBoardChanged();}catch(e){console.error(`market: listing ${l.id} not closed`,e);}}
  throw new HttpError(409,MK_GONE);
 }
 const miss=MK.missing(taker.state,tGives);if(miss)throw new HttpError(409,miss+".");
 if(MK.dupes(taker.state,aGives.items).length||MK.dupes(author.state,tGives.items).length)throw new HttpError(409,"Échange impossible : objet déjà possédé.");
 const keep=[author.state,taker.state],same=sameNet(author.netFp,taker.netFp),aT=giveText(aGives),bT=giveText(tGives);
 const closedLine=(S,n)=>{if(n)R.logEntry(S,"market",`Brocante : ${n>1?`${n} de tes annonces sont fermées`:"une de tes annonces est fermée"}, l'objet a changé de mains.`);};
 // The staff's own checks wait for the COMMIT (as in transferBaton), then run for both.
 batonBusy=true;let told=[];
 try{
 db.exec("BEGIN");
 try{
  try{M.trade({listingId:l.id,offerId:o?.id??null,aId:author.id,bId:taker.id,aGave:aGives,bGave:tGives,sameNet:same,now});}
  catch(e){const m=e?.message;throw m==="Offre indisponible."?new HttpError(409,MK_GONE_O):m==="Annonce indisponible."?new HttpError(409,MK_GONE):e;}   // a failed write stays a 500
  // Closed with the trade: what a side no longer holds at all (its last copy went), and its listings asking by name for
  // a piece it now holds twice (a first copy can still be asked a second time).
  const once=(S,ids)=>ids.filter(i=>W.copies(S,i)===1);   // one copy now: the trade takes it away, or makes it two
  const ca=M.closeUsing(author.id,once(author.state,aGives.items)),cb=M.closeUsing(taker.id,once(taker.state,tGives.items)),wa=M.closeWanting(author.id,once(author.state,tGives.items)),wb=M.closeWanting(taker.id,once(taker.state,aGives.items));
  told=[ca,cb,wa,wb].flatMap(c=>c.told).filter(id=>id!==author.id&&id!==taker.id);
  update(author,SA=>{
   update(taker,SB=>{
    try{MK.applyTrade(SA,aGives,SB,tGives);}catch(e){throw new HttpError(409,/\.$/.test(e.message)?e.message:e.message+".");}
    closedLine(SB,cb.listings.length+wb.listings.length);R.logEntry(SB,"market",`Brocante : ${bT} contre ${aT} ${deName(author.name)}.`,{listing:l.id});
   });
   closedLine(SA,ca.listings.length+wa.listings.length);R.logEntry(SA,"market",`Brocante : ${aT} contre ${bT} ${deName(taker.name)}.`,{listing:l.id});
  });
  db.exec("COMMIT");
 }catch(e){
  try{db.exec("ROLLBACK");}catch{}author.state=keep[0];taker.state=keep[1];
  try{pushMe(author);pushMe(taker);}catch{}   // an inner update may already have shown its side
  throw e;
 }
 }finally{batonBusy=false;}
 for(const pl of [author,taker]){try{batonCheck(pl,now);}catch(e){console.error(`player ${pl.id}: Bâton check failed`,e);}}
 marketCast([author.id,taker.id],"trade");if(told.length)marketCast(told,"offer");marketBoardChanged();
 if(o)marketPush(taker.id,`${author.name} a accepté ton offre : ${bT} contre ${aT}.`);
 else marketPush(author.id,`ton annonce a trouvé preneur, ${aT} contre ${bT} ${deName(taker.name)}.`);
 if(author.state.camp!==taker.state.camp)feedLine(author.name,"market",`🔄 ${author.name} a troqué ${aT} contre ${bT} ${deName(taker.name)}`);
 audit("server","market-trade",author.name,`${aT} contre ${bT} ${deName(taker.name)} · même réseau : ${same?"oui":"non"}`);
}
// POST /api/market {op, …}: list {give, want}, withdraw {id}, take {id, give}, offer {id, give}, unoffer {id},
// accept {id} and refuse {id} (an offer's id). Anyone signed in may look (GET); trading needs marketBlock to be "".
async function marketRoute(req,res){
 const p=auth(req);
 if(limited("market:"+p.id,10,60e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 if(p.suspended)throw new HttpError(403,SUSPENDED);   // suspended while it was arriving
 const now=Date.now(),op=typeof b.op==="string"?b.op:"?";
 const idOf=v=>{if(!Number.isSafeInteger(v)||v<1)throw new HttpError(400,"Identifiant inconnu.");return v;};
 const gate=()=>{const why=marketBlock(p,now);if(why)throw new HttpError(403,why);};
 const openListing=id=>{const l=M.listing(id);if(!l||l.status!=="open")throw new HttpError(409,MK_GONE);return l;};
 // Someone else's listing, on the board: a hidden one answers as a gone one (never why: no window on the author).
 const others=l=>{
  if(l.player_id===p.id)throw new HttpError(422,"C'est ta propre annonce.");
  if(!listingShown(l,new Map(),now))throw new HttpError(409,MK_GONE);return players.get(l.player_id);
 };
 // What p would receive and what the other would receive: never something already owned (the other's, unnamed).
 const noDupes=(o,give,l)=>{
  const d=MK.dupes(p.state,l.give.items);if(d.length)throw new HttpError(422,`Tu l'as déjà au complet : ${itemNames(d)}.`);
  if(MK.dupes(o.state,give.items).length)throw new HttpError(422,"Échange impossible : objet déjà possédé.");
 };
 const holds=give=>{const m=MK.missing(p.state,give);if(m)throw new HttpError(422,m+".");};
 if(op==="list"){
  gate();
  const give=readGive(b.give,true),want=MK.cleanWant(b.want);
  if(!want)throw new HttpError(422,`Dis ce que tu cherches : des objets, une rareté, des bulletins (1 à ${MK.MARKET.maxBulletins}) ou une offre.`);
  holds(give);
  if(want.kind==="items"){const d=MK.dupes(p.state,want.items);if(d.length)throw new HttpError(422,`Tu l'as déjà au complet : ${itemNames(d)}.`);}
  const listed=new Set(M.openOf(p.id).flatMap(l=>l.give?.items??[])),twice=give.items.filter(i=>listed.has(i));
  if(twice.length)throw new HttpError(422,`Déjà en vitrine dans une autre annonce : ${itemNames(twice)}.`);
  // Deposit, withdraw, deposit again: 10 listings a server day, whatever became of them.
  const day=dayNow(now);
  if(M.listedSince(p.id,now-26*R.H).filter(t=>dayNow(t)===day).length>=MK_LISTINGS_DAY)throw new HttpError(422,`${MK_LISTINGS_DAY} annonces par jour : reviens demain.`);
  if(M.openCount(p.id)>=MK.MARKET.maxListings)throw new HttpError(422,`${MK.MARKET.maxListings} annonces ouvertes au plus : retires-en une d'abord.`);
  const id=M.list(p.id,give,want,now);
  marketCast([p.id],"mine");marketBoardChanged();
  return send(res,200,{ok:true,id});
 }
 if(op==="withdraw"){
  const l=M.listing(idOf(b.id));if(!l||l.player_id!==p.id)throw new HttpError(409,MK_GONE);   // someone else's: as a missing one
  const offerers=M.pendingOffersOn(l.id).map(o=>o.player_id);
  if(!M.withdraw(l.id,p.id))throw new HttpError(409,MK_GONE);
  marketCast([p.id,...offerers],"mine");marketBoardChanged();
  return send(res,200,{ok:true});
 }
 if(op==="take"){
  gate();
  const l=openListing(idOf(b.id)),o=others(l);
  if(l.want?.kind==="offer"||l.want?.check===true)throw new HttpError(422,"Cette annonce attend des offres : fais une offre.");
  const give=readGive(b.give,false);
  if(!MK.satisfies(l.want,give))throw new HttpError(422,"Ce n'est pas ce que demande l'annonce.");
  holds(give);noDupes(o,give,l);
  doTrade(l,null,p,give,now);
  return send(res,200,{ok:true});
 }
 if(op==="offer"){
  gate();
  const l=openListing(idOf(b.id)),o=others(l),give=readGive(b.give,true);
  holds(give);noDupes(o,give,l);
  if(M.pendingOn(l.id,p.id))throw new HttpError(409,"Tu as déjà une offre en attente sur cette annonce.");
  // No harassment by offer, withdraw, offer again: a refusal is final for that listing, 10 offers a server day, and
  // the author is pushed once a day per offerer and listing.
  if(M.refusedOn(l.id,p.id))throw new HttpError(422,"Ton offre sur cette annonce a déjà été refusée.");
  const day=dayNow(now);
  if(M.createdSince(p.id,now-26*R.H).filter(t=>dayNow(t)===day).length>=MK_OFFERS_DAY)throw new HttpError(422,`${MK_OFFERS_DAY} offres par jour au plus : reviens demain.`);
  if(M.pendingCount(p.id)>=MK.MARKET.maxOffers)throw new HttpError(422,`${MK.MARKET.maxOffers} offres en attente au plus.`);
  const first=!M.offersOf(l.id,p.id).some(x=>dayNow(x.created)===day);
  const id=M.offer(l.id,p.id,give,now);
  if(first)marketPush(o.id,`${p.name} te propose ${giveText(give)} pour ton annonce (${giveText(l.give)}).`);
  marketCast([o.id,p.id],"offer");
  return send(res,200,{ok:true,id});
 }
 if(op==="unoffer"){
  const o=M.offerOf(idOf(b.id));if(!o||o.player_id!==p.id)throw new HttpError(409,MK_GONE_O);   // someone else's: as a missing one
  if(!M.setOffer(o.id,"withdrawn"))throw new HttpError(409,MK_GONE_O);
  const l=M.listing(o.listing_id);marketCast([p.id,...(l?[l.player_id]:[])],"offer");
  return send(res,200,{ok:true});
 }
 if(op==="accept"||op==="refuse"){
  const o=M.offerOf(idOf(b.id)),l=o&&M.listing(o.listing_id);
  if(!l||l.player_id!==p.id)throw new HttpError(409,MK_GONE_O);   // not on my listing: as a missing one
  if(l.status!=="open")throw new HttpError(409,MK_GONE);
  if(o.status!=="pending")throw new HttpError(409,MK_GONE_O);
  const from=players.get(o.player_id);
  if(op==="refuse"){
   if(!M.setOffer(o.id,"refused"))throw new HttpError(409,MK_GONE_O);
   if(from){marketPush(from.id,`${p.name} a refusé ton offre (${giveText(o.give)}).`);marketCast([from.id,p.id],"offer");}
   return send(res,200,{ok:true});
  }
  gate();
  if(!from)throw new HttpError(409,MK_GONE_O);   // a deleted offerer's offers are closed with the account
  // An offerer who cannot trade right now: refused, the offer stays pending.
  if(from.suspended||marketBlock(from,now))throw new HttpError(422,`${from.name} ne peut pas échanger pour l'instant : son offre reste en attente.`);
  // An offer that can never go through any more is closed.
  const close=why=>{M.setOffer(o.id,"closed");marketCast([from.id,p.id],"offer");return new HttpError(409,`L'offre ne tient plus : ${why}.`);};
  if(mkDead(o))throw close("un des objets proposés ne s'échange plus");
  if(MK.missing(from.state,o.give))throw close(`${from.name} n'a plus ce qu'il proposait`);
  let d=MK.dupes(from.state,l.give.items);if(d.length)throw close(`${from.name} a déjà ${itemNames(d)}`);
  d=MK.dupes(p.state,o.give.items);if(d.length)throw close(`tu as déjà ${itemNames(d)}`);
  doTrade(l,o,from,o.give,now);
  return send(res,200,{ok:true});
 }
 throw new HttpError(400,"Opération inconnue.");
}

// ===================================================================== LA NUIT DU COLLAGE (wall.mjs: the rules, wallstore.mjs: the rows)
// One brush stroke per poster: "start" opens an attempt (in memory, one per player, its seed never re-drawn), "stop"
// pastes it on the live cell in one transaction (cells, the day's row, the XP and the journal). The quality is the
// server's: a time longer than what really elapsed (+1 s), too quick or nonsense is « bâclé ». An attempt not stopped
// within WALL_ATTEMPT_MS pastes nothing but its poster is spent (quota only, never active). Open 24/7: night and nap never block.
const WS=createWall(db);
const WALL_ATTEMPT_MS=10e3,WALL_CAST_MS=3e3,WALL_GONE="Ce coup de pinceau n'est plus valable.";
const wallAttempts=new Map();   // playerId -> {id, seed, g, t0, timer}
const wallHour=now=>R.hodOf(Math.floor(now/R.H));
const WALL_WORD={posee:"posée",rafraichie:"rafraîchie",abimee:"abîmée",prise:"prise"};
// An attempt past its time: forgotten, its poster spent (on the day it expires) without making its player active. Never throws.
function wallExpire(p,a,now){
 if(wallAttempts.get(p.id)!==a)return;
 wallAttempts.delete(p.id);clearTimeout(a.timer);
 try{if(players.has(p.id))WS.spend(dayNow(now),p.id,p.state.camp);}catch(e){console.error(`wall: expired attempt of player ${p.id} not noted`,e);}
 try{if(players.has(p.id))pushMe(p);}catch{}
}
const wallLive=(p,now)=>{const a=wallAttempts.get(p.id);if(a&&now-a.t0>WALL_ATTEMPT_MS)wallExpire(p,a,now);return wallAttempts.get(p.id)??null;};
// Posters left today: the quota, less the noted ones and the attempt in progress (0 rather than a broken payload).
function wallLeftOf(p,now){try{return Math.max(0,WL.DAILY_QUOTA-WS.used(dayNow(now),p.id)-(wallLive(p,now)?1:0));}catch{return 0;}}
const wallCounts=(cells,now)=>{const n=WL.countWall(cells,now);return {left:n.left,right:n.right};};
// The next Paris midnight, when the night is counted.
const wallClosesAt=now=>{const w=wall(now);return wallToUtc(w.year,w.month,w.day+1,0,0);};
function wallView(p,now){
 const st=WS.settle(now),cells=st.cells,day=dayNow(now),active=WS.active(day),a=wallLive(p,now),t=WS.title(now),tp=t&&players.get(t.playerId);
 if(st.changed)wallChanged();   // a poster reached its 48 h since the last tick: the other screens hear it too
 return {cells,walls:WL.wallCount(cells),now,counts:wallCounts(cells,now),active,volunteers:WL.volunteerCounts(active),left:wallLeftOf(p,now),
  attempt:a?{id:a.id,seed:a.seed,g:a.g,t0:a.t0}:null,title:tp?{name:tp.name,camp:tp.state.camp}:null,closesAt:wallClosesAt(now)};
}
// The walls changed: every screen hears it once, WALL_CAST_MS after the first change (the ones in between ride along).
let wallTimer=null;
function wallChanged(){
 if(wallTimer)return;
 wallTimer=setTimeout(()=>{wallTimer=null;try{const now=Date.now(),cells=WS.cells(now);broadcast("wall",{cells,counts:wallCounts(cells,now),walls:WL.wallCount(cells)});}catch(e){console.error("wall cast:",e);}},WALL_CAST_MS);
 wallTimer.unref?.();
}
// POST /api/wall {op:"start", g} → {id, seed, t0}; {op:"stop", id, ms} → {quality, outcome, cell, xp, left, opened?}.
async function wallRoute(req,res){
 const p=auth(req);
 if(limited("wall:"+p.id,30,60e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
 const b=await readJson(req);
 if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
 if(p.suspended)throw new HttpError(403,SUSPENDED);   // suspended while it was arriving
 const now=Date.now(),op=typeof b.op==="string"?b.op:"?";
 if(op==="start"){
  if(wallLive(p,now))throw new HttpError(409,"Un coup de pinceau est déjà en cours.");
  const why=WL.wallBlock(p.state,{minLevel:WALL_MIN_LEVEL,used:WS.used(dayNow(now),p.id)});if(why)throw new HttpError(422,why);
  const cells=WS.cells(now),g=b.g;
  if(!Number.isInteger(g)||g<0||g>=cells.length)throw new HttpError(400,"Case inconnue.");
  const a={id:crypto.randomBytes(12).toString("base64url"),seed:crypto.randomInt(0,2**32),g,t0:now,timer:null};
  a.timer=setTimeout(()=>wallExpire(p,a,Date.now()),WALL_ATTEMPT_MS+50);a.timer.unref?.();
  wallAttempts.set(p.id,a);
  try{pushMe(p);}catch{}
  return send(res,200,{ok:true,id:a.id,seed:a.seed,t0:a.t0});
 }
 if(op==="stop"){
  // Someone else's id, an unknown one, a second stop: the same answer, and nobody's attempt is touched.
  const a=wallAttempts.get(p.id);
  if(!a||typeof b.id!=="string"||b.id!==a.id)throw new HttpError(409,WALL_GONE);
  if(now-a.t0>WALL_ATTEMPT_MS){wallExpire(p,a,now);throw new HttpError(409,WALL_GONE);}
  wallAttempts.delete(p.id);clearTimeout(a.timer);
  const ms=typeof b.ms==="number"?b.ms:NaN,q=WL.brushTimeOk(ms,now-a.t0)?WL.brushQuality(a.seed,ms):"bacle";
  const camp=p.state.camp,hour=wallHour(now),xp=WL.wallXp(q,hour,fxOf(p)(now).xp.wall),day=dayNow(now);
  const keep=p.state;let r=null,opened,gone=false;
  batonBusy=true;db.exec("BEGIN");
  try{
   const cells=WS.cells(now);
   if(a.g>=cells.length)gone=true;   // its wall vanished meanwhile (emptied by wear): the poster is spent all the same
   else{
    r=WL.pasteEffect(cells[a.g],{camp,quality:q,by:p.id,name:p.name,now,motif:a.seed%1000});
    const next=cells.slice();next[a.g]=r.cell;
    const settled=WL.settleWalls(next,now).cells,n=WL.wallCount(settled);
    if(n>WL.wallCount(cells))opened=n-1;
    WS.setCells(settled,cells);
   }
   if(r)WS.noteColleur(day,p.id,camp,WL.isUseful(r.outcome),now);else WS.spend(day,p.id,camp);
   if(r)update(p,S=>{R.advance(S,now,SPEED,rand,fxOf(p));R.addXp(S,xp);
    R.logEntry(S,"wall",`${WL.isWallNight(hour)?"Nuit du collage":"Collage"} : affiche ${WALL_WORD[r.outcome]} en ${WL.cellLabel(a.g)} (${WL.QUALITY_LABEL[q]}, +${xp} XP).`,{g:a.g,outcome:r.outcome,quality:q});});
   db.exec("COMMIT");
  }catch(e){try{db.exec("ROLLBACK");}catch{}p.state=keep;try{pushMe(p);}catch{}throw e;}
  finally{batonBusy=false;}
  try{batonCheck(p,now);}catch(e){console.error(`player ${p.id}: Bâton check failed`,e);}
  if(gone){try{pushMe(p);}catch{}throw new HttpError(409,"Ce mur a disparu : l'affiche n'a pas été posée.");}
  wallChanged();
  return send(res,200,{ok:true,quality:q,outcome:r.outcome,g:a.g,cell:r.cell,xp,left:wallLeftOf(p,now),...(opened!==undefined?{opened}:{})});
 }
 throw new HttpError(400,"Opération inconnue.");
}
// ---- The wall's clock (every sweep): the wear, the volunteers' waves, the night at Paris midnight, the week on Monday.
// Each is done once, kept in a setting: wall_wave = "day:wave", wall_night_closed = the last closed day, wall_week_closed
// = the last closed week. After a downtime only the latest due wave, the last night and the last week are done.
const WALL_NIGHT_JOURNAL="🖌️ Nuit du collage : ton camp a tenu le mur. +1 bulletin.";
// The day key n days from a day key, by the calendar (a 23 h or 25 h day never skips nor repeats one); the days between two.
const dayUtc=k=>Date.UTC(Math.floor(k/10000),Math.floor(k/100)%100-1,k%100);
const dayShift=(k,n)=>{const d=new Date(dayUtc(k)+n*864e5);return d.getUTCFullYear()*10000+(d.getUTCMonth()+1)*100+d.getUTCDate();};
const dayGap=(a,b)=>Math.round((dayUtc(b)-dayUtc(a))/864e5);
function wallTick(now){
 const day=dayNow(now),step=(what,fn)=>{try{fn();}catch(e){console.error(`wall tick, ${what}:`,e);}};
 step("wear",()=>{if(WS.settle(now).changed)wallChanged();});
 step("volunteers",()=>{
  let i=-1;const h=wallHour(now);for(const [k,wh] of WL.WAVE_HOURS.entries())if(h>=wh)i=k;
  if(i<0)return;
  const [d,w]=String(getSetting("wall_wave")??"").split(":").map(Number);
  if(d===day&&w>=i)return;
  wallWave(day,i,now);
 });
 step("night",()=>{
  const last=Number(getSetting("wall_night_closed"))||0,prev=dayShift(day,-1);
  if(last<prev){
   const gap=last?dayGap(last,prev)-1:0;   // the nights between the last closed one and yesterday: skipped
   if(gap>0)audit("server","wall-night-skip",`${dayShift(last,1)}-${dayShift(prev,-1)}`,`${gap} nuit${gap>1?"s":""} non close${gap>1?"s":""} (serveur arrêté) : seule la dernière compte`);
   if(WS.nightClosed(prev))setSetting("wall_night_closed",String(prev));else closeWallNight(prev,now);
  }
  if(WALL_CLOSE_AT!==null&&now>=WALL_CLOSE_AT){const d=dayNow(WALL_CLOSE_AT);if(!WS.nightClosed(d))closeWallNight(d,now);}
 });
 step("week",()=>{
  const wk=WL.weekOf(day)-1;
  if((Number(getSetting("wall_week_closed"))||0)<wk)closeWallWeek(wk);
 });
}
// One wave: each minority volunteer pastes one « bon » poster (planWave: a volunteer appearing late only gets the waves
// left, one per wave), by nobody, no XP, never an active colleur. The cells, the count and the setting in one transaction.
function wallWave(day,i,now){
 const before=WS.cells(now),vc=WL.volunteerCounts(WS.active(day)),done={left:0,right:0};
 let cells=before;
 for(const camp of WL.CAMPS){
  const n=vc[camp];if(!n)continue;
  const {posters}=WL.planWave(Array(n).fill(WL.WAVE_HOURS.length-i),n,i);
  const r=WL.runVolunteers(cells,{camp,posters,now,seed:WL.hash32("wall-wave",day,i,camp)});
  cells=r.wall;done[camp]=r.actions.length;
 }
 db.exec("BEGIN");
 try{
  if(done.left||done.right)WS.setCells(cells,before);
  for(const camp of WL.CAMPS)if(done[camp])WS.addVolunteerUsed(day,camp,done[camp]);
  setSetting("wall_wave",`${day}:${i}`);
  db.exec("COMMIT");
 }catch(e){try{db.exec("ROLLBACK");}catch{}throw e;}
 if(done.left||done.right){console.log(`Collage: volunteers' wave ${i} of ${day}, left ${done.left}, right ${done.right}`);wallChanged();}
}
// The night: the walls counted now, the winners (scoreNight: only a camp with an active human colleur that day), one
// bulletin to each of the winning camps' colleurs of the day, the night's row and the setting in ONE transaction, as
// closeFront: an error pays nobody, puts the live states back and is retried at the next tick. Then the feed line (none
// when nobody wins) and, when anybody pasted that day, the admin log.
function closeWallNight(day,now){
 const cells=WS.cells(now),n=WL.countWall(cells,now),counts={left:n.left,right:n.right},active=WS.active(day);
 const {winners}=WL.scoreNight(counts,active),can=WL.CAMPS.filter(c=>active[c]>0),keep=new Map();let paid=0;
 batonBusy=true;db.exec("BEGIN");
 try{
  for(const camp of winners)for(const id of WS.colleurs(day,camp)){
   const p=players.get(id);if(!p||p.suspended)continue;
   keep.set(id,p.state);let credited=false;
   update(p,S=>{const w=S.wardrobe;if(!w)return false;credited=true;const b=Number.isFinite(w.bulletins)?w.bulletins:0;w.bulletins=Math.min(9999,b+1);
    R.logEntry(S,"wall",WALL_NIGHT_JOURNAL,{bulletins:1});});
   if(credited)paid++;
  }
  WS.closeNight(day,{...counts,winners,paid,at:now});
  setSetting("wall_night_closed",String(Math.max(day,Number(getSetting("wall_night_closed"))||0)));
  db.exec("COMMIT");
 }catch(e){
  try{db.exec("ROLLBACK");}catch{}
  for(const [id,st] of keep){const p=players.get(id);if(p)p.state=st;}
  console.error(`Collage night ${day} NOT closed (retried at the next tick):`,e);return;
 }finally{batonBusy=false;}
 console.log(`Collage night ${day} closed: left ${counts.left}, right ${counts.right}, winners ${winners.join("+")||"none"}, ${paid} player(s) paid`);
 const line=WL.nightLine(winners,counts,can);if(line)feedLine("PolitiGo","wall",line);
 if(can.length)audit("server","wall-night",String(day),`Gauche ${counts.left} · Droite ${counts.right} · ${winners.length===2?"égalité":winners.length?`${WL.CAMP_NAME[winners[0]]} gagne`:"personne ne gagne"} · +1 bulletin à ${paid} joueur${paid>1?"s":""}`);
}
// The week: its champion (most poses on an empty cell and captures, the earliest to the score on a tie) wears the title
// the following week. A week nobody pasted usefully closes quietly.
function closeWallWeek(wk){
 const champ=WS.week(wk).find(r=>players.has(r.playerId))??null;
 db.exec("BEGIN");
 try{if(champ)WS.setTitle(wk,champ.playerId);setSetting("wall_week_closed",String(wk));db.exec("COMMIT");}
 catch(e){try{db.exec("ROLLBACK");}catch{}throw e;}
 publishBoard();   // last week's title leaves its card, this one's arrives
 if(!champ)return;
 const name=players.get(champ.playerId).name,n=champ.useful;
 feedLine("PolitiGo","wall",`🖌️ Colleur de la semaine : ${name} (${n} collage${n>1?"s":""} utile${n>1?"s":""}).`);
 audit("server","wall-week",name,`Semaine ${wk} · ${n} collage${n>1?"s":""} utile${n>1?"s":""}`);
}

// ===================================================================== ROUTES
async function route(req,res){
 // Only the path matters, and an odd request target ("//", "//host") is just not found, never a 500.
 let path="";try{path=new URL(req.url,"http://x").pathname;}catch{}
 const method=req.method;
 // Healthy means the database answers and the game clock still ticks, not merely that the process is up.
 if(path==="/api/health"&&method==="GET"){
  db.prepare("SELECT 1").get();
  if(Date.now()-lastSweep>Math.max(SWEEP_MS*4,60000))throw new HttpError(503,"Horloge du jeu arrêtée.");
  return send(res,200,{ok:true});
 }

 if(path==="/api/register"&&method==="POST"){
  // Minutes left before a full bucket opens again (0: not full); a full bucket refuses before anything is checked.
  const ip=clientIp(req),wait=(key,max)=>{const bk=buckets.get(key),now=Date.now();return bk&&bk.reset>now&&bk.count>=max?Math.max(1,Math.ceil((bk.reset-now)/60e3)):0;};
  let w=wait("reginv:"+ip,REG_BAD_INVITE_PER_HOUR);if(w)throw new HttpError(429,`Trop de codes d'invitation faux depuis cette adresse : réessaie dans ${w} min.`);
  w=wait("reg:"+ip,REG_PER_HOUR);if(w)throw new HttpError(429,`Trop d'inscriptions depuis cette adresse : réessaie dans ${w} min.`);
  const b=await readJson(req);
  if(!INVITE||!REG_OPEN)throw new HttpError(403,"Les inscriptions sont fermées.");
  const code=typeof b.invite==="string"?b.invite.trim():"";
  if(!code)throw new HttpError(403,"Entre le code d'invitation donné par l'organisateur.");   // nothing typed is not a guess
  if(!sameSecret(code,INVITE)){limited("reginv:"+ip,REG_BAD_INVITE_PER_HOUR,3600e3);throw new HttpError(403,"Code d'invitation incorrect.");}
  const name=cleanName(b.name);
  if(!NAME_RE.test(name))throw new HttpError(400,"Pseudo : 3 à 20 caractères (lettres, chiffres, espace, . _ -).");
  if(reservedName(name))throw new HttpError(400,"Ce pseudo est réservé à l'organisation.");
  if(typeof b.password!=="string"||b.password.length<8||b.password.length>200)throw new HttpError(400,"Mot de passe : 8 caractères minimum.");
  if(!R.CAMPS.includes(b.camp))throw new HttpError(400,"Choisis une collection.");
  const seat=()=>{
   if(q.countPlayers.get().n>=MAX_PLAYERS)throw new HttpError(403,"La partie est complète.");
   if(q.playerByKey.get(nameKey(name)))throw new HttpError(409,"Ce pseudo est déjà pris.");
   // A deleted account's name waits a day: deleting and signing up again no longer resets the duel limits.
   const t=q.tombstoneOf.get(nameKey(name));if(t&&Date.now()-t.deleted<864e5)throw new HttpError(409,"Ce pseudo vient d'être libéré, réessaie demain.");
  };
  seat();
  // The seat is counted before the hashing pause, so that parallel sign-ups cannot slip past the cap; given back on failure.
  if(limited("reg:"+ip,REG_PER_HOUR,3600e3)){buckets.get("reg:"+ip).count--;throw new HttpError(429,"Trop d'inscriptions depuis cette adresse, réessaie dans un moment.");}
  const giveBack=()=>{const bk=buckets.get("reg:"+ip);if(bk&&bk.count>0)bk.count--;};
  let pass;try{pass=await hashPassword(b.password,{ip,prio:true});}catch(e){giveBack();throw e;}
  // Checked again after the hashing pause, and in the same synchronous transaction as the insert (no await in
  // between): of two sign-ups racing for one name or the last seat, the second loses.
  const now=Date.now(),state=R.newGame(b.camp,now);let lastInsertRowid;
  db.exec("BEGIN IMMEDIATE");
  try{seat();({lastInsertRowid}=q.insertPlayer.run(Number(getSetting("playerFloor"))||0,name,nameKey(name),pass,now,JSON.stringify(state),R.score(state),now,RELEASE));db.exec("COMMIT");}
  catch(e){db.exec("ROLLBACK");giveBack();throw e;}
  const p={id:Number(lastInsertRowid),name,created:now,state,seen:RELEASE,netFp:""};players.set(p.id,p);noteNet(p,ip);touchSeen(p,now);   // a new player has nothing to catch up on
  // The account exists from here on: a failed announcement must not turn the sign-up into an error.
  try{const feed=newFeedEntries(p,0);if(feed.length)broadcast("feed",feed);publishBoard();}catch(e){console.error("register: announce failed",e);}
  return send(res,201,mePayload(p),{"Set-Cookie":startSession(p.id)});
 }
 if(path==="/api/login"&&method==="POST"){
  const ip=clientIp(req);const b=await readJson(req);
  const name=cleanName(b.name).slice(0,40),key=nameKey(name);   // bounded: the name is part of rate-limit keys
  // Per address, per address+name, and a looser per-name cap against guessing from many addresses:
  // a stranger can no longer lock a friend out with ten wrong passwords. The per-name cap spares the network the
  // account last used (a stranger rotating addresses cannot lock its owner out; he still cannot guess from other networks).
  const row=q.playerByKey.get(key),home=sameNet(players.get(row?.id)?.netFp,netFp(ip));
  if(limited("login:"+ip,10,900e3)||limited("login-ipname:"+ip+"|"+key,5,900e3)||(!home&&limited("login-name:"+key,50,900e3)))
   throw new HttpError(429,"Trop de tentatives, réessaie dans un quart d'heure.");
  const pw=typeof b.password==="string"?b.password.slice(0,200):"";
  const okPw=await checkPassword(pw,row?row.pass:DUMMY_HASH,{ip,prio:!!row});   // same cost whether the name exists or not
  // A password reset that landed during the hashing pause wins: the old password no longer opens a session.
  const p=row&&players.get(row.id);
  if(!p||!okPw||q.playerByKey.get(key)?.pass!==row.pass)throw new HttpError(401,"Pseudo ou mot de passe incorrect.");
  if(p.suspended)throw new HttpError(403,SUSPENDED);   // only said to whoever knows the password
  noteNet(p,ip);touchSeen(p);
  return send(res,200,mePayload(p),{"Set-Cookie":startSession(p.id)});
 }
 if(path==="/api/logout"&&method==="POST"){
  await readJson(req);const token=cookies(req)[COOKIE];if(token)q.deleteSession.run(sha256(token));
  return send(res,200,{ok:true},{"Set-Cookie":sessionCookie("",0)});
 }
 if(path==="/api/me"&&method==="GET"){
  const p=auth(req);
  update(p,S=>R.advance(S,Date.now(),SPEED,rand,fxOf(p)));
  return send(res,200,mePayload(p));
 }
 // The client never chooses the version: it only says "I read it", and the server records its own release.
 if(path==="/api/changelog/seen"&&method==="POST"){
  const p=auth(req);if(limited("seen:"+p.id,20,600e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
  await readJson(req);
  if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
  if(RELEASE){q.setSeen.run(RELEASE,p.id);p.seen=RELEASE;}
  return send(res,200,{ok:true,seenVersion:p.seen??null});
 }
 if(path==="/api/action"&&method==="POST"){
  const p=auth(req);if(limited("act:"+p.id,40,10e3))throw new HttpError(429,"Doucement : trop d'actions d'un coup.");
  const b=await readJson(req,ACTION_BODY_LIMIT);
  if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted while the body was arriving
  const row=logActivity(p,req,typeof b.type==="string"?b.type:"?");
  const now=Date.now(),ev=eventNow();let lag=null;
  // The debate's end is the server's (POST /api/debate): a score sent for it is not even looked at.
  if(b.type==="miniEnd"&&p.state.mini?.k==="debate")throw new HttpError(422,"Le Débat chrono se joue question par question.");
  const opts={now,speed:SPEED,random:rand,event:ev,boost:fxOf(p)},won={v:false};
  if(b.type==="draw")opts.mythic=mythicOpts(p,now,won);
  // Selling the piece's last copy would leave a listing or an offer holding what its owner no longer has.
  if(b.type==="sell"&&typeof b.id==="string"&&(b.all===true||W.copies(p.state,b.id)===1)&&[...M.openOf(p.id),...M.pendingBy(p.id)].some(x=>x.give?.items?.includes(b.id)))throw new HttpError(409,"Engagée à la Brocante : retire l'annonce ou l'offre d'abord.");
  // A challenge is the server's to give (snowchallenges): the body only names it.
  if(b.type==="snowStart"&&b.challenge!==undefined&&b.challenge!==null)opts.challenge=snowChallengeOpts(p,b.challenge,now);
  const started=b.type==="miniEnd"&&p.state.mini?.k==="snowball"?p.state.mini:null;
  let r;
  // A claimed staff that did not end up in the saved game (a failed write, a refused draw) goes back to the urn.
  // The state is brought up to date first (act does it again, a no-op), to read what was waiting before the action.
  try{r=update(p,S=>{let c=null;try{R.advance(S,now,SPEED,rand,fxOf(p));c=cueOf(S);}catch{}
   const out=R.act(S,b,opts);if(c&&out?.ok){try{lag=lagOf(c,S,b);}catch{}}return out;});}
  finally{if(won.v&&!p.state.wardrobe?.own?.includes(MYTHIC)){won.v=false;q.freeMythic.run(MYTHIC,p.id);}}
  // A letter waiting behind another: from the moment it came to the head, i.e. the previous answer when later.
  if(lag!==null&&b.type==="mailAnswer"){try{const prev=q.lastAnswer.get(p.id,row??-1)?.t;if(Number.isFinite(prev))lag=Math.min(lag,now-prev);}catch{}}
  if(lag!==null)setLag(row,lag);
  if(r.audit){
   const a=r.audit;recordMini(p,a,now);delete r.audit;   // for the admin, not for the player's script
   if(r.ok&&a.game==="snowball"){r.front=false;r.frontPts=0;try{const pts=frontAdd(p,a);if(pts!==false){r.front=true;r.frontPts=pts;}}catch(e){console.error(`player ${p.id}: Front de neige`,e);}}
   if(a.game==="snowball"){try{snowChEnded(p,a,r.ok,started,now);}catch(e){console.error(`player ${p.id}: snow challenge`,e);}}
  }
  // The challenge's game started: in play from now on, never offered again.
  if(r.ok&&opts.challenge&&r.game?.id){try{snowCh.play(Number(opts.challenge.id),r.game.id,now);}catch(e){console.error(`player ${p.id}: snow challenge in play`,e);}}
  if(r.ok&&b.type==="draw")drawNews(p,r,won.v,now);
  // The rules hand the turn (its seed included) to the server only, out of the reply.
  if(r.ok&&b.type==="debate"&&r.turn&&p.state.mini?.k==="debate")soloTurns.set(p.id,{t:miniKey(p.state.mini),st:r.turn,q:null});
  if(deferred.size)flushDeferred();
  return send(res,r.ok?200:422,{...r,me:mePayload(p)});
 }
 if(path==="/api/snow/challenge"&&method==="POST")return snowChallengeRoute(req,res).finally(()=>{if(deferred.size)flushDeferred();});
 if(path==="/api/snow/challenges"&&method==="GET"){
  const p=auth(req);if(limited("snowchs:"+p.id,30,10e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
  return send(res,200,{ok:true,...snowChallengesView(p,Date.now())});
 }
 if(path==="/api/market"&&method==="GET"){
  const p=auth(req);if(limited("marketget:"+p.id,30,10e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
  const now=Date.now(),v=marketView(p,now);
  // The "new listings" count starts again from here (no journal line); in memory at once, written at most every 30 s.
  update(p,S=>{const write=!(now-(Number(S.marketSeen)||0)<MK_SEEN_WRITE);S.marketSeen=now;return write?undefined:false;});
  mkNew.delete(p.id);
  return send(res,200,{ok:true,...v});
 }
 if(path==="/api/market"&&method==="POST")return marketRoute(req,res).finally(()=>{if(deferred.size)flushDeferred();});
 if(path==="/api/wall"&&method==="GET"){
  const p=auth(req);if(limited("wallget:"+p.id,30,10e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
  return send(res,200,{ok:true,...wallView(p,Date.now())});
 }
 if(path==="/api/wall"&&method==="POST")return wallRoute(req,res).finally(()=>{if(deferred.size)flushDeferred();});
 if(path==="/api/debate"&&method==="POST")return debateRoute(req,res).finally(()=>{if(deferred.size)flushDeferred();});
 if(path==="/api/duels"&&method==="GET"){
  const p=auth(req),now=Date.now();
  return send(res,200,{ok:true,duels:q.duelsOf.all(p.id,p.id).sort((a,b)=>b.id-a.id).map(d=>duelView(d,p.id)),opponents:duelOpponents(p,now),
   sent:q.sentOn.get(p.id,dayNow(now)).n,perDay:R.DUEL.perDay+fxOf(p)(now).duels,minLevel:DUEL_MIN_LEVEL,pushKey:VAPID?.publicKey??null});
 }
 if(path==="/api/duel"&&method==="POST")return duelRoute(req,res).finally(()=>{if(deferred.size)flushDeferred();});
 if(path==="/api/baton"&&method==="POST")return batonRoute(req,res).finally(()=>{if(deferred.size)flushDeferred();});
 if(path==="/api/baton/watch"&&method==="GET"){
  const p=auth(req);if(limited("batonwatch:"+p.id,20,10e3))throw new HttpError(429,"Doucement : réessaie dans un instant.");
  const id=Number(new URL(req.url,"http://x").searchParams.get("id")??NaN);
 return send(res,200,{ok:true,watch:batonWon?batonWatch(Date.now(),Number.isSafeInteger(id)?id:null):null});
 }
 if((path==="/api/push/subscribe"||path==="/api/push/unsubscribe")&&method==="POST")return pushRoute(req,res,path);
 if(path==="/api/board"&&method==="GET"){
  auth(req);return send(res,200,{board:boardRows(),feed:q.recentFeed.all(40)});
 }
 if(path==="/api/account"&&method==="DELETE"){
  const p=auth(req);
  if(limited("del:"+p.id,5,900e3))throw new HttpError(429,"Trop de tentatives, réessaie dans un quart d'heure.");
  const b=await readJson(req);
  const row=q.playerByKey.get(nameKey(p.name));
  if(!row||!await checkPassword(typeof b.password==="string"?b.password.slice(0,200):"",row.pass,{ip:clientIp(req),prio:true}))throw new HttpError(401,"Mot de passe incorrect.");
  if(!players.has(p.id))throw new HttpError(401,"Connexion requise.");   // deleted by a twin request during the hash
  removePlayer(p);
  return send(res,200,{ok:true},{"Set-Cookie":sessionCookie("",0)});
 }
 if(path==="/events"&&method==="GET"){
  const p=auth(req);if(limited("sse:"+p.id,30,60e3))throw new HttpError(429,"Doucement : trop de reconnexions.");
  if(clients.size>=SSE_TOTAL)throw new HttpError(503,"Serveur plein, réessaie dans un instant.");
  // A few tabs or devices per player; one more pushes out that player's oldest stream, which is told to stay
  // closed (a plain end would make the browser reconnect and push out the next one, forever).
  const mine=[...clients].filter(c=>c.playerId===p.id),ip=clientIp(req),bump=mine.length>=SSE_PER_PLAYER;
  // One address holds SSE_PER_IP streams at most, whatever the accounts (the one this stream pushes out excepted).
  if([...clients].filter(c=>c.ip===ip).length-(bump&&mine[0].ip===ip?1:0)>=SSE_PER_IP)throw new HttpError(429,"Trop de connexions depuis cette adresse.");
  if(bump){sse(mine[0].res,"bye",0);closeStream(mine[0],true);}   // still online through the new one
  res.writeHead(200,{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no"});
  res.on("error",()=>{});
  res.write("retry: 5000\n\n");
  const c={res,playerId:p.id,ip,ping:null};clients.add(c);
  // The first stream brings the player online for everyone (this one included); otherwise only this one needs the board.
  sse(res,"me",mePayload(p));sse(res,"board",boardRows());if(!mine.length)presenceChanged();sse(res,"feedInit",q.recentFeed.all(40));   // newest first
  try{chat.onStream(c,p);}catch(e){console.error("chat on stream:",e);}
  c.ping=setInterval(()=>sse(res,"ping",0),25000);
  req.on("close",()=>closeStream(c));
  return;
 }
 if(path==="/api/chat"||path.startsWith("/api/chat/")){if(await chat.route(req,res,path,method))return;}
 throw new HttpError(404,"Introuvable.");
}

const server=http.createServer((req,res)=>{
 route(req,res).catch(e=>{
  if(!(e instanceof HttpError))console.error(e);
  if(!res.headersSent)send(res,e instanceof HttpError?e.status:500,{ok:false,error:e instanceof HttpError?e.message:"Erreur interne."});
  else res.end();
 });
});
server.headersTimeout=15000;server.requestTimeout=15000;

// ===================================================================== ADMIN SOCKET
// In-container administration (node admin.mjs ...): a Unix socket, never a network port, so only someone who can
// already run a command inside this container (docker exec, the Portainer console) reaches it. Mode 0600 keeps it
// to the "node" user and root. The server does the work itself: no second writer on the database, no restart.
const ADMIN_SOCKET=env.POLITIGO_ADMIN_SOCKET==="off"?"":(env.POLITIGO_ADMIN_SOCKET||"/tmp/politigo-admin.sock");
const ADMIN_LIMIT=4096,ADMIN_TIMEOUT=5000;
// Forgets the login counters a name has run into: the name itself, each address+name pair, and the addresses
// that tried it (an address also locked out by other names is merely given a fresh quarter of an hour).
function unlockName(key){
 let n=0;const ips=new Set();
 for(const k of [...buckets.keys()]){
  if(k==="login-name:"+key){buckets.delete(k);n++;}
  else if(k.startsWith("login-ipname:")&&k.endsWith("|"+key)){ips.add(k.slice(13,-key.length-1));buckets.delete(k);n++;}
 }
 for(const ip of ips)if(buckets.delete("login:"+ip))n++;
 return n;
}
// Found the way a login finds it: case and accents do not matter.
function adminPlayer(name){
 const row=typeof name==="string"&&q.playerByKey.get(nameKey(cleanName(name).slice(0,40)));
 const p=row&&players.get(row.id);
 if(!p)throw new HttpError(404,`Joueur introuvable : ${typeof name==="string"?cleanName(name).slice(0,40):"?"}`);
 return p;
}
// A player named by id (the web interface) or by name (the CLI).
function adminTarget(id,name){
 if(Number.isSafeInteger(id)){const p=players.get(id);if(!p)throw new HttpError(404,`Joueur introuvable : #${id}`);return p;}
 return adminPlayer(name);
}
const who=b=>adminTarget(b.id,b.name);
// One row per mutating command, kept to the last 1000. Never a password nor the invite code.
const VIAS=["cli","web","schedule","server"];   // server: what the game itself flags (a suspicious duel)
// Who runs the admin command being handled (a moderator's name from the web console), however deep the call.
const adminActor=new AsyncLocalStorage();
// The weighty commands keep a quota of their own: a flood of small ones (a chat-mute sent a thousand times) cannot
// push the evidence out. The same command repeated (same author, target and detail, within AUDIT_SAME) is one row "×N".
const AUDIT_KEY=["player-delete","player-protect","suspend","rename","reset-password","signout","invite-regenerate","registrations-set","chat-set","event-set",
 "mythic-reset","mythic-release","duel-annul","baton-judge","backup","backup-note","market-withdraw"];
const AUDIT_KEEP=1000,AUDIT_KEEP_KEY=2000,AUDIT_SAME=10*6e4,AUDIT_IN=`cmd IN (${AUDIT_KEY.map(c=>`'${c}'`).join(",")})`;
const auditQ={
 trimRest:db.prepare(`DELETE FROM admin_log WHERE NOT ${AUDIT_IN} AND id<=(SELECT id FROM admin_log WHERE NOT ${AUDIT_IN} ORDER BY id DESC LIMIT 1 OFFSET ${AUDIT_KEEP})`),
 trimKey:db.prepare(`DELETE FROM admin_log WHERE ${AUDIT_IN} AND id<=(SELECT id FROM admin_log WHERE ${AUDIT_IN} ORDER BY id DESC LIMIT 1 OFFSET ${AUDIT_KEEP_KEY})`),
 bump:db.prepare("UPDATE admin_log SET t=?,detail=? WHERE id=? AND cmd=? AND id=(SELECT MAX(id) FROM admin_log)"),
 all:db.prepare("SELECT id,t,via,cmd,target,detail,actor FROM admin_log ORDER BY id DESC LIMIT ?"),
 key:db.prepare(`SELECT id,t,via,cmd,target,detail,actor FROM admin_log WHERE ${AUDIT_IN} ORDER BY id DESC LIMIT ?`),
};
let lastAudit=null;
function audit(via,cmd,target,detail=""){
 const by=adminActor.getStore()?.by??null,t=Date.now(),v=VIAS.includes(via)?via:"cli",tg=String(target??"").slice(0,80),dt=String(detail??"").slice(0,300);
 try{
  const l=lastAudit;
  if(l&&l.by===by&&l.via===v&&l.cmd===cmd&&l.target===tg&&l.detail===dt&&t-l.t<AUDIT_SAME){
   const n=l.n+1,more=` (×${n})`;
   if(auditQ.bump.run(t,dt.slice(0,300-more.length)+more,l.id,cmd).changes){l.n=n;l.t=t;return;}
  }
  const {lastInsertRowid}=q.insertAudit.run(t,v,cmd,tg,dt,by);lastAudit={id:Number(lastInsertRowid),by,via:v,cmd,target:tg,detail:dt,t,n:1};
  auditQ.trimRest.run();auditQ.trimKey.run();
 }catch(e){console.error("admin log:",e);}
}
// The n latest rows, a fifth of them kept for the latest weighty ones however many small ones came after.
function auditRead(n){
 const key=auditQ.key.all(Math.floor(n/5)),ids=new Set(key.map(r=>r.id)),rest=auditQ.all.all(n).filter(r=>!ids.has(r.id));
 return [...key,...rest.slice(0,n-key.length)].sort((a,b)=>b.id-a.id).map(({id:_,...r})=>r);
}
// An announcement from the organiser: a banner on the screens open right now (shown after a game, never during
// one), a push to the subscribed devices (held during a game like the duel ones) and, sent to everyone, a line in
// the public feed. Plain text only: control, bidi and invisible characters are dropped (not the joiner emoji
// sequences need), the length is capped for the push.
const ANNOUNCE_MAX=240,EVENTS_MAX=100;
function announceText(t){
 const text=typeof t==="string"?t.normalize("NFC").replace(/[\p{Cc}\u061c\u200b\u200c\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu," ").replace(/\s+/g," ").trim():"";
 if(!text||text.length>ANNOUNCE_MAX)throw new HttpError(400,`Annonce : 1 à ${ANNOUNCE_MAX} caractères.`);
 return text;
}
const campFr=c=>c==="left"?"gauche":"droite";
function announce(b,via){
 const text=announceText(b.text);
 if(b.camp!=null&&!R.CAMPS.includes(b.camp))throw new HttpError(400,"Camp : left ou right.");
 const to=b.to==null?null:adminTarget(b.to,b.to),camp=to?null:b.camp??null,now=Date.now();
 // A suspended player is out of the game: no banner, no push (unless named on purpose).
 const ids=to?[to.id]:[...players.values()].filter(p=>!p.suspended&&(!camp||p.state.camp===camp)).map(p=>p.id),want=new Set(ids);
 const live=new Set();
 for(const c of clients)if(want.has(c.playerId)){sse(c.res,"announce",{text});live.add(c.playerId);}
 let pushed=0;
 if(VAPID)for(const id of ids){
  if(!q.subsOf.all(id).length)continue;
  pushed++;notify(id,{title:"Annonce officielle",body:text,tag:`announce-${now}`,url:"/"});
 }
 // Only an announcement to everyone is public: one meant for a camp or a player stays off the shared feed.
 if(!to&&!camp){
  const e={t:now,player:"Annonce officielle",kind:"announce",text};
  const {lastInsertRowid}=q.insertFeed.run(e.t,e.player,e.kind,e.text);e.id=Number(lastInsertRowid);q.trimFeed.run(FEED_KEEP);broadcast("feed",[e]);
 }
 audit(via,"announce",to?to.name:camp?campFr(camp):"tous",text);
 console.log(`admin: announcement sent to ${to?"player "+to.id:camp?"camp "+camp:"everyone"} (${live.size} on screen, ${pushed} by push)`);
 return {name:to?.name??null,camp,live:live.size,pushed,push:!!VAPID};
}

// ---- Scheduled announcements, in the game's time zone. Wall times are turned into instants afresh for every run,
// so "every day at 09:00" stays 09:00 across a DST change.
const WALL=new Intl.DateTimeFormat("en-GB",{timeZone:R.timeZone(),year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
function wall(ms){const o={};for(const x of WALL.formatToParts(ms))if(x.type!=="literal")o[x.type]=Number(x.value);return o;}
// The instant showing that wall time; twice, since the offset at the first guess may differ (a DST day).
function wallToUtc(y,mo,d,h,mi){
 const want=Date.UTC(y,mo-1,d,h,mi);let t=want;
 for(let i=0;i<2;i++){const w=wall(t);t+=want-Date.UTC(w.year,w.month-1,w.day,w.hour,w.minute);}
 return t;
}
// The first run strictly after "after" (null: none, a once already past).
function nextRun(s,after){
 if(s.kind==="once")return s.at>after?s.at:null;
 const [h,mi]=s.time.split(":").map(Number),w=wall(after);
 for(let k=0;k<9;k++){
  const day=new Date(Date.UTC(w.year,w.month-1,w.day+k)),t=wallToUtc(day.getUTCFullYear(),day.getUTCMonth()+1,day.getUTCDate(),h,mi);
  if(t>after&&(s.kind==="daily"||s.days.includes(day.getUTCDay())))return t;
 }
 return null;
}
const SCHEDULE_LATE=30*60e3,SCHEDULES_MAX=100;
function scheduleView(r){
 const target=JSON.parse(r.target),days=r.days?JSON.parse(r.days):null;
 if(target.kind==="player")target.name=players.get(target.id)?.name??target.name;
 return {id:r.id,text:r.text,target:{kind:target.kind,...(target.camp?{camp:target.camp}:{}),...(target.kind==="player"?{name:target.name}:{})},kind:r.kind,
  ...(r.kind==="once"?{at:r.at}:{time:r.time}),...(days?{days}:{}),until:r.until??null,next:r.next??null,last:r.last??null,enabled:!!r.enabled};
}
function scheduleAdd(b,via){
 const text=announceText(b.text),now=Date.now(),t=b.target&&typeof b.target==="object"?b.target:{kind:"all"};
 let target;
 if(t.kind==="all")target={kind:"all"};
 else if(t.kind==="camp"&&R.CAMPS.includes(t.camp))target={kind:"camp",camp:t.camp};
 else if(t.kind==="player"){const p=adminTarget(t.id,t.name);target={kind:"player",id:p.id,name:p.name};}
 else throw new HttpError(400,"Destinataire : tous, un camp ou un joueur.");
 if(!["once","daily","weekly"].includes(b.kind))throw new HttpError(400,"Fréquence : une fois, chaque jour ou chaque semaine.");
 const s={kind:b.kind,at:null,time:null,days:null};
 if(b.kind==="once"){if(!Number.isSafeInteger(b.at)||b.at<=now)throw new HttpError(400,"La date d'envoi doit être dans le futur.");s.at=b.at;}
 else{
  const m=typeof b.time==="string"&&/^([01]\d|2[0-3]):([0-5]\d)$/.exec(b.time);if(!m)throw new HttpError(400,"Heure : HH:MM.");s.time=b.time;
  if(b.kind==="weekly"){
   if(!Array.isArray(b.days)||!b.days.length||!b.days.every(d=>Number.isInteger(d)&&d>=0&&d<=6))throw new HttpError(400,"Choisis au moins un jour de la semaine.");
   s.days=[...new Set(b.days)].sort();
  }
 }
 const until=b.until==null?null:b.until;
 if(until!==null&&(!Number.isSafeInteger(until)||until<=now))throw new HttpError(400,"La date de fin doit être dans le futur.");
 const next=nextRun(s,now);
 if(next===null||(until!==null&&next>until))throw new HttpError(400,"Aucun envoi possible avant la date de fin.");
 if(q.countSchedules.get().n>=SCHEDULES_MAX)throw new HttpError(400,`${SCHEDULES_MAX} annonces planifiées au maximum.`);
 const {lastInsertRowid}=q.insertSchedule.run(text,JSON.stringify(target),s.kind,s.at,s.time,s.days&&JSON.stringify(s.days),until,next,now);
 const row=q.schedule.get(Number(lastInsertRowid));
 audit(via,"schedule-add",target.kind==="player"?target.name:target.kind==="camp"?campFr(target.camp):"tous",`#${row.id} ${s.kind} : ${text}`);
 return {schedule:scheduleView(row)};
}
// Due runs go out through announce(); one missed by more than 30 min (server down) is skipped, never sent late.
// ---- Timed events (web/events.mjs says what they do). The rows live in the database; EVENTS keeps those not over yet.
// One tick a second announces them, reminds, closes them and plans the next of a series. Marks are written before the
// announcement: a restart never repeats one, and an event that ran its whole course while the server was down stays silent.
function eventRow(r){return {...r,params:JSON.parse(r.params),reminds:JSON.parse(r.reminds),sent:JSON.parse(r.sent),push:!!r.push,stopped:!!r.stopped,started:!!r.started,closed:!!r.closed};}
function loadEvents(){EVENTS=q.eventsOpen.all().map(eventRow);}
const publicEvents=now=>E.activeEvents(EVENTS,null,now).map(({id,type,name,msg,params,starts,ends,who})=>({id,type,name,msg,params,starts,ends,who}));
// The text of an announcement as it goes out at now (the server's clock, the game's time zone).
function eventWords(e,kind,now){
 const ref=wall(now);
 return E.fillEvent(E.eventText(e,kind),{nom:e.name,fin:E.eventWhen(wall(e.ends),ref),debut:E.eventWhen(wall(e.starts),ref),delai:e.starts>now?E.eventDelay(e.starts-now):"0 minute",resume:E.eventSummary(e)});
}
function eventSay(e,kind,now){
 try{announce({text:eventWords(e,kind,now).slice(0,ANNOUNCE_MAX),camp:e.who==="all"?null:e.who},"schedule");}catch(err){console.error(`event ${e.id}: announcement failed`,err);}
}
// A run of a series remembers the wall time it was planned at (a setting, while it is open): a run launched early, or
// one moved by the spring DST gap (02:30 does not exist that night), leaves the next ones at the time asked.
const slotKey=id=>`eventSlot:${id}`,slotDrop=db.prepare("DELETE FROM settings WHERE key=?");
function eventSlot(e){
 try{const v=JSON.parse(getSetting(slotKey(e.id))??"null");if(v&&["year","month","day","hour","minute"].every(k=>Number.isInteger(v[k])))return v;}catch{}
 return wall(e.starts);
}
const slotSet=(id,w)=>setSetting(slotKey(id),JSON.stringify({year:w.year,month:w.month,day:w.day,hour:w.hour,minute:w.minute}));
// The next run of a series, at the same wall time (a DST change does not move it), after now.
function eventNext(e,now){
 const step=e.rep==="week"?7:1,w=eventSlot(e),len=e.ends-e.starts;let starts=-Infinity,k=0;
 while(starts<=now){k+=step;starts=wallToUtc(w.year,w.month,w.day+k,w.hour,w.minute);}
 const {lastInsertRowid}=q.eventInsert.run(e.type,e.name,e.msg,JSON.stringify(e.params),starts,starts+len,e.who,e.rep,e.push?1:0,e.reminds.length?1:0,e.ann??null,e.rtext??null,JSON.stringify(e.reminds),e.author??null,now);
 const id=Number(lastInsertRowid),d=new Date(Date.UTC(w.year,w.month-1,w.day+k));
 slotSet(id,{year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate(),hour:w.hour,minute:w.minute});slotDrop.run(slotKey(e.id));
 // A reminder already past is skipped, not sent late: a daily run is planned less than a day ahead.
 q.eventSent.run(JSON.stringify(e.reminds.filter(m=>starts-m*6e4<=now)),id);
}
const eventSaid=new Map();   // event id -> its last reminder: moving a start over and over sends no stream of them
function eventsTick(now){
 let changed=false;
 for(const [id,t] of eventSaid)if(now-t>=E.EVENT_REMIND_GAP)eventSaid.delete(id);
 for(const e of EVENTS){
  // Reminders due together (an event planned late) go out as one, which says what is really left.
  const due=E.dueReminds(e,now,eventSaid.get(e.id));
  if(due.length){e.sent=[...e.sent,...due];q.eventSent.run(JSON.stringify(e.sent),e.id);eventSaid.set(e.id,now);eventSay(e,"remind",now);}
  if(!e.started&&now>=e.starts&&now<e.ends){q.eventStarted.run(e.id);e.started=true;changed=true;if(e.push)eventSay(e,"ann",now);}
  if(now>=e.ends){q.eventClosed.run(e.id);changed=true;if(e.rep)eventNext(e,now);}
 }
 if(changed){loadEvents();broadcast("events",publicEvents(now));}
}
function eventView(r,now){
 const e=eventRow(r);
 return {id:e.id,type:e.type,name:e.name,msg:e.msg,params:e.params,starts:e.starts,ends:e.ends,who:e.who,rep:e.rep,push:e.push,ann:e.ann??null,rtext:e.rtext??null,reminds:e.reminds,by:e.author??null,stopped:e.stopped,
  state:e.closed||now>=e.ends?"past":e.started||now>=e.starts?"on":"soon",summary:E.eventSummary(e)};
}
function eventField(v,max,what){
 const text=typeof v==="string"?v.normalize("NFC").replace(/[\p{Cc}\u061c\u200b\u200c\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/gu," ").replace(/\s+/g," ").trim():"";
 if(!text||text.length>max)throw new HttpError(400,`${what} : 1 à ${max} caractères.`);
 return text;
}
// A text as sent, checked; null when there is none or when it is the prepared one (it then follows the type).
function eventOwnText(v,e,kind,what){
 if(v==null||v==="")return null;
 const text=announceText(v);if(text===E.eventText({type:e.type},kind))return null;
 const bad=E.badTokens(text);if(bad)throw new HttpError(400,`${what} : « ${bad} » n'est pas reconnu. Possibles : ${E.EVENT_TOKENS.map(t=>`{${t}}`).join(", ")}.`);
 if(E.fillEvent(text,E.eventLongest(e)).length>ANNOUNCE_MAX)throw new HttpError(400,`${what} : trop longue une fois remplie (${ANNOUNCE_MAX} caractères au plus).`);
 return text;
}
// What the two announcements will say, for the console's form. Nothing is kept.
const EVENT_PREVIEW_SPAN=2*365*864e5;
// The settings as the rules take them; no mini-game ticked is said as such.
function eventParams(type,p){
 const params=E.cleanParams(type,p);if(params)return params;
 const cat=E.eventCatalogue(),games=typeof type==="string"&&Object.hasOwn(cat,type)?cat[type].params.filter(f=>f.games):[];
 if(games.some(f=>Array.isArray(p?.[f.k])&&!p[f.k].some(g=>E.EVENT_GAMES.some(x=>x[0]===g))))throw new HttpError(400,"Choisis au moins un mini-jeu.");
 throw new HttpError(400,"Type ou réglages de l'événement non valables.");
}
function eventPreview(b,now){
 const params=eventParams(b.type,b.params);
 const name=eventField(b.name,E.EVENT_NAME_MAX,"Nom"),e={type:b.type,params,name};
 const near=t=>Number.isSafeInteger(t)&&Math.abs(t-now)<=EVENT_PREVIEW_SPAN;
 if(!near(b.starts)||!near(b.ends)||b.ends<=b.starts)throw new HttpError(400,"Dates non valables.");
 const ann=eventOwnText(b.ann,e,"ann","Annonce"),rtext=eventOwnText(b.rtext,e,"remind","Rappel"),x={...e,ann,rtext,starts:b.starts,ends:b.ends};
 return {ann:eventWords(x,"ann",b.starts),remind:eventWords(x,"remind",b.starts-15*6e4)};
}
// Creates an event or changes one that has not started. now:true starts it at once (admin/server.mjs wants the right
// to launch for it); byMod: a moderator's, whose start already reached would launch it all the same, so it is refused.
function eventSave(b,via,now,byMod=false){
 const type=b.type,params=eventParams(type,b.params);
 const name=eventField(b.name,E.EVENT_NAME_MAX,"Nom"),msg=eventField(b.msg,E.EVENT_MSG_MAX,"Message");
 if(!E.EVENT_WHO.includes(b.who))throw new HttpError(400,"Public : all, left ou right.");
 const rep=b.rep??"";if(!E.EVENT_REPEAT.includes(rep))throw new HttpError(400,"Répétition : aucune, day ou week.");
 const len=b.ends-b.starts,starts=b.now===true?now:b.starts,ends=starts+len;
 if(!Number.isSafeInteger(b.starts)||!Number.isSafeInteger(b.ends))throw new HttpError(400,"Dates non valables.");
 if(len<E.EVENT_MIN_MS||len>E.EVENT_MAX_MS)throw new HttpError(400,"Durée : de 5 minutes à 7 jours.");
 if(rep&&len>=(rep==="day"?864e5:7*864e5))throw new HttpError(400,"Un événement répété dure moins longtemps que l'écart entre deux répétitions.");
 if(b.now!==true&&starts<now-60e3)throw new HttpError(400,"La date de début est passée.");
 // 5 minutes ahead at least: a start a second away would be "Lancer maintenant" without its right.
 if(byMod&&b.now!==true&&starts<now+5*6e4)throw new HttpError(400,"Un modérateur programme au moins 5 minutes à l'avance : choisis une heure plus tardive, ou « Lancer maintenant » (droit de lancer requis).");
 const reminds=E.cleanReminds(b.reminds??[]);if(!reminds)throw new HttpError(400,"Rappels : 15 minutes, 1 heure ou 1 jour.");
 const ann=eventOwnText(b.ann,{type,params,name},"ann","Annonce"),rtext=eventOwnText(b.rtext,{type,params,name},"remind","Rappel");
 const row=[type,name,msg,JSON.stringify(params),starts,ends,b.who,rep,b.push===false?0:1,reminds.length?1:0,ann,rtext,JSON.stringify(reminds)];
 let id=b.id;
 if(id!=null){
  const was=Number.isSafeInteger(id)?q.eventOne.get(id):null;
  if(!was||!q.eventEdit.run(...row,id).changes)throw new HttpError(422,"Seul un événement qui n'a pas commencé se modifie.");
  if(was.starts!==starts)q.eventUnsent.run(id);   // a new date is news; a corrected typo is not
  if(!rep)slotDrop.run(slotKey(id));else if(was.starts!==starts||!was.rep)slotSet(id,wall(starts));
 }else{
  if(EVENTS.length>=EVENTS_MAX)throw new HttpError(422,`${EVENTS_MAX} événements à venir au plus.`);
  id=Number(q.eventInsert.run(...row,adminActor.getStore()?.by??null,now).lastInsertRowid);
  if(rep)slotSet(id,wall(starts));
 }
 audit(via,b.id!=null?"event-edit":"event-create",`#${id}`,`${name} : ${E.eventSummary({type,params})}`);
 loadEvents();eventsTick(now);
 return {event:eventView(q.eventOne.get(id),now)};
}
function eventOf(b){const r=Number.isSafeInteger(b.id)?q.eventOne.get(b.id):null;if(!r)throw new HttpError(404,"Événement inconnu.");return r;}
function eventStart(b,via,now){
 const r=eventOf(b);if(r.started||r.closed)throw new HttpError(422,"Cet événement a déjà commencé.");
 if(r.rep&&getSetting(slotKey(r.id))==null)slotSet(r.id,wall(r.starts));   // launched early: the series keeps its time
 q.eventTimes.run(now,now+r.ends-r.starts,r.id);audit(via,"event-start",`#${r.id}`,r.name);
 loadEvents();eventsTick(now);return {event:eventView(q.eventOne.get(r.id),now)};
}
function eventStop(b,via,now){
 const r=eventOf(b);if(!r.started||r.closed)throw new HttpError(422,"Cet événement n'est pas en cours.");
 if(r.rep)eventNext(eventRow(r),now);   // the series goes on, with its full length
 q.eventStopped.run(now,r.id);audit(via,"event-stop",`#${r.id}`,r.name);
 loadEvents();eventsTick(now);return {event:eventView(q.eventOne.get(r.id),now)};
}
function eventDelete(b,via){
 const r=eventOf(b);if(!q.eventDelete.run(r.id).changes)throw new HttpError(422,"Seul un événement qui n'a pas commencé se supprime.");
 eventSaid.delete(r.id);slotDrop.run(slotKey(r.id));audit(via,"event-delete",`#${r.id}`,r.name);loadEvents();return {};   // its id may come back on another event
}
function sweepSchedules(now){
 for(const r of q.dueSchedules.all(now)){
  let sent=null;
  try{
   if(now-r.next<=SCHEDULE_LATE){
    const t=JSON.parse(r.target);
    announce({text:r.text,...(t.kind==="camp"?{camp:t.camp}:{}),...(t.kind==="player"?{to:t.id}:{})},"schedule");sent=now;
   }else console.log(`schedule ${r.id}: run of ${new Date(r.next).toISOString()} missed, skipped`);
  }catch(e){console.error(`schedule ${r.id}:`,e.message);}
  const s={kind:r.kind,at:r.at,time:r.time,days:r.days?JSON.parse(r.days):null},next=r.kind==="once"?null:nextRun(s,now);
  const on=next!==null&&(r.until==null||next<=r.until);
  q.scheduleRan.run(on?next:null,sent,on?1:0,r.id);
 }
}

// ---- Activity log and bot report. Kept 14 days, no address: what was done, when, with a screen open or not, and
// from what kind of client.
const ACTIVITY_DAYS=14,NON_BROWSER=0.2;
function uaTag(ua){
 ua=String(ua||"").slice(0,400);
 if(!ua.trim())return "none";
 if(/headless|phantom|puppeteer|playwright|selenium/i.test(ua))return "headless";
 if(/^Mozilla\/5\.0 \(/.test(ua)&&/(Gecko\/|AppleWebKit\/|Firefox\/|Chrome\/|Safari\/)/.test(ua)&&!/bot|crawl|spider|curl|python|wget/i.test(ua))return "browser";
 return (/^[A-Za-z0-9._-]+/.exec(ua)?.[0]||"other").toLowerCase().slice(0,24);
}
// Returns the row's id (to add its reaction delay once the action went through), null when it could not be written.
function logActivity(p,req,kind){
 try{return q.insertActivity.run(p.id,Date.now(),String(kind).replace(/[^\w:.-]/g,"").slice(0,24)||"?",isOnline(p.id)?1:0,uaTag(req.headers["user-agent"])).lastInsertRowid;}
 catch(e){console.error(`activity, player ${p.id}:`,e.message);return null;}
}
const setLag=(row,ms)=>{if(row==null||!Number.isFinite(ms)||ms<0||ms>LAG_MAX)return;try{q.setLag.run(Math.round(ms),row);}catch(e){console.error("activity lag:",e.message);}};
// Reaction delays, measured on the server's clock from what it set off itself; the browser is asked nothing. The cue
// follows from the kind: mailAnswer (the oldest letter waiting), missionReport (the mission's end), draw (midnight, the
// free draw), duel:accept (the challenge); any other action that opened a paid visit: that visit's window.
const LAG_MAX=7*864e5,LAG_CUE={mailAnswer:"mail",missionReport:"mission",draw:"draw","duel:accept":"duel"};
const cueOfKind=k=>LAG_CUE[k]??"visit";
// The letter at the head of the box (the one answered): its slot on the game clock, null when none or when its time
// is unknown (a missing field is no delay). A letter kept behind another could only be answered once it came to the
// head: the route also caps the delay at the time since the player's previous answer.
function mailSince(S){
 const m=S?.mail;if(!m||typeof m!=="object")return null;
 const head=m.letter&&typeof m.letter==="object"?m.letter:Array.isArray(m.queue)?m.queue[0]:null;
 return head&&Number.isFinite(head.t)?head.t:null;
}
// What the state says before the action (brought up to date), then the delay once the action went through.
function cueOf(S){
 const idx=R.curIdx(S),day=(idx-R.hodOf(idx))*R.H;
 return {v:S.vclock,mail:mailSince(S),mission:S.missions?.cur?.end??null,lastVisit:S.lastVisit,day,
  open:Math.max((S.lastVisit+R.XP.visitGap)*R.H,day+R.ECO.nightEnd*R.H)};
}
function lagOf(c,S,b){
 let from=null;
 if(b.type==="mailAnswer")from=c.mail;
 else if(b.type==="missionReport")from=c.mission;
 else if(b.type==="draw"){if(b.pay==="free")from=c.day;}
 else if(S.lastVisit!==c.lastVisit)from=c.open;
 return Number.isFinite(from)&&c.v>=from?(c.v-from)/SPEED:null;
}
const pct=x=>`${Math.round(x*100)} %`;
// Mini-game results as the rules audited them, kept ACTIVITY_DAYS like the actions (score, seconds, errors, flags).
function recordMini(p,a,now=Date.now()){
 try{
  const int=v=>Number.isFinite(v)?Math.round(v):null,flags=Array.isArray(a.flags)?a.flags.filter(f=>typeof f==="string").map(f=>f.slice(0,24)).slice(0,8):[];
  q.insertMini.run(p.id,now,String(a.game??"?").slice(0,16),int(a.score),Number.isFinite(a.secs)?Math.round(a.secs*10)/10:null,int(a.errors),JSON.stringify(flags));
 }catch(e){console.error(`mini-game audit, player ${p.id}:`,e.message);}
}
// Per game: what a full bonus takes, the top of the histogram, and the earliest a score may be sent (the rules'
// pace cap over the time played; null for the debate, which the server paces itself).
const P_=R.PONG_RULES;
const GAMES={
 // full: Infinity for the Débat chrono: its clock runs on right answers, so a good player reaches the top at a human
 // pace; the referee's flags (reflexes, metronome) are what tells a script.
 debate:{full:Infinity,max:R.DEBATE.maxPoints,minSecs:null},
 duel:{full:Infinity,max:R.DEBATE.maxPoints,minSecs:null},   // a duel turn: the Débat chrono against a rival
 pong:{full:Math.ceil(P_.bonusCap/P_.bonusPerReturn),max:P_.maxScore,minSecs:sc=>Math.max(P_.minSeconds,(sc-1)/P_.returnsPerSecond)},
 ...Object.fromEntries(["cortege","epervier"].map(k=>{const m=R.MINI[k];
  return [k,{full:Math.ceil(m.bonusCap/m.bonusRate),max:m.maxScore,minSecs:sc=>Math.max(R.MINI_RULES.minSeconds,(sc-1)/m.perSecond+(m.intro||0)/1000)}];})),
 // The snowball fight is scored by the server's replay (no pace to check); its histogram tops at 160, the "plafond" line.
 snowball:{full:Math.ceil(R.MINI.snowball.bonusCap/R.MINI.snowball.bonusRate),max:R.MINI.snowball.suspect-1,minSecs:null},
};
const HIST_BINS=10,NOT_IMPLAUSIBLE=new Set(["zero_erreur"]);
function gameStats(rows){
 const by={},flags={};
 for(const r of rows){
  (by[r.game]??=[]).push(r);
  let f=[];try{f=JSON.parse(r.flags||"[]");}catch{}
  for(const x of f)flags[x]=(flags[x]||0)+1;
 }
 const games={};
 for(const [k,list] of Object.entries(by)){
  const g=GAMES[k],sc=list.map(r=>r.score).filter(Number.isFinite),n=sc.length,mean=n?sc.reduce((a,b)=>a+b,0)/n:0;
  const cv=n>1&&mean>0?Math.sqrt(sc.reduce((a,v)=>a+(v-mean)**2,0)/n)/mean:null,max=g?.max??Math.max(1,...sc);
  const counts=Array(HIST_BINS).fill(0);for(const v of sc)counts[Math.max(0,Math.min(HIST_BINS-1,Math.floor(v/max*HIST_BINS)))]++;
  const fast=g?.minSecs?list.filter(r=>Number.isFinite(r.secs)&&Number.isFinite(r.score)&&r.score>0&&r.secs<=g.minSecs(r.score)*1.05).length:0;
  games[k]={n:list.length,avg:Math.round(mean*10)/10,max:n?Math.max(...sc):null,capShare:n&&g?sc.filter(v=>v>=g.full).length/n:0,
   cv:cv===null?null:Math.round(cv*1000)/1000,fastShare:list.length?fast/list.length:0,hist:{max,counts}};
 }
 return {games,flags};
}
// The game signals of the bot report: they weigh more than the kind of client and the open screen, which a script
// running in a real Chrome with a stream open evades.
function gameSignals(st){
 let score=0;const reasons=[],all=Object.entries(st.games),n=all.reduce((a,[,g])=>a+g.n,0);
 const cap=all.reduce((a,[,g])=>a+g.capShare*g.n,0)/(n||1);
 // A good player reaches the full bonus too: a small weight (1.7.1), it only adds up with something else.
 if(n>=5&&cap>=0.8){score+=10;reasons.push(`${pct(cap)} des mini-jeux au bonus maximal (${n} parties) : un bon joueur y arrive aussi`);}
 const label=k=>R.MINI[k]?.label??({pong:"Pong",duel:"Duels"}[k]??k);
 const flat=all.filter(([,g])=>g.n>=10&&g.cv!==null&&g.cv<0.1).map(([k])=>k);
 if(flat.length){score+=20;reasons.push(`Scores trop constants (${flat.map(label).join(", ")})`);}
 const fast=all.filter(([k,g])=>GAMES[k]?.minSecs&&g.n>=5&&g.fastShare>0.5).map(([k])=>k);
 if(fast.length){score+=20;reasons.push(`Parties envoyées au plus tôt permis (${fast.map(label).join(", ")})`);}
 const odd=Object.entries(st.flags).filter(([f])=>!NOT_IMPLAUSIBLE.has(f));
 if(odd.length){score+=30;reasons.push(`Résultats invraisemblables : ${odd.map(([f,c])=>`${f.replace(/_/g," ")} ×${c}`).join(", ")}`);}
 return {score,reasons};
}
// Suspicion score, 0 to 100, from the last 14 days of actions and mini-games:
//  game:   +30 an implausibility flag on a mini-game result (too fast, over the cap, a machine's rhythm),
//          +10 80 % or more of at least 5 mini-games at the full bonus (a good player gets there too),
//          +20 scores of one game too constant (coefficient of variation < 0.1 over at least 10 games),
//          +20 most games of a kind sent within 5 % of the earliest moment allowed,
//  client: +20 more than half of the actions sent with no live screen open (a script, not the page),
//          +20 more than 20 % from a client that is not a browser (curl, python-requests, node...),
//          +10 a very active account that never opened the current release's news, out for SEEN_DAYS,
//  timing (reaction delays on the server's clock, against the median of the other players):
//          +20 letters answered within 10 s (median, and 80 % of at least 30), +15 mission reports the same (10),
//          +15 all 8 paid visits every whole day (7 days at least), +15 the day's first visit always within 2 min of
//          its window opening (7 days), +15 no pause over 3 h between 7 h and midnight (7 days),
//          +15 gaps under 2 h too regular (coefficient of variation < 0.15 over at least 30 gaps): a timer, not a hand,
//  +15 more than 25 % of the actions between 1 h and 6 h (game time zone), only along with another signal: a night owl
//      is no bot.
// The bot: alert takes BOT_ALERT points from two families at least: one family alone (a great player, an odd phone,
// a regular life) is never enough. A hint, never a proof: nothing is sanctioned on its own.
const FAST_S=10,OPEN_S=120,PAUSE_H=3,TIMING_DAYS=7,SEEN_DAYS=7,SEEN_ACTIONS=400;
const med=a=>{const s=a.filter(Number.isFinite).sort((x,y)=>x-y);return s.length?s[s.length>>1]:null;};
// The day and wall clock of a time, cached per hour: R.clockOf goes through Intl (~5 µs), and 14 days of a whole game's
// actions are read at once. Within an hour the minutes follow the epoch's (whole-hour offsets, as in Europe/Paris).
const hourCache=new Map();
function wallOf(t){
 const h=Math.floor(t/R.H);let c=hourCache.get(h);
 if(!c){if(hourCache.size>4000)hourCache.clear();const w=R.clockOf(h*R.H);hourCache.set(h,c={day:R.dayKey(h),hour:w.hour,minute:w.minute});}
 const m=c.minute+Math.floor((t-h*R.H)/6e4);return {day:c.day,hour:(c.hour+Math.floor(m/60))%24,minute:m%60};
}
const dur=s=>s<90?`${Math.round(s)} s`:s<5400?`${Math.round(s/60)} min`:`${Math.round(s/3600)} h`;
// The timing of one player over the window: delays per cue (seconds), and per whole day (today and the window's
// first, cut, day aside) the paid visits, the first visit's delay and the longest pause between 7 h and midnight.
function timingOf(rows,now){
 const lags={mail:[],mission:[],draw:[],duel:[],visit:[]},days=new Map();
 const today=wallOf(now).day,first=wallOf(activityCut(now)).day;
 for(const r of rows){
  const c=wallOf(r.t),k=c.day;let d=days.get(k);if(!d)days.set(k,d={visits:0,open:null,mins:[]});
  const m=c.hour*60+c.minute;if(m>=7*60)d.mins.push(m);
  if(r.lag==null||!Number.isFinite(r.lag))continue;
  const cue=cueOfKind(r.kind),s=r.lag/1000;lags[cue].push(s);
  if(cue==="visit"){d.visits++;if(d.open===null)d.open=s;}
 }
 const whole=[...days].filter(([k])=>k!==today&&k!==first).map(([,d])=>d),opens=whole.map(d=>d.open).filter(x=>x!==null);
 const stat=a=>({n:a.length,med:med(a),fast:a.length?a.filter(x=>x<=FAST_S).length/a.length:0});
 const pause=d=>{let g=0,prev=7*60;for(const m of d.mins){g=Math.max(g,m-prev);prev=m;}return Math.max(g,24*60-prev);};
 return {mail:stat(lags.mail),mission:stat(lags.mission),draw:stat(lags.draw),duel:stat(lags.duel),visit:stat(lags.visit),days:whole.length,
  fullDays:whole.filter(d=>d.visits>=R.XP.visitsPerDay).length,openDays:opens.length,openMax:opens.length?Math.max(...opens):null,openMed:med(opens),
  noPauseDays:whole.filter(d=>d.mins.length&&pause(d)<=PAUSE_H*60).length};
}
// The group's habits: per cue, each player's median delay (those with enough of them). A player is compared with the
// others only, so that a script alone on a test server is still measured against nothing (absolute thresholds).
const groupBy=rows=>{const by=new Map();for(const r of rows){let l=by.get(r.player_id);if(!l)by.set(r.player_id,l=[]);l.push(r);}return by;};
let normsCache={t:0,v:null};
function groupNorms(now,timings=null){
 if(!timings&&normsCache.v&&now-normsCache.t<300e3)return normsCache.v;
 if(!timings){timings=new Map();for(const [id,rows] of groupBy(q.activitySince.all(activityCut(now))))timings.set(id,timingOf(rows,now));}
 const v={};
 for(const k of ["mail","mission","open"])v[k]=[...timings].map(([id,t])=>[id,k==="open"?(t.openDays>=3?t.openMed:null):t[k].n>=5?t[k].med:null]).filter(([,x])=>x!==null);
 normsCache={t:now,v};return v;
}
const normOf=(v,k,id)=>med((v?.[k]??[]).filter(([i])=>i!==id).map(([,x])=>x));
function timingSignals(t,norm){
 const out=[],grp=g=>g==null?"pas assez d'autres joueurs pour comparer":`les autres joueurs : ${dur(g)} en médiane`;
 const quick=(k,min,pts,what)=>{const s=t[k],g=norm(k);
  if(s.n>=min&&s.med<=FAST_S&&s.fast>=0.8&&(g==null||s.med<=g/5))out.push([pts,`${what} en ${dur(s.med)} en médiane, ${pct(s.fast)} en moins de ${FAST_S} s sur ${s.n} (${grp(g)}) : une main met plutôt des minutes`]);};
 quick("mail",30,20,"Répond aux lettres");
 quick("mission",10,15,"Lit les rapports de mission");
 const V=R.XP.visitsPerDay;
 if(t.days>=TIMING_DAYS&&t.fullDays===t.days)out.push([15,`${V} visites sur ${V} chaque jour joué (${t.fullDays} jours) : jamais une journée chargée ou une grasse matinée`]);
 const g=norm("open");
 if(t.openDays>=TIMING_DAYS&&t.openMax<=OPEN_S&&(g==null||t.openMax<=g/3))out.push([15,`Première visite du jour toujours moins de ${OPEN_S/60} min après l'ouverture (${t.openDays} jours, au plus ${dur(t.openMax)} ; ${grp(g)})`]);
 if(t.noPauseDays>=TIMING_DAYS)out.push([15,`Aucune pause de plus de ${PAUSE_H} h entre 7 h et minuit sur ${t.noPauseDays} jours : même un passionné mange, travaille ou dort`]);
 return out;
}
// The current release's news never opened by a very active account, out long enough (a new account saw it at sign-up).
function seenHint(p,n,now){
 if(!RELEASE||!RELEASE_AT||now-RELEASE_AT<SEEN_DAYS*864e5||now-p.created<SEEN_DAYS*864e5||n<SEEN_ACTIONS)return null;
 const s=R.releaseOf(p.seen);if(s&&R.cmpRelease(s,RELEASE)>=0)return null;
 const days=Math.floor((now-Math.max(RELEASE_AT,p.created))/864e5);
 return `${s?`Nouveautés vues jusqu'à la ${s} seulement`:"N'a jamais ouvert les nouveautés"} : la ${RELEASE} est sortie il y a ${days} jours, malgré ${n} actions (la page du jeu les affiche d'elle-même au chargement)`;
}
function botReport(p,rows,minis=[],norms=null,now=Date.now(),timing=null){
 const byHour=Array(24).fill(0),n=rows.length,byKind=new Map();let noLive=0,nonBrowser=0,night=0;const gaps=[];
 for(let i=0;i<n;i++){
  const r=rows[i],h=wallOf(r.t).hour;byHour[h]++;
  if(!r.live)noLive++;if(r.ua!=="browser")nonBrowser++;if(h>=1&&h<6)night++;
  let c=byKind.get(r.kind);if(!c)byKind.set(r.kind,c={kind:r.kind,n:0,off:0});c.n++;if(r.ua!=="browser")c.off++;
  if(i)gaps.push((r.t-rows[i-1].t)/1000);
 }
 const sorted=[...gaps].sort((a,b)=>a-b),median=sorted.length?sorted[sorted.length>>1]:null;
 const short=gaps.filter(g=>g<7200),mean=short.length?short.reduce((a,b)=>a+b,0)/short.length:0;
 const cv=short.length>1&&mean>0?Math.sqrt(short.reduce((a,g)=>a+(g-mean)**2,0)/short.length)/mean:null;
 const noLiveShare=n?noLive/n:0,nonBrowserShare=n?nonBrowser/n:0,nightShare=n?night/n:0;
 const games=gameStats(minis),sig=gameSignals(games),reasons=[...sig.reasons],fam=new Set();let score=sig.score;
 if(sig.score)fam.add("jeu");
 const add=(f,pts,why)=>{score+=pts;reasons.push(why);fam.add(f);};
 if(noLiveShare>0.5)add("client",20,`${pct(noLiveShare)} des actions sans écran de jeu ouvert`);
 if(nonBrowserShare>NON_BROWSER){
  const tags=[...new Set(rows.filter(r=>r.ua!=="browser").map(r=>r.ua))].slice(0,3).join(", ");
  add("client",20,`${pct(nonBrowserShare)} des actions hors navigateur (${tags}) : pas de Bâton de feu`);
 }
 const seen=seenHint(p,n,now);if(seen)add("client",10,seen);
 timing??=timingOf(rows,now);
 for(const [pts,why] of timingSignals(timing,k=>normOf(norms,k,p.id)))add("rythme",pts,why);
 if(cv!==null&&short.length>=30&&cv<0.15)add("rythme",15,`Rythme trop régulier (variation ${cv.toFixed(2).replace(".",",")} sur ${short.length} intervalles)`);
 if(nightShare>0.25){
  if(score){score+=15;reasons.push(`${pct(nightShare)} des actions entre 1 h et 6 h, en plus du reste`);}
  else reasons.push(`${pct(nightShare)} des actions entre 1 h et 6 h : un couche-tard, ne compte qu'avec un autre indice`);
 }
 score=Math.min(100,score);const families=[...fam];
 const lagMed=Object.fromEntries(["mail","mission","visit","draw","duel"].map(k=>[k,timing[k].n?{n:timing[k].n,medS:Math.round(timing[k].med)}:null]));
 return {id:p.id,name:p.name,actions14d:n,byHour,noLiveShare,nonBrowserShare,nightShare,medianGapS:median===null?null:Math.round(median),
  gapCv:cv===null?null:Math.round(cv*1000)/1000,score,families,alert:score>=BOT_ALERT&&families.length>=2,lags:lagMed,
  reasons,kinds:[...byKind.values()].sort((a,b)=>b.n-a.n).slice(0,12),games:games.games,gameFlags:games.flags};
}
const activityCut=now=>now-ACTIVITY_DAYS*864e5;
// One player's report, measured against the group (its norms cached a few minutes).
const reportOf=(p,now)=>botReport(p,q.activityOf.all(p.id,activityCut(now)),q.miniOf.all(p.id,activityCut(now)),groupNorms(now),now);
function botsAll(now){
 const by=groupBy(q.activitySince.all(activityCut(now))),mi=groupBy(q.miniSince.all(activityCut(now)));
 const timings=new Map([...by].map(([id,rows])=>[id,timingOf(rows,now)])),norms=groupNorms(now,timings);
 return [...players.values()].map(p=>botReport(p,by.get(p.id)??[],mi.get(p.id)??[],norms,now,timings.get(p.id))).sort((a,b)=>b.score-a.score||b.actions14d-a.actions14d||a.name.localeCompare(b.name,"fr"));
}
// Accounts that look like one person playing both sides, from the duels of the last 30 days: created within 30 min
// of each other and dueling each other, handing over to each other within 2 s again and again (one hand on two
// screens), or one always losing to the other. Across rivals too: one duel a day per pair hides a farm of alts, so
// a player who keeps beating different rivals who barely play (EASY_LOSS points or less), or keeps taking over from
// them within 2 s, is listed with all of them.
const SUSPECT_GAP=2000,EASY_LOSS=2;
// A duel's stored flags: [{side:"c"|"d",name,flags:[...]}].
const flagsOf=d=>{try{const f=JSON.parse(d.flags||"[]");return Array.isArray(f)?f:[];}catch{return [];}};
function duelSuspects(now){
 const pairs=new Map(),byWinner=new Map();
 for(const d of q.duelsSince.all(now-30*864e5)){
  if(d.status==="void")continue;
  const [a,b]=d.challenger<d.defender?[d.challenger,d.defender]:[d.defender,d.challenger],k=a+":"+b;
  let s=pairs.get(k);if(!s)pairs.set(k,s={ids:[a,b],duels:[],fast:0,wins:new Map()});
  s.duels.push(d.id);
  const cT=[d.created,d.c_first,d.c_done].filter(Number.isFinite),dT=[d.d_started,d.d_first].filter(Number.isFinite);
  const fast=cT.some(x=>dT.some(y=>Math.abs(x-y)<SUSPECT_GAP));if(fast)s.fast++;
  if(d.status==="done"&&d.winner!==null){
   s.wins.set(d.winner,(s.wins.get(d.winner)||0)+1);
   const other=d.winner===d.challenger?d.defender:d.challenger,lost=d.winner===d.challenger?d.d_score:d.c_score;
   let w=byWinner.get(d.winner);if(!w)byWinner.set(d.winner,w=[]);
   w.push({id:d.id,other,easy:Number.isFinite(lost)&&lost<=EASY_LOSS,fast});
  }
 }
 const out=[];
 for(const s of pairs.values()){
  const [pa,pb]=s.ids.map(id=>players.get(id));if(!pa||!pb)continue;
  const reasons=[];
  if(Math.abs(pa.created-pb.created)<=30*60e3)reasons.push(`Comptes créés à ${Math.max(1,Math.round(Math.abs(pa.created-pb.created)/60e3))} min d'écart, qui se défient (${s.duels.length} duel${s.duels.length>1?"s":""})`);
  if(s.fast>=2)reasons.push(`Tours enchaînés à moins de 2 s d'écart dans ${s.fast} duels`);
  for(const [w,n] of s.wins){const other=w===pa.id?pb:pa;if(n>=3)reasons.push(`${other.name} a perdu ${n} fois contre ${players.get(w)?.name??"?"} (${s.wins.get(other.id)||0} victoire${(s.wins.get(other.id)||0)>1?"s":""} en retour)`);}
  if(reasons.length)out.push({ids:s.ids,names:[pa.name,pb.name],duels:s.duels,reasons});
 }
 for(const [wid,list] of byWinner){
  const pw=players.get(wid);if(!pw)continue;
  const easy=list.filter(x=>x.easy),fast=list.filter(x=>x.fast),rivals=l=>[...new Set(l.map(x=>x.other))].filter(id=>players.has(id));
  const reasons=[],ea=rivals(easy),fa=rivals(fast);
  if(easy.length>=3&&ea.length>=2)reasons.push(`${pw.name} a gagné ${easy.length} duels contre ${ea.length} rivaux différents qui ont marqué ${EASY_LOSS} points ou moins`);
  if(fast.length>=2&&fa.length>=2)reasons.push(`${pw.name} a pris le relais de ${fa.length} rivaux différents à moins de 2 s d'écart`);
  if(!reasons.length)continue;
  const ids=[wid,...new Set([...ea,...fa])];
  out.push({ids,names:ids.map(id=>players.get(id).name),duels:[...new Set([...easy,...fast].map(x=>x.id))],reasons});
 }
 return out.sort((x,y)=>y.reasons.length-x.reasons.length||y.duels.length-x.duels.length);
}
// Once a minute from the sweep: old activity and mini-game rows, closed duels past a month, the names of deleted
// accounts past a week, and backups the admin interface did not take away.
function chores(now){
 q.purgeActivity.run(activityCut(now));q.purgeMini.run(activityCut(now));
 q.purgeDuels.run(now-30*864e5);q.purgeTombstones.run(now-7*864e5);q.purgeAcks.run(now-ALERT_DAYS*864e5);
 for(const dir of new Set([ADMIN_SOCKET&&dirname(ADMIN_SOCKET),dirname(DB_PATH)].filter(Boolean)))sweepBackups(dir,now);
 try{snowChTick(now);}catch(e){console.error("chores, snow challenges:",e);}
 try{M.purge(now-30*864e5);}catch(e){console.error("chores, market purge:",e);}   // decided offers, dead listings; never trades
}
// Backup copies older than 10 min that nothing took away: cut short by a full disk (its journal too), or left next to
// the database by a stop in the middle of a transfer over the network link.
function sweepBackups(dir,now=Date.now()){
 let names;try{names=readdirSync(dir);}catch(e){if(e.code!=="ENOENT")console.error(`sweeping old backups in ${dir}:`,e.message);return;}
 for(const f of names){
  if(!/^backup-\d+\.db(-journal)?$/.test(f))continue;
  try{const st=lstatSync(join(dir,f));if(st.isFile()&&now-st.mtimeMs>10*60e3)unlinkSync(join(dir,f));}catch{}
 }
}

// ---- Suspension, sign-out, duels.
// An account goes, by its player's hand or from the console: everything that hangs on it goes with it.
function removePlayer(p){
 let after=null;try{after=chat.beforePlayerDelete?.(p.id);}catch(e){console.error("chat, before deleting a player:",e);}
 // The name is kept a day (see the sign-up), and the player's lines leave the public feed with them.
 const now=Date.now();
 // The staff goes back to the urn and their open Bâton duel is void before the rows go (cascade): everyone is told.
 try{if(!releaseBaton(p.id,"deleted"))for(const r of bq.open.all())if(r.challenger===p.id||r.bearer===p.id)voidBaton(bLoad(r),now);}catch(e){console.error("Bâton, deleting a player:",e);}
 // Their open duels are void, as for a suspension, and the rival is told (a challenge still being played was never
 // sent: only its challenger hears). The finished ones stay, for the rival's record and day's counts.
 for(const d of q.openDuelsOf.all(p.id,p.id)){
  try{if(q.duelClose.run("void",now,dayNow(now),d.id,d.status).changes)duelEvent(d,"void",(d.status==="c_play"?[d.challenger]:[d.challenger,d.defender]).filter(id=>id!==p.id));}
  catch(e){console.error(`deleting a player, duel ${d.id}:`,e);}
 }
 try{snowChCancelOf(p.id,now);}catch(e){console.error("snow challenges, deleting a player:",e);}
 db.exec("BEGIN");
 // Their listings and pending offers close with the account (the rows stay for the trade history), both ways.
 const hadListings=M.openCount(p.id)>0;let told=[];
 // Their posters stay on the walls, nameless (« ancien élu »); their day and title rows go.
 try{told=M.removePlayer(p.id);WS.removePlayer(p.id);q.freeMythicsOf.run(p.id);q.deleteSchedulesTo.run(p.id);q.deletePlayer.run(p.id);q.tombstone.run(nameKey(p.name),p.created,now);q.deleteFeedOf.run(p.name);setSetting("playerFloor",String(Math.max(p.id,Number(getSetting("playerFloor"))||0)));db.exec("COMMIT");}catch(e){db.exec("ROLLBACK");throw e;}
 players.delete(p.id);deferred.delete(p.id);soloTurns.delete(p.id);cleanCache.delete(p.id);   // a staff they held is back in the urn
 try{broadcast("feedInit",q.recentFeed.all(40));}catch(e){console.error("feed after deleting a player:",e);}
 try{after?.();}catch(e){console.error("chat, after deleting a player:",e);}
 try{chat.playerDeleted(p.id);}catch(e){console.error("chat, deleted player:",e);}
 for(const c of [...clients])if(c.playerId===p.id)closeStream(c,true);
 mkNew.delete(p.id);if(hadListings)marketBoardChanged();
 {const a=wallAttempts.get(p.id);if(a){clearTimeout(a.timer);wallAttempts.delete(p.id);}}wallChanged();
 if(told.length)marketCast(told,"offer");   // the other side of the listings and offers closed with the account
 publishBoard(true);   // gone from every board at once
}
function closeStreamsOf(id){for(const c of [...clients])if(c.playerId===id)closeStream(c);}
// Voided like a challenge nobody finished: no gauge moves, both players are told.
function voidDuel(d,now){
 if(!q.duelClose.run("void",now,dayNow(now),d.id,d.status).changes)return false;
 duelEvent(d,"void",[d.challenger,d.defender]);return true;
}
// An admin's annulment of a finished duel: what it did to each side (recorded at resolution) is taken back, and it
// no longer counts in anyone's daily wins. A level the duel's XP brought is taken back too.
function annulDuel(d,now){
 if(!q.duelAnnul.run(d.id).changes)throw new HttpError(404,"Duel introuvable ou pas terminé.");
 let fx={};try{fx=JSON.parse(d.fx||"{}")||{};}catch{}
 const reversed=[];
 for(const [side,id] of [["c",d.challenger],["d",d.defender]]){
  const f=fx[side],pl=players.get(id);if(!f||!pl)continue;
  try{
   update(pl,S=>{
    if(!pl.suspended)R.advance(S,now,SPEED,rand,fxOf(pl));   // a suspended clock stays frozen: resync skips the gap on unsuspend
    S.lvl=Math.max(1,S.lvl-Math.max(0,f.lvl||0));S.xp=Math.max(R.xpFloor(S.lvl),S.xp-(f.xp||0));while(S.lvl<100&&S.xp>=R.xpFloor(S.lvl+1))S.lvl++;
    S.moral=R.clamp(S.moral-(f.moral||0));S.energy=R.clamp(S.energy-(f.energy||0));
    S.jn++;S.journal.unshift({n:S.jn,t:S.vclock,k:"duel",text:`Duel contre ${nameOf(side==="c"?d.defender:d.challenger)} annulé par l'organisation : ses effets sont retirés.`,d:{res:"annulled"}});
    if(S.journal.length>40)S.journal.length=40;
   });
   reversed.push(pl.name);
  }catch(e){console.error(`duel ${d.id}: effects NOT reversed for player ${id}`,e);}
 }
 duelEvent(d,"annulled",[d.challenger,d.defender]);
 return {id:d.id,status:"annulled",reversed};
}
function suspend(p,on){
 const now=Date.now();
 if(on===p.suspended)return;
 if(on){
  // The time until now is played, then the clock stops where it is.
  try{update(p,S=>R.advance(S,now,SPEED,rand,fxOf(p)));}catch(e){console.error(`suspend, player ${p.id}:`,e);}
  q.setSuspended.run(1,p.id);p.suspended=true;q.deleteSessionsOf.run(p.id);closeStreamsOf(p.id);deferred.delete(p.id);
  for(const d of q.openDuelsOf.all(p.id,p.id)){try{voidDuel(d,now);}catch(e){console.error(`suspend, duel ${d.id}:`,e);}}
  for(const r of bq.open.all())if(r.challenger===p.id||r.bearer===p.id){try{voidBaton(bLoad(r),now);}catch(e){console.error(`suspend, baton duel ${r.id}:`,e);}}
  try{snowChCancelOf(p.id,now);}catch(e){console.error(`suspend, snow challenges of ${p.id}:`,e);}
  if(M.openCount(p.id))marketBoardChanged();   // their listings leave the board (hidden, not closed)
  {const a=wallAttempts.get(p.id);if(a){clearTimeout(a.timer);wallAttempts.delete(p.id);}}   // a brush stroke in progress pastes nothing
  publishBoard(true);
 }else{
  // Back on the real hour: the suspension is skipped, not played.
  q.setSuspended.run(0,p.id);p.suspended=false;if(M.openCount(p.id))marketBoardChanged();
  update(p,S=>{R.resync(S,now,"suspension");});
 }
}
function playerDetail(p,self=false){
 const S=p.state,now=Date.now();
 return {id:p.id,name:p.name,camp:S.camp,candidate:R.person(S).name,lvl:S.lvl,xp:Math.floor(S.xp),score:R.score(S),form:S.form,sat:S.sat,moral:S.moral,energy:S.energy,hyg:S.hyg,
  fm:S.fm,deaths:S.deaths,idleDeaths:S.idleDeaths??0,lastSeen:p.lastSeen??null,protected:!!p.protected,created:p.created,updated:q.updatedOf.get(p.id)?.updated??null,online:isOnline(p.id),sessions:q.sessionsOf.get(p.id,now).n,pushSubs:q.countSubsOf.get(p.id).n,
  suspended:!!p.suspended,chatMutedUntil:mutedUntil(p.id),wardrobe:wardrobeOf(p),batonDuels:bq.of.all(p.id,p.id).map(r=>{const d=bLoad(r);
   return {id:d.id,mode:d.mode,status:d.status,role:d.challenger===p.id?"challenger":"bearer",vs:nameOf(d.challenger===p.id?d.bearer:d.challenger),created:d.created,
    resolved:d.resolved??null,replayAt:d.replay_at??null,res:d.winner==null?null:d.winner===p.id?"win":"loss",flags:d.fl};}),
  duels:q.lastDuelsOf.all(p.id,p.id).map(d=>{const v=duelView(d,p.id);return {id:v.id,status:v.status,vs:v.vs,role:v.role,created:v.created,res:v.res,flags:flagsOf(d)};}),
  seenVersion:p.seen??null,
  // A moderator's own sheet: no bot report about them, nor their Bâton eligibility (the bots list's rule).
  ...(self?{activity:null,mythicBlock:null,suspects:[]}:{activity:reportOf(p,now),mythicBlock:mythicWhy(p,now)||null,suspects:duelSuspects(now).filter(x=>x.ids.includes(p.id))})};
}
// The admin's summary of a player's cosmetics: the Flamme, the tickets, what they own and wear (names from the catalogue).
function wardrobeOf(p){
 const S=p.state,w=S.wardrobe??{},item=id=>{const it=W.ITEMS?.[id];return {id,name:it?.name??id,kind:it?.kind??null,rarity:it?.rarity??null};};
 return {flame:Math.floor(S.flame?.pts??0),bulletins:w.bulletins??0,confetti:w.confetti??0,draws:w.draws??0,
  own:(Array.isArray(w.own)?w.own:[]).map(item),worn:{outfit:w.worn?.outfit?item(w.worn.outfit):null,object:w.worn?.object?item(w.worn.object):null},
  // What can still be offered (the « give » command): every item of both camps they lack, the mythic aside.
  gifts:Object.entries(W.ITEMS??{}).filter(([id,it])=>it.rarity!=="mythique"&&!(w.own??[]).includes(id)).map(([id,it])=>({id,name:it.name,kind:it.kind,rarity:it.rarity,pool:it.pool})),
  baton:q.mythicOf.get(MYTHIC)?.player_id===p.id};
}
function mutedUntil(id){try{return chat.admin.mutedUntil(id)??null;}catch{return null;}}
function renamePlayer(p,raw){
 const name=cleanName(raw);
 if(!NAME_RE.test(name))throw new HttpError(400,"Pseudo : 3 à 20 caractères (lettres, chiffres, espace, . _ -).");
 if(reservedName(name))throw new HttpError(400,"Ce pseudo est réservé à l'organisation.");
 const row=q.playerByKey.get(nameKey(name));if(row&&row.id!==p.id)throw new HttpError(409,"Ce pseudo est déjà pris.");
 try{q.rename.run(name,nameKey(name),p.id);}catch(e){if(/UNIQUE/i.test(e.message))throw new HttpError(409,"Ce pseudo est déjà pris.");throw e;}
 const old=p.name;p.name=name;pushMe(p);publishBoard();
 return {name,old};
}
// VACUUM INTO writes a consistent copy while the game runs, next to the socket so only the admin side can read it.
// Through the network link (adminlink.mjs) it goes next to the database instead, and the link streams then deletes it.
function backup(b){
 const link=!!adminActor.getStore()?.link;
 if(!link&&!ADMIN_SOCKET)throw new HttpError(400,"Socket d'administration désactivé.");
 const path=join(link?dirname(DB_PATH):dirname(ADMIN_SOCKET),`backup-${Date.now()}.db`);
 // Created 0600 from the start (no window where another user could open it), then the usual mask is put back.
 const mask=process.umask(0o177);
 try{db.prepare("VACUUM INTO ?").run(path);}
 catch(e){
  // A copy cut short (a full disk, most often) goes at once with its journal, and the admin reads why.
  for(const f of [path,path+"-journal"])try{unlinkSync(f);}catch{}
  console.error("backup:",e);
  const full=/SQLITE_FULL|ENOSPC|disk is full/i.test(`${e?.code} ${e?.errcode} ${e?.errstr} ${e?.message}`);
  throw new HttpError(507,full?`Sauvegarde impossible : le volume ${link?"des données":"du socket d'administration"} est plein.`:"Sauvegarde impossible : la copie de la base a échoué (voir les journaux de l'API).");
 }
 finally{process.umask(mask);}
 try{chmodSync(path,0o600);}catch{}
 const out={path,bytes:statSync(path).size};
 if(b.vapid===true){try{out.vapid=JSON.parse(readFileSync(VAPID_FILE,"utf8"));}catch{}}
 return out;
}
const regOpen=()=>REG_OPEN&&!!INVITE;
// What needs the admin's eye, for the console's "À traiter": reported chat messages, duel turns the anti-cheat
// flagged, players whose bot score reaches BOT_ALERT, suspect duel groups. Each has a stable key; alerts-ack files keys
// away (for ALERT_DAYS, on every device) so they stop counting. The bot report is the costly part: computed at most
// every 30 s, however many consoles ask.
const BOT_ALERT=50,ALERT_DAYS=30,ALERT_KEY=/^(?:(?:chat|duel|bot|suspect|baton):[0-9][0-9-]{0,60}|abandoned:[0-9]{1,6}|mythic:[a-z]{1,20}:[0-9]{1,15})$/;
let botsCache={t:0,bots:[],suspects:[]};
// Looks abandoned: deaths in a row of lives never played AND no connection for days, the two together. Only ever shown:
// nothing is deleted on its own. skip: a moderator's own account.
const ABANDON_DEATHS=3,ABANDON_DAYS=5;
function abandonedAll(now,skip=null){
 const on=onlineIds(),cut=now-ABANDON_DAYS*864e5;
 return [...players.values()].filter(p=>p.id!==skip&&!p.protected&&!p.ignored&&!on.has(p.id)&&(p.state.idleDeaths??0)>=ABANDON_DEATHS&&(p.lastSeen??now)<cut).sort((a,b)=>a.lastSeen-b.lastSeen);
}
function alertsAll(now,all=false,skip=null){
 if(now-botsCache.t>30e3)botsCache={t:now,bots:botsAll(now),suspects:duelSuspects(now)};
 const items=[],cut=s=>String(s??"").slice(0,140);
 for(const m of chat.admin.reports())items.push({key:`chat:${m.id}`,kind:"chat",t:m.t,ref:m.id,ids:[m.authorId],
  title:`Message de ${m.author} signalé ${m.reports} fois`,detail:cut(m.text||(m.media?"[image]":""))});
 for(const d of q.flaggedDuels.all(now-ALERT_DAYS*864e5)){
  const f=flagsOf(d);if(!f.length||!players.has(f[0].side==="d"?d.defender:d.challenger))continue;   // the flagged account was deleted: nothing left to act on
  items.push({key:`duel:${d.id}`,kind:"duel",t:d.created,ref:f[0].side==="d"?d.defender:d.challenger,duel:d.id,ids:[d.challenger,d.defender],title:`Duel #${d.id} signalé par l'anti-triche`,
   detail:cut(f.map(x=>`${x.name} (${(x.flags||[]).join(", ")})`).join(" · "))});
 }
 for(const b of botsCache.bots)if(b.alert)items.push({key:`bot:${b.id}`,kind:"bot",t:null,ref:b.id,ids:[b.id],
  title:`${b.name} : score de bot ${b.score}/100`,detail:cut(b.reasons.slice(0,2).join(" · "))});
 for(const s of botsCache.suspects)items.push({key:`suspect:${[...s.ids].sort((x,y)=>x-y).join("-")}`.slice(0,68),kind:"suspect",t:null,ref:s.ids[0],ids:s.ids,
  title:`Duels suspects : ${s.names.join(" · ")}`,detail:cut(s.reasons[0])});
 // A mythic win is rare enough to deserve a look (account age at the win, bot score as it stands).
 for(const m of q.mythics.all()){const p=players.get(m.player_id);if(!p)continue;const b=botsCache.bots.find(x=>x.id===p.id);
  items.push({key:`mythic:${m.item}:${p.id}`,kind:"mythic",t:m.t,ref:p.id,ids:[p.id],title:`${p.name} a gagné le Bâton de feu`,
   detail:`Flamme ${Math.floor(p.state.flame?.pts??0)} · compte de ${Math.floor((m.t-p.created)/864e5)} jours · score de bot ${b?.score??"?"}/100`});}
 // A Bâton duel the anti-cheat held: nothing moves until it is judged (baton-judge).
 for(const r of bq.held.all()){const d=bLoad(r),f=d.fl[0];
  items.push({key:`baton:${d.id}`,kind:"baton",t:d.resolved??d.created,ref:f?.side==="b"?d.bearer:d.challenger,baton:d.id,ids:[d.challenger,d.bearer],
   title:`Duel du Bâton à valider : ${nameOf(d.challenger)} contre ${nameOf(d.bearer)}`,detail:cut(d.fl.map(x=>`${x.name}, manche ${x.n+1} (${(x.flags||[]).join(", ")})`).join(" · "))});}
 const acked=new Set(q.acks.all().map(r=>r.key));
 // One line for them all. Filed away at N accounts, it stays so until there are more than N.
 const gone=abandonedAll(now,skip).length;
 if(gone){
  const key=`abandoned:${gone}`,seen=Math.max(0,...[...acked].filter(k=>k.startsWith("abandoned:")).map(k=>Number(k.slice(10))).filter(Number.isFinite));
  items.push({key,kind:"abandoned",t:null,ref:null,ids:[],title:`${gone} compte${gone>1?"s semblent abandonnés":" semble abandonné"}`,detail:`${ABANDON_DEATHS} morts d'affilée sans jouer et ${ABANDON_DAYS} jours sans connexion. Rien n'est supprimé tout seul.`});
  if(gone<=seen)acked.add(key);
 }
 return {items:all?items:items.filter(x=>!acked.has(x.key)),acked:items.filter(x=>acked.has(x.key)).length};
}
const feedRenamed=db.prepare("UPDATE feed SET player=? WHERE player=?");
const limitOf=(v,def,max)=>Number.isSafeInteger(v)&&v>0?Math.min(v,max):def;

async function adminCommand(b){
 const via=b.via==="web"?"web":"cli",cmd=b.cmd,now=Date.now();
 // A moderator never acts on their own account, messages or duels, nor sees the alerts and reports about them.
 const self=Number.isSafeInteger(b.self)?b.self:null,mine=id=>self!==null&&id===self;
 const notSelf=id=>{if(mine(id))throw new HttpError(403,"Action impossible sur ton propre compte.");};
 // Nor on an account the owner protected: signed by a moderator, every command that reaches a player stops here.
 const byMod=self!==null||!!adminActor.getStore()?.by;
 const notLocked=id=>{if(byMod&&players.get(id)?.protected)throw new HttpError(403,"Compte protégé par l'organisateur.");};
 // Nor on another moderator's account (the owner may): admin/server.mjs sends their ids, never the page. Every command
 // that names a player (target) or touches what a player owns (guard: duels, chat messages, feed lines) checks it.
 const notMod=id=>{if(byMod&&Array.isArray(b.mods)&&b.mods.includes(id))throw new HttpError(403,"Action impossible sur le compte d'un modérateur.");};
 const guard=id=>{notSelf(id);notLocked(id);notMod(id);};
 const target=()=>{const p=who(b);guard(p.id);return p;};
 if(cmd==="list")return {players:q.listPlayers.all().map(r=>{const p=players.get(r.id);
  return {id:r.id,name:r.name,camp:p?.state.camp??null,lvl:p?.state.lvl??null,created:r.created,updated:r.updated,lastSeen:p?.lastSeen??null,online:isOnline(r.id),suspended:!!r.suspended,chatMutedUntil:mutedUntil(r.id)};})};
 if(cmd==="stats"){
  const on=onlineIds(),active=s=>new Set([...q.activeSince.all(s).map(r=>r.id),...on]).size;
  let chatStats={};try{chatStats=chat.admin.stats();}catch(e){console.error("chat stats:",e);}
  return {name:SERVER_NAME,players:players.size,online:on.size,active24h:active(now-864e5),active7d:active(now-7*864e5),pushSubs:q.countSubs.get().n,version:VERSION,release:RELEASE,
   uptimeS:Math.round(process.uptime()),dbBytes:Number(db.prepare("SELECT page_count*page_size AS n FROM pragma_page_count(),pragma_page_size()").get().n),
   event:{mode:EVENT_MODE,current:eventNow()},registrations:{open:regOpen()},suspended:[...players.values()].filter(p=>p.suspended).length,chat:chatStats,chatRooms:chatRooms()};
 }
 if(cmd==="player"){const p=who(b);return {player:playerDetail(p,mine(p.id))};}
 if(cmd==="player-delete"){
  const p=target();
  if(b.confirm!==p.name)throw new HttpError(400,"Retape le pseudo exact pour confirmer.");
  if(p.protected)throw new HttpError(409,"Compte protégé : retire d'abord la protection.");
  removePlayer(p);
  audit(via,cmd,p.name,"Compte supprimé");console.log(`admin: player ${p.id} deleted`);
  return {name:p.name};
 }
 // The owner's alone, like mythic-reset: a signed request is refused here too.
 if(cmd==="player-protect"){
  if(byMod)throw new HttpError(403,"Réservé à l'organisateur.");
  if(typeof b.on!=="boolean")throw new HttpError(400,"on : true ou false.");
  const p=who(b);q.setProtected.run(b.on?1:0,p.id);p.protected=b.on;
  audit(via,cmd,p.name,b.on?"Compte protégé":"Protection retirée");
  return {name:p.name,protected:p.protected};
 }
 // A gift from the organisation (the moderators' « give » right): levels (up only, through the game's own XP rule, so
 // the hand-over and the legend happen as if earned), bulletins (up to the usual 9999), any item of either camp but the
 // mythic, which is only ever won. Nothing tells the player: their screen just shows it.
 if(cmd==="give"){
  const p=target(),has=k=>b[k]!==undefined&&b[k]!==null,S0=p.state;
  if(!has("lvl")&&!has("bulletins")&&!has("item"))throw new HttpError(400,"Rien à offrir : lvl, bulletins ou item.");
  if(has("lvl")){
   if(!Number.isSafeInteger(b.lvl)||b.lvl<2||b.lvl>100)throw new HttpError(400,"Niveau : un nombre entier de 2 à 100.");
   if(b.lvl<=S0.lvl)throw new HttpError(409,`${p.name} est déjà au niveau ${S0.lvl}.`);
  }
  if(has("bulletins")){
   if(!Number.isSafeInteger(b.bulletins)||b.bulletins<1||b.bulletins>999)throw new HttpError(400,"Bulletins : un nombre entier de 1 à 999.");
   if((S0.wardrobe?.bulletins??0)>=9999)throw new HttpError(409,`${p.name} a déjà le maximum de bulletins (9999).`);
  }
  const it=has("item")?(typeof b.item==="string"&&Object.hasOwn(W.ITEMS,b.item)?W.ITEMS[b.item]:null):undefined;
  if(it===null)throw new HttpError(404,"Objet inconnu.");
  if(it&&it.rarity==="mythique")throw new HttpError(403,"Cet objet ne s'offre pas : il se gagne.");
  if(it&&S0.wardrobe.own.includes(b.item))throw new HttpError(409,`${p.name} a déjà ${it.name}.`);
  if(has("wear")&&typeof b.wear!=="boolean")throw new HttpError(400,"wear : true ou false.");
  const done=[];
  update(p,S=>{
   if(has("lvl")){const from=S.lvl;R.addXp(S,R.xpFloor(b.lvl)-S.xp);done.push(`niveau ${from} → ${S.lvl}`);}
   if(has("bulletins")){const w=S.wardrobe,n=Math.min(9999,w.bulletins+b.bulletins)-w.bulletins;w.bulletins+=n;done.push(`+${n} bulletin${n>1?"s":""}`);}
   if(it){S.wardrobe.own.push(b.item);if(b.wear===true)S.wardrobe.worn[it.kind]=b.item;done.push(`${it.kind==="outfit"?"tenue":"objet"} « ${it.name} »${b.wear===true?` (${it.kind==="outfit"?"portée":"porté"})`:""}`);}
  });
  audit(via,cmd,p.name,`Offert : ${done.join(", ")}`);
  return {name:p.name,done,lvl:p.state.lvl,bulletins:p.state.wardrobe.bulletins};
 }
 if(cmd==="abandoned-list"){
  const bearer=q.mythicOf.get(MYTHIC)?.player_id;
  return {items:abandonedAll(now,self).map(p=>({id:p.id,name:p.name,camp:p.state.camp,lastSeen:p.lastSeen,idleDeaths:p.state.idleDeaths,best:p.state.best,flame:Math.floor(p.state.flame?.pts??0),baton:p.id===bearer}))};
 }
 if(cmd==="abandoned-ignore"){
  const p=target();q.setIgnored.run(1,p.id);p.ignored=true;
  audit(via,cmd,p.name,"Ignoré dans les comptes abandonnés");
  return {name:p.name};
 }
 if(cmd==="announce"){if(b.to!=null)notLocked(adminTarget(b.to,b.to).id);return announce(b,via);}
 if(cmd==="unlock"){
  const p=target(),cleared=unlockName(nameKey(p.name));
  audit(via,cmd,p.name,`${cleared} compteur(s) effacé(s)`);
  console.log(`admin: login counters cleared for player ${p.id}`);
  return {name:p.name,cleared};
 }
 if(cmd==="reset-password"){
  const p=target();
  if(typeof b.password!=="string"||b.password.length<8||b.password.length>200)throw new HttpError(400,"Mot de passe : 8 à 200 caractères.");
  const pass=await hashPassword(b.password);
  if(!players.has(p.id))throw new HttpError(404,"Ce joueur a supprimé son compte entre-temps.");
  // Every device is signed out: whoever knew the old password (or held a session) is out as well.
  db.exec("BEGIN");
  try{q.setPass.run(pass,p.id);q.deleteSessionsOf.run(p.id);db.exec("COMMIT");}catch(e){db.exec("ROLLBACK");throw e;}
  closeStreamsOf(p.id);
  const cleared=unlockName(nameKey(p.name));
  audit(via,cmd,p.name,"Mot de passe réinitialisé, sessions fermées");
  console.log(`admin: password reset for player ${p.id}, sessions revoked`);
  return {name:p.name,cleared};
 }
 if(cmd==="signout"){
  const p=target();q.deleteSessionsOf.run(p.id);closeStreamsOf(p.id);
  audit(via,cmd,p.name,"Déconnecté partout");
  return {name:p.name};
 }
 if(cmd==="rename"){
  const p=target(),r=renamePlayer(p,b.newName);
  // The player's lines in the feed follow the new name (a protected author stays so, a deleted one takes them along).
  try{if(feedRenamed.run(r.name,r.old).changes)broadcast("feedInit",q.recentFeed.all(40));}catch(e){console.error("feed after a rename:",e);}
  audit(via,cmd,r.name,`Ancien pseudo : ${r.old}`);console.log(`admin: player ${p.id} renamed`);
  return r;
 }
 if(cmd==="suspend"){
  if(typeof b.on!=="boolean")throw new HttpError(400,"on : true ou false.");
  const p=target();suspend(p,b.on);
  audit(via,cmd,p.name,b.on?"Compte suspendu":"Suspension levée");console.log(`admin: player ${p.id} ${b.on?"suspended":"reinstated"}`);
  return {name:p.name,suspended:p.suspended};
 }
 if(cmd==="schedule-list")return {schedules:q.schedules.all().map(scheduleView)};
 if(cmd==="schedule-add"){if(b.target?.kind==="player")notLocked(adminTarget(b.target.id,b.target.name).id);return scheduleAdd(b,via);}
 if(cmd==="schedule-delete"||cmd==="schedule-toggle"){
  const r=Number.isSafeInteger(b.id)&&q.schedule.get(b.id);if(!r)throw new HttpError(404,"Annonce planifiée introuvable.");
  {const t=JSON.parse(r.target);if(t.kind==="player")notLocked(t.id);}
  if(cmd==="schedule-delete"){q.deleteSchedule.run(r.id);audit(via,cmd,`#${r.id}`,r.text);return {};}
  if(typeof b.enabled!=="boolean")throw new HttpError(400,"enabled : true ou false.");
  // Switched back on: the next run is counted from now (a past date can no longer be sent).
  const next=b.enabled?nextRun({kind:r.kind,at:r.at,time:r.time,days:r.days?JSON.parse(r.days):null},now):r.next;
  if(b.enabled&&(next===null||(r.until!=null&&next>r.until)))throw new HttpError(400,"Plus aucun envoi possible pour cette annonce.");
  q.scheduleToggle.run(b.enabled?1:0,next,r.id);audit(via,cmd,`#${r.id}`,b.enabled?"Activée":"Désactivée");
  return {};
 }
 if(cmd==="announce-history")return {items:q.announces.all().map(r=>({t:r.t,via:r.via,by:r.actor??null,target:r.target,text:r.detail}))};
 if(cmd==="feed-list")return {items:q.recentFeed.all(limitOf(b.limit,50,200))};
 if(cmd==="feed-delete"){
  const line=Number.isSafeInteger(b.id)&&q.feedAuthor.get(b.id);
  if(line){const id=q.playerByKey.get(nameKey(line.player))?.id;notLocked(id);notMod(id);}
  if(!Number.isSafeInteger(b.id)||!q.deleteFeed.run(b.id).changes)throw new HttpError(404,"Ligne du fil introuvable.");
  broadcast("feedInit",q.recentFeed.all(40));audit(via,cmd,`#${b.id}`,"Ligne du fil supprimée");
  return {};
 }
 if(cmd==="duels-list")return {items:q.openDuels.all().map(d=>({id:d.id,status:d.status,challenger:nameOf(d.challenger),defender:nameOf(d.defender),created:d.created,expires:d.expires??null,flags:flagsOf(d)}))};
 // Read-only: the recent snowball challenges, the defender's score and the flags of their fight (counted 0 when a bot's).
 if(cmd==="snow-challenges")return {items:snowCh.recent(limitOf(b.limit,50,200)).map(r=>({id:r.id,challenger:nameOf(r.challenger),defender:nameOf(r.defender),
  score:r.score,dScore:r.dScore,rawScore:r.dRaw,status:r.status,created:r.created,expires:r.expires,closed:r.closed,winner:r.status==="done"&&r.winner!==null?nameOf(r.winner):null,dFlags:r.dFlags??[]}))};
 // The Brocante, read-only: the latest trades, the open listings (with their pending offers) and the pairs of players who
 // traded at least twice in 30 days. Same network is a yes/no: never an address nor a fingerprint.
 if(cmd==="market-list"){
  const who=id=>({name:nameOf(id),camp:players.get(id)?.state.camp??null});
  const named=g=>g&&Array.isArray(g.items)?{...g,names:g.items.map(i=>W.ITEMS[i]?.name??i)}:g;   // the console shows names, not ids
  const trades=M.recent(limitOf(b.limit,50,200)).map(t=>({id:t.id,created:t.created,a:who(t.a_id),b:who(t.b_id),aGave:named(t.a_gave),bGave:named(t.b_gave),sameNet:!!t.same_net}));
  const listings=M.openListings().map(l=>({id:l.id,created:l.created,author:who(l.player_id),give:named(l.give),want:named(l.want),offers:M.pendingOffersOn(l.id).length}));
  const byPair=new Map();
  for(const t of M.tradesSince(now-30*864e5)){
   const k=t.a_id<t.b_id?`${t.a_id}:${t.b_id}`:`${t.b_id}:${t.a_id}`,e=byPair.get(k)??{a:who(Math.min(t.a_id,t.b_id)),b:who(Math.max(t.a_id,t.b_id)),n:0,sameNet:false};
   e.n++;if(t.same_net)e.sameNet=true;byPair.set(k,e);
  }
  const pairs=[...byPair.values()].filter(e=>e.n>=2).sort((x,y)=>y.n-x.n).slice(0,20);
  return {trades,listings,pairs};
 }
 // The Nuit du collage, read-only: the last 30 nights, today's colleurs and volunteers, the walls and their counts, the
 // title worn now. Names only: never an id, an address or a fingerprint.
 if(cmd==="wall-list"){
  const cells=WS.cells(now),active=WS.active(dayNow(now)),t=WS.title(now),tp=t&&players.get(t.playerId);
  return {nights:WS.history(30),walls:WL.wallCount(cells),counts:wallCounts(cells,now),active,volunteers:WL.volunteerCounts(active),title:tp?{name:tp.name,camp:tp.state.camp}:null};
 }
 if(cmd==="market-withdraw"){
  const l=Number.isSafeInteger(b.id)&&M.listing(b.id);
  if(!l||l.status!=="open")throw new HttpError(404,"Annonce introuvable ou déjà fermée.");
  guard(l.player_id);
  const offerers=M.pendingOffersOn(l.id).map(o=>o.player_id);
  if(!M.adminWithdraw(l.id))throw new HttpError(404,"Annonce introuvable ou déjà fermée.");
  const author=players.get(l.player_id);
  if(author){
   try{update(author,S=>{R.logEntry(S,"market","Ton annonce a été retirée par l'organisation.",{listing:l.id});});}catch(e){console.error(`market: journal line not written for ${author.id}`,e);}
   marketCast([author.id,...offerers],"mine");
  }
  marketBoardChanged();
  audit(via,cmd,nameOf(l.player_id),`Annonce #${l.id} retirée (${giveText(l.give)})`);
  return {};
 }
 if(cmd==="duel-cancel"){
  const d=Number.isSafeInteger(b.id)&&q.duel.get(b.id);
  if(d){guard(d.challenger);guard(d.defender);}
  if(!d||!OPEN_DUEL.has(d.status)||!voidDuel(d,now))throw new HttpError(404,"Duel introuvable ou déjà terminé.");
  audit(via,cmd,`#${d.id}`,`${nameOf(d.challenger)} contre ${nameOf(d.defender)}`);
  return {};
 }
 if(cmd==="duel-annul"){
  const d=Number.isSafeInteger(b.id)&&q.duel.get(b.id);
  if(!d||d.status!=="done")throw new HttpError(404,"Duel introuvable ou pas terminé.");
  guard(d.challenger);guard(d.defender);
  const r=annulDuel(d,now);
  audit(via,cmd,`#${d.id}`,`${nameOf(d.challenger)} contre ${nameOf(d.defender)} : effets annulés${r.reversed.length?" ("+r.reversed.join(", ")+")":""}`);
  return r;
 }
 if(cmd==="invite-get")return {invite:INVITE,source:INVITE_SOURCE,open:regOpen()};
 if(cmd==="invite-regenerate"){
  INVITE="politigo-"+crypto.randomBytes(12).toString("base64url");setSetting("invite",INVITE);INVITE_SOURCE="admin";
  audit(via,cmd,"","Nouveau code d'invitation");console.log("admin: invite code regenerated");
  return {invite:INVITE};
 }
 if(cmd==="registrations-set"){
  if(typeof b.open!=="boolean")throw new HttpError(400,"open : true ou false.");
  REG_OPEN=b.open;setSetting("registrations",b.open?"open":"closed");audit(via,cmd,"",b.open?"Inscriptions ouvertes":"Inscriptions fermées");
  return {open:regOpen()};
 }
 if(cmd==="events-list")return {types:E.eventCatalogue(),games:E.EVENT_GAMES,reminds:E.EVENT_REMINDS,tokens:E.EVENT_TOKENS,items:q.eventsAll.all().map(r=>eventView(r,now))};
 if(cmd==="event-preview")return eventPreview(b,now);
 if(cmd==="event-save")return eventSave(b,via,now,byMod);
 if(cmd==="event-start")return eventStart(b,via,now);
 if(cmd==="event-stop")return eventStop(b,via,now);
 if(cmd==="event-delete")return eventDelete(b,via);
 if(cmd==="event-set"){
  if(!R.EVENT_MODES.includes(b.mode))throw new HttpError(400,`Mode : ${R.EVENT_MODES.join(", ")}.`);
  EVENT_MODE=b.mode;setSetting("event",b.mode);
  try{snowChTick(now);}catch(e){console.error("event-set, snow challenges:",e);}   // the theme cut: open challenges go at once
  // Every open screen switches at once.
  for(const id of onlineIds()){const p=players.get(id);if(p)pushMe(p);}
  audit(via,cmd,"",`Événement : ${b.mode}`);console.log(`admin: seasonal event mode ${b.mode}`);
  return {event:{mode:EVENT_MODE,current:eventNow()}};
 }
 if(cmd==="backup"){const r=backup(b);audit(via,cmd,"",`${r.bytes} octets${r.vapid?", avec vapid.json":""}`);return r;}
 // The console's automatic backups live in its own volume: what they do is told here, in the one admin log. Not on the page's list of commands.
 if(cmd==="backup-note"){if(self!==null||adminActor.getStore()?.by)throw new HttpError(403,"Réservé à l'organisateur.");audit(via,cmd,"",b.detail);return {};}
 const notMine=s=>!s.ids.some(mine);
 if(cmd==="bots")return {items:botsAll(now).filter(r=>!mine(r.id)),suspects:duelSuspects(now).filter(notMine)};
 if(cmd==="duels-suspects")return {suspects:duelSuspects(now).filter(notMine)};
 // An alert about a protected account is the owner's to file away: a moderator sees it without the button.
 if(cmd==="alerts"){const r=alertsAll(now,false,self);
  return !byMod?r:{...r,items:r.items.filter(x=>!x.ids.some(mine)).map(x=>x.ids.some(id=>players.get(id)?.protected)?{...x,noAck:true}:x)};}
 if(cmd==="alerts-ack"){
  if(!Array.isArray(b.keys)||!b.keys.length||b.keys.length>50||!b.keys.every(k=>typeof k==="string"&&ALERT_KEY.test(k)))throw new HttpError(400,"keys : 1 à 50 clés d'alerte.");
  const every=alertsAll(now,true).items,titles=new Map(every.map(x=>[x.key,x.title]));
  if(self!==null){const about=new Set(every.filter(x=>x.ids.some(mine)).map(x=>x.key));if(b.keys.some(k=>about.has(k)))throw new HttpError(403,"Action impossible sur ton propre compte.");}
  if(byMod){const locked=new Set(every.filter(x=>x.ids.some(id=>players.get(id)?.protected)).map(x=>x.key));if(b.keys.some(k=>locked.has(k)))throw new HttpError(403,"Compte protégé par l'organisateur.");}
  // The count filed away is never above the real one, or it would hide the next accounts.
  const gone=abandonedAll(now,self).length;
  for(const k of b.keys)q.ack.run(k.startsWith("abandoned:")?`abandoned:${Math.min(Number(k.slice(10)),gone)}`:k,now);
  audit(via,cmd,"",`${b.keys.length} alerte(s) marquée(s) comme vue(s) : ${b.keys.map(k=>titles.get(k)??k).join(" · ")}`);
  return {acked:b.keys.length};
 }
 if(cmd==="chat-feed")return {items:chat.admin.feed({before:b.before,limit:b.limit,room:b.room})};
 if(cmd==="chat-reports")return {items:chat.admin.reports().filter(m=>!mine(m.authorId))};
 if(cmd==="chat-delete"){
  if(Number.isSafeInteger(b.id))guard(chat.admin.authorOf(b.id));
  if(!Number.isSafeInteger(b.id)||!chat.admin.deleteMessage(b.id))throw new HttpError(404,"Message introuvable.");
  audit(via,cmd,`#${b.id}`,"Message supprimé");return {};
 }
 if(cmd==="chat-media"){
  const m=typeof b.id==="string"&&chat.admin.media?.(b.id);if(!m)throw new HttpError(404,"Image introuvable.");
  return {type:m.type,data:m.data};
 }
 if(cmd==="chat-set"){
  const keys=["global","camp"].filter(k=>k in b);
  if(!keys.length||!keys.every(k=>typeof b[k]==="boolean"))throw new HttpError(400,"global et/ou camp : true ou false.");
  for(const k of keys){
   CHAT[k]=b[k];setSetting(`chat_${k}`,b[k]?"on":"off");
   audit(via,cmd,"",`Chat ${k==="global"?"pour tous":"de camp"} ${b[k]?"activé":"désactivé"}`);
  }
  // Every open screen shows or hides the chat at once.
  for(const id of onlineIds()){const p=players.get(id);if(p)pushMe(p);}
  console.log(`admin: chat rooms global ${CHAT.global?"on":"off"}, camp ${CHAT.camp?"on":"off"}`);
  return {chat:chatRooms()};
 }
 if(cmd==="chat-mute"){
  // An empty or missing duration is refused, not read as 0 (which gives the chat back).
  const p=target(),h=typeof b.hours==="number"?b.hours:typeof b.hours==="string"&&b.hours.trim()?Number(b.hours):NaN;
  if(!Number.isFinite(h)||h<0||h>24*365)throw new HttpError(400,"Durée : 0 à 8760 heures (0 rétablit le chat).");
  const until=h>0?now+Math.round(h*R.H):null;chat.admin.mute(p.id,until);
  audit(via,cmd,p.name,until?`Chat coupé ${h} h`:"Chat rétabli");
  return {name:p.name,until};
 }
 if(cmd==="audit")return {items:auditRead(limitOf(b.limit,100,500))};
 // The owner's alone (admin/server.mjs keeps it out of every moderator's reach; a signed request is refused here too):
 // the staff goes back to the urn and leaves its bearer's wardrobe.
 if(cmd==="mythic-reset"){
  if(self!==null||adminActor.getStore()?.by)throw new HttpError(403,"Réservé à l'organisateur.");
  const row=q.mythicOf.get(MYTHIC);if(!row)throw new HttpError(404,"Le Bâton de feu est déjà dans l'urne.");
  const p=players.get(row.player_id);releaseBaton(row.player_id,"reset",via);
  return {name:p?.name??null};
 }
 // A held Bâton duel (the anti-cheat flagged a part): accepted, its result applies as it stands; rejected, it is annulled.
 if(cmd==="baton-judge"){
  const d=Number.isSafeInteger(b.id)&&bLoad(bq.get.get(b.id));
  if(d){guard(d.challenger);guard(d.bearer);}
  if(!d||d.status!=="held")throw new HttpError(404,"Duel du Bâton introuvable ou pas en attente.");
  if(typeof b.accept!=="boolean")throw new HttpError(400,"accept : true ou false.");
  const label=`${nameOf(d.challenger)} contre ${nameOf(d.bearer)}`;
  if(!b.accept){
   d.status="annulled";d.resolved=now;bSave(d);batonChanged(d);
   for(const id of [d.challenger,d.bearer])notify(id,{title:"PolitiGo",body:"Le duel pour le Bâton de feu a été annulé par l'organisation.",tag:"baton",url:"/"});
   audit(via,cmd,`#${d.id}`,`${label} : annulé, rien ne bouge`);
   return {id:d.id,status:d.status};
  }
  if(q.mythicOf.get(MYTHIC)?.player_id!==d.bearer)throw new HttpError(409,"Le Bâton n'est plus chez ce porteur.");
  batonResolve(d,now,true);
  audit(via,cmd,`#${d.id}`,`${label} : validé, ${d.winner===d.challenger?"le Bâton change de mains":"défense réussie"}`);
  return {id:d.id,status:d.status,winner:nameOf(d.winner)};
 }
 throw new HttpError(400,"Commande inconnue.");
}
// One admin command, as the socket or the network link received it: the same actor (by, and self/mods/via inside b),
// the same answer object. link: the command came through the network link (a backup then goes next to the database).
function runAdmin(b,link=false){
 // A moderator (web console): their name signs the log, and their own player account is out of their reach (self).
 const by=typeof b.by==="string"&&b.by.trim()?b.by.trim().slice(0,40):null;
 return adminActor.run({by,link},()=>adminCommand(b)).then(r=>({ok:true,...r}),e=>{
  if(!(e instanceof HttpError))console.error("admin:",e);
  return {ok:false,error:e instanceof HttpError?e.message:"Erreur interne."};
 });
}
let admin=null;
function startAdmin(){
 if(!ADMIN_SOCKET)return;
 // A socket left by a crash is replaced; anything else at that path is someone else's file and is not touched.
 try{
  let st=null;try{st=lstatSync(ADMIN_SOCKET);}catch(e){if(e.code!=="ENOENT")throw e;}
  if(st&&!st.isSocket())throw new Error(`${ADMIN_SOCKET} exists and is not a socket, left untouched`);
  if(st)unlinkSync(ADMIN_SOCKET);
 }catch(e){console.error(`admin socket disabled: ${e.message}`);return;}
 // Half-open: a client that sends its line then closes its side (echo ... | nc -U) still gets the answer.
 admin=net.createServer({allowHalfOpen:true},sock=>{
  // One small JSON line in, one line out, within a few seconds: a stuck or chatty client is simply cut off.
  sock.setEncoding("utf8");sock.setTimeout(ADMIN_TIMEOUT,()=>sock.destroy());sock.on("error",()=>{});
  let buf="",started=false,done=false;
  const reply=o=>{if(!done){done=true;sock.end(JSON.stringify(o)+"\n");}};
  sock.on("end",()=>{if(!started)reply({ok:false,error:"Requête incomplète."});});
  sock.on("data",d=>{
   // Bytes arriving while the command runs are ignored: one line runs one command, once.
   if(started||done)return;
   buf+=d;
   const i=buf.indexOf("\n");
   if(i<0?buf.length>ADMIN_LIMIT:i>ADMIN_LIMIT)return reply({ok:false,error:"Requête trop grosse."});
   if(i<0)return;
   started=true;
   let b=null;try{b=JSON.parse(buf.slice(0,i));}catch{}
   if(!b||typeof b!=="object"||Array.isArray(b))return reply({ok:false,error:"JSON invalide."});
   runAdmin(b).then(reply);
  });
 });
 admin.maxConnections=8;   // the admin interface sends a few requests at once
 // Created 0600 from the start (no window where it is world-writable), then the usual mask is put back.
 const mask=process.umask(0o177);
 admin.on("error",e=>{process.umask(mask);console.error(`admin socket disabled: ${e.message}`);admin=null;});
 admin.listen(ADMIN_SOCKET,()=>{process.umask(mask);try{chmodSync(ADMIN_SOCKET,0o600);}catch{}});
}
function stopAdmin(){if(!admin)return;try{admin.close();}catch{}try{unlinkSync(ADMIN_SOCKET);}catch{}admin=null;}
startAdmin();
// An extra game reaches the console over the network (POLITIGO_ADMIN_URL, _TLS, _TOKEN): see adminlink.mjs. A missing
// or malformed variable is logged and the game runs on without the link.
let adminLink=null;
{
 const cfg=linkConfig(env);
 if(cfg?.error)console.error(`[admin-link] ${cfg.error}`);
 else if(cfg){sweepBackups(dirname(DB_PATH));adminLink=startLink(cfg,{instance:instanceId(join(dirname(DB_PATH),"admin-link-id")),limit:ADMIN_LIMIT,
  info:()=>({name:SERVER_NAME,version:RELEASE||VERSION,players:players.size}),exec:b=>runAdmin(b,true)});}
}
function stopLink(){if(adminLink){adminLink.stop();adminLink=null;}}
// Logged once, when it is made: logs are read by more people (and tools) than the data volume.
if(INVITE_GENERATED&&INVITE_NEW)console.log(`Invite code: ${INVITE} (generated, kept in ${INVITE_FILE}; delete that file and restart for a new one)`);
else if(INVITE_GENERATED)console.log(`Code d'invitation : voir ${INVITE_FILE} ou la console d'admin.`);
server.listen(PORT,()=>console.log(`PolitiGo API ${VERSION} on :${PORT} (speed x${SPEED}, ${players.size} players, registrations ${regOpen()?"open with invite":"closed"})`));
// A bug that escapes every handler is logged with its stack, then the container restarts the process cleanly.
// Every clock is written as it stands before leaving, so a restart never sets anyone's game time back.
function saveAll(){for(const p of players.values()){try{persist(p);}catch(e){console.error(`saving player ${p.id}:`,e);}}}
for(const ev of ["unhandledRejection","uncaughtException"])process.on(ev,e=>{console.error(`${ev}:`,e);saveAll();stopAdmin();stopLink();try{db.close();}catch{}process.exit(1);});
function shutdown(code){try{db.close();}catch(e){console.error("closing the database:",e);}process.exit(code);}
for(const sig of ["SIGTERM","SIGINT"])process.on(sig,()=>{
 stopAdmin();stopLink();
 for(const c of [...clients])closeStream(c,true);
 saveAll();
 server.close(()=>shutdown(0));
 setTimeout(()=>{console.error("shutdown: connections still open after 3 s, forcing exit");shutdown(0);},3000).unref();
});
