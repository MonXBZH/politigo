# Tenues de Noël du calendrier de l'Avent (1.12.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Le calendrier de l'Avent donne 10 tenues de Noël (pool `noel`), une toutes les 2 cases ouvertes, en plus du cadeau habituel.

**Architecture:** Données et règles dans web/wardrobe.mjs (ITEMS pool `noel`, `NOEL_OUTFITS`, `adventOutfits`), appel dans le `case "advent"` de web/rules.mjs ; exclusions Brocante (web/market.mjs `tradable`) et revente (wardrobe `sell`) ; dessins dans web/looks.mjs portés de la maquette ; app.js affiche.

**Tech Stack:** Node 24, JS vanilla (ES modules), node:test.

**Spec:** `docs/superpowers/specs/2026-12-02-tenues-avent-design.md`

## Global Constraints

- Branche `dev` (`git checkout dev` avant tout commit). Ne pas pousser. Trailer : `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Version **1.12.0**, entrée changelog datée 2026-12-02.
- Source validée des tenues (ids, raretés, noms, descriptions, dessins) : `maquette/noel-tenues.mjs` (objet `NOEL`). Ne rien renommer. `maquette/` ne se commite jamais.
- Ordre : `["pullmoche","bonnet","guirlande","lutin","confiseur","sapin","renne","fouettard","roimage","perenoel"]` ; tenue n°i (1..10) due quand cases ouvertes de l'année ≥ 2×i.
- Pas de nom de tenue de Noël dans README ni changelog (pas de spoiler) ; pas d'ultra ni le Bâton.
- Pas de FM, pas d'argent réel. Textes en français. Ne jamais toucher politigo-web-1/api-1/admin-1 ni les ports 8080/8090/8091.

## Review Focus

- Case ouverte alors que des tenues étaient déjà dues (cases ouvertes avant la mise à jour) : toutes les tenues dues manquantes sont données d'un coup → test Task 1.
- Tenue de Noël : jamais tirée, jamais en boutique, `tradable` faux, revente refusée → tests Task 1.
- Nouvelle année (`S.advent` remis à zéro) avec les tenues déjà possédées : rien de donné en double, pas de confettis → test Task 1.
- Une tenue de Noël portée puis vieille sauvegarde sanitizée : reste valide (`sanitizeWardrobe`) → test Task 1.
- Garde-robe d'un joueur sans tenue de Noël : cartes verrouillées « Calendrier de l'Avent », un tap n'ouvre pas l'achat en boutique → Task 2 (navigateur).

---

### Task 1: Données, règles et dessins

**Files:**
- Modify: `web/wardrobe.mjs` (ITEMS : 10 entrées `O("noel",…)` ; `NOEL_OUTFITS` ; `adventOutfits` ; `sell` refuse le pool noel)
- Modify: `web/rules.mjs` (`case "advent"` ~l.781-794)
- Modify: `web/market.mjs` l.8 (`tradable`)
- Modify: `web/looks.mjs` (10 looks dans `OUTFITS_A` ou un bloc `OUTFITS_N` ajouté à l'`Object.assign` l.921)
- Test: `tests/noel.client.test.mjs`, `tests/wardrobe.test.mjs`, `tests/market.client.test.mjs` (looks : `tests/looks.client.test.mjs` existant couvre la présence des looks)

**Interfaces:**
- Produces:
  - `export const NOEL_OUTFITS` (l'ordre des Global Constraints).
  - `export function adventOutfits(S,opened)` → ids donnés (ajoutés à `S.wardrobe.own`, jamais à `dup`, jamais de confettis) : les `NOEL_OUTFITS[i]` avec `opened>=2*(i+1)` non possédés. Commentaire `shortcut:` : l'année suivante rien n'est redonné (déjà possédées), à revoir si le thème revient avec de nouvelles tenues.
  - `case "advent"` : appelle `adventOutfits(S,S.advent.opened.length)` après le push ; le journal ajoute `, et une tenue de Noël : ${noms}` (« des tenues de Noël » si plusieurs) ; `done({day,gift,outfits})`.
  - `tradable(id)` faux pour `ITEMS[id].pool==="noel"`.
  - `sell` sur une pièce `noel` → `{ok:false,error:"Cette pièce ne se revend pas."}`.

- [ ] **Step 1: Tests qui échouent**
  - noel.client.test : 1re case → `outfits` vide ; 2e case ouverte → `outfits` deep-equals `["pullmoche"]`, possédée, `dup` vide ; état avec `advent.opened` de 5 jours sans tenue, 6e case → `["pullmoche","bonnet","guirlande"]` ; 20e case → `perenoel` donné ; 24 cases → 10 tenues au total ; nouvelle année (`advent.y` précédent, tenues possédées) 2e case → `outfits` vide et confettis inchangés ; le journal de la 2e case contient « tenue de Noël ».
  - wardrobe.test : `poolItems("left",r)` et `poolItems("right",r)` ne contiennent aucune id de `NOEL_OUTFITS` ; `exchange` d'une tenue noel → `ok:false` ; `sell` d'une tenue noel possédée → `ok:false`, rien ne bouge ; `sanitizeWardrobe` garde une tenue noel possédée et portée.
  - market.client.test : `tradable("perenoel")===false`, `tradable("pullmoche")===false`.
- [ ] **Step 2: Lancer, vérifier l'échec** — `node --test tests/noel.client.test.mjs tests/wardrobe.test.mjs tests/market.client.test.mjs` → FAIL.
- [ ] **Step 3: Implémenter** selon Interfaces. Looks : porter `coat/shirt/tie/back/front/head/fx` de `maquette/noel-tenues.mjs` tels quels (même grille 64×64, même signature `(c,t)`), en réutilisant les helpers `rect`/couleurs de looks.mjs.
- [ ] **Step 4: Lancer, vérifier** — `node --test tests/*.client.test.mjs tests/wardrobe.test.mjs tests/rules*.test.mjs` → PASS (dont looks.client.test : un look par id).
- [ ] **Step 5: Commit**

```bash
git checkout dev
git add web/wardrobe.mjs web/rules.mjs web/market.mjs web/looks.mjs tests/noel.client.test.mjs tests/wardrobe.test.mjs tests/market.client.test.mjs
git commit -m "Calendrier de l'Avent : 10 tenues de Noël, une toutes les 2 cases ouvertes (règles et dessins)"
```

---

### Task 2: Interface et textes

**Files:**
- Modify: `web/app.js` (`wardVisible` l.1765 et la carte verrouillée ; `renderAdvent` l.1870-1890 ; toast l.145 si besoin)
- Modify: `web/noelui.mjs` (une fonction pure de progression), `web/help.mjs` (section Noël), `web/changelog.mjs` (entrée 1.12.0), `README.md` (section Trêve des confiseurs)
- Test: `tests/noelui.client.test.mjs`, client tests (aide/changelog), navigateur

**Interfaces:**
- Consumes: `NOEL_OUTFITS`, `adventOutfits` (Task 1), résultat `outfits` de l'action `advent`.
- Produces: `export function adventOutfitProgress(S)` dans noelui.mjs → `{have,total:10,next}` (`next` : le nombre de cases ouvertes auquel tombe la prochaine tenue non possédée, `null` si toutes possédées).

- [ ] **Step 1: Test** — noelui.client.test : aucune tenue → `{have:0,total:10,next:2}` ; 3 possédées → `{have:3,total:10,next:8}` ; toutes → `next:null`.
- [ ] **Step 2: Interface**
  - Garde-robe : les tenues `noel` sont visibles de tous ; non possédées, la carte verrouillée dit « Calendrier de l'Avent » au lieu du prix/de l'urne, et ne propose ni boutique ni tirage.
  - Feuille du calendrier : sous-titre « Une case par jour, du 1er au 24 décembre : des jauges, des bulletins et des tenues de Noël, jamais de FM. » ; ligne `Tenues de Noël : ${have}/10 · la prochaine à la ${next}ᵉ case ouverte.` (ou `Tenues de Noël : 10/10, toutes gagnées !`).
  - Le toast de l'action (journal) nomme déjà la tenue : vérifier qu'il s'affiche.
- [ ] **Step 3: Textes** — aide Noël : « Une case sur deux ouverte donne aussi une tenue de Noël (10 en tout, de commune à légendaire), qu'on ne trouve nulle part ailleurs : ni tombola, ni boutique, ni Brocante. Une case ratée ne fait pas perdre de tenue : c'est le nombre de cases ouvertes qui compte. » ; changelog 1.12.0 `added` : « 10 tenues de Noël à gagner dans le calendrier de l'Avent, une toutes les deux cases ouvertes, pour les deux camps. Les cases déjà ouvertes comptent. », `help:["noel"]` (vérifier la clé réelle de la section) ; README une phrase équivalente sans noms.
- [ ] **Step 4: Vérifier** — `node --check web/app.js` ; `node --test tests/*.client.test.mjs` → PASS ; navigateur (contrôleur) : garde-robe à 360 px, calendrier.
- [ ] **Step 5: Commit**

```bash
git add web/app.js web/noelui.mjs web/help.mjs web/changelog.mjs README.md tests/noelui.client.test.mjs
git commit -m "Calendrier de l'Avent : tenues visibles dans la garde-robe, progression, aide et changelog 1.12.0"
```
