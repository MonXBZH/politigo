# Duel du Bâton : file, créneaux, rediffusion immédiate — plan d'implémentation (1.13.0)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 1 défi par jour, file d'attente FIFO (2 duels/jour pour le porteur), créneaux en direct proposés par le
challenger, duel caduc puni en Flamme avec successeur, rediffusion à la demande dès la fin, bannières dans le bon sens.

**Architecture:** Règles pures (créneaux, pénalité, ordre des successeurs, constantes) dans `web/duel.mjs`, partagées
client/serveur. Machine à états du duel dans `server/server.mjs` (section « THE DUEL DU BÂTON », ~l.1228-1630) : un seul
duel « en tête » à la fois, les autres `c_play`/`queued`. Client dans `web/batonduel.mjs` (cartes, arène, rediffusion) et
`web/app.js` (lancement du défi).

**Tech Stack:** Node 24 (`node:sqlite`), JS vanilla, SSE, tests `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-11-baton-file-creneaux-design.md` (lire aussi sa section « Précisions »).

## Global Constraints

- Tout en français côté joueur ; commentaires de code en anglais, style du fichier (lignes denses, pas de reformatage).
- Jamais « Bâton » dans `web/changelog.mjs`, l'aide (`web/help.mjs`), le README ni docs/SOURCES.
- `git checkout dev` avant tout commit ; jamais de push. Trailer : `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Ne jamais toucher les conteneurs politigo-web-1/api-1/admin-1 ni les ports 8080/8090/8091 ; pile jetable `-p politigo-cd` sur 8280.
- Tests client : `node --test tests/*.client.test.mjs tests/wardrobe.test.mjs tests/rules*.test.mjs tests/baton.duel.test.mjs`.
  Tests serveur (Docker) : `bash tests/run-server.sh tests/baton.server.test.mjs [autres]`.
- Les durées en tests serveur : `POLITIGO_BATON_SPEED` accélère les manches ; les échéances longues (24 h, créneaux, jours)
  se testent en réécrivant `baton_duels` serveur arrêté (helper `down()` du test existant), pas avec de nouveaux knobs.
- Valeurs fixées par la spec : 1 défi/jour calendaire (`dayNow`), 1 défi ouvert par joueur, 2 têtes/jour pour le porteur,
  0-3 créneaux au quart d'heure dans [maintenant+30 min, maintenant+48 h], choix d'un créneau ≥ maintenant+15 min et
  ≤ échéance, réponse du porteur 24 h, salle d'attente 10 min, rappel 10 min avant, repli `max(expires, t+2 h)`,
  pénalité `max(50, 25 %)`, successeur vu < 48 h, 5 rediffusions de moins de 7 jours.

## Review Focus

- Deux requêtes `challenge` simultanées du même joueur : une seule ligne ouverte (la vérification et l'INSERT sans `await` entre eux). Test en Task 2.
- Le porteur gagne puis la file est réattribuée : le défi du nouveau porteur est annulé et les autres le visent. Test en Task 4.
- Redémarrage du serveur avec des lignes `scheduled`, `b_wait` à 48 h ou `invited` de l'ancien modèle : rien ne plante, rien ne reste bloqué. Test en Task 5.
- Pénalité qui fait tomber le porteur sous 150 alors qu'aucun joueur n'est éligible : le Bâton va à l'urne, sans qu'un `batonCheck` ne passe avant. Test en Task 4.
- Créneaux envoyés par un client trafiqué (chaînes, NaN, passé, doublons, 4 créneaux, pas au quart d'heure) : 422, aucune ligne. Test en Task 1 (pur) et Task 2 (route).

---

### Task 1: Règles pures dans `web/duel.mjs`

**Files:**
- Modify: `web/duel.mjs:8-16` (BD) et fin de fichier (fonctions)
- Test: `tests/baton.duel.test.mjs`

**Interfaces:**
- Produces:
  - `BD.answerMs` = `24*36e5` (au lieu de 48 h). Nouvelles clés : `perDay:2`, `slotMax:3`, `slotStep:15*6e4`,
    `slotLead:30*6e4`, `slotAhead:48*36e5`, `slotPickLead:15*6e4`, `slotWait:10*6e4`, `slotRemind:10*6e4`,
    `slotGrace:2*36e5`, `lapsePct:0.25`, `lapseMin:50`, `successorSeen:48*36e5`, `replaysShown:5`, `replaysDays:7`.
    Ne PAS retirer `weekMs`, `respiteMs`, `replayHour`, `replayLead` ici (Task 2 et Task 5 retirent leurs usages).
  - `slotsOf(x:unknown, now:number) -> number[]|null` : `undefined`/`[]` → `[]` ; sinon tableau de ≤ `BD.slotMax`
    entiers distincts, multiples de `BD.slotStep`, dans `[now+BD.slotLead, now+BD.slotAhead]` → trié croissant ; tout
    autre cas → `null`.
  - `lapseFlame(pts:number) -> number` : `max(0, pts - max(BD.lapseMin, pts*BD.lapsePct))`, arrondi au centième.
  - `successorsOf(cands:{id,score,created}[]) -> number[]` : ids triés score décroissant, puis `created` croissant.

- [ ] **Step 1: Write the failing tests** (`tests/baton.duel.test.mjs`, importer les trois fonctions)

```js
test("slotsOf: up to three quarter-hours between 30 min and 48 h ahead, or null",()=>{
 const q=15*6e4,now=100*q+7;               // not on a quarter-hour itself
 const a=102*q+q,b=110*q;                  // 45+ min and ~2.5 h ahead
 assert.deepEqual(slotsOf(undefined,now),[]);assert.deepEqual(slotsOf([],now),[]);
 assert.deepEqual(slotsOf([b,a],now),[a,b]);
 assert.equal(slotsOf([a,a],now),null);assert.equal(slotsOf([a+1],now),null);assert.equal(slotsOf(["x"],now),null);
 assert.equal(slotsOf([101*q],now),null);                    // under 30 min
 assert.equal(slotsOf([now-now%q+193*q],now),null);          // past 48 h
 assert.equal(slotsOf([a,b,a+q,b+q],now),null);assert.equal(slotsOf("a",now),null);assert.equal(slotsOf([NaN],now),null);
});
test("lapseFlame: a quarter, at least 50, never under 0",()=>{
 assert.equal(lapseFlame(400),300);assert.equal(lapseFlame(200),150);assert.equal(lapseFlame(160),110);assert.equal(lapseFlame(30),0);
});
test("successorsOf: best score first, the older account on a tie",()=>{
 assert.deepEqual(successorsOf([{id:1,score:50,created:9},{id:2,score:80,created:9},{id:3,score:80,created:5}]),[3,2,1]);
 assert.deepEqual(successorsOf([]),[]);
});
```

- [ ] **Step 2: Run** `node --test tests/baton.duel.test.mjs` — Expected: FAIL (`slotsOf` is not exported).
- [ ] **Step 3: Implement** the three functions and BD keys in `web/duel.mjs`.
- [ ] **Step 4: Run** `node --test tests/baton.duel.test.mjs` — Expected: PASS ; puis la commande client complète — PASS.
- [ ] **Step 5: Commit** `feat(baton): règles pures des créneaux, de la pénalité et du successeur`

---

### Task 2: Serveur — défi quotidien, file et tête de file

**Files:**
- Modify: `server/server.mjs` : `BATON_OPEN`/`bq` (~l.1286), `batonWhy` (~l.1336), `duelPublic`/`batonView` (~l.1354-1374),
  fin de `c_play` dans `batonReferee` (~l.1403), `batonStep`/`batonTick` (~l.1583-1603), `op==="challenge"` (~l.1616)
- Modify: `web/duel.mjs` : retirer `weekMs`, `respiteMs`
- Test: `tests/baton.server.test.mjs` (adapter « who may challenge », la partie différée) + nouveau
  `tests/batonqueue.server.test.mjs` (même harnais : copier les helpers utiles du premier, port 3978)

**Interfaces:**
- Consumes: `D.slotsOf`, `BD.perDay`, `BD.answerMs` (Task 1).
- Produces:
  - Statut `queued` ajouté à `BATON_OPEN` ; `HEAD=["b_wait","booked","invited","live","b_play","held"]` (`booked` existe
    dès maintenant dans les listes, Task 3 le crée).
  - `canChallenge(p,now) -> string` : les seules conditions du joueur (niveau, âge du compte, Flamme ≥ `BD.minFlame`), ""
    si bon. `batonWhy` l'appelle, garde « urne », « tu portes déjà », « porteur suspendu », et ajoute : un défi déjà
    ouvert (« Ton défi est déjà en cours. ») ; un défi aujourd'hui (`dayNow(created)===dayNow(now)`, statut ≠ `lapsed`)
    → « Un défi pour le Bâton par jour : reviens demain. ». Supprime la semaine, le répit et « déjà en cours ».
  - `batonPromote(now)` : s'il n'y a aucun duel au statut HEAD et qu'un détenteur existe : prend le plus ancien `queued`
    visant ce détenteur ; si le détenteur a déjà `BD.perDay` têtes aujourd'hui (lignes de ce porteur avec
    `data.headAt` du jour) → ne fait rien ; si le challenger n'existe plus, est suspendu ou `canChallenge` ≠ "" →
    `voidBaton` et passe au suivant ; sinon `status="b_wait"`, `data.headAt=now`, `expires=now+BD.answerMs`, notifie le
    porteur (« ⚔️ X te défie pour le Bâton de feu : choisis un créneau ou joue contre son fantôme, tu as 24 h. »).
    Appelée à chaque `batonTick` et après chaque fin de duel.
  - `duelFor(p) -> row|null` : le duel ouvert de p (challenger ou porteur d'un duel HEAD) ; sinon le duel HEAD ; sinon le
    dernier résolu de moins de 24 h. Remplace `bq.latest` dans `batonView` et `cheer`.
  - Vue (`duelPublic`) en plus : `queue:{pos,len}` pour un challenger `queued`/`c_play` ; `waiting:n` (défis `queued`
    pour lui) pour le porteur.
  - `op:"challenge"` : corps `{op,slots?}` ; `D.slotsOf(b.slots,now)===null` → 422 « Créneaux invalides. » ; insère
    toujours `mode:"deferred"`, `status:"c_play"`, `expires=now+BD.soloMs`, `data.slots`. Plus d'invitation en direct ici.
  - Fin du dernier solo : `status="queued"`, `expires=null` (au lieu de `b_wait`), puis `batonPromote(now)`.

- [ ] **Step 1: Write the failing tests** (`tests/batonqueue.server.test.mjs`)
  - `"one challenge a day, one open at a time; slots checked"` : C défie avec `slots:["x"]` → 422 et aucune ligne ;
    défie sans slots → 200, ligne `c_play` ; re-défie → 422 « déjà en cours » ; ligne passée `void` et `created` ramené
    à hier (`down`) puis re-défie → 200 ; même jour, ligne `void` → re-défie → 422 « par jour ». Deux `challenge`
    envoyés en parallèle (`Promise.all`) par un même joueur → une seule ligne.
  - `"the queue: FIFO, the bearer's two a day, a challenger who no longer qualifies is dropped"` : C1, C2, C3 jouent
    leur solo (`playRound` × 3 avec `acc:.9`) → C1 `b_wait` avec `expires≈now+24h`, C2 et C3 `queued` ;
    `me().baton.duel.queue` de C3 = `{pos:2,len:2}` ; `waiting` du porteur = 2. C1 résolu (`down`: statut `void`) →
    C2 en tête ; C2 résolu → C3 reste `queued` (2 têtes aujourd'hui) ; `data.headAt` des deux ramenés à hier (`down`)
    → C3 en tête. Variante : Flamme de C3 mise à 100 avant sa promotion → C3 `void`.
- [ ] **Step 2: Adapt** `tests/baton.server.test.mjs` : « who may challenge » ne teste plus la semaine ni « déjà en
  cours » ; la partie différée passe par `queued` puis `b_wait` (promotion immédiate, file vide) ; le duel en direct
  « strong challenger » ne passe plus par `invited` à la création (il sera réécrit en Task 3 : marquer `test.skip` avec
  le commentaire `// Task 3: the live duel now starts from the bearer's choice`).
- [ ] **Step 3: Run** `bash tests/run-server.sh tests/batonqueue.server.test.mjs` — Expected: FAIL.
- [ ] **Step 4: Implement** ce qui est décrit dans Interfaces.
- [ ] **Step 5: Run** `bash tests/run-server.sh tests/batonqueue.server.test.mjs tests/baton.server.test.mjs` — PASS ; client — PASS.
- [ ] **Step 6: Commit** `feat(baton): un défi par jour et file d'attente du porteur`

---

### Task 3: Serveur — le choix du porteur : créneau, direct maintenant, fantôme

**Files:**
- Modify: `server/server.mjs` : `batonRoute` (`op:"pick"`, `op:"answer"`), `batonReady` (~l.1505), `batonStep`,
  `bq.save` (ajouter `seed`), `duelPublic`
- Test: `tests/batonqueue.server.test.mjs`, réactiver le duel en direct de `tests/baton.server.test.mjs`

**Interfaces:**
- Consumes: `HEAD`, `batonPromote`, `duelFor` (Task 2) ; `BD.slotPickLead`, `slotWait`, `slotRemind`, `slotGrace`.
- Produces:
  - `op:"pick"` `{id, slot:number}` par le porteur en `b_wait` : `slot` ∈ `data.slots`, ≥ `now+BD.slotPickLead` et
    ≤ `expires` → `status="booked"`, `data.slot=slot`, notif au challenger. Sinon 422 « Ce créneau n'est plus possible. ».
  - `op:"pick"` `{id, now:true}` par le porteur en `b_wait`, challenger en ligne (`onlineIds()`) → `status="invited"`,
    `data.lobby="now"`, `expires=now+BD.inviteMs`, SSE `invite` + notif au challenger. Challenger hors ligne → 422.
  - `op:"answer"` `{id, live}` désormais par le **challenger** en `invited` : `live:true` → salle d'attente (ci-dessous) ;
    `false` → retour `b_wait`.
  - Salle d'attente : `status="live"`, `mode` inchangé, `data.lobby` (`"now"` ou `"slot"`), `data.ready={c:false,b:false}`,
    `expires` = `now+BD.slotWait` (ou `slot+BD.slotWait`). `batonStep` ne démarre **pas** la première manche à
    l'échéance tant que `data.lobby` est posé. Les deux prêts → nouvelle graine (`d.seed=crypto.randomInt(0,2**32)`),
    `data.rounds` neufs, `data.n=0`, `mode="live"`, `delete data.lobby`, `startRound` (le direct actuel ensuite).
  - Échéance de la salle sans les deux prêts : porteur prêt seul, ou personne, ou lobby `"now"` → retour `b_wait`,
    `expires=max(expires_initial, now+BD.slotGrace)` (garder l'échéance du porteur dans `data.due` au passage en tête) ;
    lobby `"slot"` et challenger prêt seul → **caduc** : appeler `batonLapse(d,now)` (Task 4 ; en attendant, une fonction
    `batonLapse` minimale qui met `status="lapsed"`, `resolved=now`, `bSave`, `batonChanged`, `batonPromote`).
  - `booked` : à `slot-BD.slotRemind`, notif aux deux une fois (`data.reminded`) ; à `slot` → salle d'attente `"slot"`.
  - `batonReady` : le porteur en `b_wait` **ou `booked`** ouvre sa partie contre le fantôme (`b_play`, comme aujourd'hui ;
    depuis `booked`, notif au challenger « X joue finalement contre ton fantôme »).
  - Vue : porteur en `b_wait` → `slots` (créneaux encore choisissables), `cOnline` ; `booked`/salle → `slot`, `lobby`,
    `ready`.

- [ ] **Step 1: Write the failing tests** (`batonqueue.server.test.mjs`)
  - `"a booked slot: both ready, a live duel on a fresh seed"` : C défie avec 2 créneaux, joue son solo ; le porteur
    `pick` un créneau absent de la liste → 422 ; `pick` le premier → `booked` ; `down` : `data.slot=now+2000` ; les deux
    `ready` → la ligne passe `live` avec un `seed` différent de celui du solo ; une manche jouée par les deux (`playRound`).
  - `"absent at the slot"` : trois variantes par `down` (salle échue) : porteur prêt seul → `b_wait` et
    `expires ≥ slot+2h` ; challenger prêt seul → `lapsed` ; personne → `b_wait`.
  - `"live now: the challenger accepts or declines"` : porteur `pick {now:true}` challenger hors ligne → 422 ; en ligne
    → `invited` ; `answer {live:false}` par le challenger → `b_wait` ; même chose avec `live:true` → salle `"now"`.
  - `"from booked, the bearer may still play the ghost"` : `ready` du porteur en `booked` → `b_play`.
- [ ] **Step 2: Rewrite** le test « a live duel: the strong challenger takes the staff » : solo du challenger, `pick
  {now:true}`, `answer {live:true}`, puis le déroulé existant ; retirer le `test.skip`.
- [ ] **Step 3: Run** `bash tests/run-server.sh tests/batonqueue.server.test.mjs` — Expected: FAIL.
- [ ] **Step 4: Implement.**
- [ ] **Step 5: Run** `bash tests/run-server.sh tests/batonqueue.server.test.mjs tests/baton.server.test.mjs` — PASS.
- [ ] **Step 6: Commit** `feat(baton): créneaux en direct et choix du porteur`

---

### Task 4: Serveur — duel caduc, pénalité, successeur, file qui suit le Bâton

**Files:**
- Modify: `server/server.mjs` : `batonLapse` (complète), `batonStep` (`b_wait` échu → `batonLapse` au lieu du forfait),
  `transferBaton(from,to,now,how)` (~l.1448), `bq` (requête de réattribution)
- Test: `tests/batonqueue.server.test.mjs` ; `tests/baton.server.test.mjs` (« the bearer silent for 48 h » réécrit)

**Interfaces:**
- Consumes: `D.lapseFlame`, `D.successorsOf`, `BD.successorSeen`, `canChallenge`, `mythicClean`, `R.score`.
- Produces:
  - `batonLapse(d,now)` : `status="lapsed"`, `winner=null`, `resolved=now` ; Flamme du porteur ← `D.lapseFlame` sous
    `batonBusy=true` (pour que `update`→`batonCheck` ne renvoie pas à l'urne) ; notifs : porteur « ⏳ Duel caduc : −N
    de Flamme. », challenger « ⏳ X n'a pas répondu : le duel est caduc, tu peux relancer un défi. » ; ligne au fil. Si
    Flamme < `BD.keepFlame` : premier id de `D.successorsOf` (candidats : ≠ ancien porteur, non suspendu,
    `now-lastSeen ≤ BD.successorSeen`, `canChallenge(o,now)===""`) qui est `mythicClean` → `transferBaton(bearer,id,now,
    "successor")` ; aucun → `releaseBaton(bearer,"flame")`. Puis `batonChanged`, `batonPromote(now)`.
  - `transferBaton(from,to,now,how="duel")` : `how==="successor"` → fil « 🔥 Le Bâton de feu a choisi ${t.name} : ${fn}
    l'a laissé s'éteindre. », push et audit `mythic-successor`. Dans tous les cas, après le COMMIT : lignes `c_play`/
    `queued` de `from` réattribuées à `to` ; celle dont `to` est le challenger → `voidBaton`.
  - Le statut `forfeit` n'est plus produit (lignes historiques laissées telles quelles).

- [ ] **Step 1: Write the failing tests**
  - `"a lapsed duel: −25 % at least 50, the staff stays"` : porteur à 400 de Flamme, `b_wait` échu (`down`) → `lapsed`,
    Flamme 300, détenteur inchangé, le challenger peut redéfier le jour même.
  - `"a lapse under 150 picks the best eligible player, never the old bearer"` : porteur à 190 ; candidats X (score haut,
    vu il y a 1 h), Y (score plus haut, vu il y a 3 jours), Z (score plus haut, Flamme 150) → X détient le Bâton, fil
    « a choisi ». Variante sans candidat → urne (`holder()===null`).
  - `"the queue follows the staff"` : C1 en tête, C2 et C3 `queued` ; C1 gagne (duel joué ou `down`+`batonResolve` via
    le chemin réel) → C2 vise C1 (`bearer`), et si C1 avait un défi `queued`, il est `void`.
- [ ] **Step 2: Rewrite** « the bearer silent for 48 h » en « silent for 24 h: lapsed, the staff stays ».
- [ ] **Step 3: Run** → FAIL ; **Step 4: Implement** ; **Step 5: Run** les deux fichiers + `tests/gacha.server.test.mjs` → PASS.
- [ ] **Step 6: Commit** `feat(baton): duel caduc, pénalité de Flamme et successeur`

---

### Task 5: Serveur — résolution immédiate et rediffusions à la demande

**Files:**
- Modify: `server/server.mjs` : retirer `nextReplay`, `batonSchedule` (remplacé par `batonResolve` direct), `BATON_REPLAY_MS`
  (~l.88-89) ; `batonWatch` (~l.1570) ; route `/api/baton/watch` (~l.2226) ; `batonView` ; `cheer`
- Modify: `web/duel.mjs` : retirer `replayHour`, `replayLead`
- Test: `tests/baton.server.test.mjs` (env sans `POLITIGO_BATON_REPLAY_MS`, partie différée), `tests/batonqueue.server.test.mjs`

**Interfaces:**
- Produces:
  - Fin de la partie du porteur (`b_play` décidé ou échu) → `batonResolve(d,now)` tout de suite (`done` ou `held`).
  - `batonStep` : une ligne `scheduled` (ancien modèle) → `batonResolve(d,now)`. Une `invited` sans manches du challenger
    (ancien modèle) → `c_play` comme avant ; avec → `b_wait`.
  - `GET /api/baton/watch?id=N` : duel `done`/`held` résolu depuis moins de `BD.replaysDays` → `{kind:"replay",id,c,b,
    status,seed,rounds,live:mode==="live"}` ; sinon `{watch:null}`. Sans `id` : le direct en cours, sinon `null`.
  - `batonView().replays` : `BD.replaysShown` derniers `done`/`held` de moins de `BD.replaysDays` jours :
    `[{id,c,b,resolved,live}]` (pas de vainqueur : la rediffusion le révèle).
  - `op:"cheer"` accepté seulement pendant un direct.
  - `duelPublic` : plus de `pub` lié à `ends_at` ; résultat visible dès `done`.
- [ ] **Step 1: Write the failing tests** : `"the replay is there as soon as the bearer has played"` (partie différée
  finie → `done` immédiat, `watch?id=` renvoie `replay` dont `verdict(seed,rounds)` = vainqueur de la ligne, `replays`
  la liste) ; `"old rows at boot"` (`down` : une ligne `scheduled` et une `invited` sans manches → après boot, `done` et
  `c_play`).
- [ ] **Step 2: Adapt** la partie différée de `baton.server.test.mjs` (plus de `scheduled`, plus de 21 h, cheer refusé hors direct).
- [ ] **Step 3: Run** → FAIL ; **Step 4: Implement** ; **Step 5: Run** `bash tests/run-server.sh` (toute la suite) → PASS.
- [ ] **Step 6: Commit** `feat(baton): rediffusion à la demande dès la fin du duel`

---

### Task 6: Client — lancer un défi avec créneaux, cartes de la file et du choix

**Files:**
- Modify: `web/app.js` (`batonChallenge` ~l.2034, `batonTodo` ~l.2020), `web/batonduel.mjs` (`playerCard` ~l.244-300,
  `answer`, `resultCard`), `web/style.css` si besoin
- Test: `tests/batonduel.client.test.mjs`

**Interfaces:**
- Consumes: vue serveur des Tasks 2-5 (`queue`, `waiting`, `slots`, `cOnline`, `slot`, `lobby`, `ready`, statuts
  `queued`, `booked`, `lapsed`) ; `BD.slotStep`, `slotLead`, `slotAhead`, `slotMax`.
- Produces:
  - `slotChoices(now:number) -> number[]` exporté de `web/batonduel.mjs` : tous les quarts d'heure de
    `[now+BD.slotLead, now+BD.slotAhead]` (ce que le sélecteur propose).
  - Avant `{op:"challenge"}`, une feuille « Proposer un direct ? » : 0 à 3 créneaux (jour : aujourd'hui / demain /
    après-demain + heure au quart d'heure, limités par `slotChoices`), bouton « Défier » ; puis la partie solo comme
    aujourd'hui. Utilisable à 360 px.
  - Cartes : `queued`/`c_play` fini (« Tu es Nᵉ dans la file ») ; porteur en `b_wait` (un bouton par créneau, « ⚡ En
    direct maintenant » si `cOnline`, « 👻 Contre son fantôme », « X défis attendent ») ; challenger en `invited`
    (accepter/refuser, appel `{op:"answer",live}`) ; `booked` (heure, rappel, porteur : bouton fantôme) ; salle
    d'attente (« Je suis prêt », qui attend qui, jusqu'à quand) ; `lapsed` (challenger : peut relancer ; porteur : Flamme
    perdue). `batonTodo` : `"answer"` pour le porteur en `b_wait`/`booked`, `"invite"` pour le challenger en `invited`.
  - Plus aucun texte « 7 jours », « trois jours de répit », « 21 h », « 48 h », « le Bâton part à X » (forfait).
- [ ] **Step 1: Write the failing test** : `"slotChoices: quarter-hours from 30 min to 48 h"` (premier ≥ now+30 min et
  multiple de 15 min, dernier ≤ now+48 h, pas de 15 min, 190 ou 191 valeurs) ; `grep` dans le test que
  `web/batonduel.mjs` ne contient plus `"48 h"` ni `"21 h"` ni `"répit"`.
- [ ] **Step 2: Run** client → FAIL ; **Step 3: Implement** ; **Step 4: Run** client → PASS.
- [ ] **Step 5: Commit** `feat(baton): défi avec créneaux et cartes de la file`

---

### Task 7: Client — rediffusion à la demande, liste, bannières

**Files:**
- Modify: `web/batonduel.mjs` : `screenOf` (~l.123), `loadWatch` (~l.400), boucle de rediffusion (~l.500), cartes
  « nowatch »/« none », `resultCard`, `banner` (~l.626)
- Test: `tests/batonduel.client.test.mjs`

**Interfaces:**
- Consumes: `GET /api/baton/watch?id=N`, `batonView().replays` (Task 5).
- Produces:
  - `screenOf(d,now)` : `"none" | "play" | "live"` ; plus de `"replay"` automatique (adapter son test).
  - `watchReplay(id)` : charge `watch?id=`, démarre à l'horloge locale du clic (`replayPos(tl, performance.now()-t0)`),
    la manche finale montre le résultat. Bouton « 📺 Revoir le duel » sur les cartes de fin et sur la carte d'un duel
    résolu ; liste « Dernières rediffusions » (`replays`, `c contre b`, `o.when(resolved)`) quand rien n'est en direct.
  - Encouragements : seulement en direct (bouton masqué en rediffusion).
  - `banner()` : tissu et emblème dessinés à gauche du mât (`x-12..x-1`), le mât reste à `x`.
- [ ] **Step 1: Adapt the tests** : `screenOf` (plus de cas `replay`) ; `replayPos` inchangé.
- [ ] **Step 2: Run** client → FAIL ; **Step 3: Implement** ; **Step 4: Run** client → PASS.
- [ ] **Step 5: Commit** `feat(baton): rediffusion à la demande et bannières dans le vent`

---

### Task 8: Console, changelog, vérification de bout en bout

**Files:**
- Modify: `admin/ui/admin.js:45-46` (`BATON_STATUS` : `queued:"dans la file"`, `booked:"créneau réservé"`,
  `lapsed:"caduc (porteur absent)"`), `web/changelog.mjs` (entrée `1.13.0`, date `2026-12-11`, sans « Bâton » : une
  ligne vague sur les grands duels plus fréquents, les rendez-vous en direct et la rediffusion immédiate)
- Test: suites complètes

- [ ] **Step 1: Run** client complet et `bash tests/run-server.sh` (toute la suite) — PASS.
- [ ] **Step 2: Pile jetable** (recette du projet, port 8280, `-p politigo-cd`), 360 px dans Chrome DevTools : défi avec
  2 créneaux, solo, carte du porteur avec les 3 choix, file à 2, caduc, rediffusion relancée depuis le début, bannières
  qui flottent derrière le mât. Arrêter et supprimer la pile ensuite.
- [ ] **Step 3: Commit** `chore: 1.13.0 — changelog et libellés de la console`

---

### Task 9: L'Épervier plus juste (spec `docs/superpowers/specs/2026-12-11-epervier-equilibrage-design.md`)

**Files:**
- Modify: `web/minigames.mjs:206` (`TRAP`), fin de vague dans `epervier()` (~l.273-278) ; `web/rules.mjs:313` (`bonusRate`)
- Test: `tests/duel.client.test.mjs` (jeu pas à pas via `makeKey("epervier",…)`), `tests/minigames.test.mjs:32` (valeur attendue)

**Interfaces:**
- Produces: `TRAP.presse.pts=1`, `TRAP.infiltre.pts=1` ; `MINI.epervier.bonusRate=4` ; à la fin d'une vague, plus aucun piège
  `safe`, et au moins 3 non-pièges en attente pour la vague suivante.

- [ ] **Step 1: Write the failing tests**
  - `tests/minigames.test.mjs:32` : `[MINI.cortege.bonusRate,MINI.epervier.bonusRate]` attendu `[0.25,4]` ; `miniBonus("epervier",9)===35`.
  - `tests/duel.client.test.mjs` : `"l'Épervier: the traps that crossed leave, the next wave has at least 3 to catch"` —
    jeu `makeKey("epervier",{seed:7,camp:"right"})`, `g.prot` remplacé par 4 pièges `safe` (presse/infiltre) et aucun
    autre ; avancer `g.step` jusqu'au lancement de la vague suivante ; aucun piège parmi les manifestants de la vague
    précédente encore présents, et au moins 3 non-pièges dans `g.prot`. Un piège attrapé retire 1 point.
- [ ] **Step 2: Run** `node --test tests/duel.client.test.mjs tests/minigames.test.mjs` — FAIL.
- [ ] **Step 3: Implement.** Mettre à jour le commentaire « Hard caps » de `web/rules.mjs` (~l.307-309) s'il cite les pénalités.
- [ ] **Step 4: Run** la suite client complète — PASS.
- [ ] **Step 5: Commit** `fix(epervier): pénalités plus douces, vagues renouvelées, bonus plus vite atteint`

---

### Task 10: Calendrier de l'Avent — rattrapage des cases oubliées (spec `docs/superpowers/specs/2026-12-11-avent-rattrapage-design.md`)

**Files:**
- Modify: `web/rules.mjs` (`adventBlock` ~l.502, `case "advent"` ~l.782), `web/noelui.mjs` (`adventCells` ~l.30), `web/app.js` (`adventOpen` ~l.1856, `renderAdvent`)
- Test: `tests/noel.client.test.mjs`

**Interfaces:**
- Produces:
  - `adventBlock(S,event="",day=null) -> string` : `day` null = la case du jour (comportement actuel, sauf qu'après le 24
    décembre le message reste « fini » seulement pour la case du jour). `day` entier : "" si on est en décembre (mois 12
    du jeu), `1 ≤ day ≤ 24`, `day < jour actuel` (ou tout jour 1-24 après le 24), et non ouverte cette année ; sinon un
    message (« Cette case n'est pas encore ouverte. », « Cette case est déjà ouverte. », « Le calendrier est fini :
    rendez-vous en décembre prochain. » le 1er janvier).
  - Action `{type:"advent", day?}` : `day` absent → aujourd'hui ; présent mais pas un entier → refus. Ouvre `day`, même
    cadeau `ADVENT[day-1]`, mêmes tenues (`WR.adventOutfits`), même journal. Le serveur relaie déjà l'action à `R.act` :
    vérifier dans `server/server.mjs` que le champ `day` passe (sinon l'ajouter à la validation de l'action).
  - `adventCells(...)` : chaque cellule `missed` porte `canOpen:true` (pendant décembre seulement) ; `note` : « Touche la
    case du jour pour l'ouvrir. Une case oubliée se rattrape jusqu'au 31 décembre. » (et une variante après le 24 : « Les
    24 cases sont passées : tes cases oubliées se rattrapent jusqu'au 31 décembre. »).
  - Client : toucher une case `missed` envoie `{type:"advent",day}`.

- [ ] **Step 1: Write the failing tests** (`tests/noel.client.test.mjs`) : le 11 décembre, case 5 non ouverte → s'ouvre
  avec son cadeau ; une seconde fois → refus « déjà ouverte » ; case 12 → refus « pas encore » ; `day:"5"` → refus ; le
  27 décembre, case 20 oubliée → s'ouvre ; le 1er janvier → refus ; ouvrir 5 cases oubliées d'un coup donne les tenues
  dues (`opened.length ≥ 2i`) ; `adventCells` marque `canOpen` sur les `missed` le 11 décembre, pas le 1er janvier.
- [ ] **Step 2: Run** `node --test tests/noel.client.test.mjs` — FAIL ; **Step 3: Implement** ; **Step 4: Run** la suite client complète et `bash tests/run-server.sh tests/news.test.mjs` (ou le fichier serveur qui couvre l'Avent) — PASS.
- [ ] **Step 5: Commit** `feat(avent): rattrapage des cases oubliées du mois`
