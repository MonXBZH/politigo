# Calendrier de l'Avent : rattrapage des cases oubliées — conception courte (1.13.0)

**Pourquoi :** retour joueurs : une case oubliée perd son cadeau et retarde les tenues de Noël (au-delà de 4 jours
ratés, la légendaire est perdue).

**Décidé (option B, utilisateur) :** chaque joueur peut ouvrir ses propres cases oubliées du décembre en cours, quand il
veut, chacune une fois, avec son cadeau habituel. Rattrapage possible jusqu'au 31 décembre (y compris après le 24),
fermé le 1er janvier ; jamais une année passée. Les tenues de Noël suivent (elles comptent les cases ouvertes).

**Non-objectifs :** pas de limite par jour ; pas de rattrapage des années passées ; pas de changement des cadeaux.

**Comment :** action `advent` avec `day` optionnel (entier 1-24). Sans `day` : la case du jour, comme aujourd'hui. Avec
`day` : refusée si hors décembre de l'année du joueur, si `day` ≥ aujourd'hui (≤ 24) ou déjà ouverte. Grille
(`adventCells`) : les cases `missed` deviennent ouvrables ; note sous la grille adaptée.

**Laissé au constructeur :** les textes exacts.
