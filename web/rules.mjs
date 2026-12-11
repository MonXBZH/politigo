// PolitiGo game rules and data, shared by the browser (web/app.js) and the server (server/server.mjs).
// One source of truth: the balance validated by simulation lives here and nowhere else.
// Missions, mail, goals and the Flamme live in activities.mjs, the wardrobe in wardrobe.mjs: they import this module
// back, so neither side touches the other's bindings before both are evaluated (only inside functions).
import * as ACT from "./activities.mjs";
import {NO_FX} from "./events.mjs";
import * as WR from "./wardrobe.mjs";
import {schedule,play,validTaps} from "./snowball.mjs";

// ===================================================================== DATA
export const people={
 left:[
  {name:"Olivier Faure",hair:"#44382f",style:"short",coat:"#364a6c",detail:"Lunettes, costume bleu et rose.",glasses:true},
  {name:"Raphaël Glucksmann",hair:"#614637",style:"curly",coat:"#48546c",detail:"Cheveux bruns, barbe et étoiles européennes.",beard:true},
  {name:"Marine Tondelier",hair:"#724630",style:"bob",coat:"#63a774",detail:"Veste verte, lunettes et petite feuille.",glasses:true},
  {name:"François Ruffin",hair:"#624438",style:"short",coat:"#c16f48",detail:"Veste de terrain et journal plié.",beard:true},
  {name:"Fabien Roussel",hair:"#777d82",style:"short",coat:"#445b7d",detail:"Cheveux gris, veste bleue, badge rouge."},
  {name:"Nathalie Arthaud",hair:"#6a4632",style:"bob",coat:"#b8323a",detail:"Carré châtain, veste rouge et manuel d'économie."},
  {name:"Sandrine Rousseau",hair:"#a67643",style:"bob",coat:"#478e72",detail:"Lunettes, veste verte et vélo miniature.",glasses:true},
  {name:"Philippe Poutou",hair:"#4a3a2e",style:"short",coat:"#6b7480",detail:"Barbe de trois jours, sweat gris et badge syndical.",beard:true},
  {name:"Mathilde Panot",hair:"#674331",style:"long",coat:"#a94964",detail:"Cheveux châtains, veste framboise et discours."},
  {name:"Jean-Luc Mélenchon",hair:"#9b9b92",style:"receding",coat:"#303b54",detail:"Forme finale : cravate rouge et geste de tribune.",tie:"#e15f66"}
 ],
 right:[
  {name:"Valérie Pécresse",hair:"#bd935c",style:"bob",coat:"#e8e0ca",detail:"Carré blond et veste claire."},
  {name:"Rachida Dati",hair:"#342a30",style:"bob",coat:"#bb4553",detail:"Carré brun, veste rouge et porte-documents."},
  {name:"Xavier Bertrand",hair:"#7a726a",style:"receding",coat:"#465574",detail:"Cheveux grisonnants, costume bleu.",tie:"#8badd2"},
  {name:"Édouard Philippe",hair:"#554137",style:"short",coat:"#3b485f",detail:"Lunettes ; barbe et cheveux évoluent du niveau 30 au 39.",glasses:true,beard:true},
  {name:"Laurent Wauquiez",hair:"#b5b4ab",style:"short",coat:"#b24949",detail:"Cheveux argentés, veste rouge et montagne."},
  {name:"Bruno Retailleau",hair:"#6b655e",style:"receding",coat:"#354660",detail:"Costume sombre et dossier du Sénat.",tie:"#6689b1"},
  {name:"Éric Ciotti",hair:"#a19a91",style:"receding",coat:"#41495e",detail:"Lunettes, cheveux très courts et dossier.",glasses:true},
  {name:"Marion Maréchal",hair:"#c5a16b",style:"long",coat:"#d9d4c7",detail:"Cheveux blonds, veste claire et discours."},
  {name:"Jordan Bardella",hair:"#292731",style:"quiff",coat:"#33456b",detail:"Mèche brune et costume bleu.",tie:"#708bbd"},
  {name:"Marine Le Pen",hair:"#d9bd76",style:"long",coat:"#3f577e",detail:"Forme finale : cheveux blonds, veste bleue et petit drapeau."}
 ]
};
for(const side of ["left","right"])people[side].forEach(p=>p.side=side);
export const personalItems={
 "Olivier Faure":[{name:"Rose de la permanence",prop:"rose"},{name:"Puzzle de coalition",prop:"puzzle"}],
 "Raphaël Glucksmann":[{name:"Carnet européen",prop:"europe"},{name:"Essai de poche",prop:"book"}],
 "Marine Tondelier":[{name:"Arrosoir des écologistes",prop:"watering"},{name:"Veste verte de secours",prop:"jacket"}],
 "François Ruffin":[{name:"Journal de terrain",prop:"paper"},{name:"Caméra documentaire",prop:"camera"}],
 "Fabien Roussel":[{name:"Badge de la fête",prop:"badge"},{name:"Marmite du banquet",prop:"pot"}],
 "Nathalie Arthaud":[{name:"Manuel d'économie annoté",prop:"book"},{name:"Drapeau rouge de Lutte ouvrière",prop:"flag"}],
 "Sandrine Rousseau":[{name:"Vélo miniature",prop:"bike"},{name:"Plant du jardin partagé",prop:"leaf"}],
 "Philippe Poutou":[{name:"Badge syndical de l'usine",prop:"badge"},{name:"Pancarte de manif",prop:"paper"}],
 "Mathilde Panot":[{name:"Carafe d'eau commune",prop:"water"},{name:"Micro de l'hémicycle",prop:"mic"}],
 "Jean-Luc Mélenchon":[{name:"Hologramme de poche",prop:"hologram"},{name:"Livret de la VIe République",prop:"scroll"}],
 "Valérie Pécresse":[{name:"Carte de transport miniature",prop:"ticket"},{name:"Maquette de train",prop:"train"}],
 "Rachida Dati":[{name:"Dossier de plaidoirie",prop:"case"},{name:"Palette culturelle",prop:"palette"}],
 "Xavier Bertrand":[{name:"Beffroi miniature",prop:"tower"},{name:"Dossier régional",prop:"case"}],
 "Édouard Philippe":[{name:"Phare du Havre",prop:"lighthouse"},{name:"Gants de boxe miniatures",prop:"gloves"}],
 "Laurent Wauquiez":[{name:"Sommet miniature",prop:"mountain"},{name:"Veste rouge de randonnée",prop:"jacket"}],
 "Bruno Retailleau":[{name:"Boussole vendéenne",prop:"compass"},{name:"Dossier du Sénat",prop:"paper"}],
 "Éric Ciotti":[{name:"Galet de la promenade",prop:"stone"},{name:"Dossier azuréen",prop:"case"}],
 "Marion Maréchal":[{name:"Carnet de conférence",prop:"book"},{name:"Petit drapeau",prop:"flag"}],
 "Jordan Bardella":[{name:"Fiches de plateau",prop:"paper"},{name:"Micro de meeting",prop:"mic"}],
 "Marine Le Pen":[{name:"Chat de compagnie miniature",prop:"cat"},{name:"Drapeau de meeting",prop:"flag"}]
};
export const philippePhases=[
 {hair:"#554137",beardColor:"#554137",beard:true,style:"short"},
 {hair:"#554137",beardColor:"#c3c4c6",beard:true,style:"short"},
 {hair:"#c3c4c6",beardColor:"#c3c4c6",beard:true,style:"short"},
 {hair:"#c3c4c6",beard:false,style:"short"},
 {beard:false,style:"bald"}
];
export const stresses={
 "Olivier Faure":[{trigger:"Recomptage au congrès",line:"On recompte ? On recompte. Et on recompte encore.",ref:"Congrès du PS de Marseille (2023) : résultats contestés et recomptés face à Nicolas Mayer-Rossignol."},{trigger:"Souvenir de 2022",line:"1,75 % ? Ce n'était pas moi, c'était Anne !",ref:"Score de la candidate socialiste à la présidentielle 2022."}],
 "Raphaël Glucksmann":[{trigger:"Sortie du périphérique",line:"Il existe une France après Saint-Germain-des-Prés ?",ref:"Étiquette « bobo parisien » que lui collent ses adversaires."},{trigger:"Carte du PS envoyée par erreur",line:"Je mène la liste du PS, mais je ne suis pas au PS. Suivez.",ref:"Tête de liste PS–Place publique aux européennes 2024 sans être membre du PS."}],
 "Marine Tondelier":[{trigger:"Veste verte au pressing",line:"Sans ma veste, plus personne ne me reconnaît !",ref:"La veste verte devenue signature télévisée en 2024."},{trigger:"Réunion d'union de la gauche",line:"Cinq partis, six candidats, zéro accord. Tout va bien.",ref:"La candidature commune de la gauche pour 2027, toujours introuvable."}],
 "François Ruffin":[{trigger:"Appel de Jean-Luc",line:"Ne pas décrocher. Surtout, ne pas décrocher.",ref:"Rupture avec LFI en 2024 et critiques publiques contre Jean-Luc Mélenchon."},{trigger:"Caméra en panne",line:"Pas de caméra ? Alors il ne s'est rien passé.",ref:"Le député-documentariste de « Merci patron ! »."}],
 "Fabien Roussel":[{trigger:"Courrier du parquet",line:"Assistant parlementaire, moi ? J'assistais. Beaucoup.",ref:"Enquête préliminaire du PNF ouverte en 2022, après des révélations de Mediapart, sur un ancien emploi de collaborateur parlementaire ; il conteste toute irrégularité."},{trigger:"Menu végétarien à la cantine",line:"Sans steak, ce n'est plus la gauche, c'est un régime.",ref:"Son « bon vin, bonne viande, bon fromage » de la campagne 2022."}],
 "Nathalie Arthaud":[{trigger:"Résultats du premier tour",line:"0,56 % ? Le capitalisme a encore truqué la calculette.",ref:"Score de 0,56 % à la présidentielle 2022, pour Lutte ouvrière."},{trigger:"Héritage d'Arlette",line:"Travailleuses, travailleurs… Arlette, tu me rends le micro ?",ref:"Elle succède à Arlette Laguiller, six fois candidate de Lutte ouvrière à la présidentielle."}],
 "Sandrine Rousseau":[{trigger:"Barbecue entre voisins",line:"Une côte de bœuf ?! Vite, un homme déconstruit !",ref:"Sa déclaration de 2022 associant le barbecue à la virilité."},{trigger:"Piste cyclable fermée",line:"Mon vélo est triste. Et quand mon vélo est triste…",ref:"Ses combats pro-vélo."}],
 "Philippe Poutou":[{trigger:"Débat télévisé",line:"Nous, convoqués par la police, on n'a pas d'immunité ouvrière !",ref:"Réplique réelle lancée à François Fillon et Marine Le Pen lors du débat présidentiel du 4 avril 2017."},{trigger:"Congrès du NPA",line:"On était un parti. On est deux. La révolution avance.",ref:"Scission du NPA en décembre 2022 ; 0,77 % à la présidentielle de la même année."}],
 "Mathilde Panot":[{trigger:"Micro coupé",line:"Rappel au règlement ! Sur le rappel au règlement !",ref:"Rappels au règlement à répétition dans l'hémicycle."},{trigger:"Coupure d'eau",line:"L'eau est un bien commun. Ma douche aussi !",ref:"Ses combats pour l'eau bien commun."}],
 "Jean-Luc Mélenchon":[{trigger:"Perquisition au siège",line:"La République, c'est moi ! Ma personne est sacrée !",ref:"Perquisition de 2018 au siège de LFI ; condamné en 2019 à trois mois avec sursis pour rébellion et provocation. Citation réelle."},{trigger:"Dossier des assistants européens",line:"Des assistants ? Non : des militants. Ah… c'est pareil ?",ref:"Enquête ouverte en 2018 sur les assistants parlementaires européens de LFI ; aucune condamnation connue à la rédaction."}],
 "Valérie Pécresse":[{trigger:"Appel aux dons",line:"Aidez-moi à rembourser, un ticket de métro à la fois.",ref:"4,78 % à la présidentielle 2022, sous le seuil de remboursement : appel aux dons pour une dette personnelle d'environ 5 M€."},{trigger:"Meeting au Zénith",line:"Je lis mon discours avec l'énergie d'un RER B en panne.",ref:"Le meeting du Zénith de février 2022, jugé raté."}],
 "Rachida Dati":[{trigger:"Convocation au tribunal",line:"Des honoraires, c'est du conseil. Pas de la corruption !",ref:"Mise en examen en 2019 pour corruption et trafic d'influence passifs (honoraires versés par une filiale de Renault-Nissan) ; renvoyée devant le tribunal correctionnel, elle conteste et reste présumée innocente."},{trigger:"Question d'un journaliste",line:"Vous êtes là pour m'informer ou pour m'attaquer ?",ref:"Échanges tendus avec des journalistes en interview."}],
 "Xavier Bertrand":[{trigger:"Annonce de primaire",line:"Je suis candidat. Ah non. Ah si. Enfin, peut-être.",ref:"Ses candidatures et renoncements répétés pour l'Élysée."},{trigger:"Carte d'adhérent LR",line:"Parti en 2017, revenu en 2021. Le GPS recalcule.",ref:"Départ des Républicains en 2017, retour en 2021."}],
 "Édouard Philippe":[{trigger:"Gants raccrochés",line:"Pas de boxe aujourd'hui ? Je vais cogner un sondage.",ref:"Sa pratique publique de la boxe."},{trigger:"Calendrier 2027",line:"Je suis candidat. Depuis 2024. Pour 2027. Patience.",ref:"Candidature à la présidentielle annoncée en septembre 2024."}],
 "Laurent Wauquiez":[{trigger:"Facture des dîners des sommets",line:"Le grand cru était régional : c'est de l'aménagement du territoire.",ref:"« Dîners des sommets » financés par la Région Auvergne-Rhône-Alpes, révélés par Mediapart en 2023 ; il en défend l'usage."},{trigger:"Micro qui enregistre",line:"Je dis enfin ce que je pense… Attendez, ça enregistre ?",ref:"Propos devant des étudiants de l'EM Lyon, enregistrés à son insu et diffusés en 2018."}],
 "Bruno Retailleau":[{trigger:"Composition du gouvernement",line:"Un tweet, et pouf : plus de gouvernement.",ref:"Octobre 2025 : son message après la composition du gouvernement Lecornu précède la démission du Premier ministre."},{trigger:"Retour au Sénat",line:"Au Sénat, au moins, personne ne tombe en quatorze heures.",ref:"Clin d'œil à son long parcours de sénateur."}],
 "Éric Ciotti":[{trigger:"Serrure du siège",line:"J'ai fermé le siège à clé. Et le parti avec.",ref:"Juin 2024 : alliance avec le RN annoncée sans son parti, siège de LR fermé."},{trigger:"Repas de famille LR",line:"Exclu, réintégré par le juge, puis parti. Qui dit mieux ?",ref:"Exclusion suspendue par la justice en 2024, puis création de l'UDR."}],
 "Marion Maréchal":[{trigger:"Message d'Éric",line:"Ce n'est pas toi, c'est… ah si, c'est toi.",ref:"Rupture avec Éric Zemmour et Reconquête en 2024."},{trigger:"Repas de famille",line:"Tata Marine est à table ? Je mange dans la cuisine.",ref:"Relations publiques fluctuantes avec sa tante."}],
 "Jordan Bardella":[{trigger:"Coupure de TikTok",line:"Pas de réseau ? Je n'ai plus de programme !",ref:"Sa communication très active sur TikTok."},{trigger:"Question sur le chiffrage",line:"Le chiffrage ? Il sera prêt… après l'élection.",ref:"Programme révisé en pleine campagne des législatives 2024 (retraites, TVA sur l'énergie)."}],
 "Marine Le Pen":[{trigger:"Dossier des assistants européens",line:"Mes assistants travaillaient. Pour le parti. Donc pour l'Europe, non ?",ref:"Affaire des assistants parlementaires européens du FN : condamnée en première instance en mars 2025 pour détournement de fonds publics, inéligibilité avec exécution provisoire ; appel."},{trigger:"Exécution provisoire",line:"Inéligible ? Parfait, je deviens éleveuse de chats à plein temps.",ref:"Son élevage de chats, longtemps mis en avant, et l'inéligibilité prononcée en 2025."}]
};
// La Buvette: same prices and effects in both camps, only the names change.
export const shop=[
 {key:"bread",kind:"food",price:0,left:"Quignon de la cantine",right:"Quignon du marché",fx:{sat:8,moral:-2},note:"Gratuit, un par heure"},
 {key:"soup",kind:"food",price:1,left:"Soupe de la cantine solidaire",right:"Soupe du marché communal",fx:{sat:15}},
 {key:"snack",kind:"food",price:2,left:"Biscuit de la coopérative",right:"Tarte de l'artisan",fx:{sat:15,moral:15}},
 {key:"coffee",kind:"food",price:2,left:"Café du local associatif",right:"Café de la permanence",fx:{energy:20},note:"Trois par jour"},
 {key:"meal",kind:"food",price:3,left:"Couscous de la fête de quartier",right:"Gratin du banquet communal",fx:{sat:50,moral:5}},
 {key:"banquet",kind:"food",price:8,left:"Banquet de la Fête de l'Huma",right:"Dîner des sommets",fx:{sat:100,moral:30}},
 {key:"soap",kind:"care",anim:"bath",price:2,left:"Savon de la coopérative",right:"Savon de l'artisan",fx:{hyg:40}},
 {key:"rest",kind:"care",anim:"sleep",price:3,left:"Hamac des congés payés",right:"Fauteuil du dimanche",fx:{energy:35}},
 {key:"garden",kind:"care",anim:"win",price:4,left:"Jardin partagé",right:"Promenade au jardin municipal",fx:{moral:30}}
];
export const pongLines={
 left:["Et les riches ?","Réac !","Et le climat ?","Cadeaux fiscaux !","Et vos affaires ?","Les patrons d'abord ?",
  "Rendez l'ISF !","Ultralibéral !","Et les profs ?","Et les retraites ?","Valet du CAC 40 !","Paradis fiscaux !","Droite rance !",
  "Ruisselle ? Où ça ?","Et l'hôpital ?","Privatiseur !","Encore un 49.3 ?","Et les superprofits ?","Climatosceptique !","Et les mal-logés ?"],
 right:["Et la dette ?","Utopiste !","Et l'insécurité ?","Assistanat !","Bobo !","Vous taxez tout !",
  "Wokiste !","Et les impôts ?","Allez bosser !","Comme au Venezuela !","Laxiste !","Khmer vert !","Et l'autorité ?",
  "Zadiste !","Et la valeur travail ?","Gréviste !","Bisounours !","Gauche caviar !","Planche à billets !","Et nos frontières ?"]
};
export const fxNames={sat:"satiété",moral:"moral",energy:"énergie",hyg:"hygiène"};
// The timed debate's questions, here because the server deals and replays duels: the left answer, the right
// answer, and a decoy that is wrong for everyone.
export const QUESTIONS=[
 ["Programme économique ?","Taxer les riches","Taxer les pauvres","Taxer les politiques"],
 ["Le chômage ?","Partager le temps de travail","Supprimer les allocs","Interdire les lundis"],
 ["La retraite ?","À 60 ans, en fanfare","À 70 ans, en forme","À 18 ans, puis on verra"],
 ["L'école ?","Plus de profs","Plus d'uniformes","Plus de récré"],
 ["Les frontières ?","Ouvertes à tous","Fermées à double tour","Une frontière avec la Lune"],
 ["La sécurité ?","Plus de prévention","Plus de police","Un vigile par habitant"],
 ["L'écologie ?","Vélo pour tous","Nucléaire pour tous","Trottinette pour les ministres"],
 ["Les services publics ?","Tout nationaliser","Tout privatiser","Tout vendre aux enchères"],
 ["La cantine ?","Menu végé","Entrecôte obligatoire","Menu tofu-merguez"],
 ["Le SMIC ?","Augmenter le SMIC","Baisser les charges","Payer en tickets resto"],
 ["La voiture ?","Transports gratuits","Autoroute à 150","Voitures à pédales"],
 ["L'impôt sur la fortune ?","Rétablir l'ISF","Supprimer l'ISF","Impôt sur la moustache"],
 ["Le temps de travail ?","Semaine de 32 h","Travailler plus","Semaine de 8 jours"],
 ["Les banques ?","Les nationaliser","Les rassurer","Sous le matelas"],
 ["L'Europe ?","Europe sociale","Europe des nations","Europe en karaoké"],
 ["Le logement ?","Encadrer les loyers","Défiscaliser les proprios","Tous en camping-car"],
 ["La culture ?","Subventionner les artistes","Défendre le patrimoine","Remplacer l'opéra par du karting"],
 ["Les grèves ?","Soutien total","Service minimum","Grève de la grève"],
 ["L'héritage ?","Taxer l'héritage","Protéger l'héritage","Hériter de ses voisins"],
 ["La santé ?","Hôpital public","Mutuelles privées","Tisane remboursée"],
 ["La justice ?","Réinsertion","Tolérance zéro","Pierre-feuille-ciseaux"],
 ["Le budget ?","Dépenser pour relancer","Couper dans les dépenses","Imprimer des billets à la cave"],
 // The rawer ones: café-du-commerce caricatures, as unfair to both sides.
 ["Les patrons ?","Tous des voleurs","Tous des héros","Tous en slip"],
 ["Les fonctionnaires ?","Des héros sous-payés","Une armée de planqués","Des robots en kit"],
 ["Les riches ?","Qu'ils crachent au bassinet !","Qu'on leur fiche la paix !","Qu'ils adoptent un député"],
 ["Les syndicats ?","Le sel de la terre","Une bande de feignants","Un club de pétanque"],
 ["Les flics ?","Désarmer la police","Ils ont toujours raison","Les remplacer par des mimes"],
 ["Le cannabis ?","Légaliser le joint","Prison au premier pétard","Remboursé par la Sécu"],
 ["Les assistés ?","Ça n'existe pas","Au boulot, les fainéants !","Assistés par ordinateur"],
 ["Les bobos ?","Notre électorat","Des rebelles en trottinette","Un pansement et ça passe"],
 ["Le service militaire ?","Jamais de la vie","Obligatoire, en rangers","En pyjama, le dimanche"],
 ["La fraude ?","La fraude fiscale d'abord","La fraude aux allocs d'abord","Frauder au loto"],
 ["Le nucléaire ?","Sortir de l'atome","Six EPR de plus","Une centrale par commune"],
 ["La dette ?","Elle attendra","Rembourser d'abord","La payer en Pokémon"],
 ["L'immigration ?","Régulariser les sans-papiers","Quotas et expulsions","Un visa pour les pigeons"],
 ["L'agriculture ?","Petites fermes bio","Moins de normes","Vaches en télétravail"],
 ["Les GAFAM ?","Les taxer à la source","Les laisser innover","Les inviter à dîner"],
 ["Les institutions ?","VIᵉ République","Un président fort","Monarchie tournante"],
 ["Le RSA ?","Le revaloriser","15 h d'activité obligatoires","Le verser en coquillages"],
 ["La SNCF ?","Service public d'abord","Ouvrir à la concurrence","Des trains à voile"],
 ["Les profs ?","Les augmenter","Les évaluer","Les cloner"],
 ["L'université ?","Gratuite pour tous","Sélection à l'entrée","Diplôme à la tombola"],
 ["Les éoliennes ?","Partout où ça souffle","Pas dans mon jardin","L'éolienne de poche"],
 ["La chasse ?","Pas le dimanche","Une tradition à défendre","Chasse au dahu"],
 ["La défense ?","La paix par le dialogue","Budget à 3 % du PIB","Une armée de pigeons"],
 ["Les dividendes ?","Les taxer plus fort","Récompenser le risque","Les payer en bons d'achat"],
 ["Les déserts médicaux ?","Obliger à s'installer","Liberté d'installation","Un médecin par rond-point"],
 ["Le pouvoir d'achat ?","Bloquer les prix","Baisser les impôts","Acheter moins"],
 ["Les étudiants ?","Un revenu étudiant","L'apprentissage dès 14 ans","Couvre-feu à 19 h"],
 ["Les aides aux entreprises ?","Les conditionner","Baisser les impôts de production","En liquide, au guichet"],
 ["La TVA ?","Zéro sur l'essentiel","TVA sociale","Payable en nature"],
 ["Les écolos ?","L'avenir de la planète","Des Khmers verts","Des plantes vertes"],
 ["Les banlieues ?","Des moyens pour les quartiers","Le Kärcher","Un rond-point de plus"],
 ["Le Sénat ?","Le supprimer","Le respecter","En faire un Ehpad"],
 ["L'audiovisuel public ?","Mieux le financer","Le privatiser","Que des rediffusions"],
 ["Les pesticides ?","Interdire le glyphosate","Faire confiance aux paysans","Arroser au pastis"],
 ["Le télétravail ?","Un droit pour tous","Retour au bureau","Par télépathie"],
 ["Le 49.3 ?","L'abroger","Un outil bien pratique","Le jouer au Loto"],
 ["Le référendum ?","À l'initiative citoyenne","Sur l'immigration","À pile ou face"],
 ["La crèche de Noël ?","Pas en mairie","Dans chaque mairie","Avec un âne député"],
 ["Le barbecue ?","Un symbole viril","Un droit sacré","Une discipline olympique"],
 ["La vitesse ?","110 sur l'autoroute","Rendez-nous le 90","Priorité aux escargots"],
 ["La capitalisation ?","Vive la répartition","Une dose pour tous","Tout miser au PMU"],
 ["Les jours fériés ?","N'y touchez pas","En supprimer deux","Un par électeur"]
];
// What each answer of a question is, in QUESTIONS order.
export const ANSWER_KINDS=["left","right","decoy"];

// ===================================================================== SEASONAL EVENTS
// Halloween: 31 October and 1 November in the game's time zone, then gone by itself. The server's POLITIGO_EVENT
// can force it ("halloween", to test) or switch it off early ("off"); "auto" follows the calendar. Everything is a
// costume (names, drawings, lines) with the same prices and effects, except the daily treat below.
export const EVENT_MODES=["auto","off","halloween","noel"];
export function eventAt(ms,mode="auto"){
 if(mode==="halloween"||mode==="noel")return mode;
 if(mode!=="auto"||!Number.isFinite(ms))return "";
 const p=parts(ms),md=Number(p.month)*100+Number(p.day);
 return md===1031||md===1101?"halloween":md>=1201||md===101?"noel":"";
}
export const HALLOWEEN={
 // Same keys, prices and effects as the shop: only the names change, as unfair to both camps.
 shop:{
  bread:{left:"Quignon à l'ail de la cantine",right:"Quignon du manoir"},
  soup:{left:"Soupe populaire au potiron",right:"Velouté de potimarron à la truffe"},
  snack:{left:"Bonbons de la kermesse",right:"Pralines du chocolatier"},
  coffee:{left:"Potion de la sorcière bio",right:"Potion du chaudron du château"},
  meal:{left:"Couscous à la citrouille",right:"Gratin de potiron du banquet"},
  banquet:{left:"Banquet des morts-vivants de l'Huma",right:"Dîner des sommets hantés"},
  soap:{left:"Bain d'eau bénite de la coopérative",right:"Bain anti-malédiction de l'artisan"},
  rest:{left:"Hamac entre deux tombes",right:"Cercueil capitonné du dimanche"},
  garden:{left:"Balade au cimetière du Père-Lachaise",right:"Promenade au manoir hanté"}
 },
 // What each camp throws at the other in the Pong, on top of the usual lines.
 pong:{
  left:["Vampire du CAC 40 !","Suceur de niches fiscales !","Rends l'argent, Dracula !","Momie du Sénat !","Même mort, tu votes à droite !",
   "Des bonbons ou un 49.3 ?","Fantôme de l'ISF !","Loup-garou du patronat !","Ton programme fait peur !","Zombie du ruissellement !","Citrouille libérale !","Tu fais peur aux pauvres !"],
  right:["Zombie de l'assistanat !","Tu fais plus peur que la dette !","Sorcière fiscale !","Le spectre du communisme !","Momie de 68 !",
   "Des bonbons gratuits pour tous ?","Fantôme du plein-emploi !","Loup-garou des impôts !","Ton budget fait peur !","Même mort, tu fais grève !","Revenant de la planche à billets !","Citrouille woke !"]
 },
 // Solo debate only: a duel deals from QUESTIONS alone, so a duel played across the event's end replays the same.
 questions:[
  ["Halloween ?","Fête païenne et populaire","Vive la Toussaint française","Fête nationale du potiron"],
  ["Les bonbons ?","Gratuits pour tous les enfants","Pour ceux qui les méritent","Remboursés par la Sécu"],
  ["Les vampires ?","Taxer leur sang","Ils créent de l'emploi","Les inviter au Sénat"],
  ["Les zombies ?","Régulariser les morts-vivants","Expulser les morts-vivants","Les élire au Parlement"],
  ["La maison hantée ?","La réquisitionner","Respecter la propriété","La louer aux touristes"],
  ["Les sorcières ?","Des héroïnes féministes","Contrôle des balais","Balais électriques"],
  ["La citrouille ?","Potager collectif","Agriculture française d'abord","Carrosse de fonction"],
  ["Le couvre-feu ?","Liberté de hanter","Couvre-feu à minuit","Réservé aux chauves-souris"]
 ],
 sleep:{left:"Zzz… demain je plante le CAC 40…",right:"Zzz… je ne mords que les niches fiscales…"},
 ghost:{left:"Un spectre hante l'Europe…",right:"Bouh ! 3 000 milliards de dette !"},
 // "Des bonbons ou un amendement ?": once a day while the event lasts, awake, the same gift in both camps.
 treat:{moral:5,lines:{
  left:["Bonbons partagés avec toute la cantine : ça, c'est la redistribution.","Sachet de bonbons nationalisé, réparti équitablement.","Un camarade t'offre des bonbons sans patron ni colorant."],
  right:["Bonbons mérités, avec un chocolat suisse en prime.","Bonbons défiscalisés : pas un centime pour l'État.","Un donateur t'offre des pralines : du pur mécénat."]
 }}
};
// Trêve des confiseurs: 1 December to 1 January in the game's time zone (or forced with POLITIGO_EVENT=noel). Same
// rule as Halloween: only costumes (names, lines, drawings), the same keys, prices and effects.
export const NOEL={
 shop:{
  bread:{left:"Pain d'épices de la coopé",right:"Brioche du boulanger du village"},
  soup:{left:"Soupe à l'oignon du réveillon solidaire",right:"Velouté de châtaignes à la truffe"},
  snack:{left:"Papillotes de la kermesse",right:"Marrons glacés du confiseur"},
  coffee:{left:"Vin chaud du piquet de grève",right:"Chocolat chaud du chalet"},
  meal:{left:"Dinde aux marrons de la cantine",right:"Chapon farci du traiteur"},
  banquet:{left:"Réveillon de la Bourse du travail",right:"Foie gras et champagne du Fouquet's"},
  soap:{left:"Bain moussant aux aiguilles de pin",right:"Spa du chalet de Courchevel"},
  rest:{left:"Sieste au coin du poêle",right:"Sieste au coin de la cheminée"},
  garden:{left:"Balade au marché de Noël",right:"Promenade sous les illuminations des Champs"}
 },
 // What each camp throws at the other in the Pong, on top of the usual lines.
 pong:{
  left:["Rends les cadeaux fiscaux !","Père Fouettard du CAC 40 !","Ta bûche est en sucre de canne exploité !","Du charbon pour les patrons !",
   "Le Père Noël est une ordure, et toi aussi !","Et la prime de Noël ?","Pas de trêve pour les riches !","Ta dinde est délocalisée !",
   "Tes cadeaux sont défiscalisés !","Lutin du patronat !","Un SMIC dans mon sabot !","Ton sapin est en niche fiscale !"],
  right:["Père Noël des allocs !","Le Père Noël n'existe pas, la dette si !","Ton programme, c'est une lettre au Père Noël !","Du charbon pour les dépensiers !",
   "Pas de cadeau, il faut rembourser !","Et la facture du réveillon ?","Ta liste au Père Noël coûte un milliard !","Lutin de la dépense publique !",
   "Tes cadeaux, c'est la dette de demain !","Ton sapin est en dette publique !","Trêve des confiseurs, pas des déficits !","Moins de rennes, plus de rigueur !"]
 },
 // Solo debate only, as for Halloween. Nine of them, so that the deck's size tells it from Halloween's eight.
 questions:[
  ["Le Père Noël ?","Il travaille la nuit : majoration !","Un auto-entrepreneur modèle","Un lutin en CDD"],
  ["La prime de Noël ?","La doubler","La défiscaliser","La payer en papillotes"],
  ["Le sapin ?","Replanter une forêt","Une tradition à défendre","Un sapin en location"],
  ["Les cadeaux ?","Pour tous les enfants","Selon le mérite","Livrés par drone"],
  ["Le marché de Noël ?","Des artisans solidaires","Des commerçants du terroir","Un vin chaud sans alcool"],
  ["Le réveillon ?","Un repas pour tous","Chacun reçoit chez soi","Réveillon à la cantine de l'Assemblée"],
  ["Les travailleurs du 25 décembre ?","Double paie obligatoire","Liberté d'ouvrir","Un renne par salarié"],
  ["Les bonnes résolutions ?","Réduire les inégalités","Réduire la dépense publique","Réduire les résolutions"],
  ["La trêve des confiseurs ?","Une trêve sociale","Une trêve des impôts","Une trêve du dimanche"]
 ],
 sleep:{left:"Zzz… le Père Noël est une ordure…",right:"Zzz… pourvu que les rennes ne fassent pas grève…"},
 // voeux: {annee} is the year to come, filled in at display time (noelui.mjs voeuxText).
 voeux:{left:"« Mes chers camarades, pour {annee}, je vous souhaite la retraite à 60 ans, des lendemains qui chantent… et une bonne santé, remboursée à 100 %. »",
  right:"« Françaises, Français, pour {annee}, je vous souhaite moins d'impôts, plus de croissance… et l'ordre, partout, même dans vos réveillons. »"},
 labels:{missions:{left:"Tournée des marchés de Noël solidaires",right:"Tournée des marchés de Noël du terroir"},
  mail:"Lettres au Père Noël",goals:"Bonnes résolutions",urn:{left:"La Tombola du réveillon",right:"La Loterie du gala de Noël"}}
};
export const isNoel=event=>event==="noel";
// A shop item's name, in costume while an event lasts.
const costume=event=>event==="halloween"?HALLOWEEN:event==="noel"?NOEL:null;
export const itemName=(it,camp,event="")=>costume(event)?.shop[it.key]?.[camp]??it[camp];
// A line for one camp: half of them from the event's while it lasts.
export function pongLine(camp,event="",random=Math.random){
 const l=costume(event)&&random()<0.5?costume(event).pong[camp]:pongLines[camp];
 return l[Math.floor(random()*l.length)];
}

// ===================================================================== RULES
// Everything below takes the companion state S as an argument. The server is the only one that MUTATES
// a state (advance, act); the browser imports the same module for the read-only checks it displays.
export const H=3600000;
export const ECO={income:2,cap:99,nightEnd:6,awake:{sat:13,moral:4,energy:8,hyg:6},night:{sat:4,moral:2,energy:-15,hyg:2}};
// Tuned by simulation: 6 visits + 6 activities a day reach level 100 around day 15 (mini-game bonuses aside: with good
// scores, around day 11-13); 3 bare visits survive and reach it on day ~39. What an activity pays when it starts is
// each game's xp (PONG_RULES, MINI): the harder the game, the more.
export const XP={base:5,visit:25,visitGap:2,visitsPerDay:8,actsPerVisit:2,actsPerDay:8,deathHours:24,
 excellent:50,correct:25,a:17,b:1.15,streakStep:0.01,streakCap:0.25,stressMin:0.03,stressMax:0.15,napFactor:0.5};
// The hourly stress risk follows his moral: 3 % at full moral, 15 % at rock bottom. A sulking candidate spirals.
export const stressChance=S=>XP.stressMin+(XP.stressMax-XP.stressMin)*(100-S.moral)/100;
// "Quitte ou double": right after a debate, a free rematch. Heads, moral and energy come back; tails, a stress hits twice as hard.
export const STRESS_HIT=5;
export const DOUBLE={odds:0.5,moral:12,energy:12,window:H,stressFactor:2};
// The Pong is played in the browser, so its result is checked: no more than ~1.5 returns a second, within 90 s.
// maxScore is the game's own physics: a perfect tracker over 20 s makes ~23 returns (the bubble speeds up 6 % a
// return up to 480 px/s); "suspect" is where a score gets flagged for the admin.
export const PONG_RULES={xp:25,ms:20000,intro:0,maxScore:25,suspect:22,minSeconds:2,timeoutSeconds:90,returnsPerSecond:1.5,bonusPerReturn:1,bonusCap:10};
// Mini-games played in the browser (results checked like the Pong's): one per camp for the "Manif", and the
// timed debate behind "Débattre". The bonus comes on top of the activity XP; a score is capped by the time really
// played (from the start, minus the intro, at most the game's length: never the waiting time), at a human pace,
// and by a hard cap from each game's physics. The debate is refereed by the server instead (debateNew below).
// Hard caps: Cortège 60 for the route + 5 a tract (a tract every 0.7-1.3 s, 3 in 4 are tracts) + 2 a shot parried
// (umbrella 1.3 s every 6 s): ~230 for a superhuman run, 241 by the pace cap; Épervier (−1 a trap hit, bonusRate 4): ~55 if every runner of
// ~8 waves were caught, a very good human stays well under that.
export const MINI={
 debate:{label:"Débat chrono",camp:null,xp:0,ms:15000,intro:1300,maxScore:30,perSecond:2.5,bonusRate:2.5,bonusCap:50,great:24,suspect:31},
 cortege:{label:"Le Cortège",camp:"left",xp:35,ms:30000,intro:0,maxScore:250,perSecond:8,bonusRate:0.25,bonusCap:35,great:140,suspect:220},
 epervier:{label:"L'Épervier",camp:"right",xp:35,ms:35000,intro:0,maxScore:60,perSecond:2,bonusRate:4,bonusCap:35,great:18,suspect:40},
 // Trêve des confiseurs. The score is never taken from the browser: the server replays the taps (snowball.mjs), so the
 // replay is the referee and judge() only checks the id and the time. Its caps (maxScore, perSecond) are set far above
 // any real fight so that they never refuse a legitimate replayed score; over 160 (suspect) the fight is flagged
 // "plafond": still paid, kept out of the Front and worth 0 in a challenge (a script that knows the seed tops 300).
 snowball:{label:"Bataille de boules de neige",camp:null,xp:35,ms:45000,intro:0,minScore:10,bonusRate:0.4,bonusCap:35,great:80,maxScore:1000,perSecond:1000,suspect:161}
};
// The bonus of a snowball fight: nothing under minScore points, then 0.4 XP a point, 35 at most (times the event's multiplier).
export const snowBonus=(score,x=1)=>score<MINI.snowball.minScore?0:Math.round(x*Math.min(MINI.snowball.bonusCap,Math.floor(score*MINI.snowball.bonusRate)));
// The signals the admin reads on a fight (a flagged game still pays; the server keeps it out of the camp counter).
// taps: the browser's taps; result: the replay (its events); reactions: ms between a foe showing up and the tap that
// hit him; firstPop: when the first foe shows. The precision is on the foes only: among the balls that land once the
// first foe is up, those that hit one (the sleigh and the parries are left out, and so are balls thrown into the void
// before the first pop to dilute it). Flagged over 98 % on more than 40 landings (Ruling 21: at 95 % over 25, fast
// honest players were flagged; the Front's caps, 120 a fight and 400 a day, are the real defence).
export const SNOW_FUTURE_MS=1500;
export const SNOW_BOT={gapMs:80,gapTaps:20,precision:0.98,precisionThrows:40,reflexMs:180,reflexHits:4};
export function snowFlags(taps,result,reactions,{firstPop=0}={}){
 const flags=[],ts=taps.map(p=>p.t).sort((a,b)=>a-b);
 if(ts.length>SNOW_BOT.gapTaps&&(ts[ts.length-1]-ts[0])/(ts.length-1)<SNOW_BOT.gapMs)flags.push("taps_rapides");
 const landed=(Array.isArray(result?.events)?result.events:[]).filter(e=>e.t>=firstPop&&(e.kind==="hit"||e.kind==="pass"||e.kind==="miss"));
 const foeHits=landed.filter(e=>e.kind==="hit").length;
 if(landed.length>SNOW_BOT.precisionThrows&&foeHits/landed.length>SNOW_BOT.precision)flags.push("precision");
 if(reactions.length>=SNOW_BOT.reflexHits&&reactions.reduce((a,b)=>a+b,0)/reactions.length<SNOW_BOT.reflexMs)flags.push("reflexe");
 return flags;
}
// A challenge is only a shape here ({id, seed}); who may play which one is the server's business.
const snowChallenge=c=>c&&typeof c==="object"&&!Array.isArray(c)&&typeof c.id==="string"&&/^[0-9A-Za-z_-]{1,40}$/.test(c.id)&&Number.isInteger(c.seed)&&c.seed>=0&&c.seed<2**32?{id:c.id,seed:c.seed}:null;
// The debate's clock: a 1.3 s countdown, then 15 s of play; a wrong answer costs a second, and a pick shows for
// 260 ms. Refereed by the server: an answer given less than minReact after its question was sent is ignored (and
// flagged), a game never scores more than maxPoints; the flags tell the admin about too perfect a game. reflexMs: a
// steady pace is only suspect from regularPoints up (a steady hand scoring little beats nobody). A
// median answer time (network and the 260 ms flash included) under it over reflexMin answers reads faster than anyone.
export const DEBATE={intro:1300,penalty:1000,gain:1500,flash:260,minReact:600,maxPoints:30,zeroErrors:25,regularMin:8,regularCv:0.15,regularPoints:10,reflexMs:850,reflexMin:10};
// Duels (PvP, played one after the other within 24 h): both players get the same debate, dealt from a seed the
// server draws, and the server replays each player's picks. A duel score is computed, never taken on trust.
// A win pays at most paidWins times a day; a lost duel never costs a level nor pushes a gauge under "floor".
// A win pays (XP, moral, energy) at most paidWins times a day, and as the defender at most defWinsPerDay times:
// a win beyond either pays nothing at all (duelPaid tells the server which).
export const DUEL={game:"debate",win:{xp:40,moral:10,energy:5},loss:{xp:-15,moral:-10,energy:-5},tie:{moral:5},chicken:{moral:3},
 floor:25,perDay:3,paidWins:3,defWinsPerDay:3,minLevel:5,minAgeMs:432e5,window:864e5,maxPicks:80,minGap:250};
// paidToday: the winner's paid wins today; defToday: his wins as the defender today; asDefender: this win's side.
export const duelPaid=(paidToday,defToday,asDefender)=>paidToday<DUEL.paidWins&&(!asDefender||defToday<DUEL.defWinsPerDay);
// A great score is announced in the public feed at most once per game hour and player.
const greatAnnounced=S=>S.journal.some(j=>j.k==="mini"&&j.d?.great===true&&S.vclock-j.t<H);
// expiry = ms/1000 + graceSeconds after the start; tolerance: network slack on the time really played.
export const MINI_RULES={minSeconds:3,graceSeconds:75,tolerance:0.5};
export const manifGame=S=>S.camp==="left"?"cortege":"epervier";
const miniExpired=(S,realNow)=>S.mini&&realNow-S.mini.t>(MINI[S.mini.k].ms/1000+MINI_RULES.graceSeconds)*1000;
export const xpCost=L=>XP.a+XP.b*L;
export const xpFloor=L=>XP.a*(L-1)+XP.b*(L-1)*L/2;
export const stage=n=>Math.min(9,Math.floor(n/10));
export const clamp=v=>Math.max(0,Math.min(100,v));
export const FORMS=["Excellente","Correcte","Négligée","Abandonnée"];
export const CAMPS=Object.keys(people);

// Day and night follow one shared time zone (the server's), whatever the player's own device says.
let TZ="Europe/Paris",fmt=null;
// An unknown zone would make every clock reading throw: it is refused here, once, instead.
export function setTimeZone(tz){new Intl.DateTimeFormat("en-GB",{timeZone:tz});TZ=tz;fmt=null;}
export const timeZone=()=>TZ;
function parts(ms){
 fmt??=new Intl.DateTimeFormat("en-GB",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
 const o={};for(const p of fmt.formatToParts(ms))o[p.type]=p.value;return o;
}
export const clockOf=ms=>{const p=parts(ms);return {hour:Number(p.hour),minute:Number(p.minute)};};
export const hodOf=idx=>Number(parts(idx*H).hour);
export const dayKey=idx=>{const p=parts(idx*H);return Number(p.year)*10000+Number(p.month)*100+Number(p.day);};
// The day of the mandate counts calendar days in the game's time zone: day 1 is the day of birth, and the next one
// starts at midnight, like the daily limits (visits, activities, coffees), not 24 h after the birth hour.
const civilDay=ms=>{const p=parts(ms);return Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day))/864e5;};
export const mandateDay=(S,now=S.vclock)=>Math.max(1,civilDay(now)-civilDay(S.born)+1);
export const curIdx=S=>Math.floor(S.vclock/H);
export const isNight=S=>hodOf(curIdx(S))<ECO.nightEnd;
// Asleep = the night (forced) or a nap the player started by switching the light off.
export const isAsleep=S=>isNight(S)||S.sleeping;
export const person=(S,lvl=S.lvl)=>people[S.camp][stage(lvl)];
export const personByName=(S,name)=>people[S.camp].find(p=>p.name===name)||person(S);
// How a companion looks at a given level (Philippe's hair and beard change from 30 to 39).
export function lookFor(S,p,lvl){
 const base=p.name==="Édouard Philippe"?{...p,...philippePhases[Math.max(0,Math.min(4,Math.floor((lvl-30)/2)))]}:p;
 return {...base,prop:personalItems[p.name][S.equipped[p.name]||0].prop};
}
export const look=S=>lookFor(S,person(S),S.lvl);
export const fxText=fx=>Object.entries(fx).map(([k,v])=>`${fxNames[k]} ${v>0?"+":"−"}${Math.abs(v)}`).join(", ");
// The combined leaderboard score: progress, rewarded for regularity, punished for every political death.
export const score=S=>Math.max(0,Math.round(S.xp+2*S.bestStreak-150*S.deaths));

export function freshState(camp,now){
 const S={v:2,camp,vclock:now,lastReal:now,hourIdx:Math.floor(now/H),born:now,
  fm:10,sat:80,moral:80,energy:80,hyg:80,xp:0,lvl:1,best:1,streak:0,bestStreak:0,neg:0,zero:0,form:"Excellente",mult:1.25,
  lastVisit:-99,visitDay:-1,visitsToday:0,actsToday:0,actsVisit:0,actWindow:-99,breadIdx:-1,coffeeDay:-1,coffees:0,petIdx:-1,
  sleeping:false,equipped:{},deaths:0,idleDeaths:0,played:false,jn:0,journal:[],pong:null,mini:null,rematchT:-1,diedAt:-1,treatDay:-1,advent:{y:0,opened:[]}};
 return Object.assign(S,ACT.freshActivities(S,now),{wardrobe:WR.freshWardrobe()});
}
export function newGame(camp,now){
 const S=freshState(camp,now);
 log(S,"new",`Début de mandat dans la collection ${camp==="left"?"gauche":"droite"} avec ${person(S).name}. 10 FM en caisse.`,{name:person(S).name});
 return S;
}
// A stored state is re-derived field by field: nothing malformed or impossible survives a load.
export function sanitize(s,now){
 if(!s||typeof s!=="object"||s.v!==2||!Object.hasOwn(people,s.camp))return null;
 const num=(v,min,max,def)=>Number.isFinite(v)?Math.min(max,Math.max(min,v)):def,int=(v,min,max,def)=>Math.round(num(v,min,max,def));
 const o=freshState(s.camp,now);
 o.vclock=num(s.vclock,0,8.64e15,now);o.born=num(s.born,0,o.vclock,o.vclock);
 o.lastReal=num(s.lastReal,0,now,now);o.hourIdx=int(s.hourIdx,Math.floor(o.vclock/H)-24*366,Math.floor(o.vclock/H),Math.floor(o.vclock/H));   // at most a year of ticks to replay
 for(const k of ["sat","moral","energy","hyg"])o[k]=num(s[k],0,100,80);
 o.idleDeaths=int(s.idleDeaths,0,1e9,0);o.played=s.played!==false;   // a life from before the count is taken as played
 o.fm=int(s.fm,0,ECO.cap,10);o.lvl=int(s.lvl,1,100,1);o.best=int(s.best,o.lvl,100,o.lvl);
 o.xp=num(s.xp,xpFloor(o.lvl),1e7,xpFloor(o.lvl));
 if(o.lvl<100)o.xp=Math.min(o.xp,xpFloor(o.lvl+1)-1e-6);
 for(const k of ["streak","bestStreak","neg","zero","deaths","jn"])o[k]=int(s[k],0,1e9,0);
 o.bestStreak=Math.max(o.bestStreak,o.streak);
 for(const k of ["lastVisit","actWindow","breadIdx","petIdx"])o[k]=int(s[k],-99,1e9,-99);
 for(const k of ["visitDay","coffeeDay","treatDay"])o[k]=int(s[k],-1,1e9,-1);
 for(const k of ["visitsToday","actsToday","actsVisit","coffees"])o[k]=int(s[k],0,50,0);
 o.form=FORMS.includes(s.form)?s.form:"Correcte";o.mult=num(s.mult,-0.5,1.25,1);o.sleeping=s.sleeping===true;
 if(s.equipped&&typeof s.equipped==="object")for(const name of Object.keys(personalItems))if(s.equipped[name]===1)o.equipped[name]=1;
 if(Array.isArray(s.journal))o.journal=s.journal.filter(j=>j&&Number.isFinite(j.n)&&Number.isFinite(j.t)&&typeof j.k==="string"&&typeof j.text==="string")
  .slice(0,40).map(j=>{const e={n:j.n,t:j.t,k:j.k.slice(0,12),text:j.text.slice(0,300)};
   if(j.d&&typeof j.d==="object"&&JSON.stringify(j.d).length<400)e.d=j.d;return e;});
 o.jn=Math.max(o.jn,...o.journal.map(j=>j.n),0);
 // A game's seed and id (gameKeys) survive; nothing else does.
 if(s.pong&&Number.isFinite(s.pong.t))o.pong=gameKeys({t:s.pong.t},s.pong);
 if(s.mini&&typeof s.mini.k==="string"&&Object.hasOwn(MINI,s.mini.k)&&Number.isFinite(s.mini.t)){
  o.mini=gameKeys({k:s.mini.k,t:s.mini.t},s.mini);
  if(s.mini.k==="snowball"){   // the Trêve it started in, and the challenge it answers
   if(s.mini.noel===true)o.mini.noel=true;
   if(typeof s.mini.ch==="string"&&/^[0-9A-Za-z_-]{1,40}$/.test(s.mini.ch))o.mini.ch=s.mini.ch;
  }
 }
 o.rematchT=num(s.rematchT,-1,o.vclock,-1);
 if(s.advent&&typeof s.advent==="object"&&Number.isInteger(s.advent.y)&&s.advent.y>=0&&s.advent.y<=9999){
  o.advent.y=s.advent.y;
  if(Array.isArray(s.advent.opened))o.advent.opened=[...new Set(s.advent.opened.filter(d=>Number.isInteger(d)&&d>=1&&d<=24))].sort((a,b)=>a-b);
 }
 // States saved before diedAt existed take it from their journal.
 o.diedAt=num(s.diedAt??o.journal.find(j=>j.k==="death")?.t,-1,o.vclock,-1);
 // 1.6.0: missions, mail, goals, Flamme, wardrobe (absent from older states: fresh ones).
 ACT.sanitizeActivities(s,o);o.wardrobe=WR.sanitizeWardrobe(s.wardrobe);
 if(Number.isFinite(s.marketSeen))o.marketSeen=num(s.marketSeen,0,8.64e15,0);   // 1.9.0: the last visit of the Brocante
 return o;
}
function gameKeys(o,s){
 if(Number.isInteger(s.seed)&&s.seed>=0&&s.seed<2**32)o.seed=s.seed;
 if(typeof s.id==="string"&&/^[0-9a-z]{1,16}$/.test(s.id))o.id=s.id;
 if(Number.isFinite(s.x)&&s.x>1&&s.x<=3)o.x=s.x;   // the XP multiplier of the event it was started in
 return o;
}
// Exported for activities.mjs and wardrobe.mjs (a hoisted declaration: usable across the import cycle).
export {log as logEntry};
function log(S,k,text,d){
 S.jn++;const e={n:S.jn,t:S.vclock,k,text};if(d!==undefined)e.d=d;
 S.journal.unshift(e);if(S.journal.length>40)S.journal.length=40;
}

// ---------- read-only checks (safe to call from the browser) ----------
const sameDay=S=>S.visitDay===dayKey(curIdx(S));
export const visitsToday=S=>sameDay(S)?S.visitsToday:0;
export const actsToday=S=>sameDay(S)?S.actsToday:0;
// The per-visit allowance renews every 2 h even when the visit itself no longer pays (8 visits already counted).
export const actsThisVisit=S=>curIdx(S)-S.actWindow>=XP.visitGap?0:S.actsVisit;
export function activityBlock(S){
 if(isNight(S))return "Chut, il dort.";
 if(S.sleeping)return "Il fait la sieste : rallume la lumière d'abord.";
 if(S.energy<20)return "Trop fatigué : il lui faut un café ou une sieste.";
 if(actsThisVisit(S)>=XP.actsPerVisit)return "Deux activités par visite : reviens dans deux heures.";
 if(actsToday(S)>=XP.actsPerDay)return "Huit activités par jour maximum.";
 return "";
}
export function rematchBlock(S){
 if(isNight(S))return "Chut, il dort.";
 if(S.sleeping)return "Il fait la sieste : rallume la lumière d'abord.";
 if(S.rematchT<0||S.vclock-S.rematchT>=DOUBLE.window)return "Le quitte ou double se joue juste après un débat.";
 return "";
}
// Why the Halloween treat cannot be taken now ("" when it can).
export function treatBlock(S,event=""){
 if(event!=="halloween")return "Plus de bonbons : Halloween est fini.";
 if(isAsleep(S))return "Chut, il dort : les bonbons attendront.";
 if(S.treatDay===dayKey(curIdx(S)))return "Déjà servi aujourd'hui : reviens demain.";
 return "";
}
// The Advent calendar (Trêve des confiseurs): one box per civil day from 1 to 24 December, in the server's zone.
// Gauges or bulletins, never FM. Alternates gauge +8 and 1 to 2 bulletins; the 24th pays the big box.
const ADVENT_CYCLE=[["moral",8],["energy",8],["bulletins",1],["sat",8],["hyg",8],["bulletins",2]];
export const ADVENT=Array.from({length:24},(_,i)=>i<23?{k:ADVENT_CYCLE[i%6][0],n:ADVENT_CYCLE[i%6][1]}:{k:"all",n:5,bulletins:3});
// Why a box cannot be opened ("" when it can): today's (`want` null) or a missed one of the December in progress.
export function adventBlock(S,event="",want=null){
 if(!isNoel(event))return "Il n'y a pas de calendrier de l'Avent en ce moment.";
 const k=dayKey(curIdx(S)),month=Math.floor(k/100)%100,day=k%100;
 if(month!==12&&!(month===1&&day===1))return "Il n'y a pas de calendrier de l'Avent en ce moment.";   // the theme forced out of season
 const opened=S.advent.y===Math.floor(k/10000)&&S.advent.opened;
 if(want!==null){
  if(month!==12)return "Le calendrier est fini : rendez-vous en décembre prochain.";
  if(!Number.isInteger(want)||want<1||want>24)return "Cette case n'existe pas.";
  if(want>=day&&day<=24)return "Cette case n'est pas encore ouverte.";
  return opened&&opened.includes(want)?"Cette case est déjà ouverte.":"";
 }
 if(month!==12||day>24)return "Le calendrier est fini : rendez-vous à la Saint-Sylvestre.";
 if(opened&&opened.includes(day))return "La case du jour est déjà ouverte : reviens demain.";
 return "";
}
// What an item costs right now (a sale never makes a paid item free).
export const itemPrice=(it,fx=NO_FX)=>it.price?Math.max(1,Math.ceil(it.price*(100-fx.off)/100)):0;
export function itemBlock(S,it,fx=NO_FX){
 // Nobody is fed, washed or walked in their sleep: this covers the free bread too.
 if(isNight(S))return "Il dort jusqu'à 6 h";
 if(S.sleeping)return "Il fait la sieste : rallume la lumière";
 const price=itemPrice(it,fx);if(S.fm<price)return `Il manque ${price-S.fm} FM`;
 if(it.key==="bread"&&S.breadIdx===curIdx(S))return "Déjà servi cette heure";
 if(it.key==="coffee"&&S.coffeeDay===dayKey(curIdx(S))&&S.coffees>=3)return "Trois cafés par jour";
 return "";
}

// ---------- mutations (server side) ----------
function ensureDay(S){if(!sameDay(S)){S.visitDay=dayKey(curIdx(S));S.visitsToday=0;S.actsToday=0;}}
function ensureWindow(S){if(curIdx(S)-S.actWindow>=XP.visitGap){S.actWindow=curIdx(S);S.actsVisit=0;}}
export function addXp(S,v){
 const before=S.lvl;
 S.xp=Math.max(xpFloor(S.lvl),S.xp+v);              // XP can fall, but never below the current level
 while(S.lvl<100&&S.xp>=xpFloor(S.lvl+1))S.lvl++;
 if(S.lvl===before)return;
 S.best=Math.max(S.best,S.lvl);
 const s0=stage(before),s1=stage(S.lvl),from=people[S.camp][s0],to=people[S.camp][s1];
 if(s1!==s0)log(S,"evolve",`Passation de pouvoir : ${from.name} laisse la place à ${to.name} au niveau ${S.lvl}.`,{from:from.name,fromLvl:before,to:to.name,lvl:S.lvl});
 else if(S.lvl<100)log(S,"level",`Niveau ${S.lvl} !`,{lvl:S.lvl});
 if(S.lvl===100)log(S,"legend",`Niveau 100 : ${to.name} devient la légende de la collection !`,{name:to.name,fromLvl:before});
}
// A visit pays once per 2 h, 8 times a day, never asleep: reopening the page does not farm XP.
function registerVisit(S){
 ensureDay(S);
 if(isAsleep(S)||curIdx(S)-S.lastVisit<XP.visitGap||S.visitsToday>=XP.visitsPerDay)return false;
 S.visitsToday++;S.lastVisit=curIdx(S);S.actsVisit=0;S.actWindow=curIdx(S);addXp(S,XP.visit);ACT.onVisit(S);return true;
}
function spendActivity(S,xp){ensureDay(S);ensureWindow(S);S.energy=clamp(S.energy-8);S.moral=clamp(S.moral+10);S.actsVisit++;S.actsToday++;addXp(S,xp);}
function applyItem(S,it,price){
 S.fm-=price;
 for(const [k,v] of Object.entries(it.fx))S[k]=clamp(S[k]+v);
 if(it.key==="bread")S.breadIdx=curIdx(S);
 if(it.key==="coffee"){const d=dayKey(curIdx(S));if(S.coffeeDay!==d){S.coffeeDay=d;S.coffees=0;}S.coffees++;}
}
// One hour of life: needs drain, 2 FM come in, XP follows the WORST gauge. fx: the events of that hour.
function tickHour(S,idx,random,fx=NO_FX){
 const nightHour=hodOf(idx)<ECO.nightEnd,night=nightHour||S.sleeping,d=night?ECO.night:ECO.awake;
 let dm=d.moral;if(!night){if(S.sat<25)dm+=6;if(S.hyg<25)dm+=6;}
 const drain=v=>v>0?Math.ceil(v/fx.slow):v;   // an energy recovered at night is not a drain
 S.sat=clamp(S.sat-drain(d.sat));S.moral=clamp(S.moral-drain(dm));S.energy=clamp(S.energy-drain(d.energy));S.hyg=clamp(S.hyg-drain(d.hyg));
 S.fm=Math.min(ECO.cap,S.fm+ECO.income);
 const m=Math.min(S.sat,S.moral,S.energy,S.hyg);
 if(m>=XP.excellent){S.form="Excellente";S.mult=1.25;S.streak++;S.neg=0;S.bestStreak=Math.max(S.bestStreak,S.streak);}
 else if(m>=XP.correct){S.form="Correcte";S.mult=1;S.streak=0;S.neg=0;}
 else if(m>0){S.form="Négligée";S.streak=0;S.neg++;S.mult=Math.max(0,0.5-0.05*(S.neg-1));}
 else{S.form="Abandonnée";S.streak=0;S.neg++;S.mult=-0.5;}
 S.zero=m!==0?0:fx.immune?S.zero:S.zero+1;ACT.trackMin(S);
 // A daytime nap rests the body, not the career: passive XP is halved, so sleeping all day never pays.
 addXp(S,XP.base*S.mult*(1+Math.min(XP.streakCap,XP.streakStep*S.streak))*(S.sleeping&&!nightHour?XP.napFactor:1));
 if(S.sleeping&&S.energy>=100){S.sleeping=false;log(S,"wake",`${person(S).name} se réveille de sa sieste, en pleine forme.`);}
 if(!night&&S.zero===0&&random()<stressChance(S))stressHit(S,random);
}
function stressHit(S,random,factor=1){
 const p=person(S),i=Math.floor(random()*stresses[p.name].length),s=stresses[p.name][i],hit=STRESS_HIT*factor;
 S.moral=clamp(S.moral-hit);
 log(S,"stress",`${factor>1?`Quitte ou double perdu ! Stress ×${factor}`:"Stress"} de ${p.name} : ${s.trigger}. « ${s.line} » (moral −${hit})`,{name:p.name,i,factor});
}
// A death (or a resignation) restarts at level 1 in place: the object identity is kept for the server cache.
// Cosmetics survive whole; the Flamme loses a quarter. The day's goals and its counters (missions started and paid,
// letters answered) are kept: a resignation must not deal a fresh set of goals, nor more missions, hence more bulletins.
// So is the letterbox with its calendar (no fresh letters either).
function die(S,reason,camp=S.camp,random=Math.random){
 const day={goals:S.goals,mDay:S.missions.day,mN:S.missions.n,mPaid:S.missions.paid,mB:S.missions.b,mail:S.mail};
 // idleDeaths: deaths in a row of a life the player never touched. Not by the XP: the hour tick pays some on its own.
 const name=person(S).name,keep={journal:S.journal,jn:S.jn,deaths:S.deaths+1,idleDeaths:reason==="neglect"&&!S.played?(S.idleDeaths||0)+1:0,best:S.best,bestStreak:S.bestStreak,equipped:S.equipped,treatDay:S.treatDay,advent:S.advent,
  wardrobe:S.wardrobe,flame:{...S.flame,pts:Math.round(S.flame.pts*ACT.FLAME.death*100)/100},...(S.marketSeen!==undefined?{marketSeen:S.marketSeen}:{})};
 const fresh=Object.assign(freshState(camp,S.vclock),keep,{lastReal:S.lastReal,diedAt:S.vclock});
 for(const k of Object.keys(S))delete S[k];
 Object.assign(S,fresh);
 log(S,"death",reason==="resign"
  ?`Démission de ${name}. Nouveau départ au niveau 1 avec ${person(S).name}.`
  :`Mort politique de ${name} : ${XP.deathHours} h avec une jauge à zéro. Nouveau départ au niveau 1.`,{name,reason,camp});
 S.goals=day.goals;S.missions.day=day.mDay;S.missions.n=day.mN;S.missions.paid=day.mPaid;S.missions.b=day.mB;ACT.carryMail(S,day.mail);
 ACT.rollDay(S,dayKey(curIdx(S)),random);
}
// Brings a state up to real time (speed > 1 only on a test server). Returns true when an hour ticked.
// fxAt: the events' effects at a real time, for this player (web/events.mjs effectsOf).
const NONE=()=>NO_FX;
export function advance(S,realNow,speed=1,random=Math.random,fxAt=NONE){
 if(!Number.isFinite(realNow))return false;                    // a bad clock reading must never poison the state
 // A clock stepping back (NTP, VM resume) pauses the game instead of replaying the same minutes twice.
 if(realNow>S.lastReal){S.vclock+=(realNow-S.lastReal)*speed;S.lastReal=realNow;}
 const h0=S.hourIdx;
 while(Math.floor(S.vclock/H)>S.hourIdx){
  tickHour(S,S.hourIdx,random,fxAt(realNow-(S.vclock-(S.hourIdx+1)*H)/speed));S.hourIdx++;   // the events of the moment it lands, at the end of that hour
  if(S.zero>=XP.deathHours){die(S,"neglect",S.camp,random);break;}
  ACT.rollDay(S,dayKey(S.hourIdx),random);   // the hour that starts may open a new calendar day
 }
 ACT.rollDay(S,dayKey(curIdx(S)),random);ACT.mailCheck(S,random,fxAt(realNow));   // a fresh state draws its goals here
 if(S.pong&&realNow-S.pong.t>PONG_RULES.timeoutSeconds*1000)S.pong=null;
 if(miniExpired(S,realNow))S.mini=null;
 return S.hourIdx!==h0;
}
// After the server was down: the game goes back on the real hour, and the downtime is skipped, not played.
// No gauge drains, no FM or XP comes in, nobody dies because the server was off. Returns the skipped ms.
// A test server running faster than real time is already ahead, and stays as it is.
// why: "suspension" when the skipped time is an account's suspension (lifted, or running across a restart).
export function resync(S,realNow,why=""){
 if(!Number.isFinite(realNow))return 0;
 const target=Math.max(S.vclock,realNow),skipped=target-S.vclock;
 S.vclock=target;S.hourIdx=Math.max(S.hourIdx,Math.floor(target/H));S.lastReal=realNow;
 if(S.pong&&realNow-S.pong.t>PONG_RULES.timeoutSeconds*1000)S.pong=null;
 if(miniExpired(S,realNow))S.mini=null;
 if(skipped>=15*60000)log(S,"sync",`${why==="suspension"?"Compte suspendu":"Maintenance du serveur"} (${duration(skipped)}) : ce temps est sauté, l'horloge est recalée sur l'heure réelle. Jauges inchangées.`,{skipped});
 return skipped;
}
function duration(ms){
 const m=Math.round(ms/60000),d=Math.floor(m/1440),h=Math.floor(m%1440/60),min=m%60;
 return [d&&`${d} j`,h&&`${h} h`,min&&`${min} min`].filter(Boolean).join(" ");
}
const fail=error=>({ok:false,error}),done=(info={})=>({ok:true,...info});
// What only the server may read on a result (the audit of a score, a debate's turn with its seed): not enumerable,
// so a reply built with {...r} or JSON never carries it to the browser.
const hidden=(o,k,v)=>Object.defineProperty(o,k,{value:v,enumerable:false,writable:true,configurable:true});
// A new game: its seed (every random draw of the game in the browser) and a short id the end must carry.
const newSeed=random=>Math.floor(random()*2**32)>>>0;
const gameId=random=>Math.floor(random()*36**8).toString(36);
// Judges a score the browser sends for a game it played: the right game (id), a whole number under the game's
// hard cap, within the game's time window, and no more than a human pace over the time really played.
// Returns the flags ("" first: refused) and the audit the server keeps.
function judge(game,cfg,{sc,secs,idOk,minSeconds,expiry}){
 const eff=Math.min(secs-cfg.intro/1000+MINI_RULES.tolerance,cfg.ms/1000),whole=Number.isInteger(sc);
 const why=!idOk?"id_inconnu":!whole||sc<0?"invalide":sc>cfg.maxScore?"plafond"
  :secs<minSeconds||secs>expiry||sc>Math.ceil(Math.max(0,eff)*cfg.perSecond)+1?"trop_rapide":"";
 const flags=why?[why]:sc>=cfg.suspect?["plafond"]:[];
 return {refused:!!why,flags,audit:{game,score:whole?sc:null,secs:Math.round(secs*10)/10,flags}};
}
const refused=audit=>hidden(fail("Score refusé."),"audit",audit);
// Every player action goes through here, on the server, after bringing the state up to date. event: the seasonal
// event running now on the server's clock (eventAt), "" outside one. mythic: the server's {available, ageDays, clean,
// claim} for a draw (absent: the mythic roll is off). The lowest gauge of the day is tracked after every action.
// A player who acts is back: their run of idle deaths is over too (the abandoned list forgets them at once).
export function act(S,a,opts){const r=actOn(S,a,opts);if(r?.ok&&a?.type!=="restart"){S.played=true;S.idleDeaths=0;}ACT.trackMin(S);return r;}   // a resignation opens a life nobody has played yet
function actOn(S,a,{now,speed=1,random=Math.random,event="",mythic=null,boost=NONE,challenge=null}){
 advance(S,now,speed,random,boost);
 const fx=boost(now);
 const type=a&&typeof a.type==="string"?a.type:"";
 switch(type){
 case "buy":{
  const it=shop.find(i=>i.key===a.key);if(!it)return fail("Article inconnu.");
  const e=itemBlock(S,it,fx);if(e)return fail(e+".");
  const price=itemPrice(it,fx);applyItem(S,it,price);const visit=registerVisit(S);ACT.progress(S,"buys");
  log(S,"buy",`${itemName(it,S.camp,event)} : ${price?"−"+price+" FM":"gratuit"}, ${fxText(it.fx)}${visit?`, visite +${XP.visit} XP`:""}.`,{key:it.key,visit});
  return done({visit});
 }
 case "debate":case "pongStart":{
  const e=activityBlock(S);if(e)return fail(e);
  const x=fx.xp[type==="debate"?"debate":"pong"],mark=x>1?{x}:{},xp=Math.round(PONG_RULES.xp*x);
  const visit=registerVisit(S);spendActivity(S,type==="debate"?Math.round(MINI.debate.xp*x):xp);
  if(type==="debate"){
   // The seed stays on the server, in the turn (hidden): the browser only ever sees one question at a time.
   const seed=newSeed(random),id=gameId(random),line=pongLine(S.camp,event,random);   // the game first: the same in costume
   S.rematchT=S.vclock;S.mini={k:"debate",t:now,id,...mark};S.pong=null;
   log(S,"act",`Débat chrono : énergie −8, moral +10${visit?`, visite +${XP.visit} XP`:""}.`,{kind:"debate",line,visit});
   return hidden(done({visit,game:{k:"debate",id}}),"turn",debateNew(seed,S.camp,{count:debateCount(event),now,id}));
  }
  const seed=newSeed(random),id=gameId(random);
  S.pong={t:now,seed,id,...mark};S.mini=null;S.rematchT=-1;
  log(S,"act",`Pong des arguments : +${xp} XP${visit?`, visite +${XP.visit} XP`:""}.`,{kind:"pong",visit});
  return done({visit,game:{k:"pong",id,seed}});
 }
 case "manifStart":{
  const e=activityBlock(S);if(e)return fail(e);
  const k=manifGame(S),x=fx.xp.manif,xp=Math.round(MINI[k].xp*x),visit=registerVisit(S);spendActivity(S,xp);
  const seed=newSeed(random),id=gameId(random);S.mini={k,t:now,seed,id,...(x>1?{x}:{})};S.pong=null;S.rematchT=-1;
  log(S,"act",`${MINI[k].label} : +${xp} XP${visit?`, visite +${XP.visit} XP`:""}.`,{kind:"manif",game:k,visit});
  return done({visit,game:{k,id,seed}});
 }
 case "snowStart":{
  if(!isNoel(event))return fail("La bataille de boules de neige a lieu seulement pendant la Trêve des confiseurs.");
  // The challenge comes from the server only (opts.challenge, once it checked it): one in the action body is ignored.
  const ch=challenge==null?null:snowChallenge(challenge);
  if(challenge!=null&&!ch)return fail("Défi invalide.");
  const e=activityBlock(S);if(e)return fail(e);
  const x=fx.xp.snowball??1,xp=Math.round(MINI.snowball.xp*x),visit=registerVisit(S);spendActivity(S,xp);
  const seed=ch?ch.seed:newSeed(random),id=gameId(random);
  S.mini={k:"snowball",t:now,seed,id,noel:true,...(ch?{ch:ch.id}:{}),...(x>1?{x}:{})};S.pong=null;S.rematchT=-1;
  log(S,"act",`${MINI.snowball.label} : +${xp} XP${visit?`, visite +${XP.visit} XP`:""}.`,{kind:"snowball",game:"snowball",visit});
  return done({visit,game:{k:"snowball",id,seed}});
 }
 case "miniEnd":{
  if(!S.mini)return fail("Aucune partie en cours.");
  const m=S.mini,k=S.mini.k,cfg=MINI[k],secs=(now-S.mini.t)/1000,sc=a.score,idOk=typeof S.mini.id==="string"&&a.id===S.mini.id,x=S.mini.x??1;
  S.mini=null;   // consumed even when refused: no replay
  if(k==="snowball"){
   // The score is the server's: the taps are replayed on the fight the seed deals. Anything the browser says about the score is ignored.
   const base={game:k,seed:m.seed,noel:m.noel===true,ch:m.ch,start:m.t},expiry=cfg.ms/1000+MINI_RULES.graceSeconds,taps=a.taps;
   if(!Number.isInteger(m.seed)||!validTaps(taps))return refused({...base,score:null,secs:Math.round(secs*10)/10,flags:["touches_invalides"]});
   // A tap cannot be later than the time really played (plus the network margin): no finishing a 45 s fight in 3 s.
   const lastTap=taps.reduce((mx,p)=>Math.max(mx,p.t),0);
   if(lastTap>(secs+MINI_RULES.tolerance)*1000+SNOW_FUTURE_MS)return refused({...base,score:null,secs:Math.round(secs*10)/10,flags:["touches_futures"]});
   const sched=schedule(m.seed,S.camp),{events,...result}=play(sched,taps);
   const j=judge(k,cfg,{sc:result.score,secs,idOk,minSeconds:MINI_RULES.minSeconds,expiry});
   const reactions=events.filter(e=>e.kind==="hit").map(e=>e.from-sched.pops[e.i].t);
   const flags=[...j.flags,...snowFlags(taps,{...result,events},reactions,{firstPop:sched.pops[0]?.t??0})],audit={...base,...j.audit,flags};
   if(j.refused)return refused(audit);
   const sc=result.score,bonus=snowBonus(sc,x);addXp(S,bonus);ACT.progress(S,"minis");
   log(S,"mini",`${cfg.label} : ${sc} point${sc>1?"s":""}, bonus +${bonus} XP.`,{game:k,score:sc,bonus,great:sc>=cfg.great&&!flags.length&&!greatAnnounced(S)});
   return hidden(done({bonus,result}),"audit",audit);
  }
  // The debate's score comes from its referee (debateFinish), never from the browser.
  if(k==="debate")return refused({game:k,score:Number.isInteger(sc)?sc:null,secs:Math.round(secs*10)/10,flags:["hors_arbitre"]});
  const j=judge(k,cfg,{sc,secs,idOk,minSeconds:MINI_RULES.minSeconds,expiry:cfg.ms/1000+MINI_RULES.graceSeconds});
  if(j.refused)return refused(j.audit);
  const bonus=Math.round(x*Math.min(cfg.bonusCap,Math.floor(sc*cfg.bonusRate)));addXp(S,bonus);ACT.progress(S,"minis");
  const text=k==="cortege"?`Le Cortège : score ${sc}, bonus de terrain +${bonus} XP.`:`L'Épervier : ${sc} point${sc>1?"s":""}, bonus d'ordre public +${bonus} XP.`;
  log(S,"mini",text,{game:k,score:sc,bonus,great:sc>=cfg.great&&!j.flags.length&&!greatAnnounced(S)});
  return hidden(done({bonus,game:k}),"audit",j.audit);
 }
 case "rematch":{
  const e=rematchBlock(S);if(e)return fail(e);
  S.rematchT=-1;
  if(random()<DOUBLE.odds){
   S.moral=clamp(S.moral+DOUBLE.moral);S.energy=clamp(S.energy+DOUBLE.energy);
   const line=pongLine(S.camp,event,random);
   log(S,"act",`Quitte ou double gagné ! Moral +${DOUBLE.moral}, énergie +${DOUBLE.energy}.`,{kind:"rematch",line});
   return done({win:true});
  }
  stressHit(S,random,DOUBLE.stressFactor);
  return done({win:false});
 }
 case "pongEnd":{
  if(!S.pong)return fail("Aucun débat en cours.");
  const P=PONG_RULES,secs=(now-S.pong.t)/1000,sc=a.score,idOk=typeof S.pong.id==="string"&&a.id===S.pong.id,x=S.pong.x??1;S.pong=null;
  const j=judge("pong",{...P,perSecond:P.returnsPerSecond},{sc,secs,idOk,minSeconds:P.minSeconds,expiry:P.timeoutSeconds});
  if(j.refused)return refused(j.audit);
  const bonus=Math.round(x*Math.min(P.bonusCap,sc*P.bonusPerReturn));addXp(S,bonus);ACT.progress(S,"minis");
  log(S,"pong",`Fin du débat : ${sc} renvoi${sc>1?"s":""}, bonus d'éloquence +${bonus} XP.`,{score:sc,bonus});
  return hidden(done({bonus}),"audit",j.audit);
 }
 case "light":{
  if(isNight(S))return fail("C'est la nuit : il dort jusqu'à 6 h.");
  if(!S.sleeping){S.sleeping=true;log(S,"nap",`Lumière éteinte : ${person(S).name} fait la sieste.`,{on:true});return done({on:true});}
  S.sleeping=false;
  const grumpy=S.energy<60;if(grumpy)S.moral=clamp(S.moral-3);
  log(S,"nap",grumpy?"Réveillé trop tôt, il grogne : moral −3.":"Lumière rallumée : fin de la sieste.",{on:false,grumpy});
  return done({on:false,grumpy});
 }
 case "equip":{
  const p=person(S);if(a.i!==0&&a.i!==1)return fail("Objet inconnu.");
  if(a.i===1)S.equipped[p.name]=1;else delete S.equipped[p.name];
  S.wardrobe.worn.object=null;   // a personal item takes the hand back from a wardrobe object
  log(S,"equip",`${personalItems[p.name][a.i].name} équipé.`);return done();
 }
 case "pet":{
  if(isNight(S))return fail("Zzz… il dort. Revenez après 6 h.");
  if(S.sleeping)return fail("Zzz… il fait la sieste. Rallume la lumière dans Soins.");
  const petted=S.petIdx!==curIdx(S);if(petted){S.petIdx=curIdx(S);S.moral=clamp(S.moral+2);ACT.progress(S,"pets");}
  return done({petted});
 }
 case "restart":{
  // Resigning counts as a political death on the leaderboard, so rerolling a bad start never pays.
  if(!CAMPS.includes(a.camp))return fail("Camp inconnu.");
  // One resignation an hour: the live feed cannot be flooded with deaths. The date is kept in the state, not
  // looked up in the journal, which forty quick actions would scroll past.
  if(S.diedAt>=0&&S.vclock-S.diedAt<H)return fail("Une démission par heure, pas plus : laisse-lui le temps de faire campagne.");
  die(S,"resign",a.camp,random);return done();
 }
 case "treat":{
  // The day is kept across a resignation (die keeps treatDay): one treat a day, whatever happens.
  const e=treatBlock(S,event);if(e)return fail(e);
  S.treatDay=dayKey(curIdx(S));S.moral=clamp(S.moral+HALLOWEEN.treat.moral);
  const l=HALLOWEEN.treat.lines[S.camp],line=l[Math.floor(random()*l.length)];
  log(S,"treat",`Des bonbons ou un amendement ? ${line} Moral +${HALLOWEEN.treat.moral}.`,{line});
  return done();
 }
 case "advent":{
  const want=a.day===undefined?null:a.day??NaN;   // a `day` that is present must be a whole number
  const e=adventBlock(S,event,want);if(e)return fail(e);
  const k=dayKey(curIdx(S)),y=Math.floor(k/10000),day=want??k%100,gift=ADVENT[day-1];
  if(S.advent.y!==y)S.advent={y,opened:[]};   // a new year starts with a shut calendar
  S.advent.opened.push(day);S.advent.opened.sort((a,b)=>a-b);
  // Bulletins are clamped here: activities.mjs's own helper is not exported.
  const bulletin=n=>{S.wardrobe.bulletins=Math.min(9999,S.wardrobe.bulletins+n);};
  if(gift.k==="all"){for(const g of ["sat","moral","energy","hyg"])S[g]=clamp(S[g]+gift.n);bulletin(gift.bulletins);}
  else if(gift.k==="bulletins")bulletin(gift.n);
  else S[gift.k]=clamp(S[gift.k]+gift.n);
  const outfits=WR.adventOutfits(S,S.advent.opened.length),tn=outfits.map(i=>WR.ITEMS[i].name).join(", ");
  log(S,"advent",`Calendrier de l'Avent, case ${day} : ${gift.k==="all"?`toutes les jauges +${gift.n}, ${gift.bulletins} bulletins`:gift.k==="bulletins"?`${gift.n} bulletin${gift.n>1?"s":""}`:`${fxNames[gift.k]} +${gift.n}`}${outfits.length?`, et ${outfits.length>1?"des tenues":"une tenue"} de Noël : ${tn}`:""}.`,{day});
  return done({day,gift,outfits});
 }
 // ---------- 1.6.0: missions, voter mail, Tombola / Loterie, wardrobe (activities.mjs, wardrobe.mjs)
 case "missionStart":return ACT.missionStart(S,a.id,fx);
 case "missionReport":return ACT.missionReport(S,random);
 case "mailAnswer":return ACT.mailAnswer(S,a.id,a.choice,random,fx);
 case "draw":return WR.draw(S,a.pay,{random,mythic,fx});
 case "exchange":return WR.exchange(S,a.id);
 case "wear":return WR.wear(S,a.kind,a.id);
 case "sell":return WR.sell(S,a.id,a.all===true);
 case "stack":return WR.setStack(S,a.id,a.on);
 default:return fail("Action inconnue.");
 }
}

// ===================================================================== DUELS
// A small seeded generator (mulberry32): the same seed deals the same debate in the browser and on the server.
export function seeded(seed){
 let a=seed>>>0;
 return ()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return ((t^t>>>14)>>>0)/4294967296;};
}
// The rounds of a debate: question i, and the order its answers show in (indexes into ANSWER_KINDS). Dealt like a
// deck: every question once before any comes back, and never the same one twice running across a reshuffle.
// count: how many questions the deck holds (more than QUESTIONS only for a solo debate in costume).
export function debateRounds(random,n=DUEL.maxPicks+1,count=QUESTIONS.length){
 const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;};
 const out=[];let deck=[],last=-1;
 while(out.length<n){
  if(!deck.length)deck=shuffle(Array.from({length:count},(_,i)=>i).filter(i=>i!==last));
  last=deck.pop();out.push({i:last,order:shuffle([0,1,2])});
 }
 return out;
}
// Replays a duel debate: picks = [[answer shown 0-2, ms since play started], ...], as the browser recorded them.
// Picks after the final whistle are not counted. Returns null when the picks cannot come from the game (bad shape,
// faster than the screen allows, too many).
export function replayDebate(seed,camp,picks,count=QUESTIONS.length){
 if(!Array.isArray(picks)||picks.length>DUEL.maxPicks)return null;
 const rounds=debateRounds(seeded(seed),picks.length,count);
 let lost=0,prev=-Infinity,points=0,errors=0,last=0;
 for(let k=0;k<picks.length;k++){
  const p=picks[k];
  if(!Array.isArray(p)||p.length!==2)return null;
  const [n,t]=p;
  if(!Number.isInteger(n)||n<0||n>2||!Number.isInteger(t)||t<0||t-prev<DUEL.minGap)return null;
  prev=t;
  if(MINI.debate.ms-lost-t<=0)continue;
  last=t;
  if(ANSWER_KINDS[rounds[k].order[n]]===camp)points++;else{errors++;lost+=DEBATE.penalty;}
 }
 return {points,errors,last};
}

// ===================================================================== THE DEBATE'S REFEREE (server-paced)
// The Débat chrono, solo or duel, is played against the server: it keeps the turn (seed included), sends one
// question at a time without saying which answer is right, times each answer itself and counts the score.
// Pure and deterministic (the clock is an argument); a turn is plain JSON, so it can be stored as it is.
// count: the deck's size (QUESTIONS, plus the event's questions for a solo debate in costume).
export const debateCount=event=>costume(event)?QUESTIONS.length+costume(event).questions.length:QUESTIONS.length;
// The two costumes' decks differ in size (8 and 9), so the count alone says which one is dealt.
const debatePool=count=>count===QUESTIONS.length+NOEL.questions.length?[...QUESTIONS,...NOEL.questions]:count>QUESTIONS.length?[...QUESTIONS,...HALLOWEEN.questions]:QUESTIONS;
export function debateNew(seed,camp,{count=QUESTIONS.length,now=null,id=null}={}){
 const max=QUESTIONS.length+Math.max(HALLOWEEN.questions.length,NOEL.questions.length);
 return {seed:Number(seed)>>>0,camp,count:Number.isInteger(count)&&count>0&&count<=max?count:QUESTIONS.length,id,created:now,
  idx:0,t0:null,lost:0,points:0,errors:0,shownAt:null,gaps:[],fast:0};
}
const debateRound=st=>debateRounds(seeded(st.seed),st.idx+1,st.count)[st.idx];
// Time left in the game (the whole 15 s until the first question is out), penalties and gains included: st.lost goes
// down with every right answer. A quick player would never run out, so a game also ends at maxPoints right answers.
export const debateLeft=(st,now)=>st.t0===null?MINI.debate.ms:Math.max(0,MINI.debate.ms-st.lost-(now-st.t0));
export const debateDone=(st,now)=>st.idx>=DUEL.maxPicks||st.points>=DEBATE.maxPoints||(st.t0!==null&&debateLeft(st,now)<=0);
// The question on screen: the first call starts the clock (the browser has shown its countdown before asking).
// Asked again before an answer, the same question comes back and its clock is not reset. null when it is over.
export function debateReveal(st,now){
 if(st.t0===null)st.t0=now;
 if(debateDone(st,now))return null;
 if(st.shownAt===null)st.shownAt=now;
 const {i,order}=debateRound(st),q=debatePool(st.count)[i];
 return {idx:st.idx,text:q[0],answers:order.map(j=>q[1+j]),leftMs:debateLeft(st,now)};
}
// An answer (0-2, in the order shown) to the question on screen. idx (optional): the question it answers; another
// one (a retried request) changes nothing. Too fast an answer is ignored and remembered; one after the whistle
// does not count. Returns null when there is nothing to answer (bad choice, no question shown).
export function debateAnswer(st,choice,now,idx){
 if(!Number.isInteger(choice)||choice<0||choice>2)return null;
 const out=x=>({...x,points:st.points,errors:st.errors,leftMs:debateLeft(st,now),done:debateDone(st,now)});
 if(debateDone(st,now))return out({right:null,late:true});
 if(st.shownAt===null)return null;
 if(idx!==undefined&&idx!==null&&idx!==st.idx)return out({right:null,stale:true});
 const react=now-st.shownAt;
 if(react<DEBATE.minReact){st.fast++;return out({right:null,ignored:true});}
 const kind=ANSWER_KINDS[debateRound(st).order[choice]],right=kind===st.camp;
 if(right){st.points++;st.lost-=DEBATE.gain;}else{st.errors++;st.lost+=DEBATE.penalty;}
 st.gaps.push(Math.round(react));st.idx++;st.shownAt=null;
 return out(right?{right}:{right,miss:kind==="decoy"?"decoy":"opponent"});
}
// The score (at most maxPoints) and what looks scripted: no error over a long game, answers at a metronome's
// pace, a median answer time no human holds, answers faster than anyone reads, more right answers than the cap.
export function debateResult(st){
 const g=st.gaps,n=g.length,flags=[];
 if(st.errors===0&&st.points>=DEBATE.zeroErrors)flags.push("zero_erreur");
 if(n>=DEBATE.regularMin&&st.points>=DEBATE.regularPoints){const m=g.reduce((a,b)=>a+b,0)/n,sd=Math.sqrt(g.reduce((a,b)=>a+(b-m)**2,0)/n);if(!(m>0)||sd/m<DEBATE.regularCv)flags.push("rythme_regulier");}
 if(n>=DEBATE.reflexMin){const s=[...g].sort((a,b)=>a-b);if(s[n>>1]<DEBATE.reflexMs)flags.push("reflexe");}
 if(st.fast)flags.push("trop_rapide");
 if(st.points>DEBATE.maxPoints)flags.push("plafond");
 return {points:Math.min(st.points,DEBATE.maxPoints),errors:st.errors,flags};
}
// A solo debate is over (or its time ran out): the server pays its score, like the other games' miniEnd. The turn
// must be the one S.mini opened (same id); the game is consumed. The result carries the audit (hidden).
export function debateFinish(S,st,{now,speed=1,random=Math.random,boost=NONE}={}){
 advance(S,now,speed,random,boost);
 if(!S.mini||S.mini.k!=="debate"||!st||typeof S.mini.id!=="string"||S.mini.id!==st.id)return fail("Aucune partie en cours.");
 const cfg=MINI.debate,secs=(now-S.mini.t)/1000,{points:sc,errors,flags}=debateResult(st),x=S.mini.x??1;S.mini=null;
 const bonus=Math.round(x*Math.min(cfg.bonusCap,Math.floor(sc*cfg.bonusRate)));addXp(S,bonus);ACT.progress(S,"minis");ACT.trackMin(S);
 log(S,"mini",`Débat chrono : ${sc} argument${sc>1?"s":""} dans la ligne, bonus d'éloquence +${bonus} XP.`,
  {game:"debate",score:sc,bonus,great:sc>=cfg.great&&!flags.length&&!greatAnnounced(S)});
 return hidden(done({bonus,game:"debate",score:sc,errors}),"audit",{game:"debate",score:sc,secs:Math.round(secs*10)/10,errors,flags});
}
// Why this candidate cannot play a duel right now ("" when he can).
export function duelBlock(S,minLevel=DUEL.minLevel){
 if(isNight(S))return "Chut, il dort.";
 if(S.sleeping)return "Il fait la sieste : rallume la lumière d'abord.";
 if(S.lvl<minLevel)return `Les duels s'ouvrent au niveau ${minLevel}.`;
 return "";
}
// A duel's outcome on one candidate: "win" (XP, moral and energy only when paid), "loss", "tie", or "chicken" (the challenged
// player refused or let it expire). The text says what really changed, after the level and gauge floors.
export function duelApply(S,res,{vs="?",mine=0,theirs=0,paid=true,mult=1}={}){
 const before={xp:S.xp,moral:S.moral,energy:S.energy};
 const lower=(k,v)=>{if(S[k]>DUEL.floor)S[k]=Math.max(DUEL.floor,S[k]+v);};
 // An unpaid win (over a daily cap) pays nothing at all: farming wins with a second account brings nothing.
 if(res==="win"){if(paid){addXp(S,Math.round(DUEL.win.xp*mult));S.moral=clamp(S.moral+Math.round(DUEL.win.moral*mult));S.energy=clamp(S.energy+Math.round(DUEL.win.energy*mult));}}
 else if(res==="loss"){addXp(S,DUEL.loss.xp);lower("moral",DUEL.loss.moral);lower("energy",DUEL.loss.energy);}
 else if(res==="tie")S.moral=clamp(S.moral+DUEL.tie.moral);
 else if(res==="chicken")S.moral=clamp(S.moral+DUEL.chicken.moral);
 else return false;
 const dxp=Math.round(S.xp-before.xp),fx={moral:Math.round(S.moral-before.moral),energy:Math.round(S.energy-before.energy)};
 const parts=[dxp&&`${dxp>0?"+":"−"}${Math.abs(dxp)} XP`,fxText(Object.fromEntries(Object.entries(fx).filter(([,v])=>v)))].filter(Boolean).join(", ")||(res==="win"&&!paid?"plus de gain aujourd'hui, rien ne bouge":"rien ne bouge");
 const even=mine===theirs;   // a win on the tie-break
 const text=res==="win"?`Duel gagné contre ${vs} au Débat chrono, ${mine} à ${theirs}${even?", avec moins d'erreurs":""} : ${parts}.`
  :res==="loss"?`Duel perdu contre ${vs} au Débat chrono, ${mine} à ${theirs}${even?", avec plus d'erreurs":""} : ${parts}.`
  :res==="tie"?`Match nul contre ${vs} au Débat chrono, ${mine} partout : ${parts}.`
  :`${vs} a esquivé ton défi : ${parts}.`;
 log(S,"duel",text,{res,vs,mine,theirs});ACT.trackMin(S);
 return true;
}

// "v1.3.0", "1.3.0" and "v1.3.0-3-gabc1234" (a commit after the tag) are the same release; "dev" is none.
export const releaseOf=v=>{const m=/^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:[-+][0-9A-Za-z.+-]*)?$/.exec(String(v??""));return m?`${+m[1]}.${+m[2]}.${+m[3]}`:null;};
// Release order, numerically ("1.10.0" after "1.9.2").
export const cmpRelease=(a,b)=>{const x=a.split(".").map(Number),y=b.split(".").map(Number);for(let i=0;i<3;i++)if(x[i]!==y[i])return x[i]-y[i];return 0;};
