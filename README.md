<p align="center">
  <img src="docs/images/banner.svg" alt="PolitiGo, la République dans la poche" width="100%">
</p>

<p align="center">
  <a href="LICENSE"><img alt="Licence MIT" src="https://img.shields.io/badge/licence-MIT-blue"></a>
  <img alt="Node 24" src="https://img.shields.io/badge/node-24%20LTS-5fa04e">
  <img alt="Aucune dépendance" src="https://img.shields.io/badge/d%C3%A9pendances-0-success">
  <img alt="Docker" src="https://img.shields.io/badge/docker-compose%20%7C%20Portainer-2496ed">
  <img alt="633 tests" src="https://img.shields.io/badge/tests-633-brightgreen">
  <img alt="Satire" src="https://img.shields.io/badge/genre-satire-ff9db0">
</p>

<p align="center">
  <b>Un tamagotchi satirique et multijoueur sur la politique française.</b><br>
  Choisis ton camp, élève ton petit élu de niveau 1 à 100, fais-le évoluer de figure en figure,<br>
  et grimpe au classement de tes amis… sans provoquer sa <i>mort politique</i>.
</p>

---

## 🎬 Aperçu

| Ton élu | Choisir son camp | Le tableau de bord |
|:---:|:---:|:---:|
| <img src="docs/images/game-mobile.png" width="240" alt="Écran principal sur mobile"> | <img src="docs/images/auth.png" width="240" alt="Écran d'inscription et choix du camp"> | <img src="docs/images/sheet-dossier.png" width="240" alt="Le dossier : objets et casseroles"> |

<p align="center">
  <img src="docs/images/game-desktop.png" width="92%" alt="Version ordinateur : l'élu, ses jauges, le classement et le fil en direct">
</p>

| La Buvette | Jouer | Pong des arguments |
|:---:|:---:|:---:|
| <img src="docs/images/sheet-buvette.png" width="240" alt="La Buvette : se nourrir avec des frais de mandat"> | <img src="docs/images/sheet-jouer.png" width="240" alt="Débattre, puis quitte ou double"> | <img src="docs/images/pong.png" width="240" alt="Mini-jeu Pong des arguments"> |

| Le chat de la République | Passation de pouvoir | Mort politique, à gauche | Mort politique, à droite |
|:---:|:---:|:---:|:---:|
| <img src="docs/images/chat-mobile.png" width="200" alt="Le chat : un salon pour tous et un par camp, emojis et images"> | <img src="docs/images/evolution.png" width="200" alt="Animation d'évolution"> | <img src="docs/images/rebirth-left.png" width="200" alt="Renaissance à gauche : la primaire unitaire"> | <img src="docs/images/rebirth-right.png" width="200" alt="Renaissance à droite : le parti change de nom"> |

---

## 🗳️ C'est quoi ?

**PolitiGo** reprend le principe du tamagotchi : un petit compagnon qu'il faut nourrir, soigner, distraire… et surtout ne pas
oublier. Sauf qu'ici, le compagnon est **un élu**, dessiné en pixel art, et qu'il change de visage tous les dix niveaux.

On joue **entre amis**, chacun sur son téléphone : un serveur fait tourner toutes les parties en **temps réel**, et un
**classement en direct** départage les meilleurs éleveurs de la République.

### Deux collections, vingt figures

Au début, tu choisis un camp. Indécis ? Laisse faire le **hasard** 🎲, ou passe ton **test politique** :
cinq questions bien salées (« Un milliardaire s'offre un troisième yacht. Ta réaction ? »), trois réponses chacune,
et le test te propose ton camp. Libre à toi de rejoindre l'autre bord.
Ton élu traverse ensuite sa collection, une nouvelle figure tous les 10 niveaux, jusqu'à la **légende** du niveau 100.

| Niveaux | 🌹 Collection gauche | 🔵 Collection droite |
|:---:|---|---|
| 1 – 9 | Olivier Faure | Valérie Pécresse |
| 10 – 19 | Raphaël Glucksmann | Rachida Dati |
| 20 – 29 | Marine Tondelier | Xavier Bertrand |
| 30 – 39 | François Ruffin | Édouard Philippe *(qui grisonne puis se dégarnit au fil des niveaux)* |
| 40 – 49 | Fabien Roussel | Laurent Wauquiez |
| 50 – 59 | Nathalie Arthaud | Bruno Retailleau |
| 60 – 69 | Sandrine Rousseau | Éric Ciotti |
| 70 – 79 | Philippe Poutou | Marion Maréchal |
| 80 – 89 | Mathilde Panot | Jordan Bardella |
| 90 – 100 | Jean-Luc Mélenchon | Marine Le Pen |

<p align="center">
  <img src="docs/images/collection-left.png" width="45%" alt="La collection gauche au complet">
  &nbsp;
  <img src="docs/images/collection-right.png" width="45%" alt="La collection droite au complet">
</p>

<p align="center">
  <img src="docs/images/legend.png" width="260" alt="Un élu au niveau 100 : la légende de la collection"><br>
  <sub>Niveau 100 : ton élu entre dans la légende… ou dans les manuels.</sub>
</p>

---

## 🎮 Comment ça marche

> 💡 Tout est aussi expliqué **dans le jeu** : Dossier → Aide, et un « ? » en haut de chaque fiche ouvre directement la bonne
> rubrique. L'historique des versions est dans Dossier → Compte.

### Quatre jauges à surveiller

| | Jauge | Elle baisse… | On la remonte avec… |
|:---:|---|---|---|
| 🍞 | **Satiété** | à chaque heure, surtout éveillé | la Buvette : du quignon gratuit (qui fait un peu grimacer) au banquet |
| 💗 | **Moral** | avec le temps, la faim, la saleté… et les casseroles | les débats, le jardin, les douceurs, une tape sur l'épaule, le quitte ou double |
| ⚡ | **Énergie** | avec les heures éveillées et les activités | la nuit, la sieste, le hamac, le café (trois par jour) |
| 🫧 | **Hygiène** | doucement, heure après heure | le savon |

Une jauge **à zéro pendant 24 heures**, et c'est la **mort politique** : la partie repart au niveau 1, avec une animation
de renaissance propre à chaque camp (la *primaire unitaire* à gauche, *le parti change de nom* à droite).

### Le rythme d'une journée

- ⏰ **Le jeu suit l'heure réelle** (Paris). La nuit, de 0 h à 6 h, ton élu dort et récupère.
- 👋 **Passe le voir** : chaque visite rapporte de l'XP, une fois toutes les 2 heures, 8 fois par jour au maximum.
- 🎮 **Trois mini-jeux** : 2 activités par visite, 8 par jour. Plus le jeu est difficile, plus il rapporte : **35 XP** au plus
  pour le Pong, **50** pour le Débat chrono, **70** pour la Manif, selon ton score.
  - 🎤 **Débat chrono** : 15 secondes pour enchaîner les réponses de ta ligne, tirées dans le désordre parmi 64 questions.
    « Programme économique ? » : à gauche on taxe les riches, à droite les pauvres, et « taxer les politiques » est hors sujet pour tout le monde.
    Une bonne réponse ajoute 1,5 seconde, une erreur en coûte une, et la partie s'arrête à 30 bonnes réponses.
  - ✊ **Manif**, un jeu par camp. À gauche, **Le Cortège** : tiens le défilé de République à Nation en esquivant LBD et lacrymo,
    avec un parapluie pour parer. À droite, **L'Épervier** : interpelle les manifestants avec ton CRS, esquive pavés et molotovs,
    et gare aux journalistes et aux collègues infiltrés, qui coûtent des points. Merguez de manif d'un côté, rapport d'incident
    de l'autre : chacun a de quoi retrouver une vie.
  - 🏓 **Pong des arguments** : renvoie les piques de l'adversaire pendant 20 secondes.
- 🎲 **Quitte ou double** : juste après un débat, une revanche à pile ou face. Gagnée : moral **+12** et énergie **+12**.
  Perdue : un **stress ×2**.
- 💼 **Frais de mandat (FM)** : la monnaie du jeu, 2 FM gagnés par heure de vie. **Aucun achat réel, jamais.**
- 📈 **La forme compte** : bien soigné, il gagne de l'XP plus vite et enchaîne les séries. Négligé, il régresse. Une **série**, ce sont des heures de suite en forme « Excellente » (les quatre
  jauges à 50 ou plus, vérifiées chaque heure, nuit comprise) : chacune ajoute +1 % d'XP passive, jusqu'à +25 %. Elle retombe à zéro
  dès qu'une heure se termine avec une jauge sous 50, et à la mort politique ; la série record, elle, est gardée.
  Avec six visites et quelques activités par jour, le niveau 100 se gagne en une quinzaine de jours,
  un peu moins si tu brilles aux mini-jeux.

### Les casseroles

Chaque personnage traîne **deux casseroles** : des stress qui tombent au hasard, plus souvent quand son moral est bas.
Chacune fait un clin d'œil à un **fait public** (un score électoral, une petite phrase, une procédure, avec son stade exact),
et toutes sont recensées, avec leurs références, dans **[docs/SOURCES.md](docs/SOURCES.md)**.

### Les événements

Pour animer la partie, l'organisation lance des événements de quelques heures : XP doublée, missions sans limite, missions
express, pluie de bulletins, tirages offerts, soldes à la Buvette, sac postal, nuit des duels ou immunité parlementaire. Un
bandeau en haut de l'écran annonce ce qui est en cours et le temps restant.

### Entre deux visites

De quoi s'occuper entre deux passages obligés : ces activités jouent sur les **jauges** et rapportent des bulletins pour
la Tombola. Les missions donnent aussi un peu d'**XP**.

- 🚩 **Missions** : envoie ton élu sur le terrain, une mission à la fois et 6 par jour, de 30 minutes à une nuit entière.
  Plus elle dure, plus elle rapporte : de +10 à +30 XP à chaque rapport, de 1 à 3 bulletins une fois par jour.
  Mêmes effets dans les deux camps, mais pas le même agenda : *Tractage au marché* ou *Serrage de mains au marché*,
  *Retraite en gîte coopératif* ou *Thalasso à La Baule*, *Nuit debout* ou *Soirée au Fouquet's*… La mission risquée se
  joue à pile ou face au moment du rapport. Une notification prévient quand le rapport t'attend.
- ✉️ **Le courrier des électeurs** : une lettre environ toutes les 45 minutes, de 7 h à 23 h, qu'on ait répondu ou non
  (3 au plus attendent dans la boîte), avec deux ou trois réponses possibles, chacune avec ses effets.
- 🎯 **Objectifs du jour** : trois défis tirés chaque matin (« Militant modèle », « Agenda de ministre »…), récompensés
  en jauges.
<p align="center">
  <img src="docs/images/sheet-missions.png" width="240" alt="Les missions : une en cours, les autres au catalogue, avec leurs effets sur les jauges">
</p>

- 🔥 **La Flamme** : elle grandit avec ton assiduité, jour après jour. Des jauges tenues au-dessus de 50 toute la journée,
  les objectifs remplis, des visites étalées, quelques missions et lettres : jusqu'à 15 points par jour. Une journée
  sans visite la fait baisser, une mort politique aussi. On dit qu'elle attire quelque chose…

### La Tombola, la Loterie et la Garde-robe

À gauche **La Tombola de la Fête**, à droite **La Loterie du Gala** : de quoi habiller ton élu et lui mettre quelque chose
dans la main. **Purement cosmétique** : aucun effet sur le jeu, et **jamais d'argent réel**.

- 🎟️ **Un tirage gratuit par jour**, puis un **bulletin** par tirage. Les bulletins se gagnent seulement en jouant :
  de 1 à 3 par mission selon sa durée (6 par jour au plus), un par objectif du jour atteint, un toutes les trois lettres
  répondues (2 par jour au plus pour le courrier).
- 🌈 **Cinq raretés** : commun (60 %), rare (28 %), épique (9,5 %), légendaire (2 %) et ultra rare (0,5 %). Un tirage
  garanti épique au 10ᵉ sans en voir, légendaire au 50ᵉ, ultra rare au 80ᵉ. Un ultra rare ne remet pas à zéro le compteur du légendaire, et le légendaire garanti est un
  légendaire que tu n'as pas encore, tant qu'il t'en manque un.
- 🎊 **Les doublons s'empilent, puis deviennent des confettis**. Un doublon commun, rare, épique ou légendaire rejoint la Garde-robe en 2e exemplaire (badge ×2, à échanger à la Brocante ou à revendre) ; le suivant devient des confettis. Un réglage par pièce coupe le cumul. Les confettis s'échangent contre la case de ton choix : 100 pour une commune, 200 pour une rare, 300 pour une épique, 500 pour une légendaire.
- 👔 **La Garde-robe** (Dossier) : une vingtaine de tenues par camp, du *Bleu de travail* au *Front populaire, 1936*,
  du *Pull sur les épaules* au *Général, 1958*, et une cinquantaine d'objets à brandir, plus **la vague satirique** (35 pièces : 14 tenues et 21 objets, dont 9 pour les deux
  camps). La tenue se superpose à tous les personnages de la collection.

| La Tombola de la Fête | Un tirage | La Garde-robe, à gauche | La Garde-robe, à droite | Les objets |
|:---:|:---:|:---:|:---:|:---:|
| <img src="docs/images/gacha-tombola.png" width="160" alt="La Tombola de la Fête : l'urne, les bulletins et les chances"> | <img src="docs/images/gacha-tirage.png" width="160" alt="Un tirage : la carte révélée dans la couleur de sa rareté"> | <img src="docs/images/garde-robe-gauche.png" width="160" alt="Les tenues de gauche : la première de chaque rareté, les autres à découvrir"> | <img src="docs/images/garde-robe-droite.png" width="160" alt="Les tenues de droite : la première de chaque rareté, les autres à découvrir"> | <img src="docs/images/garde-robe-objets.png" width="160" alt="Les objets à brandir : le premier de chaque rareté, les autres à découvrir"> |

<sub>Pas de divulgâchage : seule la première pièce de chaque rareté est montrée ici, le reste se découvre en jeu.</sub>

### Entre amis

- 🏆 **Classement en direct** : score, niveau, série record, survie. Chaque ligne montre l'élu en petit, avec sa tenue et
  son objet. Touche-le pour ouvrir sa **fiche** : l'élu en grand, son niveau, ses duels gagnés et perdus, et le bouton
  pour le défier.

| Le classement | La fiche d'un joueur |
|:---:|:---:|
| <img src="docs/images/classement-portraits.png" width="240" alt="Le classement avec les élus en petit, habillés"> | <img src="docs/images/fiche-joueur.png" width="240" alt="La fiche d'un joueur : l'élu en grand, son niveau et ses duels"> |

- ⚔️ **Duels** : défie un autre élu au Débat chrono. Mêmes questions pour les deux, le meilleur score gagne.
  Tu joues d'abord, ton rival a 24 h pour relever le défi ou le refuser (sans rien perdre).
  Victoire : **+40 XP**, moral +10, énergie +5. Défaite : −15 XP, moral −10, énergie −5, sans jamais perdre de niveau
  ni descendre une jauge sous 25. Dès le niveau 5, trois défis par jour.
- 🧺 **La Brocante** : un tableau d'annonces où les joueurs échangent tenues et objets de leur Garde-robe, y compris entre les
  deux camps. Dépose une annonce (1 à 3 objets, ce que tu cherches), **troque** tout de suite si tu as ce qu'elle demande, ou
  fais une **offre** que l'auteur accepte ou refuse. Dès le niveau 5 et 3 jours de compte, 3 échanges par jour ; les ultra rares s'échangent (pas en double chez le receveur) ; une annonce peut
  demander « l'auteur valide » : les joueurs n'envoient que des offres. Tu es prévenu des offres, et les échanges entre camps s'affichent dans le fil.
- 🎄 **Tenues du calendrier de l'Avent** (Trêve des confiseurs) : dix tenues de Noël, de commune à légendaire, une toutes les deux cases ouvertes, pour les deux camps. Elles ne sortent ni de la tombola, ni de la boutique, ni de la Brocante, et ne se revendent pas.
- 🖌️ **Collage et La Nuit du collage** (dès le niveau 3, 24 h sur 24) : les deux camps se disputent des murs d'affiches de 8 × 6 cases.
  5 affiches par jour, un coup de pinceau de 3 secondes : plus il est juste, plus l'affiche est solide (et l'XP, ×1,5 de 20 h à 8 h). On rafraîchit les siennes, on
  abîme celles de l'adversaire jusqu'à retourner la case ; une affiche s'use et disparaît au bout de 48 h. À minuit, le camp qui
  tient le plus de cases l'emporte (à condition d'avoir collé dans la journée) et chacun de ses colleurs gagne un bulletin ; le camp en
  infériorité reçoit des bénévoles. Un titre de **Colleur de la semaine**, avec son badge, récompense le plus actif.
- 🔔 **Notifications** : sois prévenu d'un défi ou d'un résultat même le jeu fermé (Dossier → Compte).
  Sur iPhone, ajoute d'abord PolitiGo à l'écran d'accueil.
- 💬 **Le chat** (si l'organisateur l'ouvre, salon par salon) : un salon pour tout le monde et un salon réservé à ton camp. Emojis, images et GIF (colle celui de ton
  clavier ou envoie un fichier de 2 Mo), signalement en un geste, messages effacés au bout de 7 jours. Une pastille compte
  les non-lus, sans notification ni son, et rien ne s'affiche pendant un mini-jeu.
- 📰 **Fil de la République** : les évolutions, les morts politiques et les beaux scores aux mini-jeux et les duels de chacun, en temps réel.
- 🔐 **Sur invitation** : un code donné par l'organisateur, et le nombre de comptes plafonné.

### Pour l'organisateur

Une **interface d'administration** facultative, dans son propre conteneur, pour le réseau local : tableau de bord, fiches
des joueurs (mot de passe, déblocage, renommage, suspension, suppression, protection), **annonces** immédiates ou planifiées (à tous, à un camp, à un
joueur), ouverture et modération du chat (avec le fil de tous les salons en direct), modération du fil, duels, Brocante (annonces et échanges, avec un signal « même réseau »), Collage (les dernières nuits, les colleurs et les murs, en lecture seule), code d'invitation en un clic,
inscriptions et événements à chaud, sauvegardes automatiques, **détection de bots**, journal des actions. Les cas à traiter (signalements,
duels suspects, comptes louches, comptes abandonnés, événements rares) remontent en direct dans « À traiter », avec un son et une notification
système. L'organisateur peut nommer des **modérateurs** parmi les joueurs, avec des droits choisis un par un. La fiche d'un
joueur montre aussi sa Flamme, ses bulletins et sa Garde-robe. Une seule console gère **plusieurs parties**, sur la même machine
ou sur d'autres : chaque partie s'y rattache par trois variables d'environnement.

<p align="center">
  <img src="docs/images/admin-dashboard.png" width="92%" alt="L'interface d'administration : tableau de bord d'une partie">
</p>

---

## 🛠️ Sous le capot

```mermaid
flowchart LR
  P["📱 Navigateur<br/>web/app.js"] -- HTTPS --> RP["Reverse proxy<br/>TLS + domaine"]
  RP -- HTTP --> W["web · nginx<br/>fichiers du jeu"]
  W -- "/api/*" --> A["api · Node 24<br/>server.mjs"]
  W -- "/events (SSE)" --> A
  A --- R["rules.mjs + modules<br/>règles partagées"]
  P -. "importe aussi" .-> R
  A --- DB[("SQLite<br/>volume Docker")]
  AD["admin · Node 24<br/>facultatif, LAN"] -- "socket Unix" --> A
  A2["api d'une autre partie<br/>facultatif"] -- "liaison TLS" --> AD
```

- **Le serveur fait foi.** Il détient les parties, fait tourner l'horloge de chacun (même page fermée) et vérifie chaque
  action. Le navigateur affiche et anime, il ne décide rien.
- **Les mêmes règles des deux côtés** : `web/rules.mjs` et ses modules (activités, Tombola et Garde-robe…) sont importés
  par le navigateur et par le serveur. Les tirages, eux, n'ont lieu que sur le serveur.
- **Temps réel** par Server-Sent Events : le classement, le fil et le chat se mettent à jour sans recharger la page.
- **Administration sans port ouvert sur l'API** : l'interface d'admin parle à sa partie par un socket Unix partagé entre les
  deux conteneurs. Les autres parties se connectent d'elles-mêmes à la console, en TLS avec certificat épinglé et un jeton chacune.
- **Zéro dépendance** : Node 24 seul (`node:http`, `node:sqlite`, `node:crypto`), aucun `npm install`.
- **Robuste aux maintenances** : après un arrêt, même de plusieurs jours, chaque partie revient sur l'heure réelle, sans
  que les jauges bougent ; personne ne meurt parce que le serveur était éteint.
- **Sécurité** : mots de passe hachés (scrypt), cookies `__Host-`, protection CSRF, limites de tentatives, CSP stricte sans
  `unsafe-inline`, conteneurs non-root en lecture seule et sans capacités. Le détail est dans le [guide technique](docs/DEPLOIEMENT.md#4-sécurité-en-bref).

---

## 🚀 Installer sa partie

Il faut un serveur avec Docker. Les images sont publiées sur le registre GitHub, pour `amd64` et `arm64`.

```bash
git clone https://github.com/MonXBZH/politigo.git && cd politigo
cp .env.example .env          # POLITIGO_BIND = l'IP du serveur, le reste convient pour commencer
docker compose up -d --build
docker compose logs api       # le code d'invitation à donner aux amis s'y affiche
docker compose logs admin     # le mot de passe de l'interface d'administration (http://serveur:8090), si .env n'en fixe pas
                              # (console lancée par COMPOSE_PROFILES=admin, déjà dans .env.example)
```

Puis place-le derrière ton reverse proxy en HTTPS. Pour un simple essai en local, sans proxy ni HTTPS, mets
`COOKIE_SECURE=0` et `PROXY_HOPS=1` dans `.env` : sinon le navigateur refuse le cookie de session. Le **[guide technique](docs/DEPLOIEMENT.md)** détaille tout :
les variables, la configuration nginx du reverse proxy, le pare-feu, la stack **Portainer** avec les images prêtes,
les sauvegardes, les mises à jour, le cycle de développement et les tests.

---

## 🤝 Contribuer

- Le travail se fait sur la branche **`dev`** ; `main` ne reçoit que des pull requests, et publie les images.
- Chaque pull request passe la batterie de tests (`bash tests/run-server.sh`, dans l'image Node de production).
- **Un fait dépassé, une procédure qui a évolué ?** Ouvre une *issue* : l'exactitude des références passe avant tout.
  Les références vivent dans `web/rules.mjs`, et `docs/SOURCES.md` se régénère avec `tools/make-sources.mjs`.

---

## 🙏 Crédits

- **L'idée** vient de [TamaDigi](https://github.com/MonXBZH/TamaDigi), un V-Pet pour ESP32 à écran rond, lui-même issu du
  moteur [TamaPoke](https://github.com/socquique/TamaPoke) de Quique Tortosa. PolitiGo en reprend l'esprit et le format
  (l'écran rond de 466 px), mais c'est une réécriture complète pour le web : aucun code n'en provient.
- **Polices** : [Fredoka](https://github.com/hafontia/Fredoka-One) (The Fredoka Project Authors) et
  [Inter](https://github.com/rsms/inter) (The Inter Project Authors), sous licence SIL Open Font License 1.1
  ([Fredoka](web/fonts/OFL-fredoka.txt), [Inter](web/fonts/OFL-inter.txt)), servies depuis le jeu lui-même.
- **Dessins** : tous les sprites sont originaux, tracés pixel par pixel dans le code (aucune image importée).

---

## ⚠️ Avertissements

> **PolitiGo est une œuvre satirique.** Il relève de la parodie et de la caricature, et n'a d'autre but que de faire sourire.

- **Aucune affiliation** avec les personnes, partis ou institutions évoqués, et **aucune prise de position** : les deux camps
  sont traités sur un pied d'égalité, et ni le jeu ni ses auteurs n'appellent à voter pour qui que ce soit.
- **Les répliques sont inventées ou librement adaptées**, jamais présentées comme des citations exactes ; le jeu n'a aucune
  valeur d'information.
- **Les faits évoqués sont publics** et accompagnés de leur source ([docs/SOURCES.md](docs/SOURCES.md)). Quand une procédure
  judiciaire est citée, c'est avec son stade exact au moment de l'écriture : **la présomption d'innocence s'applique** à
  toute personne qui n'a pas été définitivement condamnée.
- **Les dessins sont des caricatures originales**, sans photo ni logo officiel.
- **Aucun argent réel** : la seule monnaie, les frais de mandat, se gagne en gardant son élu en vie.
- **Données** : seuls le pseudo, le mot de passe haché, la partie, les messages du chat (effacés au bout de 7 jours) et une empreinte
  non réversible de la dernière adresse de connexion (pour repérer les échanges entre comptes d'une même personne) sont
  enregistrés, sur le serveur de l'organisateur. Aucune adresse IP en clair n'est conservée. Chaque joueur peut supprimer son compte
  depuis Dossier → Compte.
- **Une personne citée estime un contenu inexact ou blessant ?** Ouvre une *issue* sur ce dépôt : il sera revu, corrigé ou
  retiré sans discussion.

---

## 📄 Licence

Le code et les dessins sont sous licence **[MIT](LICENSE)**. Les polices restent sous leur propre licence (SIL OFL 1.1).
Les noms des personnes, partis et institutions cités appartiennent à leurs titulaires ; aucun droit n'est revendiqué dessus.

<p align="center"><sub>Fait avec 🌹, 🔵 et beaucoup de café de la permanence.</sub></p>
