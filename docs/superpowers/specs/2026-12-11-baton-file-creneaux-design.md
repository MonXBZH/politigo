# Duel du Bâton : file d'attente, créneaux en direct, rediffusion immédiate — conception (1.13.0)

**Pourquoi :** retours joueurs. Un défi par semaine, c'est trop lent ; la rediffusion n'arrive qu'au 21 h suivant (et le
porteur a 48 h), donc « impossible d'accéder à la rediffusion » pendant des heures ; aucun moyen de s'organiser pour un
direct ; les bannières de l'arène flottent du mauvais côté.

**Objectifs :**
- 1 défi par jour et par joueur ; le porteur honore au plus 2 duels par jour, les autres attendent dans une file.
- Le challenger propose des créneaux pour un direct ; à défaut, tour par tour comme aujourd'hui.
- Rediffusion visible par tous dès la fin du duel, revisionnable depuis le début.
- Un porteur qui laisse passer un duel le paie en Flamme ; s'il tombe sous le seuil, le Bâton choisit son successeur.
- Bannières de l'arène dans le bon sens.

**Non-objectifs :** plusieurs duels joués en parallèle ; agenda de disponibilités ; encouragements pendant une rediffusion
(ils restent réservés au direct) ; changement des règles de jeu d'une manche (partition, poussée, anti-triche).

**Anti-objectifs :** un Bâton qui change de mains deux fois sur des duels simultanés ; une file bloquée indéfiniment par un
porteur absent ; un porteur qui garde le Bâton en ignorant tous les défis ; le Bâton nommé dans le changelog, l'aide, le
README ou docs/SOURCES (règle anti-spoiler du projet).

## Approches

1. **Un seul duel actif à la fois, file FIFO (retenu par l'utilisateur).** Le Bâton ne change de mains qu'à la fin d'un
   duel ; toute la mécanique actuelle (« le duel en cours ») reste valable.
2. Duels en parallèle (écarté) : si le porteur perd le premier, le second n'a plus de sens ; refonte de l'arène, du
   direct et des encouragements pour un gain faible (2 duels/jour au plus).

Créneau : **le challenger propose 1 à 3 créneaux, le porteur en choisit un ou passe en tour par tour** (retenu) ; agenda
de disponibilités croisées écarté (trop lourd).

## Décidé

**Défier (`op:"challenge"`).**
- Conditions inchangées (niveau, ancienneté du compte, Flamme ≥ `BD.minFlame`, porteur non suspendu), plus :
  au plus **1 défi par jour calendaire** (fuseau du jeu) et **un seul défi ouvert à la fois** par joueur.
  Un défi devenu caduc par la faute du porteur (voir plus bas) ne compte pas dans la limite du jour.
- Supprimés : la semaine entre deux défis (`BD.weekMs`), le répit de 3 jours du porteur (`BD.respiteMs`), le refus
  « Un duel pour le Bâton est déjà en cours ».
- Le corps peut porter `slots` : 0 à 3 instants (ms) proposés pour le direct, chacun ≥ maintenant + 30 min et
  ≤ maintenant + 48 h, arrondis au quart d'heure, distincts. Validés côté serveur (trust boundary).
- *Appel du rédacteur :* le challenger **joue toujours sa partie au moment du défi** (`c_play`, 20 min, comme
  aujourd'hui). Son fantôme sert de repli si le direct n'a pas lieu. Ainsi le tour par tour ne coûte jamais 24 h de plus
  au challenger, et la file n'attend que le porteur.
- Plusieurs `c_play` peuvent coexister (chacun ne concerne que son challenger) : seul le duel **en tête** engage le porteur.

**La file.**
- Fin de `c_play` → statut `queued` (nouveau). La tête de file est le plus ancien `queued` (par id) dont le porteur est le
  détenteur actuel, quand aucun autre duel n'est en tête (`b_wait`, `booked`, `invited`, `live`, `b_play`, `held`).
- **Plafond : 2 duels par jour calendaire pour le porteur**, comptés à leur passage en tête (`data.headAt`). Le 3ᵉ attend
  minuit, puis passe en tête tout seul.
- Passage en tête → `b_wait`, `expires = headAt + 24 h` (`BD.answerMs` passe à 24 h). Notification au porteur.
  Le porteur « démarre le second quand il le souhaite » : rien ne se joue sans son geste, dans ces 24 h.
- Dans `b_wait`, le porteur choisit :
  - **un des créneaux proposés** encore ≥ maintenant + 15 min et ≤ `expires` → statut `booked` (nouveau), `data.slot`.
    Notification au challenger ;
  - **« En direct maintenant »** si le challenger est en ligne → `invited` (5 min, comme aujourd'hui, le challenger
    accepte) ; refus ou silence → retour en `b_wait`, même échéance ;
  - **« Contre son fantôme »** → `b_play` comme aujourd'hui (20 min de partie).
- `booked` : rappel aux deux 10 min avant. À l'heure dite, salle d'attente de 10 min (`BD.slotWaitMs`) : les deux prêts →
  `live` (le direct actuel). Challenger absent → retour en `b_wait` pour jouer contre le fantôme, échéance
  `max(expires, slot + 2 h)`. Porteur absent → **caduc**.
- Si le Bâton change de détenteur (duel gagné, successeur) : les `queued` sont réattribués au nouveau porteur (colonne
  `bearer`), sauf le défi du nouveau porteur lui-même, annulé (`void`). Retour à l'urne : tout ce qui est ouvert est
  annulé, comme aujourd'hui.

**Duel caduc (le porteur n'a ni répondu ni joué dans ses 24 h, ou absent à son créneau).**
- Statut `lapsed` (nouveau) ; le Bâton **ne change pas de mains** (fin de l'actuel « forfait = le challenger gagne »).
- Pénalité : Flamme du porteur − **max(50, 25 %)** (`BD.lapseMin`, `BD.lapsePct`). Notification au porteur et au
  challenger, ligne au fil.
- Si la Flamme passe sous `BD.keepFlame` (150) par cette pénalité, le Bâton **choisit son successeur** : le joueur au
  meilleur score du classement (`R.score`), parmi ceux qui pourraient défier (Flamme ≥ 200, niveau, ancienneté, non
  suspendu, `mythicClean`), **hors l'ancien porteur**. Égalité : le plus ancien compte. Transfert par le chemin de
  `transferBaton` ; fil : « 🔥 Le Bâton de feu a choisi … ». Personne d'éligible → **urne**, comme à l'origine.
- Les autres pertes restent comme aujourd'hui : Flamme qui baisse par inactivité, mort politique, remise à zéro par
  l'organisation, compte supprimé → **urne** (décision utilisateur : pas de successeur hors duel caduc).

**Rediffusion.**
- Fin de la partie du porteur en tour par tour : le duel est résolu **tout de suite** (`done`, ou `held` si l'anti-triche
  signale) ; plus de statut `scheduled`, plus de 21 h (`nextReplay`, `BD.replayHour`, `BD.replayLead`,
  `POLITIGO_BATON_REPLAY_MS` disparaissent ; `BATON_K` reste).
- La rediffusion se lance **à la demande** : chaque spectateur la regarde depuis le début, à son rythme (horloge du
  client au moment où il appuie sur « Regarder »). Valable pour les duels en direct comme en tour par tour.
- `GET /api/baton/watch?id=N` sert la rediffusion d'un duel `done` ou `held` ; sans `id`, le direct en cours, sinon la
  dernière rediffusion. Une liste **« Dernières rediffusions »** (5 duels résolus de moins de 7 jours) s'affiche dans
  l'arène quand rien n'est en direct.
- Le résultat n'est plus caché : la ligne au fil part à la résolution.

**Bannières.** Dans `banner()` (`web/batonduel.mjs`), le tissu passe du côté opposé au sens de défilement (elles
défilent vers la droite : tissu à gauche du mât), l'emblème suit.

**Migration au démarrage.** Un `scheduled` existant est résolu tout de suite ; un `b_wait` garde son échéance ;
un `forfeit` historique reste lisible (libellé admin inchangé).

**Textes et console.**
- Cartes de l'arène réécrites pour : la file (« Tu es 2ᵉ dans la file »), le choix du porteur (créneaux, direct, fantôme),
  `booked`, `lapsed`, la rediffusion immédiate. Plus de « 7 jours », « trois jours de répit », « 21 h », « 48 h ».
- Écran du challenger au moment du défi : choix de 0 à 3 créneaux (sélecteur jour + heure au quart d'heure), puis sa partie.
- `admin/ui/admin.js` `BATON_STATUS` : `queued` « dans la file », `booked` « créneau réservé », `lapsed` « caduc (porteur
  absent) » ; `scheduled` gardé pour l'historique.
- Changelog 1.13.0 sans nommer le Bâton (formulation vague, comme les entrées précédentes). Version mineure : contenu joueur.

**Tests.** `tests/baton.server.test.mjs` et `tests/batonduel.client.test.mjs` mis à jour (semaine, répit, 21 h
disparaissent) ; nouveaux cas : limite d'un défi par jour, plafond de 2 par jour du porteur, ordre FIFO, créneaux
invalides refusés, `booked` → `live` / fantôme / caduc, pénalité et successeur (dont « personne d'éligible → urne » et
exclusion de l'ancien porteur), réattribution de la file, rediffusion disponible dès la résolution.

## Précisions (appels du rédacteur, après relecture)

- **Challenger qui ne remplit plus les conditions en arrivant en tête** (Flamme < 200, suspendu, mort, compte supprimé,
  anti-triche) : son duel est annulé (`void`) sans pénalité pour personne, et la tête passe au suivant.
- **« En direct maintenant » ou créneau : nouvelle graine** pour les manches en direct (le challenger connaît déjà
  celles de son fantôme). Les manches du fantôme sont gardées à part (`data.ghost` + sa graine) : si le direct n'a pas
  lieu, le porteur joue contre elles. La rediffusion montre ce qui a réellement décidé du duel.
- **Absent** = ne pas avoir appuyé sur « Je suis prêt » dans les 10 min de la salle d'attente. **Les deux absents** :
  retour en `b_wait` (le porteur doit encore jouer contre le fantôme avant `max(expires, slot + 2 h)`), pas de pénalité
  immédiate.
- **Un duel `held` bloque la file** jusqu'à l'arbitrage : le détenteur du Bâton en dépend. L'alerte admin existe déjà.
- **Le successeur doit être actif** : vu dans les 48 dernières heures, en plus des conditions de défi.
- **Vues :** chaque joueur voit son propre duel ouvert (challenger en `c_play`/`queued` : sa place dans la file) ; le
  porteur voit le duel en tête et le nombre de défis en attente ; les spectateurs voient le direct ou le duel en tête.
  `bq.latest` est remplacé par « le duel de ce joueur, sinon la tête ».

## Laissé au constructeur

Le libellé exact des cartes et notifications ; la forme du sélecteur de créneaux à 360 px ; où vit la liste des dernières
rediffusions dans l'arène ; le nom des nouvelles constantes `BD`.
