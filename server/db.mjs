import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const localDatabasePath = fileURLToPath(new URL("../data/events.sqlite", import.meta.url));
const databasePath = process.env.DATABASE_PATH || localDatabasePath;

mkdirSync(dirname(databasePath), { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec("PRAGMA foreign_keys = ON;");

database.exec(`
  CREATE TABLE IF NOT EXISTS events (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    date TEXT NOT NULL,
    iso_date TEXT NOT NULL,
    time TEXT NOT NULL,
    location TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    program TEXT NOT NULL DEFAULT '',
    conductor TEXT NOT NULL DEFAULT '',
    admission TEXT NOT NULL DEFAULT '',
    cta TEXT NOT NULL,
    link TEXT,
    reservation INTEGER NOT NULL DEFAULT 0,
    past INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS gallery_albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    instagram_url TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS gallery_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    album_id INTEGER NOT NULL REFERENCES gallery_albums(id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL,
    original_name TEXT NOT NULL,
    alt_text TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS members (
    slug TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    instruments TEXT NOT NULL DEFAULT '',
    image_key TEXT NOT NULL DEFAULT '',
    image_url TEXT,
    image_data TEXT,
    short_bio TEXT NOT NULL DEFAULT '',
    full_bio TEXT NOT NULL DEFAULT '',
    is_mentor INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS news (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    detail_description TEXT NOT NULL DEFAULT '',
    hero_data TEXT,
    hero_alt TEXT NOT NULL DEFAULT '',
    hero_position TEXT NOT NULL DEFAULT '50% 50%',
    links_json TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS news_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    news_id INTEGER NOT NULL REFERENCES news(id) ON DELETE CASCADE,
    image_data TEXT NOT NULL,
    alt_text TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS composers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    birth_year INTEGER,
    death_year INTEGER,
    birth_place TEXT NOT NULL DEFAULT '',
    death_place TEXT NOT NULL DEFAULT '',
    biography TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    source_text TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS composer_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    composer_id INTEGER NOT NULL REFERENCES composers(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL DEFAULT 'other',
    year INTEGER,
    year_end INTEGER,
    date_text TEXT NOT NULL DEFAULT '',
    place TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    source_excerpt TEXT NOT NULL DEFAULT '',
    confidence TEXT NOT NULL DEFAULT 'medium',
    verified INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS projects (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    short_description TEXT NOT NULL DEFAULT '',
    full_description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'education',
    cta TEXT NOT NULL DEFAULT 'Več o projektu',
    link TEXT,
    date_text TEXT NOT NULL DEFAULT '',
    time_text TEXT NOT NULL DEFAULT '',
    location TEXT NOT NULL DEFAULT '',
    performers TEXT NOT NULL DEFAULT '',
    image_data TEXT,
    fee TEXT NOT NULL DEFAULT '',
    reservation_enabled INTEGER NOT NULL DEFAULT 0,
    registration_options TEXT NOT NULL DEFAULT '[]',
    past INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

try {
  database.exec("ALTER TABLE news ADD COLUMN detail_description TEXT NOT NULL DEFAULT ''");
} catch (error) {
  if (!String(error?.message || "").includes("duplicate column name")) throw error;
}

try {
  database.exec("ALTER TABLE news ADD COLUMN slug TEXT");
} catch (error) {
  if (!String(error?.message || "").includes("duplicate column name")) throw error;
}

try {
  database.exec("ALTER TABLE news ADD COLUMN hero_position TEXT NOT NULL DEFAULT '50% 50%'");
} catch (error) {
  if (!String(error?.message || "").includes("duplicate column name")) throw error;
}

try {
  database.exec("ALTER TABLE members ADD COLUMN image_data TEXT");
} catch (error) {
  if (!String(error?.message || "").includes("duplicate column name")) throw error;
}

for (const column of [
  "category TEXT NOT NULL DEFAULT 'education'",
  "cta TEXT NOT NULL DEFAULT 'Več o projektu'",
  "link TEXT",
]) {
  try {
    database.exec(`ALTER TABLE projects ADD COLUMN ${column}`);
  } catch (error) {
    if (!String(error?.message || "").includes("duplicate column name")) throw error;
  }
}

const seededProjects = [
  {
    slug: "uvod-v-barocno-literaturo",
    title: "Uvod v baročno literaturo – delavnica s Hagar Girsai",
    shortDescription: "Delavnica o baročni glasbeni literaturi za vse zainteresirane, ne glede na predhodno glasbeno znanje.",
    fullDescription: "V soboto, 28. novembra 2026, bomo v Mladinskem centru Vič gostili Hagar Girsai, ki bo vodila delavnico Uvod v baročno literaturo. Delavnica je namenjena vsem ljubiteljem glasbe, tako glasbenikom kot drugim zainteresiranim, ne glede na predhodno glasbeno znanje ali izkušnje.\n\nSrečanje se bo začelo s približno 30-minutno skupinsko predstavitvijo baročne glasbene literature. Sledilo bo individualno delo z mentorico, pri katerem bodo udeleženci lahko aktivno sodelovali ali delavnico spremljali kot pasivni poslušalci. Ob koncu bo namenjen čas skupni debati, vprašanjem in izmenjavi mnenj.\n\nUdeleženci bodo po končanem izobraževanju prejeli potrdilo o udeležbi. Kotizacija se poravna na podlagi računa, ki ga udeleženci prejmejo na izobraževanju.",
    category: "education",
    dateText: "Sobota, 28. november 2026",
    timeText: "9.30",
    location: "Mladinski center Vič, Ljubljana",
    performers: "Hagar Girsai",
    fee: "20 €",
    reservationEnabled: 1,
    registrationOptions: JSON.stringify(["Aktivno sodelovanje – individualna ura", "Pasivno poslušanje"]),
    past: 0,
    sortOrder: 0,
  },
  {
    slug: "tecaj-bassa-continua",
    title: "Tečaj bassa continua",
    shortDescription: "Različne oblike pouka bassa continua glede na predznanje: osnovni tečaj, nadaljevalni tečaj, partimenti in continuo 17. stoletja.",
    fullDescription: "Basso continuo je harmonska glasbena struktura, po navadi sestavljena iz basovske linije in akordičnih simbolov, značilnih za baročno glasbo. Igranje continua pripomore k boljšemu razumevanju baročnih stilov, zato je priporočljivo, da vsak, ki se ukvarja z baročno glasbo, obvlada vsaj osnovne tehnike igranja continua.\n\nPonujamo osnovni tečaj za začetnike, nadaljevalni tečaj, igranje partimentov in continuo 17. stoletja. Pouk je individualen ali skupinski in se izvaja med tednom ali ob vikendih po dogovoru.",
    category: "education",
    dateText: "Po dogovoru",
    timeText: "",
    location: "Po dogovoru",
    performers: "",
    fee: "Individualni pouk 200 €, skupinski pouk 160 €",
    reservationEnabled: 1,
    registrationOptions: JSON.stringify(["Individualni pouk", "Skupinski pouk"]),
    past: 0,
    sortOrder: 1,
  },
  {
    slug: "mentorstvo-mladih-glasbenikov",
    title: "Mentorstvo mladih glasbenikov",
    shortDescription: "Kvalitetno mentorstvo vrhunskih glasbenikov in pedagogov stare glasbe.",
    fullDescription: "Ker se v društvu zavedamo, da lahko člani najbolje napredujejo pod kvalitetnim mentorstvom, smo stopili v stik z vrhunskimi glasbeniki in pedagogi stare glasbe. Mentorji se nam pridružijo ob koncertih, vajah in srečanjih, redno odgovarjajo na vprašanja članov ter delijo svoje dolgoletne izkušnje.",
    category: "education",
    cta: "Preglej mentorje",
    link: "/clani",
    past: 0,
    sortOrder: 2,
  },
  {
    slug: "jonathan-berk-seminar",
    title: "Gost: Jonathan Berk (historični inštrumenti s tipkami)",
    shortDescription: "Predavanji o nemški glasbi prve polovice 18. stoletja.",
    fullDescription: "V januarju smo gostili Jonathana Berka, čembalista z Univerze za glasbo in uprizoritvene umetnosti v Gradcu (KUG). Predstavil je dve predavanji o nemški glasbi prve polovice 18. stoletja, po katerih je sledil krajši koncert in pogovor z izvajalcem.\n\nPredavanje 1: Raziskovanje Matthesonovih komentarjev o značilnostih tonalitet z nemško glasbo prve polovice 18. stoletja.\nPredavanje 2: Wind performance practice with new keyboard instruments at the Dresden court of the first half of the 18th century.",
    category: "education",
    dateText: "6. januar 2026",
    timeText: "V času pouka HIP1 in HIP2",
    location: "Lokacija predmeta",
    performers: "Jonathan Berk",
    past: 1,
    sortOrder: 3,
  },
  {
    slug: "prigode-palcka-piscalcka",
    title: "Prigode palčka Piščalčka in ptičke Siničke",
    shortDescription: "Izobraževalna delavnica za osnovnošolce z zgodbo, inštrumenti, glasbo, risanjem in kvizom.",
    fullDescription: "Delavnica je namenjena otrokom v osnovni šoli. Vključuje poslušanje zgodbe, spoznavanje različnih zgodovinskih inštrumentov, učenje pesmi, risanje, spoznavanje zgodovine na Slovenskem in krepitev socialnih veščin. Delavnica traja uro in pol.\n\nPotek: predstavitev voditeljev in zgodovinskih inštrumentov iz 18. stoletja; branje zgodbe ob prepletanju z inštrumentalnimi deli; pogovor o zgodbi in kviz; ustvarjalni zaključki z risanjem prizorov ob spremljavi žive glasbe.",
    category: "education",
    dateText: "November 2026 in januar 2027",
    timeText: "Po dogovoru",
    location: "Osnovne šole",
    performers: "Urban Klančar in Nika Volčjak",
    reservationEnabled: 1,
    registrationOptions: JSON.stringify(["Povpraševanje za izvedbo delavnice"]),
    past: 0,
    sortOrder: 4,
  },
  {
    slug: "digitalizacija-notnega-arhiva-kranj",
    title: "Digitalizacija notnega arhiva v cerkvi svetega Kancijana, Kranj",
    shortDescription: "Digitalizacija bogatega notnega, pisemske in zgodovinske dokumentacije župnije Kranj.",
    fullDescription: "Po dolgoletnem delovanju različnih zborov v zgodovini Župnije Kranj se je njihova aktivnost ohranila v obliki notnih partitur, pisem skladateljev, prepisov in raznih zapiskov. Ob preučevanju gradiva smo opazili, kako bogata je bila liturgična glasba v 19. in 20. stoletju.\n\nV sodelovanju z župnikom Andrejem Nagličem dokumentacijo skrbno preučujemo in digitaliziramo, da širši javnosti predstavimo kulturno dediščino kranjske župnije.",
    category: "research",
    performers: "Urban Klančar, Franc Jerala",
    cta: "Podprite raziskovalni projekt",
    link: "/podprite-nas",
    past: 0,
    sortOrder: 5,
  },
  {
    slug: "arhiv-barocnih-skladateljev",
    title: "Arhiv baročnih skladateljev — interaktivne časovnice",
    shortDescription: "Sodelovalni katalog baročnih skladateljev z interaktivnimi časovnicami in zemljevidi potovanj.",
    fullDescription: "V okviru društva razvijamo spletno aplikacijo za sodelovalno katalogizacijo baročnih skladateljev in izvajalcev. Vsak profil prikazuje interaktivno časovnico življenjskih in ustvarjalnih dogodkov, povezano z zemljevidom potovanj po evropskih glasbenih središčih.",
    category: "research",
    cta: "Odpri arhiv skladateljev",
    link: "https://timelines.nova-akademija.si",
    past: 0,
    sortOrder: 6,
  },
  {
    slug: "aplikacija-zgodovinske-uglasitve",
    title: "Aplikacija za zgodovinske uglasitve",
    shortDescription: "Spletno orodje za uglaševanje instrumentov v zgodovinskih temperamentih.",
    fullDescription: "Razvijamo spletno orodje za uglaševanje inštrumentov v različnih zgodovinskih temperamentih, prilagojenih baročni in starejši glasbi. Primarno je namenjeno uglaševanju inštrumentov s tipkami, v prihodnje pa bo razširjeno tudi na druge inštrumente. Aplikacijo lahko naložite na telefon ali računalnik in jo uporabljate brez internetne povezave.",
    category: "research",
    cta: "Odpri aplikacijo za uglasitve",
    link: "https://historical-tunings.nova-akademija.si",
    past: 0,
    sortOrder: 7,
  },
];

const projectInsert = database.prepare(
  `INSERT OR IGNORE INTO projects
   (slug, title, short_description, full_description, category, date_text, time_text, location, performers,
    image_data, fee, reservation_enabled, registration_options, past, sort_order, cta, link, published)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 1)`,
);
for (const project of seededProjects) {
  projectInsert.run(
    project.slug,
    project.title,
    project.shortDescription,
    project.fullDescription,
    project.category,
    project.dateText || "",
    project.timeText || "",
    project.location || "",
    project.performers || "",
    project.fee || "",
    project.reservationEnabled || 0,
    project.registrationOptions || "[]",
    project.past || 0,
    project.sortOrder,
    project.cta || "Več o projektu",
    project.link || null,
  );
}

export { database, databasePath };
