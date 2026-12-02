// The in-game guide (Dossier → Aide, and the « ? » of each sheet): one section per theme, written for the players, its
// numbers read from the rules themselves so that the guide never drifts from the game. Nothing about what only the
// most assiduous discover (no spoiler): the Flamme is described, not what it attracts.
import {XP,DUEL,DEBATE,MINI,PONG_RULES} from "./rules.mjs";
import {MISSION_RULES,MISSIONS,MAIL,GOALS_PER_DAY,FLAME} from "./activities.mjs";
import {ODDS,PITY,CONFETTI,EXCHANGE,RARITY_LABEL} from "./wardrobe.mjs";
import {WALL_W,WALL_H,MAX_WALLS,DAILY_QUOTA,WEAR_H,BRUSH_MS,SOLIDITY,XP as WALL_XP,WALL_NIGHT,WAVE_HOURS} from "./wall.mjs";

const pct=v=>`${String(v).replace(".",",")} %`;
const mins=ms=>ms>=36e5?`${ms/36e5} h`:`${Math.round(ms/6e4)} min`;
const longest=Math.max(...MISSIONS.map(m=>m.ms)),shortest=Math.min(...MISSIONS.map(m=>m.ms));
const rarities=["commun","rare","epique","legendaire","ultra"];
const tierXp=t=>t*MISSION_RULES.xpPerTier;

// {id, title, parts: [string (a paragraph) | string[] (a list)]}
export const HELP=[
 {id:"demarrer",title:"Bien démarrer",parts:[
  "Ton élu est un petit compagnon à garder en forme. Il vit à l'heure réelle de Paris, même quand le jeu est fermé : passe le voir plusieurs fois par jour.",
  ["Manger et Soins : dépense tes frais de mandat (FM) pour remonter ses jauges.",
   "Jouer : les mini-jeux, les duels, les missions, le courrier et les objectifs du jour.",
   "Dossier : la Garde-robe, la Tombola de ton camp, tes objets, ton compte et cette aide.",
   "Touche l'écran de jeu pour lui taper sur l'épaule : ça lui remonte un peu le moral."],
  "Chaque fiche du jeu a son « ? » en haut : il ouvre directement la bonne rubrique de cette aide."]},
 {id:"jauges",title:"Les jauges et la mort politique",parts:[
  "Quatre jauges, de 0 à 100 : satiété, moral, énergie, hygiène. Elles baissent heure après heure, plus vite quand il est éveillé.",
  [`Une jauge à zéro pendant ${XP.deathHours} heures, et c'est la mort politique : la partie repart au niveau 1.`,
   "Sous 25, une jauge clignote : c'est le moment de passer à la Buvette ou aux Soins.",
   "La nuit, de 0 h à 6 h, il dort et récupère de l'énergie. Le reste du temps, la sieste fait de même, en plus lent.",
   "Les casseroles (des stress tirés au hasard, plus souvent quand le moral est bas) font perdre un peu de moral."],
  "Tu peux aussi repartir de toi-même dans l'autre camp, ou dans le tien, depuis le Dossier : c'est une démission."]},
 {id:"xp",title:"XP, niveaux et frais de mandat",parts:[
  [`Une visite rapporte de l'XP, une fois toutes les ${XP.visitGap} heures, ${XP.visitsPerDay} fois par jour au plus.`,
   `Les activités (mini-jeux) : ${XP.actsPerVisit} par visite, ${XP.actsPerDay} par jour. Le Pong rapporte ${PONG_RULES.xp} XP et la Manif ${MINI.cortege.xp}, plus un bonus selon ton score ; le Débat chrono, ${String(MINI.debate.bonusRate).replace(".",",")} XP par bonne réponse (${MINI.debate.bonusCap} au plus).`,
   `Les missions : de +${tierXp(1)} à +${tierXp(3)} XP à chaque rapport, selon leur durée.`,
   "La forme compte : bien soigné, il gagne de l'XP plus vite et enchaîne les séries ; négligé, il régresse.",
   `Une série, ce sont des heures de suite en forme « Excellente » : les quatre jauges à ${XP.excellent} ou plus, vérifiées chaque heure, nuit comprise. Chaque heure de série ajoute +1 % d'XP passive, jusqu'à +${Math.round(XP.streakCap*100)} %. La série retombe à zéro dès qu'une heure se termine avec une jauge sous ${XP.excellent} (forme Correcte, Négligée ou Abandonnée), et à la mort politique. Ta série record, elle, est gardée.`,
   "Une nouvelle figure tous les 10 niveaux, jusqu'à la légende du niveau 100."],
  "Les frais de mandat (FM) tombent à chaque heure où il reste en vie. Ils servent à la Buvette et aux Soins. Aucun achat réel, jamais."]},
 {id:"jeux",title:"Les mini-jeux",parts:[
  [`Débat chrono : ${MINI.debate.ms/1000} secondes pour enchaîner les réponses de ta ligne. Une bonne réponse ajoute ${String(DEBATE.gain/1000).replace(".",",")} s, une erreur coûte une seconde, une réponse donnée en moins de ${String(DEBATE.minReact/1000).replace(".",",")} s ne compte pas, ${DEBATE.maxPoints} points au plus.`,
   `Manif, un jeu par camp : Le Cortège à gauche (${MINI.cortege.ms/1000} s), L'Épervier à droite (${MINI.epervier.ms/1000} s). La merguez de manif et le rapport d'incident redonnent une vie.`,
   `Pong des arguments : renvoie les piques de l'adversaire pendant ${PONG_RULES.ms/1000} secondes.`,
   "Juste après un débat, le quitte ou double : pile, du moral et de l'énergie en plus ; face, un stress."],
  "Au doigt, à la souris ou au clavier."]},
 {id:"duels",title:"Les duels",parts:[
  "Défie un autre élu au Débat chrono (Jouer → Duels) : mêmes questions pour les deux, le meilleur score gagne. À score égal, celui qui a fait le moins d'erreurs l'emporte.",
  [`Tu joues d'abord ; ton rival a ${DUEL.window/36e5} heures pour relever le défi ou le refuser, sans rien perdre.`,
   `Victoire : +${DUEL.win.xp} XP, moral +${DUEL.win.moral}, énergie +${DUEL.win.energy}. Défaite : ${DUEL.loss.xp} XP, moral ${DUEL.loss.moral}, énergie ${DUEL.loss.energy}, sans jamais perdre de niveau ni descendre une jauge sous ${DUEL.floor}.`,
   `Dès le niveau ${DUEL.minLevel}, ${DUEL.perDay} défis par jour, un seul duel ouvert avec le même rival, et pas de nouveau duel entre vous moins de 24 h après le précédent.`,
   "Dans la liste des adversaires, ceux que tu ne peux pas défier sont grisés, avec la raison à côté de leur pseudo."]]},
 {id:"activites",title:"Missions, courrier et objectifs du jour",parts:[
  "De quoi s'occuper entre deux visites. Toutes jouent sur les jauges et rapportent des bulletins pour la Tombola, jamais de FM. Les missions donnent aussi de l'XP.",
  [`Missions : une à la fois, ${MISSION_RULES.perDay} par jour, de ${mins(shortest)} à ${mins(longest)}, avec au moins ${MISSION_RULES.minEnergy} d'énergie. Celle de nuit part seulement à partir de ${MISSION_RULES.nightFrom} h. Une notification te prévient quand le rapport t'attend ; la mission risquée se joue à pile ou face au moment du rapport.`,
   `Récompense d'une mission, selon sa durée : jusqu'à 1 h, +${tierXp(1)} XP et 1 bulletin ; jusqu'à 3 h, +${tierXp(2)} XP et 2 bulletins ; à partir de 4 h, +${tierXp(3)} XP et 3 bulletins. La mission risquée paie pareil, réussie ou non.`,
   `Courrier des électeurs : une lettre environ toutes les ${MAIL.slotMin} minutes, de ${MAIL.quietTo} h à 23 h, que tu aies répondu ou non. Ta boîte en garde ${MAIL.box} : au-delà, les électeurs se lassent. Choisis ta réponse : chacune a ses effets.`,
   `Objectifs du jour : ${GOALS_PER_DAY} défis tirés chaque matin, récompensés en jauges.`],
  `Bulletins : ceux d'une mission se gagnent une fois par jour, ${MISSION_RULES.bulletinsPerDay} au plus par jour pour toutes les missions, mais l'XP tombe à chaque rapport. S'y ajoutent un bulletin par objectif atteint et un toutes les ${MAIL.bulletinEvery} lettres répondues (${MAIL.bulletinsPerDay} par jour au plus pour le courrier).`]},
 {id:"flamme",title:"La Flamme",parts:[
  `Elle grandit avec ton assiduité, jour après jour, et s'affiche sous les quatre jauges. Chaque journée terminée lui ajoute jusqu'à ${FLAME.gauges+FLAME.goals+FLAME.visits+FLAME.missions+FLAME.letters} points :`,
  [`toutes les jauges tenues à ${FLAME.gaugeMin} ou plus toute la journée : +${FLAME.gauges} ;`,
   `les ${GOALS_PER_DAY} objectifs du jour remplis : +${FLAME.goals} ;`,
   `au moins ${FLAME.visitsMin} visites étalées sur ${FLAME.spanH} heures : +${FLAME.visits} ;`,
   `${FLAME.missionsMin} missions : +${FLAME.missions} ; ${FLAME.lettersMin} lettres : +${FLAME.letters}.`],
  `Une journée sans aucune visite lui fait perdre ${Math.round((1-FLAME.idle)*100)} %, une mort politique ${Math.round((1-FLAME.death)*100)} %. On dit qu'elle attire quelque chose…`]},
 {id:"tombola",title:"La Tombola, la Loterie et la Garde-robe",parts:[
  "À gauche La Tombola de la Fête, à droite La Loterie du Gala (Dossier). De quoi habiller ton élu et lui mettre quelque chose dans la main. Purement cosmétique, et jamais d'argent réel.",
  ["Un tirage gratuit par jour, puis un bulletin par tirage.",
   `Chances : ${rarities.map(r=>`${RARITY_LABEL[r].toLowerCase()} ${pct(ODDS[r])}`).join(", ")}.`,
   `Tirages garantis : ${RARITY_LABEL.epique.toLowerCase()} (ou mieux) au ${PITY.epique}ᵉ tirage sans en voir, ${RARITY_LABEL.legendaire.toLowerCase()} au ${PITY.legendaire}ᵉ, ${RARITY_LABEL.ultra.toLowerCase()} au ${PITY.ultra}ᵉ. Le légendaire garanti est un légendaire que tu n'as pas encore, tant qu'il en manque, et un ultra rare ne remet pas son compteur à zéro.`,
   `Un doublon commun, rare, épique ou légendaire rejoint ta Garde-robe en 2e exemplaire (badge ×2) ; un troisième, et tout doublon ultra rare, devient des confettis (${rarities.map(r=>CONFETTI[r]).join(", ")} selon la rareté). Un légendaire tiré au hasard est d'abord un légendaire que tu n'as pas encore.`,
   `Dans la Garde-robe, « Revendre » : choisis une pièce en double ou non, puis « Revendre 1 » ou « Tout revendre », contre son prix en confettis (deux touches pour confirmer). Quand la dernière part, la pièce n'est plus dans ta Garde-robe et ne se porte plus. Case « Doubles en confettis » : la pièce ne se cumule plus et ses doublons deviennent des confettis. Le dernier exemplaire d'une pièce qui est dans une annonce ouverte ou une offre en attente de la Brocante ne se revend pas.`,
   `${EXCHANGE.cost.commun}, ${EXCHANGE.cost.rare}, ${EXCHANGE.cost.epique} ou ${EXCHANGE.cost.legendaire} confettis s'échangent contre une pièce commune, rare, épique ou légendaire de ton choix.`],
  "La Garde-robe range tes tenues et tes objets : touche-en un pour le porter, touche-le de nouveau pour l'enlever. Une tenue s'enfile par-dessus tous les personnages de la collection."]},
 {id:"brocante",title:"La Brocante",parts:[
  "Le tableau d'annonces où les joueurs s'échangent tenues et objets de leur Garde-robe. Les deux camps s'y croisent : l'objet reçu se porte, quel que soit son camp.",
  ["Dépose une annonce : 1 à 3 objets que tu possèdes, et ce que tu cherches (des objets précis, une rareté, quelques bulletins, ou « faites-moi une offre »). Tu as 3 annonces ouvertes au plus, et 10 annonces déposées par jour, même retirées.",
   "Une offre refusée ne se renouvelle pas sur la même annonce. Une annonce n'expire pas : elle reste jusqu'à ce que tu la retires, qu'un échange se fasse ou qu'un des objets annoncés change de mains. L'objet en vitrine reste à toi, tu peux le porter.",
   "« Troquer » : si tu as ce qui est demandé, l'échange se fait tout de suite. Sinon, « Faire une offre » : l'auteur accepte ou refuse. Tu as 5 offres en attente au plus, une par annonce, et 10 offres par jour.",
   "Les bulletins n'accompagnent que des objets : jamais de bulletins seuls contre rien, et 20 au plus par côté.",
   "Pour échanger : niveau 5, un compte d'au moins 3 jours, et 3 échanges par jour. Tout le monde peut regarder. Une annonce est masquée tant que son auteur est absent depuis plus de 14 jours, suspendu, sous le niveau 5 ou à sa limite du jour.",
   "Tu peux recevoir un objet que tu possèdes déjà : il devient ton 2e exemplaire. Et tu peux céder un objet en double sans perdre la pièce. Certains objets très rares ne s'échangent pas. Un objet ultra rare s'échange, mais on ne peut pas recevoir un ultra qu'on a déjà.",
   "Une annonce peut dire ce que tu cherches et attendre ton accord : on t'envoie alors une offre, tu acceptes ou refuses.",
   "Céder une pièce en double te laisse ton exemplaire ; céder ta dernière la retire de ta Garde-robe, et si tu la tires plus tard, c'est une nouvelle pièce. Rien d'autre ne change : ni XP, ni jauges, ni confettis.",
   "Tu es prévenu d'une offre reçue, d'un échange conclu ou d'une réponse à ton offre. Les échanges entre camps s'affichent dans le fil.",
   "Vie privée : le jeu garde une empreinte non réversible de ta dernière adresse de connexion, pour repérer les échanges entre comptes d'une même personne ; jamais l'adresse elle-même."]]},
 {id:"collage",title:"Collage et la Nuit du collage",parts:[
  `Les deux camps se disputent des murs d'affiches. « Collage » le jour, « La Nuit du collage » de ${WALL_NIGHT.start} h à ${WALL_NIGHT.end} h (heure de Paris), avec ${String(WALL_NIGHT.xp).replace(".",",")} fois plus d'XP la nuit (cumulable avec un événement « XP doublée »). Ouvert 24 h sur 24, à partir du niveau 3.`,
  [`Les murs : ${WALL_W} × ${WALL_H} cases. Quand le dernier est plein, un nouveau s'ouvre (${MAX_WALLS} au plus) ; les flèches ◀ ▶ changent de mur.`,
   `${DAILY_QUOTA} affiches par jour. Un coup de pinceau abandonné en use une quand même.`,
   `Le pinceau : ${BRUSH_MS/1000} secondes, arrête-le au bon moment. Parfait, bon ou bâclé : solidité ${SOLIDITY.parfait}, ${SOLIDITY.bon} ou ${SOLIDITY.bacle}, et ${WALL_XP.parfait}, ${WALL_XP.bon} ou ${WALL_XP.bacle} XP (×${String(WALL_NIGHT.xp).replace(".",",")} la nuit).`,
   "Sur ta propre affiche, tu la rafraîchis : son âge repart à zéro, avec la meilleure des deux solidités. Sur celle de l'adversaire, tu retires 1 de solidité ; à 0, la case change de camp.",
   `L'usure : une affiche est nette moins de ${WEAR_H.pale} h, pâlie jusqu'à ${WEAR_H.torn} h, déchirée jusqu'à ${WEAR_H.free} h. À ${WEAR_H.free} h, la case est libre.`,
   "À minuit, on compte les cases. Seul un camp qui a eu au moins un colleur dans la journée peut gagner : celui qui a le plus de cases l'emporte, une égalité donne la victoire aux deux, et un camp seul l'emporte avec au moins une case.",
   "Chaque colleur du camp gagnant, pour sa journée, reçoit 1 bulletin pour la Tombola.",
   `Les bénévoles : le camp en infériorité reçoit des renforts, autant que l'écart ou que ses propres colleurs du jour, au plus. Ils collent à ${WAVE_HOURS.slice(0,-1).join(", ")} et ${WAVE_HOURS.at(-1)} h, des affiches « bon » au coin doré, sans XP. Jamais pour un camp où personne n'a collé.`,
   "Le Colleur de la semaine : celui qui a le plus de poses sur des cases libres, plus de cases prises. À égalité, le premier arrivé l'emporte. Son badge s'affiche sur sa fiche la semaine suivante."],
  "Le décompte se fait juste après minuit, avec jusqu'à une demi-minute de retard."]},
 {id:"events",title:"Les événements",parts:[
  "De temps en temps, l'organisation lance un événement pour quelques heures : XP doublée, missions sans limite, soldes à la Buvette, nuit des duels… Un bandeau l'annonce en haut de l'écran, avec le temps restant. Touche-le pour en lire le détail.",
  ["Dans le jeu, les récompenses et les prix modifiés ressortent, par exemple « ×2 ».",
   "Une partie ou une mission lancée pendant l'événement garde son bonus, même s'il se termine avant elle.",
   "Deux événements du même type ne s'additionnent pas : le plus fort s'applique."]]},
 {id:"treve",title:"La Trêve des confiseurs",parts:[
  "Du 1er décembre au 1er janvier, la République passe l'hiver dehors : décor de neige, tenues de saison et une Buvette qui a changé de nom. Les costumes gardent leurs prix et leurs effets.",
  ["Le calendrier de l'Avent : une case par jour à ouvrir, un petit cadeau, sans jamais de vrais euros ni de FM. Une case sur deux ouverte donne aussi une tenue de Noël (10 en tout, de commune à légendaire), qu'on ne trouve nulle part ailleurs : ni tombola, ni boutique, ni Brocante. Une case ratée ne fait pas perdre de tenue : c'est le nombre de cases ouvertes qui compte.",
   "La bataille de neige : une partie rapide, comme les autres mini-jeux, qui rapporte de l'XP. Le score est calculé par le serveur.",
   "Les défis de neige : à partir du niveau 5, comme les duels, lance ta partie à un autre joueur, qui a 24 h pour faire mieux sur le même tirage. Un défi se lance dans les 10 minutes qui suivent ta partie.",
   "Le Front de neige : chaque partie de la saison compte pour ton camp. Le décompte s'arrête à minuit, la nuit du 31 décembre.",
   "À minuit pile, tout le monde lève son verre : un toast pour la nouvelle année, camps réunis."]]},
 {id:"social",title:"Classement, fil, chat et notifications",parts:[
  ["Le classement en direct : score, niveau, série record, survie. Touche un élu pour ouvrir sa fiche et le défier.",
   "Le fil de la République raconte les évolutions, les morts politiques, les beaux scores et les duels de chacun.",
   "Le chat, quand l'organisateur l'ouvre : un salon pour tous et un pour ton camp. Signale un message déplacé d'un geste ; tout s'efface au bout de 7 jours.",
   "Les notifications (Dossier → Compte) te préviennent d'un défi, d'un résultat ou d'un rapport de mission, même le jeu fermé. Sur iPhone, ajoute d'abord PolitiGo à l'écran d'accueil."]]},
 {id:"regle",title:"La règle du jeu",parts:[
  "PolitiGo se joue à la main : pas de script, pas de robot, pas de second compte. Les robots ne votent pas.",
  "L'organisation voit l'activité de chaque compte. Si quelque chose cloche, elle en parle d'abord avec toi."]}
];
export const helpOf=id=>HELP.find(h=>h.id===id)||null;
// The sign-up form's own checks, before anything is sent: what is missing, said precisely ("" when all is well).
// The server checks again (and the characters of the name): this only spares a round trip and a vague answer.
export function signupProblem({name,password,invite}={}){
 const n=typeof name==="string"?name.trim().replace(/\s+/g," "):"",len=[...n].length;
 if(!n)return "Choisis un pseudo.";
 if(len<3||len>20)return "Pseudo : 3 à 20 caractères (lettres, chiffres, espace, . _ -).";
 if(typeof password!=="string"||password.length<8)return "Mot de passe : 8 caractères minimum.";
 if(typeof invite!=="string"||!invite.trim())return "Entre le code d'invitation donné par l'organisateur.";
 return "";
}
// The section a sheet's « ? » opens.
export const SHEET_HELP={food:"jauges",care:"jauges",play:"jeux",duels:"duels",more:"demarrer",wardrobe:"tombola",urn:"tombola",player:"social",chat:"social",advent:"treve",snow:"treve",market:"brocante",marketDo:"brocante",wall:"collage"};
