# Tenues de Noël du calendrier de l'Avent — conception courte (1.12.0)

**Pourquoi :** le calendrier de l'Avent ne donne que des jauges et des bulletins. L'organisateur veut des tenues de saison, gagnables uniquement là, pour les deux camps. Urgent : on est en décembre, le calendrier tourne déjà.

**Objectif :** 10 tenues (4 communes, 3 rares, 2 épiques, 1 légendaire), pool partagé, données par le calendrier en plus du cadeau habituel de la case.
**Non-objectifs :** pas de tirage, pas de boutique, pas de Brocante pour ces tenues ; pas de nouvelle mécanique l'an prochain.
**Anti-objectifs :** une tenue perdue pour une case ratée ; une tenue obtenue hors calendrier (tirage, boutique, échange) ; une fuite de revente (revendre puis se la faire redonner).

**Approches :** jours fixes (écarté : une case ratée = tenue perdue) ; **à la Nᵉ case ouverte** (retenu par l'utilisateur).

**Décidé :**
- Ids, raretés, noms, descriptions et dessins : ceux de `maquette/noel-tenues.mjs` (validés), dans cet ordre : pullmoche, bonnet, guirlande, lutin (commun), confiseur, sapin, renne (rare), fouettard, roimage (épique), perenoel (légendaire). Pool `"noel"`.
- Ouvrir une case donne toutes les tenues de Noël dues et pas encore possédées : la tenue n°i (1 à 10) est due quand le nombre de cases ouvertes cette année ≥ 2i. Les cases ouvertes avant la mise à jour comptent (rattrapage à la case suivante).
- Pool `"noel"` : jamais tirée (`inPool` l'exclut déjà), jamais en boutique, `tradable` faux (Brocante), revente refusée. Ainsi une tenue non possédée est toujours une tenue jamais reçue.
- Garde-robe : les tenues de Noël sont visibles de tous (verrouillées : « Calendrier de l'Avent ») ; feuille du calendrier : une ligne « Tenues de Noël : n/10 · la prochaine à la Nᵉ case ouverte ».
- Textes : sous-titre du calendrier, aide (section Noël), changelog 1.12.0 (sans les noms), README sans noms.
- Version 1.12.0 (contenu joueur).

**Laissé au constructeur :** le libellé exact de la ligne de progression, le style de la carte verrouillée.
