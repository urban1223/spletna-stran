import { createReadStream } from "node:fs";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { access, cp, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { basename, dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { database, databasePath } from "./db.mjs";
import { initializeFirebase, getFirestore, composersCollection, profileUid } from "./firebase.mjs";
import "./db.mjs";

const port = Number(process.env.PORT || 8080);
const publicDirectory = fileURLToPath(new URL("../dist/", import.meta.url));
const indexFile = join(publicDirectory, "index.html");
const galleryDirectory = process.env.GALLERY_DIRECTORY || fileURLToPath(new URL("../data/gallery/", import.meta.url));
const adminUsername = process.env.ADMIN_USERNAME || "urban";
const adminPassword = process.env.ADMIN_PASSWORD;
const sessions = new Map();

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

const publicBaseUrl = (process.env.PUBLIC_BASE_URL || "https://nova-akademija.si").replace(/\/$/, "");

const sendJson = (response, statusCode, body, options = {}) => {
  const payload = JSON.stringify(body);
  const etag = `"${createHash("sha1").update(payload).digest("hex")}"`;
  const requestedEtags = String(response.requestHeaders?.["if-none-match"] || "")
    .split(",")
    .map((value) => value.trim());
  if (statusCode === 200 && (requestedEtags.includes(etag) || requestedEtags.includes(etag.slice(1, -1)))) {
    response.writeHead(304, { ETag: etag, "Cache-Control": options.cacheControl || "no-store" });
    response.end();
    return;
  }
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ETag: etag,
    "Cache-Control": options.cacheControl || "no-store",
  });
  response.end(payload);
};

const escapeXml = (value) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const slugifyNewsTitle = (title) =>
  title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "novica";

const uniqueNewsSlug = (title, currentId = null) => {
  const base = slugifyNewsTitle(title);
  let slug = base;
  let suffix = 2;
  while (
    database
      .prepare("SELECT id FROM news WHERE slug = ? AND (? IS NULL OR id != ?)")
      .get(slug, currentId, currentId)
  ) {
    slug = `${base}-${suffix}`;
    suffix += 1;
  }
  return slug;
};

const migrateNewsSlugs = () => {
  const items = database.prepare("SELECT id, title, slug FROM news ORDER BY id ASC").all();
  for (const item of items) {
    if (!item.slug) {
      database.prepare("UPDATE news SET slug = ? WHERE id = ?").run(uniqueNewsSlug(item.title, item.id), item.id);
    }
  }
  database.exec("CREATE UNIQUE INDEX IF NOT EXISTS news_slug_unique ON news(slug)");
};

migrateNewsSlugs();

const sendSitemap = (response) => {
  const events = database
    .prepare("SELECT slug, iso_date, past FROM events WHERE published = 1 ORDER BY iso_date ASC, slug ASC")
    .all();
  const news = database
    .prepare("SELECT slug, date(updated_at) AS lastmod FROM news WHERE published = 1 ORDER BY sort_order ASC, id ASC")
    .all();
  const projects = database
    .prepare("SELECT slug, date(updated_at) AS lastmod, past FROM projects WHERE published = 1 ORDER BY sort_order ASC")
    .all();
  const staticUrls = [
    { path: "/", lastmod: new Date().toISOString().slice(0, 10), changefreq: "weekly", priority: "1.0" },
    { path: "/dogodki", lastmod: new Date().toISOString().slice(0, 10), changefreq: "weekly", priority: "0.9" },
    { path: "/aktualno", lastmod: new Date().toISOString().slice(0, 10), changefreq: "weekly", priority: "0.8" },
    { path: "/galerija", lastmod: new Date().toISOString().slice(0, 10), changefreq: "weekly", priority: "0.8" },
    { path: "/pogoji-uporabe", lastmod: "2026-10-26", changefreq: "yearly", priority: "0.2" },
    { path: "/zasebnost", lastmod: "2026-10-26", changefreq: "yearly", priority: "0.2" },
    { path: "/piskotki", lastmod: "2026-10-26", changefreq: "yearly", priority: "0.2" },
  ];
  const urls = [
    ...staticUrls,
    ...events.map((event) => ({
      path: `/dogodki/${event.slug}`,
      lastmod: event.iso_date,
      changefreq: Boolean(event.past) ? "never" : "monthly",
      priority: Boolean(event.past) ? "0.4" : "0.95",
    })),
    ...news.map((item) => ({
      path: `/aktualno/${item.slug}`,
      lastmod: item.lastmod || new Date().toISOString().slice(0, 10),
      changefreq: "weekly",
      priority: "0.8",
    })),
    ...projects.map((project) => ({
      path: `/projekti/${project.slug}`,
      lastmod: project.lastmod || new Date().toISOString().slice(0, 10),
      changefreq: "monthly",
      priority: Boolean(project.past) ? "0.5" : "0.8",
    })),
  ];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (url) => `  <url>
    <loc>${escapeXml(`${publicBaseUrl}${url.path}`)}</loc>
    <lastmod>${escapeXml(url.lastmod)}</lastmod>
    <changefreq>${url.changefreq}</changefreq>
    <priority>${url.priority}</priority>
  </url>`,
  )
  .join("\n")}
</urlset>
`;
  response.writeHead(200, { "Content-Type": "application/xml; charset=utf-8" });
  response.end(body);
};

const parseCookies = (header = "") =>
  Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([name, value]) => name && value)
      .map(([name, ...value]) => [name, decodeURIComponent(value.join("="))]),
  );

const isAuthenticated = (request) => {
  const sessionId = parseCookies(request.headers.cookie).nova_admin_session;
  const expiresAt = sessionId ? sessions.get(sessionId) : undefined;
  if (!expiresAt) return false;
  if (expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return false;
  }
  return true;
};

const setSessionCookie = (response, sessionId, request) => {
  const secure = request.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `nova_admin_session=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800${secure}`,
  );
};

const clearSessionCookie = (response) => {
  response.setHeader("Set-Cookie", "nova_admin_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
};

const safeEqual = (actual, expected) => {
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
};

const readJsonBody = async (request) => {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > 512 * 1024) {
      throw new Error("Request body too large");
    }
  }
  return JSON.parse(body || "{}");
};

const slugifyComposerName = (name) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 100) || "skladatelj";

const getComposers = () =>
  database
    .prepare(
      `SELECT c.*, COUNT(e.id) AS event_count
       FROM composers c LEFT JOIN composer_events e ON e.composer_id = c.id
       GROUP BY c.id
       ORDER BY c.status ASC, c.name COLLATE NOCASE ASC`,
    )
    .all();

const getComposerBySlug = (slug) => {
  const composer = database.prepare("SELECT * FROM composers WHERE slug = ?").get(slug);
  if (!composer) return null;
  return {
    ...composer,
    events: database
      .prepare("SELECT * FROM composer_events WHERE composer_id = ? ORDER BY sort_order ASC, year ASC, id ASC")
      .all(composer.id),
  };
};

const serializeComposerEvent = (event) => ({
  id: event.id,
  type: event.event_type,
  year: event.year,
  yearEnd: event.year_end,
  dateText: event.date_text,
  place: event.place,
  title: event.title,
  description: event.description,
  sourceExcerpt: event.source_excerpt,
  confidence: event.confidence,
  verified: Boolean(event.verified),
  sortOrder: event.sort_order,
});

const serializeComposer = (composer) => ({
  id: composer.id,
  slug: composer.slug,
  name: composer.name,
  birthYear: composer.birth_year,
  deathYear: composer.death_year,
  birthPlace: composer.birth_place,
  deathPlace: composer.death_place,
  biography: composer.biography,
  sourceUrl: composer.source_url,
  sourceText: composer.source_text,
  status: composer.status,
  eventCount: composer.event_count,
  updatedAt: composer.updated_at,
  events: Array.isArray(composer.events) ? composer.events.map(serializeComposerEvent) : undefined,
});

const firestoreComposerFromRow = (row) => ({
  slug: row.slug,
  name: row.name,
  birthYear: row.birth_year,
  deathYear: row.death_year,
  birthPlace: row.birth_place,
  deathPlace: row.death_place,
  biography: row.biography,
  sourceUrl: row.source_url,
  sourceText: row.source_text,
  status: row.status,
  profileUid,
  updatedAt: row.updated_at,
});

const getFirestoreComposers = async () => {
  await initializeFirebase();
  const collection = await composersCollection();
  const snapshot = await collection.orderBy("name").get();
  const composers = [];
  for (const document of snapshot.docs) {
    const row = document.data();
    const eventSnapshot = await collection.doc(document.id).collection("events").get();
    const arrayEvents = Array.isArray(row.events) ? row.events : [];
    const subevents = eventSnapshot.docs.map((eventDocument) => ({
      id: eventDocument.id,
      ...eventDocument.data(),
    }));
    const eventsById = new Map();
    for (const event of subevents) eventsById.set(String(event.id), event);
    for (const [index, event] of arrayEvents.entries()) {
      const eventId = event.id ? String(event.id) : `event-${index + 1}`;
      if (!eventsById.has(eventId)) eventsById.set(eventId, { id: eventId, ...event });
    }
    const events = [...eventsById.values()].sort((a, b) =>
      Number.parseInt(String(a.year ?? 9999), 10) - Number.parseInt(String(b.year ?? 9999), 10),
    );
    composers.push({
      id: document.id,
      slug: document.id,
      name: row.name,
      birthYear: row.birthYear ?? null,
      deathYear: row.deathYear ?? null,
      birthPlace: row.birthPlace || "",
      deathPlace: row.deathPlace || "",
      biography: row.biography || "",
      sourceUrl: row.sourceUrl || "",
      sourceText: row.sourceText || "",
      status: row.status || "draft",
      eventCount: events.length,
      updatedAt: row.updatedAt,
      profileUid: row.profileUid || profileUid,
      userId: row.userId || row.profileUid || profileUid,
      ownerId: row.ownerId || row.profileUid || profileUid,
      createdBy: row.createdBy || row.profileUid || profileUid,
      sourceType: row.sourceType || "manual",
      events,
    });
  }
  return composers;
};

const getFirestoreComposer = async (slug) => {
  await initializeFirebase();
  const collection = await composersCollection();
  const document = await collection.doc(slug).get();
  if (!document.exists) return null;
  const row = document.data();
  const eventSnapshot = await collection.doc(slug).collection("events").get();
  const arrayEvents = Array.isArray(row.events) ? row.events : [];
  const subevents = eventSnapshot.docs.map((eventDocument) => ({
    id: eventDocument.id,
    ...eventDocument.data(),
  }));
  const eventsById = new Map();
  for (const event of subevents) eventsById.set(String(event.id), event);
  for (const [index, event] of arrayEvents.entries()) {
    const eventId = event.id ? String(event.id) : `event-${index + 1}`;
    if (!eventsById.has(eventId)) eventsById.set(eventId, { id: eventId, ...event });
  }
  const events = [...eventsById.values()].sort((a, b) =>
    Number.parseInt(String(a.year ?? 9999), 10) - Number.parseInt(String(b.year ?? 9999), 10),
  );
  return {
    id: document.id,
    slug: document.id,
    name: row.name,
    birthYear: row.birthYear ?? null,
    deathYear: row.deathYear ?? null,
    birthPlace: row.birthPlace || "",
    deathPlace: row.deathPlace || "",
    biography: row.biography || "",
    sourceUrl: row.sourceUrl || "",
    sourceText: row.sourceText || "",
    status: row.status || "draft",
    eventCount: events.length,
    updatedAt: row.updatedAt,
    profileUid: row.profileUid || profileUid,
    userId: row.userId || row.profileUid || profileUid,
    ownerId: row.ownerId || row.profileUid || profileUid,
    createdBy: row.createdBy || row.profileUid || profileUid,
    sourceType: row.sourceType || "manual",
    events,
  };
};

const validateComposer = (body) => {
  if (!body || typeof body !== "object") return "Missing composer data";
  if (typeof body.name !== "string" || !body.name.trim()) return "Missing composer name";
  if (body.status && !["draft", "in-progress", "review", "complete"].includes(body.status)) {
    return "Invalid composer status";
  }
  if (body.birthYear !== null && body.birthYear !== undefined && !Number.isInteger(body.birthYear)) return "Invalid birth year";
  if (body.deathYear !== null && body.deathYear !== undefined && !Number.isInteger(body.deathYear)) return "Invalid death year";
  return null;
};

const validateComposerEvent = (event) => {
  if (!event || typeof event !== "object") return false;
  if (event.year !== null && event.year !== undefined && !Number.isInteger(event.year)) return false;
  if (event.yearEnd !== null && event.yearEnd !== undefined && !Number.isInteger(event.yearEnd)) return false;
  return ["birth", "death", "education", "employment", "composition", "premiere", "travel", "award", "other"].includes(
    event.type || "other",
  );
};

const settingEncryptionKey = () => {
  const secret = process.env.APP_ENCRYPTION_KEY || adminPassword;
  if (!secret) throw new Error("APP_ENCRYPTION_KEY or ADMIN_PASSWORD is required to store API keys");
  return scryptSync(secret, "nova-akademija-settings-v1", 32);
};

const encryptSetting = (value) => {
  if (!value) return "";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", settingEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `enc:v1:${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${encrypted.toString("base64")}`;
};

const decryptSetting = (value) => {
  if (!value) return "";
  if (!value.startsWith("enc:v1:")) return value;
  try {
    const [, , ivText, tagText, encryptedText] = value.split(":");
    const decipher = createDecipheriv("aes-256-gcm", settingEncryptionKey(), Buffer.from(ivText, "base64"));
    decipher.setAuthTag(Buffer.from(tagText, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(encryptedText, "base64")), decipher.final()]).toString("utf8");
  } catch (error) {
    console.error("Unable to decrypt app setting:", error);
    return "";
  }
};

const getSetting = (key) => decryptSetting(database.prepare("SELECT value FROM app_settings WHERE key = ?").get(key)?.value || "");

const setSetting = (key, value) => {
  database
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    )
    .run(key, encryptSetting(value));
};

const composerCatalog = [
  "J. S. Bach",
  "G. P. Telemann",
  "G. F. Händel",
  "A. Vivaldi",
  "J. van Eyck",
  "A. Corelli",
  "P. A. Locatelli",
  "G. Tartini",
  "J. D. Zelenka",
  "M. A. Charpentier",
  "W. A. Mozart",
  "G. B. Fontana",
  "D. Buxtehude",
  "J. J. Quantz",
  "W. Byrd",
  "T. Morley",
  "G. de Machaut",
  "C. Monteverdi",
];


const extractionPrompt = (name, sourceText) => `You extract historical music events from biographies.
Return only valid JSON, with this exact structure:
{"birthYear": number|null,"deathYear": number|null,"birthPlace":"...","deathPlace":"...","events":[
{"type":"birth|death|education|employment|composition|premiere|travel|award|other","year":number|null,"yearEnd":number|null,"dateText":"","place":"","title":"","description":"","sourceExcerpt":"","confidence":"high|medium|low"}
]}
Rules:
- Composer: ${name}
- Extract only facts stated or clearly established by the source.
- Convert source facts into specific dated life events and work premieres.
- Do not invent dates or places.
- Keep sourceExcerpt short and quote-like.
- Preserve historical place names when possible.
- If a year is approximate, use the stated year and add an uncertainty to description.
- Source:
${sourceText.slice(0, 60000)}`;

const parseAiJson = (text) => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new Error("AI returned no JSON");
  return JSON.parse(text.slice(start, end + 1));
};

const extractComposerEvents = async (name, sourceText) => {
  const prompt = extractionPrompt(name, sourceText);
  const openAiKey = getSetting("openai_api_key") || process.env.OPENAI_API_KEY;
  const geminiKey = getSetting("gemini_api_key") || process.env.GEMINI_API_KEY;
  if (openAiKey) {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openAiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-4o-mini",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You are a careful historical research assistant. Never invent facts." },
          { role: "user", content: prompt },
        ],
      }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || "OpenAI extraction failed");
    return parseAiJson(payload.choices?.[0]?.message?.content || "");
  }

  if (geminiKey) {
    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
        }),
      },
    );
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error?.message || "Gemini extraction failed");
    return parseAiJson(payload.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("") || "");
  }

  throw new Error("Configure OPENAI_API_KEY or GEMINI_API_KEY on the server");
};

const validateEvent = (body) => {
  const requiredFields = ["slug", "title", "date", "isoDate", "time", "location", "cta"];
  if (
    !body ||
    typeof body !== "object" ||
    requiredFields.some((field) => typeof body[field] !== "string" || !body[field].trim())
  ) {
    return "Missing required event fields";
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.slug)) return "Invalid slug";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.isoDate)) return "Invalid date";
  for (const field of ["description", "program", "conductor", "admission", "link"]) {
    if (body[field] !== null && body[field] !== undefined && typeof body[field] !== "string") {
      return `Invalid ${field}`;
    }
  }
  return null;
};

const eventValues = (body) => [
  body.slug.trim(),
  body.title.trim(),
  body.date.trim(),
  body.isoDate.trim(),
  body.time.trim(),
  body.location.trim(),
  (body.description || "").trim(),
  (body.program || "").trim(),
  (body.conductor || "").trim(),
  (body.admission || "").trim(),
  body.cta.trim(),
  body.link?.trim() || null,
  body.reservation ? 1 : 0,
  body.past ? 1 : 0,
];

const validateProject = (body) => {
  if (
    !body ||
    typeof body !== "object" ||
    typeof body.slug !== "string" ||
    !body.slug.trim() ||
    typeof body.title !== "string" ||
    !body.title.trim()
  ) {
    return "Missing required project fields";
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.slug)) return "Invalid slug";
  if (body.registrationOptions !== undefined && !Array.isArray(body.registrationOptions)) {
    return "Invalid registration options";
  }
  return null;
};

const serializeProject = (project) => {
  let registrationOptions = [];
  try {
    registrationOptions = JSON.parse(project.registration_options || "[]");
  } catch {
    registrationOptions = [];
  }
  return {
    slug: project.slug,
    title: project.title,
    shortDescription: project.short_description,
    fullDescription: project.full_description,
    category: project.category,
    dateText: project.date_text,
    timeText: project.time_text,
    location: project.location,
    performers: project.performers,
    imageData: project.image_data,
    fee: project.fee,
    reservationEnabled: Boolean(project.reservation_enabled),
    registrationOptions,
    past: Boolean(project.past),
    sortOrder: Number(project.sort_order),
    cta: project.cta,
    link: project.link,
  };
};

const sendFile = async (response, filePath) => {
  const fileStats = await stat(filePath);
  if (!fileStats.isFile()) {
    return false;
  }

  const etag = `"${fileStats.size.toString(16)}-${fileStats.mtimeMs.toString(16)}"`;
  const immutableAsset = /[-.][a-f0-9]{8,}\./i.test(filePath);
  const cacheControl = immutableAsset
    ? "public, max-age=31536000, immutable"
    : filePath.startsWith(galleryDirectory)
      ? "public, max-age=300, stale-while-revalidate=60"
      : extname(filePath).toLowerCase() === ".html"
        ? "no-cache"
        : "public, max-age=86400, stale-while-revalidate=3600";
  const requestedEtags = String(response.requestHeaders?.["if-none-match"] || "")
    .split(",")
    .map((value) => value.trim());
  if (requestedEtags.includes(etag) || requestedEtags.includes(etag.slice(1, -1))) {
    response.writeHead(304, { ETag: etag, "Cache-Control": cacheControl });
    response.end();
    return true;
  }
  response.writeHead(200, {
    "Content-Type": contentTypes[extname(filePath).toLowerCase()] || "application/octet-stream",
    "Cache-Control": cacheControl,
    ETag: etag,
    "Last-Modified": fileStats.mtime.toUTCString(),
  });
  createReadStream(filePath).pipe(response);
  return true;
};

const isInsidePublicDirectory = (filePath) => {
  const normalizedDirectory = normalize(publicDirectory + sep);
  return normalize(filePath).startsWith(normalizedDirectory);
};

const serializeEvent = (event) => ({
  slug: event.slug,
  title: event.title,
  date: event.date,
  isoDate: event.iso_date,
  time: event.time,
  location: event.location,
  description: event.description,
  program: event.program,
  conductor: event.conductor,
  admission: event.admission,
  cta: event.cta,
  link: event.link,
  reservation: Boolean(event.reservation),
  past: Boolean(event.past),
});

const serializeGallery = (album) => ({
  id: Number(album.id),
  title: album.title,
  instagramLink: album.instagram_url,
  images: album.images.map((image) => ({
    id: Number(image.id),
    src: image.storage_path.startsWith("/images/")
      ? image.storage_path
      : image.storage_path.startsWith("/gallery-files/")
        ? image.storage_path
        : `/gallery-files/${image.storage_path}`,
    alt: image.alt_text,
  })),
});

const serializeMember = (member) => ({
  slug: member.slug,
  name: member.name,
  role: member.role,
  instruments: member.instruments,
  imageKey: member.image_key,
  imageUrl: member.image_data || member.image_url,
  imageData: member.image_data,
  shortBio: member.short_bio,
  fullBio: member.full_bio,
  isMentor: Boolean(member.is_mentor),
});

const parseNewsLinks = (value) => {
  try {
    const links = JSON.parse(value || "[]");
    return Array.isArray(links)
      ? links.filter((link) => link && typeof link.label === "string" && typeof link.url === "string")
      : [];
  } catch {
    return [];
  }
};

const getNews = (includeDetails = true) =>
  database
    .prepare(
      `SELECT n.id, n.slug, n.title, n.description, n.detail_description, n.hero_data, n.hero_alt, n.hero_position, n.links_json,
              n.created_at, n.updated_at${includeDetails ? ", i.id AS image_id, i.image_data, i.alt_text" : ""}
       FROM news n
       ${includeDetails ? "LEFT JOIN news_images i ON i.news_id = n.id" : ""}
       WHERE n.published = 1
       ORDER BY n.sort_order DESC, n.id DESC${includeDetails ? ", i.sort_order ASC, i.id ASC" : ""}`,
    )
    .all()
    .reduce((items, row) => {
      let item = items.find((news) => news.id === Number(row.id));
      if (!item) {
        item = {
          id: Number(row.id),
          slug: row.slug,
          title: row.title,
          description: row.description,
          detailDescription: row.detail_description || row.description,
          heroData: row.hero_data,
          heroAlt: row.hero_alt,
          heroPosition: row.hero_position || "50% 50%",
          links: parseNewsLinks(row.links_json),
          images: [],
          date: row.created_at,
          updatedAt: row.updated_at,
        };
        items.push(item);
      }
      if (includeDetails && row.image_id !== null) {
        item.images.push({ id: Number(row.image_id), data: row.image_data, alt: row.alt_text });
      }
      return items;
    }, []);

const getNewsItem = (identifier) =>
  getNews(true).find((news) => news.id === Number(identifier) || news.slug === identifier);

const getNewsList = () => getNews(false).map(({ detailDescription, links, images, ...item }) => item);

const validateNews = (body) => {
  if (!body || typeof body !== "object" || typeof body.title !== "string" || !body.title.trim()) {
    return "News title is required";
  }
  if (typeof body.description !== "string") return "News description is invalid";
  if (typeof body.detailDescription !== "string") return "News detail description is invalid";
  if (body.heroData !== null && body.heroData !== undefined && typeof body.heroData !== "string") {
    return "News image is invalid";
  }
  if (body.heroData && Buffer.byteLength(body.heroData, "utf8") > 300 * 1024) return "News image is too large";
  if (body.heroAlt !== undefined && typeof body.heroAlt !== "string") return "News image description is invalid";
  if (
    body.heroPosition !== undefined &&
    (typeof body.heroPosition !== "string" ||
      !/^(?:100|[1-9]?\d)% (?:100|[1-9]?\d)%$/.test(body.heroPosition))
  ) {
    return "News image position is invalid";
  }
  if (!Array.isArray(body.links) || body.links.length > 10) return "News links are invalid";
  if (
    body.links.some(
      (link) =>
        !link ||
        typeof link.label !== "string" ||
        !link.label.trim() ||
        typeof link.url !== "string" ||
        !link.url.trim() ||
        (!/^https?:\/\//i.test(link.url.trim()) && !link.url.trim().startsWith("/")),
    )
  ) {
    return "News links are invalid";
  }
  return null;
};

const newsValues = (body) => [
  body.title.trim(),
  body.description.trim(),
  body.detailDescription.trim(),
  body.heroData || null,
  (body.heroAlt || "").trim(),
  body.heroPosition || "50% 50%",
  JSON.stringify(body.links.map((link) => ({ label: link.label.trim(), url: link.url.trim() }))),
];

const validateMember = (body) => {
  const required = ["slug", "name"];
  if (!body || typeof body !== "object" || required.some((field) => typeof body[field] !== "string" || !body[field].trim())) {
    return "Member name and slug are required";
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.slug)) return "Invalid slug";
  for (const field of ["role", "instruments", "imageKey", "imageUrl", "imageData", "shortBio", "fullBio"]) {
    if (body[field] !== null && body[field] !== undefined && typeof body[field] !== "string") return `Invalid ${field}`;
  }
  if (body.imageData && !/^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.imageData)) {
    return "Invalid image data";
  }
  if (body.imageData && Buffer.byteLength(body.imageData, "utf8") > 300 * 1024) return "Image must be smaller than 200 KB";
  return null;
};

const memberValues = (body) => [
  body.slug.trim(),
  body.name.trim(),
  (body.role || "").trim(),
  (body.instruments || "").trim(),
  (body.imageKey || "").trim(),
  body.imageUrl?.trim() || null,
  body.imageData || null,
  (body.shortBio || "").trim(),
  (body.fullBio || "").trim(),
  body.isMentor ? 1 : 0,
];

const getGallery = () =>
  database
    .prepare(
      `SELECT a.id, a.title, a.instagram_url, i.id AS image_id, i.storage_path, i.alt_text
       FROM gallery_albums a
       LEFT JOIN gallery_images i ON i.album_id = a.id
       WHERE a.published = 1
       ORDER BY a.sort_order ASC, a.id ASC, i.sort_order ASC, i.id ASC`,
    )
    .all()
    .reduce((albums, row) => {
      let album = albums.find((item) => item.id === Number(row.id));
      if (!album) {
        album = { id: Number(row.id), title: row.title, instagram_url: row.instagram_url, images: [] };
        albums.push(album);
      }
      if (row.image_id !== null) {
        album.images.push({
          id: row.image_id,
          storage_path: row.storage_path,
          alt_text: row.alt_text,
        });
      }
      return albums;
    }, []);

const server = createServer(async (request, response) => {
  response.requestHeaders = request.headers;
  const allowedMethods =
    request.method === "GET" || request.method === "POST" || request.method === "PUT" || request.method === "DELETE";
  if (!allowedMethods) {
    sendJson(response, 405, { error: "Method not allowed" });
    return;
  }

  const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);

  if (requestUrl.pathname === "/api/health") {
    sendJson(response, 200, { status: "ok" });
    return;
  }

  if (requestUrl.pathname === "/api/news" && request.method === "GET") {
    const includeDetails = requestUrl.searchParams.get("include") === "details";
    sendJson(response, 200, includeDetails ? getNews() : getNewsList(), {
      cacheControl: "public, max-age=30, stale-while-revalidate=60",
    });
    return;
  }

  if (requestUrl.pathname === "/api/news/reorder" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      const currentIds = database
        .prepare("SELECT id FROM news WHERE published = 1 ORDER BY sort_order DESC, id DESC")
        .all()
        .map(({ id }) => Number(id));
      if (
        !Array.isArray(body?.orderedIds) ||
        body.orderedIds.length !== currentIds.length ||
        body.orderedIds.some((id) => !Number.isInteger(id)) ||
        new Set(body.orderedIds).size !== currentIds.length ||
        body.orderedIds.some((id) => !currentIds.includes(id))
      ) {
        sendJson(response, 400, { error: "News order is invalid" });
        return;
      }
      database.exec("BEGIN");
      try {
        const updateOrder = database.prepare("UPDATE news SET sort_order = ? WHERE id = ?");
        body.orderedIds.forEach((id, index) => updateOrder.run(body.orderedIds.length - index, id));
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      sendJson(response, 200, { news: getNews() });
      return;
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      console.error("News reordering failed:", error);
      sendJson(response, 500, { error: "Unable to reorder news" });
      return;
    }
  }

  if (requestUrl.pathname === "/api/news" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      const errorMessage = validateNews(body);
      if (errorMessage) {
        sendJson(response, 400, { error: errorMessage });
        return;
      }
      const maxSortOrder = database.prepare("SELECT COALESCE(MAX(sort_order), -1) AS value FROM news").get().value;
      const slug = uniqueNewsSlug(body.title);
      const result = database
        .prepare(
          "INSERT INTO news (slug, title, description, detail_description, hero_data, hero_alt, hero_position, links_json, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(slug, ...newsValues(body), maxSortOrder + 1);
      sendJson(response, 201, { news: getNews().find((item) => item.id === Number(result.lastInsertRowid)) });
      return;
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      console.error("News creation failed:", error);
      sendJson(response, 500, { error: "Unable to save news" });
      return;
    }
  }

  if (requestUrl.pathname.startsWith("/api/news/")) {
    if (!isAuthenticated(request) && request.method !== "GET") {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    const parts = requestUrl.pathname.split("/").filter(Boolean);
    const newsIdentifier = decodeURIComponent(parts[2] || "");
    const resolvedNews = getNewsItem(newsIdentifier);
    const newsId = resolvedNews?.id || Number(newsIdentifier);
    const imageId = parts[4] ? Number(parts[4]) : null;
    try {
      if (request.method === "GET" && !imageId) {
        const item = resolvedNews;
        if (!item) {
          sendJson(response, 404, { error: "News not found" });
          return;
        }
        sendJson(response, 200, item, { cacheControl: "public, max-age=30, stale-while-revalidate=60" });
        return;
      }
      if (request.method === "DELETE" && !imageId) {
        const result = database.prepare("DELETE FROM news WHERE id = ?").run(newsId);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "News not found" });
          return;
        }
        sendJson(response, 200, { deleted: true });
        return;
      }
      if (request.method === "PUT" && !imageId) {
        const body = await readJsonBody(request);
        const errorMessage = validateNews(body);
        if (errorMessage) {
          sendJson(response, 400, { error: errorMessage });
          return;
        }
        const slug = uniqueNewsSlug(body.title, newsId);
        const result = database
          .prepare(
            "UPDATE news SET slug = ?, title = ?, description = ?, detail_description = ?, hero_data = ?, hero_alt = ?, hero_position = ?, links_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          )
          .run(slug, ...newsValues(body), newsId);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "News not found" });
          return;
        }
        sendJson(response, 200, { news: getNews().find((item) => item.id === newsId) });
        return;
      }
      if (request.method === "POST" && parts[3] === "images") {
        const body = await readJsonBody(request);
        const match = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(body.data || "");
        if (!match || typeof body.alt !== "string" || !body.alt.trim()) {
          sendJson(response, 400, { error: "A valid image and description are required" });
          return;
        }
        const news = database.prepare("SELECT id FROM news WHERE id = ?").get(newsId);
        const imageCount = database.prepare("SELECT COUNT(*) AS count FROM news_images WHERE news_id = ?").get(newsId).count;
        if (!news) {
          sendJson(response, 404, { error: "News not found" });
          return;
        }
        if (imageCount >= 5) {
          sendJson(response, 400, { error: "At most five detail images can be added" });
          return;
        }
        if (Buffer.byteLength(body.data, "utf8") > 300 * 1024) {
          sendJson(response, 413, { error: "Image must be smaller than 200 KB" });
          return;
        }
        const result = database
          .prepare("INSERT INTO news_images (news_id, image_data, alt_text, sort_order) VALUES (?, ?, ?, ?)")
          .run(newsId, body.data, body.alt.trim(), imageCount);
        sendJson(response, 201, {
          image: { id: Number(result.lastInsertRowid), data: body.data, alt: body.alt.trim() },
        });
        return;
      }
      if (request.method === "PUT" && imageId) {
        const body = await readJsonBody(request);
        if (typeof body.alt !== "string" || !body.alt.trim()) {
          sendJson(response, 400, { error: "Image description is required" });
          return;
        }
        const result = database
          .prepare("UPDATE news_images SET alt_text = ? WHERE id = ? AND news_id = ?")
          .run(body.alt.trim(), imageId, newsId);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Image not found" });
          return;
        }
        sendJson(response, 200, { updated: true });
        return;
      }
      if (request.method === "DELETE" && imageId) {
        const result = database.prepare("DELETE FROM news_images WHERE id = ? AND news_id = ?").run(imageId, newsId);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Image not found" });
          return;
        }
        sendJson(response, 200, { deleted: true });
        return;
      }
      sendJson(response, 400, { error: "Invalid news request" });
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      console.error("News request failed:", error);
      sendJson(response, 500, { error: "Unable to update news" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/gallery" && request.method === "GET") {
    sendJson(response, 200, getGallery().map(serializeGallery), {
      cacheControl: "public, max-age=30, stale-while-revalidate=60",
    });
    return;
  }

  if (requestUrl.pathname === "/api/members" && request.method === "GET") {
    const members = database.prepare("SELECT * FROM members WHERE published = 1 ORDER BY is_mentor ASC, name COLLATE NOCASE ASC").all();
    sendJson(response, 200, members.map(serializeMember), {
      cacheControl: "public, max-age=30, stale-while-revalidate=60",
    });
    return;
  }

  if (requestUrl.pathname === "/api/members/migrate-images" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const membersDirectory = fileURLToPath(new URL("../src/assets/members/", import.meta.url));
      const files = await (await import("node:fs/promises")).readdir(membersDirectory);
      let migrated = 0;
      for (const file of files) {
        if (!/\.(?:jpg|jpeg|png|webp)$/i.test(file)) continue;
        const slug = file.replace(/\.[^.]+$/, "");
        const existing = database.prepare("SELECT image_data FROM members WHERE slug = ?").get(slug);
        if (!existing || existing.image_data) continue;
        const extension = file.split(".").pop().toLowerCase();
        const mime = extension === "jpg" ? "jpeg" : extension;
        const imageData = `data:image/${mime};base64,${(await readFile(join(membersDirectory, file))).toString("base64")}`;
        database.prepare("UPDATE members SET image_data = ?, updated_at = CURRENT_TIMESTAMP WHERE slug = ?").run(imageData, slug);
        migrated += 1;
      }
      sendJson(response, 200, { migrated });
    } catch (error) {
      console.error("Member image migration failed:", error);
      sendJson(response, 500, { error: "Unable to migrate member images" });
    }
    return;
  }

  if ((requestUrl.pathname === "/api/members" || requestUrl.pathname.startsWith("/api/members/")) && request.method !== "GET") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const slug = requestUrl.pathname.startsWith("/api/members/") ? decodeURIComponent(requestUrl.pathname.slice("/api/members/".length)) : null;
      if (request.method === "DELETE" && slug) {
        const result = database.prepare("DELETE FROM members WHERE slug = ?").run(slug);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Member not found" });
          return;
        }
        sendJson(response, 200, { deleted: true });
        return;
      }
      const body = await readJsonBody(request);
      const errorMessage = validateMember(body);
      if (errorMessage) {
        sendJson(response, 400, { error: errorMessage });
        return;
      }
      if (request.method === "POST") {
        database.prepare(
          `INSERT INTO members
            (slug, name, role, instruments, image_key, image_url, image_data, short_bio, full_bio, is_mentor, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
        ).run(...memberValues(body));
        const saved = database.prepare("SELECT * FROM members WHERE slug = ?").get(body.slug.trim());
        sendJson(response, 201, { member: serializeMember(saved) });
        return;
      }
      if (request.method === "PUT" && slug) {
        const result = database.prepare(
          `UPDATE members SET slug = ?, name = ?, role = ?, instruments = ?, image_key = ?, image_url = ?, image_data = ?,
            short_bio = ?, full_bio = ?, is_mentor = ?, updated_at = CURRENT_TIMESTAMP WHERE slug = ?`,
        ).run(...memberValues(body), slug);
        if (result.changes === 0) {
          database.prepare(
            `INSERT INTO members
              (slug, name, role, instruments, image_key, image_url, image_data, short_bio, full_bio, is_mentor, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
          ).run(...memberValues(body));
        }
        const saved = database.prepare("SELECT * FROM members WHERE slug = ?").get(body.slug.trim());
        sendJson(response, 200, { member: serializeMember(saved) });
        return;
      }
      sendJson(response, 400, { error: "Invalid member request" });
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      console.error("Member request failed:", error);
      sendJson(response, 500, { error: "Unable to update member" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/gallery" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      if (typeof body.title !== "string" || !body.title.trim()) {
        sendJson(response, 400, { error: "Gallery title is required" });
        return;
      }
      const result = database
        .prepare("INSERT INTO gallery_albums (title, instagram_url, sort_order) VALUES (?, ?, ?)")
        .run(
          body.title.trim(),
          body.instagramLink?.trim() || null,
          (database.prepare("SELECT COALESCE(MIN(sort_order), 0) - 1 AS first FROM gallery_albums").get().first),
        );
      sendJson(response, 201, { id: Number(result.lastInsertRowid) });
      return;
    } catch (error) {
      sendJson(response, error instanceof SyntaxError ? 400 : 500, { error: "Unable to save gallery" });
      return;
    }
  }

  if (requestUrl.pathname.startsWith("/api/gallery/")) {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    const parts = requestUrl.pathname.split("/").filter(Boolean);
    const albumId = Number(parts[2]);
    const imageId = parts[4] ? Number(parts[4]) : null;
    try {
      if (request.method === "DELETE" && imageId) {
        const image = database
          .prepare("SELECT storage_path FROM gallery_images WHERE id = ? AND album_id = ?")
          .get(imageId, albumId);
        if (!image) {
          sendJson(response, 404, { error: "Image not found" });
          return;
        }
        database.prepare("DELETE FROM gallery_images WHERE id = ? AND album_id = ?").run(imageId, albumId);
        if (image.storage_path.startsWith("/gallery-files/")) {
          await unlink(join(galleryDirectory, image.storage_path.slice("/gallery-files/".length))).catch(() => {});
        }
        sendJson(response, 200, { deleted: true });
        return;
      }
      if (request.method === "PUT" && imageId) {
        const body = await readJsonBody(request);
        if (typeof body.alt !== "string" || !body.alt.trim()) {
          sendJson(response, 400, { error: "Image description is required" });
          return;
        }
        const result = database
          .prepare("UPDATE gallery_images SET alt_text = ? WHERE id = ? AND album_id = ?")
          .run(body.alt.trim(), imageId, albumId);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Image not found" });
          return;
        }
        sendJson(response, 200, { updated: true });
        return;
      }
      if (request.method === "DELETE" && !imageId) {
        const images = database
          .prepare("SELECT storage_path FROM gallery_images WHERE album_id = ?")
          .all(albumId);
        database.prepare("DELETE FROM gallery_albums WHERE id = ?").run(albumId);
        await Promise.all(
          images
            .filter((image) => image.storage_path.startsWith("/gallery-files/"))
            .map((image) =>
              unlink(join(galleryDirectory, image.storage_path.slice("/gallery-files/".length))).catch(() => {}),
            ),
        );
        sendJson(response, 200, { deleted: true });
        return;
      }
      if (request.method === "POST" && parts[3] === "move") {
        const body = await readJsonBody(request);
        if (body.direction !== "up" && body.direction !== "down") {
          sendJson(response, 400, { error: "Gallery direction is invalid" });
          return;
        }
        const current = database
          .prepare("SELECT id, sort_order FROM gallery_albums WHERE id = ?")
          .get(albumId);
        if (!current) {
          sendJson(response, 404, { error: "Gallery not found" });
          return;
        }
        const comparison = body.direction === "up" ? "<" : ">";
        const ordering = body.direction === "up" ? "DESC" : "ASC";
        const neighbor = database
          .prepare(
            `SELECT id, sort_order FROM gallery_albums
             WHERE sort_order ${comparison} ?
             ORDER BY sort_order ${ordering}, id ${ordering}
             LIMIT 1`,
          )
          .get(current.sort_order);
        if (!neighbor) {
          sendJson(response, 200, { moved: false });
          return;
        }
        database.exec("BEGIN");
        try {
          database.prepare("UPDATE gallery_albums SET sort_order = -1, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(current.id);
          database
            .prepare("UPDATE gallery_albums SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(current.sort_order, neighbor.id);
          database
            .prepare("UPDATE gallery_albums SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .run(neighbor.sort_order, current.id);
          database.exec("COMMIT");
        } catch (error) {
          database.exec("ROLLBACK");
          throw error;
        }
        sendJson(response, 200, { moved: true });
        return;
      }
      if (request.method === "PUT" && !imageId) {
        const body = await readJsonBody(request);
        if (typeof body.title !== "string" || !body.title.trim()) {
          sendJson(response, 400, { error: "Gallery title is required" });
          return;
        }
        database
          .prepare("UPDATE gallery_albums SET title = ?, instagram_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
          .run(body.title.trim(), body.instagramLink?.trim() || null, albumId);
        sendJson(response, 200, { updated: true });
        return;
      }
      if (request.method === "POST" && parts[3] === "images") {
        const body = await readJsonBody(request);
        const match = /^data:image\/(jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(body.data || "");
        if (!match || typeof body.alt !== "string") {
          sendJson(response, 400, { error: "Only resized JPEG or WebP images are allowed" });
          return;
        }
        const buffer = Buffer.from(match[2], "base64");
        if (buffer.length > 200 * 1024) {
          sendJson(response, 413, { error: "Image must be smaller than 200 KB" });
          return;
        }
        const album = database.prepare("SELECT id FROM gallery_albums WHERE id = ?").get(albumId);
        if (!album) {
          sendJson(response, 404, { error: "Gallery not found" });
          return;
        }
        const next = database
          .prepare("SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM gallery_images WHERE album_id = ?")
          .get(albumId).next;
        const filename = `${next}.jpg`;
        await mkdir(join(galleryDirectory, String(albumId)), { recursive: true });
        const relativePath = `${albumId}/${filename}`;
        await writeFile(join(galleryDirectory, relativePath), buffer);
        const result = database
          .prepare(
            "INSERT INTO gallery_images (album_id, storage_path, original_name, alt_text, sort_order) VALUES (?, ?, ?, ?, ?)",
          )
          .run(albumId, `/gallery-files/${relativePath}`, filename, body.alt.trim() || filename, next);
        sendJson(response, 201, { id: Number(result.lastInsertRowid), src: `/gallery-files/${relativePath}` });
        return;
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      console.error("Gallery request failed:", error);
      sendJson(response, 500, { error: "Unable to update gallery" });
      return;
    }
  }

  if (requestUrl.pathname === "/sitemap.xml" && request.method === "GET") {
    sendSitemap(response);
    return;
  }

  if (requestUrl.pathname === "/api/auth/login" && request.method === "POST") {
    if (!adminPassword) {
      sendJson(response, 503, { error: "Admin authentication is not configured" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      if (
        typeof body.username !== "string" ||
        typeof body.password !== "string" ||
        !safeEqual(body.username, adminUsername) ||
        !safeEqual(body.password, adminPassword)
      ) {
        sendJson(response, 401, { error: "Invalid credentials" });
        return;
      }
      const sessionId = randomBytes(32).toString("hex");
      sessions.set(sessionId, Date.now() + 8 * 60 * 60 * 1000);
      setSessionCookie(response, sessionId, request);
      sendJson(response, 200, { authenticated: true });
      return;
    } catch (error) {
      sendJson(response, error instanceof SyntaxError ? 400 : 413, { error: "Invalid request" });
      return;
    }
  }

  if (requestUrl.pathname === "/api/auth/me") {
    sendJson(response, 200, { authenticated: isAuthenticated(request) });
    return;
  }

  if (requestUrl.pathname === "/api/auth/logout" && request.method === "POST") {
    const sessionId = parseCookies(request.headers.cookie).nova_admin_session;
    if (sessionId) sessions.delete(sessionId);
    clearSessionCookie(response);
    sendJson(response, 200, { authenticated: false });
    return;
  }

  if (requestUrl.pathname === "/api/composers" && request.method === "GET") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const composers = await getFirestoreComposers();
      sendJson(response, 200, composers);
    } catch (error) {
      console.error("Firestore composer list failed:", error);
      sendJson(response, 503, { error: "Firebase is not configured or unavailable" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/composer-catalog" && request.method === "GET") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const existingComposers = await getFirestoreComposers();
      const existing = new Set(existingComposers.map((composer) => composer.name.toLowerCase()));
      sendJson(response, 200, composerCatalog
        .filter((name) => !existing.has(name.toLowerCase()))
        .map((name) => ({ name }))
        .concat(existingComposers.map((composer) => ({ name: composer.name, slug: composer.slug }))));
    } catch (error) {
      console.error("Firestore catalog failed:", error);
      sendJson(response, 503, { error: "Firebase is not configured or unavailable" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/composer-settings" && request.method === "GET") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    const openAiKey = getSetting("openai_api_key") || process.env.OPENAI_API_KEY || "";
    const geminiKey = getSetting("gemini_api_key") || process.env.GEMINI_API_KEY || "";
    sendJson(response, 200, {
      openAiConfigured: Boolean(openAiKey),
      geminiConfigured: Boolean(geminiKey),
      openAiKeyMasked: openAiKey ? `${openAiKey.slice(0, 4)}••••${openAiKey.slice(-4)}` : "",
      geminiKeyMasked: geminiKey ? `${geminiKey.slice(0, 4)}••••${geminiKey.slice(-4)}` : "",
      provider: openAiKey ? "openai" : geminiKey ? "gemini" : "none",
    });
    return;
  }

  if (requestUrl.pathname === "/api/composer-settings" && request.method === "PUT") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      if (typeof body.openAiKey === "string" && body.openAiKey.trim()) setSetting("openai_api_key", body.openAiKey.trim());
      if (typeof body.geminiKey === "string" && body.geminiKey.trim()) setSetting("gemini_api_key", body.geminiKey.trim());
      const openAiKey = getSetting("openai_api_key") || process.env.OPENAI_API_KEY || "";
      const geminiKey = getSetting("gemini_api_key") || process.env.GEMINI_API_KEY || "";
      sendJson(response, 200, {
        openAiConfigured: Boolean(openAiKey),
        geminiConfigured: Boolean(geminiKey),
        openAiKeyMasked: openAiKey ? `${openAiKey.slice(0, 4)}••••${openAiKey.slice(-4)}` : "",
        geminiKeyMasked: geminiKey ? `${geminiKey.slice(0, 4)}••••${geminiKey.slice(-4)}` : "",
        provider: openAiKey ? "openai" : geminiKey ? "gemini" : "none",
      });
    } catch (error) {
      console.error("Composer settings update failed:", error);
      sendJson(response, 500, { error: "Unable to save API settings" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/composer-extract" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      if (typeof body.name !== "string" || !body.name.trim()) {
        sendJson(response, 400, { error: "Composer name is required" });
        return;
      }
      if (typeof body.sourceText !== "string" || body.sourceText.trim().length < 40) {
        sendJson(response, 400, { error: "Paste at least a short biography or source" });
        return;
      }
      const extracted = await extractComposerEvents(body.name.trim(), body.sourceText.trim());
      if (!extracted || !Array.isArray(extracted.events)) {
        sendJson(response, 502, { error: "AI returned an invalid result" });
        return;
      }
      const events = extracted.events.filter(validateComposerEvent).map((event, index) => ({
        id: undefined,
        type: event.type || "other",
        year: Number.isInteger(event.year) ? event.year : null,
        yearEnd: Number.isInteger(event.yearEnd) ? event.yearEnd : null,
        dateText: typeof event.dateText === "string" ? event.dateText : "",
        place: typeof event.place === "string" ? event.place : "",
        title: typeof event.title === "string" ? event.title : "",
        description: typeof event.description === "string" ? event.description : "",
        sourceExcerpt: typeof event.sourceExcerpt === "string" ? event.sourceExcerpt : "",
        confidence: ["high", "medium", "low"].includes(event.confidence) ? event.confidence : "medium",
        verified: false,
        sortOrder: index,
      }));
      sendJson(response, 200, {
        birthYear: Number.isInteger(extracted.birthYear) ? extracted.birthYear : null,
        deathYear: Number.isInteger(extracted.deathYear) ? extracted.deathYear : null,
        birthPlace: typeof extracted.birthPlace === "string" ? extracted.birthPlace : "",
        deathPlace: typeof extracted.deathPlace === "string" ? extracted.deathPlace : "",
        events,
        provider: process.env.OPENAI_API_KEY ? "openai" : "gemini",
      });
    } catch (error) {
      console.error("Composer extraction failed:", error);
      sendJson(response, 502, { error: error instanceof Error ? error.message : "Unable to extract composer events" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/admin/backup" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const backupDirectory = process.env.BACKUP_DIR || join(dirname(databasePath), "backups");
      await mkdir(backupDirectory, { recursive: true });
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const backupPath = join(backupDirectory, `${basename(databasePath, ".sqlite")}-${timestamp}.sqlite`);
      database.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`);
      const gallerySource = process.env.GALLERY_DIRECTORY || join(dirname(databasePath), "gallery");
      const galleryBackupPath = join(backupDirectory, `gallery-${timestamp}`);
      await cp(gallerySource, galleryBackupPath, { recursive: true, force: true }).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
      sendJson(response, 200, { backedUp: true, database: backupPath, gallery: galleryBackupPath });
    } catch (error) {
      console.error("Admin backup failed:", error);
      sendJson(response, 500, { error: "Unable to create backup" });
    }
    return;
  }

  if (requestUrl.pathname === "/api/composers" && request.method === "POST") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    try {
      const body = await readJsonBody(request);
      const errorMessage = validateComposer(body);
      if (errorMessage) {
        sendJson(response, 400, { error: errorMessage });
        return;
      }
      const firestore = await getFirestore();
      const collection = await composersCollection();
      let slug = typeof body.slug === "string" && body.slug.trim()
        ? body.slug.trim()
        : slugifyComposerName(body.name);
      let suffix = 2;
      while ((await collection.doc(slug).get()).exists) {
        slug = `${slugifyComposerName(body.name)}-${suffix}`;
        suffix += 1;
      }
      await collection.doc(slug).set({
        name: body.name.trim(),
        birthYear: body.birthYear ?? null,
        deathYear: body.deathYear ?? null,
        birthPlace: body.birthPlace?.trim() || "",
        deathPlace: body.deathPlace?.trim() || "",
        biography: body.biography?.trim() || "",
        sourceUrl: body.sourceUrl?.trim() || "",
        sourceText: body.sourceText?.trim() || "",
        status: body.status || "draft",
        events: [],
        eventCount: 0,
        profileUid,
        sourceType: "firebase",
        updatedAt: new Date().toISOString(),
      });
      sendJson(response, 201, { composer: await getFirestoreComposer(slug) });
    } catch (error) {
      if (error instanceof SyntaxError) sendJson(response, 400, { error: "Invalid JSON" });
      else {
        console.error("Composer creation failed:", error);
        sendJson(response, 500, { error: "Unable to save composer" });
      }
    }
    return;
  }

  if (requestUrl.pathname.startsWith("/api/composers/")) {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }
    const slug = decodeURIComponent(requestUrl.pathname.slice("/api/composers/".length));
    try {
      if (request.method === "GET") {
        const composer = await getFirestoreComposer(slug);
        if (!composer) {
          sendJson(response, 404, { error: "Composer not found" });
          return;
        }
        sendJson(response, 200, composer);
        return;
      }
      if (request.method === "DELETE") {
        const collection = await composersCollection();
        const document = await collection.doc(slug).get();
        if (!document.exists) {
          sendJson(response, 404, { error: "Composer not found" });
          return;
        }
        const eventSnapshot = await collection.doc(slug).collection("events").get();
        const firestore = await getFirestore();
        const batch = firestore.batch();
        for (const eventDocument of eventSnapshot.docs) {
          batch.delete(eventDocument.ref);
        }
        batch.delete(document.ref);
        await batch.commit();
        sendJson(response, 200, { deleted: true });
        return;
      }
      const body = await readJsonBody(request);
      const errorMessage = validateComposer(body);
      if (errorMessage) {
        sendJson(response, 400, { error: errorMessage });
        return;
      }
      if (!Array.isArray(body.events)) {
        sendJson(response, 400, { error: "Events array is required" });
        return;
      }
      const collection = await composersCollection();
      const document = await collection.doc(slug).get();
      if (!document.exists) {
        sendJson(response, 404, { error: "Composer not found" });
        return;
      }
      for (const event of body.events) {
        if (!validateComposerEvent(event)) {
          sendJson(response, 400, { error: "Invalid composer event" });
          return;
        }
      }
      const firestore = await getFirestore();
      const legacyEvents = body.events.map((event, index) => ({
        id: event.id ? String(event.id) : `${slug}-${index + 1}`,
        year: event.year ?? null,
        location: event.place?.trim() || "",
        text: event.description?.trim() || event.title?.trim() || "",
        dateText: event.dateText?.trim() || "",
        place: event.place?.trim() || "",
        title: event.title?.trim() || "",
        description: event.description?.trim() || "",
        sourceExcerpt: event.sourceExcerpt?.trim() || "",
        source: event.sourceExcerpt?.trim() || "",
        confidence: event.confidence || "medium",
        verified: Boolean(event.verified),
        type: event.type || "other",
        sortOrder: index,
      }));
      await document.ref.set({
        name: body.name.trim(),
        birthYear: body.birthYear ?? null,
        deathYear: body.deathYear ?? null,
        birthPlace: body.birthPlace?.trim() || "",
        deathPlace: body.deathPlace?.trim() || "",
        biography: body.biography?.trim() || "",
        sourceUrl: body.sourceUrl?.trim() || "",
        sourceText: body.sourceText?.trim() || "",
        status: body.status || "draft",
        profileUid,
        userId: body.userId || document.data().userId || profileUid,
        ownerId: body.ownerId || document.data().ownerId || profileUid,
        createdBy: body.createdBy || document.data().createdBy || profileUid,
        sourceType: "firebase",
        events: legacyEvents,
        eventCount: legacyEvents.length,
        updatedAt: new Date().toISOString(),
      }, { merge: true });
      const eventSnapshot = await collection.doc(slug).collection("events").get();
      const batch = firestore.batch();
      for (const eventDocument of eventSnapshot.docs) batch.delete(eventDocument.ref);
      for (const [index, event] of body.events.entries()) {
        const eventId = event.id ? String(event.id) : `${slug}-${index + 1}`;
        const eventRef = collection.doc(slug).collection("events").doc(eventId);
        batch.set(eventRef, {
          type: event.type || "other",
          year: event.year ?? null,
          yearEnd: event.yearEnd ?? null,
          dateText: event.dateText?.trim() || "",
          place: event.place?.trim() || "",
          title: event.title?.trim() || "",
          description: event.description?.trim() || "",
          sourceExcerpt: event.sourceExcerpt?.trim() || "",
          confidence: event.confidence || "medium",
          verified: Boolean(event.verified),
          sortOrder: index,
          profileUid,
          updatedAt: new Date().toISOString(),
        });
      }
      await batch.commit();
      sendJson(response, 200, { composer: await getFirestoreComposer(slug) });
    } catch (error) {
      if (error instanceof SyntaxError) sendJson(response, 400, { error: "Invalid JSON" });
      else {
        console.error("Composer update failed:", error);
        sendJson(response, 500, { error: "Unable to update composer" });
      }
    }
    return;
  }

  if ((requestUrl.pathname === "/api/projects" || requestUrl.pathname.startsWith("/api/projects/")) && request.method !== "GET") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }

    try {
      if (request.method === "DELETE" && requestUrl.pathname.startsWith("/api/projects/")) {
        const slug = decodeURIComponent(requestUrl.pathname.slice("/api/projects/".length));
        const result = database.prepare("DELETE FROM projects WHERE slug = ?").run(slug);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Not found" });
          return;
        }
        sendJson(response, 200, { deleted: true, slug });
        return;
      }

      const body = await readJsonBody(request);
      const errorMessage = validateProject(body);
      if (errorMessage) {
        sendJson(response, 400, { error: errorMessage });
        return;
      }

      const values = [
        body.slug.trim(),
        body.title.trim(),
        (body.shortDescription || "").trim(),
        (body.fullDescription || "").trim(),
        body.category === "research" ? "research" : "education",
        (body.dateText || "").trim(),
        (body.timeText || "").trim(),
        (body.location || "").trim(),
        (body.performers || "").trim(),
        body.imageData || null,
        (body.fee || "").trim(),
        body.reservationEnabled ? 1 : 0,
        JSON.stringify(Array.isArray(body.registrationOptions) ? body.registrationOptions : []),
        body.past ? 1 : 0,
        Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
        (body.cta || "Več o projektu").trim(),
        body.link?.trim() || null,
      ];

      if (request.method === "POST" && requestUrl.pathname === "/api/projects") {
        database.prepare(
          `INSERT INTO projects
           (slug, title, short_description, full_description, category, date_text, time_text, location,
            performers, image_data, fee, reservation_enabled, registration_options, past, sort_order, cta, link, published, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)`,
        ).run(...values);
        const project = database.prepare("SELECT * FROM projects WHERE slug = ?").get(body.slug.trim());
        sendJson(response, 201, { project: serializeProject(project) });
        return;
      }

      if (request.method === "PUT" && requestUrl.pathname.startsWith("/api/projects/")) {
        const slug = decodeURIComponent(requestUrl.pathname.slice("/api/projects/".length));
        const result = database.prepare(
          `UPDATE projects SET slug = ?, title = ?, short_description = ?, full_description = ?, category = ?, date_text = ?, time_text = ?,
           location = ?, performers = ?, image_data = ?, fee = ?, reservation_enabled = ?, registration_options = ?, past = ?,
           sort_order = ?, cta = ?, link = ?, updated_at = CURRENT_TIMESTAMP
           WHERE slug = ?`,
        ).run(
          body.slug.trim(),
          body.title.trim(),
          (body.shortDescription || "").trim(),
          (body.fullDescription || "").trim(),
          body.category === "research" ? "research" : "education",
          (body.dateText || "").trim(),
          (body.timeText || "").trim(),
          (body.location || "").trim(),
          (body.performers || "").trim(),
          body.imageData || null,
          (body.fee || "").trim(),
          body.reservationEnabled ? 1 : 0,
          JSON.stringify(Array.isArray(body.registrationOptions) ? body.registrationOptions : []),
          body.past ? 1 : 0,
          Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0,
          (body.cta || "Več o projektu").trim(),
          body.link?.trim() || null,
          slug,
        );
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Not found" });
          return;
        }
        const project = database.prepare("SELECT * FROM projects WHERE slug = ?").get(body.slug.trim());
        sendJson(response, 200, { project: serializeProject(project) });
        return;
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      if (error?.code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
        sendJson(response, 409, { error: "A project with this slug already exists" });
        return;
      }
      console.error("Project write failed:", error);
      sendJson(response, 500, { error: "Unable to save project" });
      return;
    }
  }

  if (requestUrl.pathname === "/api/projects") {
    const projects = database
      .prepare("SELECT * FROM projects WHERE published = 1 ORDER BY sort_order ASC, title COLLATE NOCASE ASC")
      .all()
      .map(serializeProject);
    sendJson(response, 200, projects, { cacheControl: "public, max-age=30, stale-while-revalidate=60" });
    return;
  }

  if (requestUrl.pathname.startsWith("/api/projects/")) {
    try {
      const slug = decodeURIComponent(requestUrl.pathname.slice("/api/projects/".length));
      const project = database.prepare("SELECT * FROM projects WHERE slug = ? AND published = 1").get(slug);
      if (!project) {
        sendJson(response, 404, { error: "Not found" });
        return;
      }
      sendJson(response, 200, serializeProject(project), { cacheControl: "public, max-age=30, stale-while-revalidate=60" });
      return;
    } catch (error) {
      if (error instanceof URIError) {
        sendJson(response, 400, { error: "Invalid URL" });
        return;
      }
      throw error;
    }
  }

  if ((requestUrl.pathname === "/api/events" || requestUrl.pathname.startsWith("/api/events/")) && request.method !== "GET") {
    if (!isAuthenticated(request)) {
      sendJson(response, 401, { error: "Authentication required" });
      return;
    }

    try {
      if (request.method === "DELETE" && requestUrl.pathname.startsWith("/api/events/")) {
        const slug = decodeURIComponent(requestUrl.pathname.slice("/api/events/".length));
        const result = database.prepare("DELETE FROM events WHERE slug = ?").run(slug);
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Not found" });
          return;
        }
        sendJson(response, 200, { deleted: true, slug });
        return;
      }

      const body = await readJsonBody(request);
      const errorMessage = validateEvent(body);
      if (errorMessage) {
        sendJson(response, 400, { error: errorMessage });
        return;
      }

      if (request.method === "POST" && requestUrl.pathname === "/api/events") {
        database
          .prepare(
            `INSERT INTO events
              (slug, title, date, iso_date, time, location, description, program, conductor, admission, cta, link, reservation, past, published, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)`,
          )
          .run(...eventValues(body));
        const savedEvent = database.prepare("SELECT * FROM events WHERE slug = ?").get(body.slug.trim());
        sendJson(response, 201, { event: serializeEvent(savedEvent) });
        return;
      }

      if (request.method === "PUT" && requestUrl.pathname.startsWith("/api/events/")) {
        const slug = decodeURIComponent(requestUrl.pathname.slice("/api/events/".length));
        const result = database
          .prepare(
            `UPDATE events SET title = ?, date = ?, iso_date = ?, time = ?, location = ?, description = ?,
              program = ?, conductor = ?, admission = ?, cta = ?, link = ?, reservation = ?, past = ?, updated_at = CURRENT_TIMESTAMP
             WHERE slug = ?`,
          )
          .run(
            body.title.trim(),
            body.date.trim(),
            body.isoDate.trim(),
            body.time.trim(),
            body.location.trim(),
            (body.description || "").trim(),
            (body.program || "").trim(),
            (body.conductor || "").trim(),
            (body.admission || "").trim(),
            body.cta.trim(),
            body.link?.trim() || null,
            body.reservation ? 1 : 0,
            body.past ? 1 : 0,
            slug,
          );
        if (result.changes === 0) {
          sendJson(response, 404, { error: "Not found" });
          return;
        }
        const savedEvent = database.prepare("SELECT * FROM events WHERE slug = ?").get(slug);
        sendJson(response, 200, { event: serializeEvent(savedEvent) });
        return;
      }
    } catch (error) {
      if (error instanceof SyntaxError) {
        sendJson(response, 400, { error: "Invalid JSON" });
        return;
      }
      if (error?.code === "SQLITE_CONSTRAINT_PRIMARYKEY") {
        sendJson(response, 409, { error: "An event with this slug already exists" });
        return;
      }
      console.error("Event write failed:", error);
      sendJson(response, 500, { error: "Unable to save event" });
      return;
    }
  }

  if (requestUrl.pathname === "/api/events") {
    const events = database
      .prepare("SELECT * FROM events WHERE published = 1 ORDER BY iso_date ASC, time ASC, slug ASC")
      .all()
      .map(serializeEvent);
    sendJson(response, 200, events, { cacheControl: "public, max-age=30, stale-while-revalidate=60" });
    return;
  }

  if (requestUrl.pathname.startsWith("/api/events/")) {
    try {
      const slug = decodeURIComponent(requestUrl.pathname.slice("/api/events/".length));
      const event = database
        .prepare("SELECT * FROM events WHERE slug = ? AND published = 1")
        .get(slug);

      if (!event) {
        sendJson(response, 404, { error: "Not found" });
        return;
      }

      sendJson(response, 200, serializeEvent(event), { cacheControl: "public, max-age=30, stale-while-revalidate=60" });
      return;
    } catch (error) {
      if (error instanceof URIError) {
        sendJson(response, 400, { error: "Invalid URL" });
        return;
      }
      throw error;
    }
  }

  if (requestUrl.pathname === "/api" || requestUrl.pathname.startsWith("/api/")) {
    sendJson(response, 404, { error: "Not found" });
    return;
  }

  try {
    if (requestUrl.pathname.startsWith("/gallery-files/")) {
      const relativePath = decodeURIComponent(requestUrl.pathname.slice("/gallery-files/".length));
      const requestedFile = join(galleryDirectory, relativePath);
      if (normalize(requestedFile).startsWith(normalize(galleryDirectory + sep)) && (await access(requestedFile).then(() => true).catch(() => false))) {
        if (await sendFile(response, requestedFile)) return;
      }
      sendJson(response, 404, { error: "Not found" });
      return;
    }
    const decodedPath = decodeURIComponent(requestUrl.pathname);
    const requestedFile = join(publicDirectory, decodedPath);

    if (isInsidePublicDirectory(requestedFile) && (await access(requestedFile).then(() => true).catch(() => false))) {
      if (await sendFile(response, requestedFile)) {
        return;
      }
    }

    if (!extname(decodedPath) && (await sendFile(response, indexFile))) {
      return;
    }

    sendJson(response, 404, { error: "Not found" });
  } catch (error) {
    if (error instanceof URIError) {
      sendJson(response, 400, { error: "Invalid URL" });
      return;
    }

    console.error("Request failed:", error);
    sendJson(response, 500, { error: "Internal server error" });
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Nova akademija server listening on port ${port}`);
});
