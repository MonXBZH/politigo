# L'Épervier plus juste — conception courte (1.13.0)

**Pourquoi :** retours joueurs (camp de droite). L'Épervier est jugé bien plus dur que le Cortège. Trois causes dans le
code : une erreur coûte 2 ou 3 fois une bonne prise ; les pièges (presse, infiltrés) qu'on évite repassent à chaque vague
pendant que les bonnes cibles disparaissent, et les renforts n'arrivent jamais tant qu'un piège attend à l'abri ; le
bonus plafonne à 12 prises nettes, contre un score courant au Cortège.

**Objectif :** un +35 XP atteignable par un bon joueur, comme au Cortège. **Non-objectifs :** toucher au Cortège, au
débat, aux plafonds anti-triche. **Anti-objectif :** un Épervier sans risque (les pièges restent pénalisants).

**Approches :** baisser seulement le bonus (écarté : le terrain se vide toujours de bonnes cibles) ; **pénalités +
renouvellement des vagues + bonus** (retenu par l'utilisateur).

**Décidé :**
- `TRAP` (`web/minigames.mjs`) : presse −1, infiltré −1 (au lieu de −2 et −3).
- Fin de vague : les pièges à l'abri (`state:"safe"`) quittent le terrain ; puis la vague suivante est complétée de
  nouveaux manifestants pour compter au moins 3 cibles attrapables (non-pièges) en attente.
- `MINI.epervier.bonusRate` 3 → 4 (`web/rules.mjs`) : +35 XP à 9 points nets.
- Changelog 1.13.0 : « L'Épervier est plus juste » (pénalités plus douces, vagues renouvelées, bonus plus vite atteint).

**Laissé au constructeur :** le côté d'apparition des renforts de complément, le libellé exact du changelog.
