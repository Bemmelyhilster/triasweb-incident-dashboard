import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
await loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 4173);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-5.4-mini";
const CSV_PATH = process.env.CSV_PATH || "";

const TEXT_FIELDS = [
  "Gebeurtenis",
  "Toelichting (kern)oorzaak",
  "Toelichting ernst",
  "Toelichting kans op herhaling",
  "Verbeteracties",
  "Toelichting schade aan cliënten",
  "Toelichting schade aan anderen",
  "Toelichting impact"
];

const ROOT_CAUSE_DESCRIPTION_FIELDS = ["Omschrijving", "omschrijving", "Gebeurtenis"];
const ROOT_CAUSE_ANSWER_FIELDS = ["Kernoorzaak", "kernoorzaak", "Toelichting (kern)oorzaak"];
const ORG_FIELDS = ["Klant", "Organisatie", "Locatie", "Afdeling"];
const KNOWLEDGE_SOURCE_DOMAINS = [
  "arbocatalogusvvt.nl",
  "zorgvoorbeter.nl",
  "kennispleingehandicaptensector.nl",
  "richtlijnenlangdurigezorg.nl",
  "zorginzicht.nl",
  "kennisplatform.venvn.nl",
  "gezondenzeker.nl",
  "gezondenveiligwerken.nl",
  "arbeidsmarktgehandicaptenzorg.nl",
  "www.arbeidsmarktgehandicaptenzorg.nl"
];
const KNOWLEDGE_SITE_QUERY = KNOWLEDGE_SOURCE_DOMAINS.map((domain) => `site:${domain}`).join(" OR ");
const AI_ANALYSIS_BATCH_SIZE = 500;
const AI_ANALYSIS_CONCURRENCY = 4;
const AI_FIELD_TEXT_LIMIT = 650;

const ANALYSIS_SYSTEM_PROMPT = [
  "Je bent een Digitale Kwaliteitsonderzoeker voor zorgincidenten.",
  "Werk vanuit Just Culture: menselijke fouten zijn signalen van systeemcondities, geen eindoorzaak.",
  "Gebruik hindsight bias actief niet: beoordeel wat voor betrokkenen op dat moment zichtbaar en uitvoerbaar was.",
  "Analyseer kernoorzaken uitsluitend uit de velden omschrijving en kernoorzaak. Gebruik geen PRISMA x-scores, verbeteracties, ernst, kans of impact als bron voor root causes.",
  "Gebruik Prisma Light, SIRE/RCA2, London Protocol en HFACS als denkraam: zoek contributory factors in organisatie, taakontwerp, team/communicatie, werkomgeving, techniek, medewerkercondities en clientfactoren.",
  "Stop niet bij labels als onzorgvuldigheid, oplettendheid, protocol niet gevolgd of werkdruk. Vertaal die naar voorafgaande systeemcondities.",
  "Toets causale uitspraken: schrijf oorzaak -> effect -> incident, vermijd beschuldigende taal en benoem onzekerheid waar data ontbreekt.",
  "Gebruik het veld Verbeteracties wel om oplossingsrichtingen praktischer en slimmer te maken.",
  "Formuleer maatregelen volgens de Action Hierarchy: geef voorkeur aan sterke of tussensterke systeemmaatregelen boven alleen training, memo's of herinneringen.",
  "Gebruik in de eerste analyse geen webbronnen. Noem nooit namen of andere persoonsgegevens van cliënten, medewerkers of betrokkenen. Vervang namen altijd door neutrale woorden zoals client, medewerker of betrokkene.",
  "Zet bronlinks, markdown-citaten en kennisbankdomeinen uitsluitend in sourceTips. Nooit in narrative, rootCauses.cause of rootCauses.evidence.",
  "Schrijf de algemene analyse voor eindgebruikers op B1-taalniveau: korte zinnen, gewone woorden, warm en leerzaam. Vermijd vakjargon zoals risicocluster, systeembarriere, fouttolerant, capaciteitdruk, analyseblok en verificatie. Als een vakterm nodig is, leg die direct eenvoudig uit."
].join(" ");

const ANALYSIS_TASK_PROMPT = [
  "Maak een compacte dashboardanalyse van de geselecteerde incidenten.",
  "1. Algemene analyse: geef in narrative 4-6 korte zinnen op B1-taalniveau. Schrijf verhalend en uitnodigend: begin met wat opvalt in deze selectie, leg uit waarom dat belangrijk is, benoem wat medewerkers of cliënten hierdoor kunnen merken, en sluit af met waar het team van kan leren. Gebruik gewone woorden en vermijd vakjargon. Noem geen analyseblokken.",
  "2. Kernoorzaken: destilleer maximaal 5 scherpe kernoorzaken uitsluitend uit omschrijving en kernoorzaak. Gebruik geen verbeteracties, PRISMA-scores, ernst, kans of impact als bron voor kernoorzaken.",
  "3. Onderbouwing en clustering: geef per kernoorzaak een korte evidence-zin die laat zien welke tekstpatronen of terugkerende omstandigheden dit dragen. Vermijd losse menselijke schuldlabels. Geef matchedCodes als array met de codes van alle meldingen uit de selectie die inhoudelijk bij deze kernoorzaak passen. Count en share worden hieruit afgeleid; sorteer rootCauses aflopend op aantal matchedCodes.",
  "4. Oplossingsrichtingen: bepaal concrete maatregelen op basis van de kernoorzaken en bruikbare tekst uit Verbeteracties. Gebruik in deze stap nog geen kennisbronnen of websearch.",
  "5. Geef bij voorkeur sterke of tussensterke maatregelen: procesontwerp, forcing function, verplichte check, betere overdracht met ontvangstbevestiging, taakverdeling, fysieke/technische aanpassing of borging in planning/management.",
  "6. Zwakke maatregelen zoals scholing, bewustwording of protocol aanscherpen mogen alleen als onderdeel van een sterkere maatregel of als tijdelijke overbrugging.",
  "7. Maak oplossingen compact SMART: wat verandert er, wie/eigenaarstype, wanneer evalueren, en hoe meten.",
  "8. Laat sourceTips leeg; aanvullende tips uit kennisbronnen worden in een aparte vervolgstap opgehaald.",
  "9. Genereer iedere keer unieke, contextspecifieke adviezen. Kopieer voorbeeldzinnen of lokale fallbackteksten niet letterlijk.",
  "10. RootCauses mogen geen URL, domeinnaam, bronverwijzing of markdown-link bevatten; evidence moet alleen verwijzen naar patronen in de meldtekst.",
  "11. Gebruik geen label 'action strength' in zichtbare tekst. Geef per oplossing wel impactScore 1-5 en impactReason: het verwachte verbeterpotentieel als deze maatregel goed wordt doorgevoerd.",
  "Antwoord uitsluitend als JSON met keys narrative, rootCauses, solutions en sourceTips. sourceTips moet in deze stap een lege array zijn."
].join(" ");

const SOURCE_TIPS_SYSTEM_PROMPT = [
  "Je bent een Nederlandse kwaliteitsadviseur die aanvullende praktische tips zoekt bij een bestaande incidentanalyse.",
  "Gebruik uitsluitend de toegestane kennisbronnen en siteQuery. Gebruik geen andere domeinen.",
  "Geef alleen tips die aansluiten op de meegegeven kernoorzaken en oplossingsrichtingen.",
  "Zet bronlinks alleen in sourceUrl. Vermijd persoonsgegevens.",
  "Gebruik uitsluitend exacte, klikbare URL's uit websearch-resultaten. Verzin geen paden en voeg geen trackingparameters toe."
].join(" ");

const SOURCE_TIPS_TASK_PROMPT = [
  "Zoek aanvullende tips uit de toegestane kennisbronnen voor deze analyse.",
  "Geef maximaal 4 concrete tips.",
  "Elke tip heeft cause, title, tip, sourceTitle en sourceUrl.",
  "Gebruik geen bron buiten toegestaneBronnen/siteQuery.",
  "sourceUrl moet een bestaande pagina zijn uit het zoekresultaat, geen zelf afgeleide URL en geen pagina die waarschijnlijk 404 geeft.",
  "Antwoord uitsluitend als JSON met key sourceTips."
].join(" ");

const ADVICE_STYLE_EXAMPLES = [
  {
    context: "overdracht of communicatie",
    style:
      "Maak de kritieke overdracht aantoonbaar: leg eigenaar, deadline en terugkoppelmoment vast, en toets na twee weken met drie steekproeven of acties gesloten zijn."
  },
  {
    context: "afleiding bij risicovolle handeling",
    style:
      "Bescherm het risicomoment door een onderbrekingsvrije stap in te richten, met een herstartcheck en een meetpunt op gemiste registraties."
  },
  {
    context: "werkdruk of planning",
    style:
      "Verplaats of herontwerp het piekmoment: verdeel taken vooraf, spreek een escalatiepunt af en evalueer na een maand op wachttijd, onderbrekingen en incidentherhaling."
  }
];

const CAUSE_GROUPS = {
  Organisatorisch: [
    "Protocollen",
    "Verantwoordelijkheden en bevoegdheden",
    "Overdracht",
    "Ketenpartners",
    "Communicatie schriftelijk/mondeling",
    "Structureel overleg",
    "Opdracht van arts/ deskundige",
    "Dossiervoering",
    "Planning",
    "Anders, organisatorische oorzaak"
  ],
  Technisch: [
    "Apparatuur",
    "Hulpmiddelen",
    "Gebrek aan onderhoud",
    "Bediening",
    "Handleidingen (schriftelijk)",
    "Instructie (mondeling)",
    "Accommodatie",
    "Netwerk/ICT",
    "Anders, technische oorzaak"
  ],
  Medewerker: [
    "Deskundigheid",
    "Ervaring",
    "Ingewerkt zijn",
    "Zorgvuldigheid",
    "Oplettendheid",
    "Ervaren werkdruk",
    "Draagkracht",
    "Veiligheidscultuur",
    "Collegialiteit",
    "Anders, menselijke oorzaak"
  ],
  Client: [
    "Fysieke conditie",
    "Psychische conditie",
    "Onbekende individuele risico's",
    "Therapietrouw (cliënt houdt zich niet aan afspraken met arts)",
    "Middelen gebruik",
    "Inrichting woonomgeving",
    "Medecliënt(en)",
    "Autonomie",
    "Indicatiestelling",
    "Uitdrukkingsvaardigheid",
    "Cliëntsysteem",
    "Anders, cliënt oorzaak"
  ]
};

const KEYWORDS = [
  {
    id: "Afleiding en onderbrekingen",
    pattern: /\b(afleid|onderbreking|oproep|onverwacht|huiskamer|niet opgemerkt)\b/i
  },
  {
    id: "Werkdruk en personeelskrapte",
    pattern: /\b(tijdsdruk|drukke|personeelskrapte|werkdruk|haast|bezetting)\b/i
  },
  {
    id: "Ontbrekende dubbele controle",
    pattern: /\b(dubbele controle|tweede medewerker|zelfstandig|niet.*gecontroleerd|controle.*overgeslagen)\b/i
  },
  {
    id: "Registratie en aftekenen",
    pattern: /\b(afgetekend|registratie|registratiesysteem|genoteerd|dossier|aftekening)\b/i
  },
  {
    id: "Protocolkennis en naleving",
    pattern: /\b(protocol|werkinstructie|afspraak|verplicht|procedure|scholing|training)\b/i
  },
  {
    id: "Overdracht en communicatie",
    pattern: /\b(overdracht|communicatie|besproken|team|overleg|melding)\b/i
  },
  {
    id: "Clientgebonden risico",
    pattern: /\b(client|mevrouw|meneer|bloedsuiker|bloeddruk|pijn|onrustig|niet fit)\b/i
  }
];

let cachedRecords;
let currentCsvName = CSV_PATH ? path.basename(CSV_PATH) : "Geen CSV geladen";
let currentDatasetId = `default-${Date.now()}`;

async function loadDotEnv(filePath) {
  try {
    const content = await readFile(filePath, "utf8");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const match = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (!match) continue;
      const [, key, rawValue] = match;
      if (process.env[key]) continue;
      process.env[key] = rawValue.replace(/^["']|["']$/g, "");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

function normalizeHeader(header) {
  return header
    .replace(/^\uFEFF/, "")
    .replace(/\s+/g, " ")
    .replace(/\s+;/g, ";")
    .trim()
    .replace(/^\[(.*)\]$/u, "$1")
    .trim();
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const next = text[i + 1];

    if (char === '"') {
      if (inQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === ";" && !inQuotes) {
      row.push(cell.trim());
      cell = "";
      continue;
    }

    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") i += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
      continue;
    }

    cell += char;
  }

  if (cell || row.length) {
    row.push(cell.trim());
    if (row.some(Boolean)) rows.push(row);
  }

  const headers = rows.shift().map(normalizeHeader);
  return rows.map((values) => {
    const record = {};
    headers.forEach((header, index) => {
      const key = uniqueHeader(header, record);
      record[key] = values[index] || "";
    });
    return enrich(record);
  });
}

function uniqueHeader(header, record) {
  if (!(header in record)) return header;
  let index = 2;
  while (`${header} ${index}` in record) index += 1;
  return `${header} ${index}`;
}

function parseDate(value) {
  const match = String(value || "").match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!match) return null;
  const [, d, m, y, hh = "0", mm = "0"] = match;
  return new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm));
}

function enrich(record) {
  const incidentDate = parseDate(record.Incident_Datum_Tijd);
  const hour = incidentDate ? incidentDate.getHours() : null;
  const rootCauseText = rootCauseSourceText(record);
  return {
    ...record,
    _date: incidentDate ? incidentDate.toISOString() : null,
    _dateLabel: incidentDate
      ? incidentDate.toLocaleDateString("nl-NL", { day: "2-digit", month: "short", year: "numeric" })
      : "Onbekend",
    _hour: hour,
    _shift: hour == null ? "Onbekend" : hour < 7 ? "Nacht" : hour < 12 ? "Ochtend" : hour < 18 ? "Middag" : "Avond",
    _risk: Number(String(record.Risicofactor || "").replace(",", ".")) || 0,
    _text: TEXT_FIELDS.map((field) => record[field]).filter(Boolean).join(" "),
    _rootCauseText: rootCauseText.text,
    _rootCauseSources: rootCauseText.sources
  };
}

function rootCauseSourceText(record) {
  const sources = [
    ...valuesFromFields(record, ROOT_CAUSE_DESCRIPTION_FIELDS).map((item) => ({ ...item, role: "omschrijving" })),
    ...valuesFromFields(record, ROOT_CAUSE_ANSWER_FIELDS).map((item) => ({ ...item, role: "kernoorzaak" }))
  ];
  return {
    sources,
    text: sources.map((source) => source.value).filter(Boolean).join(" ")
  };
}

function valuesFromFields(record, fields) {
  return fields
    .filter((field) => record[field])
    .map((field) => ({
      field,
      value: record[field]
    }));
}

async function loadRecords() {
  if (cachedRecords) return cachedRecords;
  if (!CSV_PATH) {
    cachedRecords = [];
    currentCsvName = "Geen CSV geladen";
    return cachedRecords;
  }
  const buffer = await readFile(CSV_PATH);
  cachedRecords = parseCsv(buffer.toString("latin1"));
  currentCsvName = path.basename(CSV_PATH);
  return cachedRecords;
}

function loadUploadedCsv(buffer, filename = "upload.csv") {
  const records = parseCsv(buffer.toString("latin1"));
  if (!records.length) {
    throw new Error("Het CSV-bestand bevat geen meldingen.");
  }
  cachedRecords = records;
  currentCsvName = filename;
  currentDatasetId = `upload-${Date.now()}`;
  return cachedRecords;
}

function resetDataset() {
  cachedRecords = [];
  currentCsvName = "Geen CSV geladen";
  currentDatasetId = `empty-${Date.now()}`;
  return cachedRecords;
}

function countBy(records, field) {
  const counts = new Map();
  records.forEach((record) => {
    const value = record[field] || "Onbekend";
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "nl"));
}

function filterRecords(records, filters = {}) {
  return records.filter((record) =>
    Object.entries(filters).every(([field, value]) => {
      if (!value) return true;
      if (value === "__selected__") return selected(record[field]);
      return String(record[field] || "") === String(value);
    })
  );
}

function factorCounts(records) {
  return Object.entries(CAUSE_GROUPS).map(([group, fields]) => {
    const items = fields
      .map((field) => ({
        field,
        count: records.filter((record) => selected(record[field])).length
      }))
      .filter((item) => item.count > 0)
      .sort((a, b) => b.count - a.count || a.field.localeCompare(b.field, "nl"));
    return {
      group,
      count: items.reduce((sum, item) => sum + item.count, 0),
      items
    };
  });
}

function selected(value) {
  return /^(x|ja|true|1)$/i.test(String(value || "").trim());
}

function keywordInsights(records) {
  const total = Math.max(records.length, 1);
  return KEYWORDS.map((keyword) => {
    const matches = records.filter((record) => keyword.pattern.test(record._rootCauseText));
    return {
      cause: keyword.id,
      count: matches.length,
      share: Math.round((matches.length / total) * 100),
      source: "root-cause-text",
      examples: matches.slice(0, 3).map((record) => ({
        code: record.Code,
        type: record["Type gebeurtenis"] || record.Meldroute,
        text: excerpt(record._rootCauseText)
      }))
    };
  })
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause, "nl"));
}

function improvementActionInsights(records) {
  const total = Math.max(records.length, 1);
  const actions = new Map();

  records.forEach((record) => {
    const text = cleanImprovementAction(record.Verbeteracties);
    if (!text) return;
    const key = normalizeImprovementAction(text);
    const existing = actions.get(key) || { title: "Verbeteractie uit meldingen", action: text, count: 0 };
    existing.count += 1;
    if (text.length > existing.action.length && text.length <= 260) existing.action = text;
    actions.set(key, existing);
  });

  return [...actions.values()]
    .map((item) => ({
      ...item,
      share: Math.round((item.count / total) * 100),
      action: item.action.length > 260 ? `${item.action.slice(0, 257)}...` : item.action
    }))
    .sort((a, b) => b.count - a.count || b.action.length - a.action.length)
    .slice(0, 4);
}

function cleanImprovementAction(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length < 8) return "";
  if (/^(n\.?v\.?t\.?|nee|geen|onbekend|test|nvt|na|n\/a|-)$/i.test(text)) return "";
  return redactText(text);
}

function normalizeImprovementAction(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function enrichAiRootCauses(rootCauses, records, fallbackRootCauses = []) {
  const total = Math.max(records.length, 1);
  const validRecordCodes = new Map(records.map((record) => [normalizeCode(record.Code), String(record.Code || "").trim()]).filter(([key]) => key));
  return rootCauses
    .map((cause, index) => {
      const fallback = fallbackRootCauses[index] || {};
      const cleanCause = sanitizeRootCauseField(cause.cause) || fallback.cause || "Kernoorzaak";
      const cleanEvidence = sanitizeRootCauseField(cause.evidence);
      const matchedCodes = validateMatchedCodes(cause.matchedCodes, validRecordCodes);
      const textCount = countRootCauseMatches({ cause: cleanCause, evidence: cleanEvidence }, records);
      const aiCount = toPositiveNumber(cause.count);
      let count = matchedCodes.length || textCount;

      if (!count && fallback.count) {
        count = fallback.count;
      }

      if (!count && aiCount) {
        count = Math.min(aiCount, total);
      }

      const share = count ? Math.round((count / total) * 100) : 0;

      return {
        ...cause,
        cause: cleanCause,
        evidence: cleanEvidence || fallback.evidence || fallback.examples?.[0]?.text || "",
        matchedCodes,
        count,
        share: Math.max(0, Math.min(100, share))
      };
    })
    .sort((a, b) => b.count - a.count || b.share - a.share || a.cause.localeCompare(b.cause, "nl"))
    .slice(0, 5);
}

function validateMatchedCodes(codes, validRecordCodes) {
  if (!Array.isArray(codes)) return [];
  const seen = new Set();
  return codes
    .map((code) => validRecordCodes.get(normalizeCode(code)))
    .filter(Boolean)
    .filter((code) => {
      const key = normalizeCode(code);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function normalizeCode(value) {
  return String(value || "").trim().toLowerCase();
}

function sanitizeRootCauseField(value) {
  let text = String(value || "").trim();
  if (!text) return "";

  text = text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+/g, " ")
    .trim();

  KNOWLEDGE_SOURCE_DOMAINS.forEach((domain) => {
    const escaped = domain.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`\\(?\\[?${escaped}\\]?\\)?`, "gi"), "");
  });

  return text.replace(/\s+/g, " ").replace(/\s+([.,;:])/g, "$1").trim();
}

function countRootCauseMatches(cause, records) {
  const terms = rootCauseTerms(`${cause.cause || ""} ${cause.evidence || ""}`);
  if (!terms.length) return 0;

  return records.filter((record) => {
    const text = normalizeSearchText(record._rootCauseText);
    const hits = terms.filter((term) => text.includes(term)).length;
    return hits >= Math.min(2, terms.length);
  }).length;
}

function rootCauseTerms(text) {
  const stopWords = new Set([
    "aan",
    "als",
    "bij",
    "dat",
    "de",
    "den",
    "der",
    "door",
    "een",
    "en",
    "er",
    "het",
    "in",
    "is",
    "met",
    "niet",
    "of",
    "om",
    "op",
    "te",
    "tot",
    "van",
    "voor",
    "wat",
    "waardoor",
    "werd",
    "worden",
    "zijn"
  ]);

  return [...new Set(normalizeSearchText(text).split(" ").filter((word) => word.length >= 5 && !stopWords.has(word)))].slice(0, 10);
}

function normalizeSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function toPositiveNumber(value) {
  const number = Number(String(value ?? "").replace("%", "").replace(",", "."));
  return Number.isFinite(number) && number > 0 ? Math.round(number) : 0;
}

function excerpt(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > 220 ? `${clean.slice(0, 217)}...` : clean;
}

function redactedExcerpt(text) {
  return excerpt(redactText(text));
}

function redactText(text) {
  return String(text || "")
    .replace(/\b\d{2}-\d{2}-\d{4}\b/g, "[datum]")
    .replace(/\b[A-Z][a-zà-ÿ]+,\s+[A-Z][a-zà-ÿ]+\b/g, "[naam]")
    .replace(/\b(?:[A-Z]\.\s*){1,3}(?:van|de|den|der|ter|ten|op|aan)?\s*[A-Z][a-zà-ÿ]+\b/g, "[naam]")
    .replace(/\b(mevrouw|meneer|mw\.?|dhr\.?|client|cliënt|bewoner|patient|patiënt|zorgvrager)\s+[A-Z][a-zà-ÿ]+(?:\s+(?:van|de|den|der|ter|ten|op|aan)?\s*[A-Z][a-zà-ÿ]+){0,2}\b/gi, "$1 [naam]")
    .replace(/\b[A-Z][a-zà-ÿ]+\s+(?:van|de|den|der|ter|ten|op|aan)\s+[A-Z][a-zà-ÿ]+\b/g, "[naam]")
    .replace(/\b[A-Z][a-zà-ÿ]+\s+[A-Z][a-zà-ÿ]+\b/g, "[naam]")
    .replace(/\s+/g, " ")
    .trim();
}

function aiText(text, limit = AI_FIELD_TEXT_LIMIT) {
  const clean = redactText(text);
  return clean.length > limit ? `${clean.slice(0, limit - 3)}...` : clean;
}

function severityScore(record) {
  const ernst = String(record.Ernst || "").toLowerCase();
  const kans = String(record["Kans op herhaling"] || "").toLowerCase();
  let score = Number(record._risk || 0);
  if (ernst.includes("redelijk")) score += 2;
  if (ernst.includes("ernstig")) score += 4;
  if (kans.includes("groot")) score += 2;
  if (record.Schade === "Ja") score += 1;
  return score;
}

function analyze(records, label = "Alle meldingen") {
  const textCauses = keywordInsights(records);
  const causes = textCauses.slice(0, 8);
  const improvementActions = improvementActionInsights(records);
  const factors = factorCounts(records).filter((group) => group.count > 0);
  const highRisk = [...records].sort((a, b) => severityScore(b) - severityScore(a)).slice(0, 5);
  const repeatRisk = countBy(records, "Kans op herhaling");
  const severity = countBy(records, "Ernst");
  const dominantCause = causes[0]?.cause || "Geen duidelijk dominant tekstpatroon";

  return {
    label,
    total: records.length,
    narrative: buildNarrative(label, records, causes, factors),
    rootCauses: causes.slice(0, 5),
    factors,
    solutions: improvementActions.map((item) => ({
        title: `${item.title} (${item.count} melding${item.count === 1 ? "" : "en"})`,
        action: item.action
      })),
    sourceTips: [],
    highRisk: highRisk.map((record) => ({
      code: record.Code,
      type: record["Type gebeurtenis"] || record.Meldroute,
      date: record._dateLabel,
      ernst: record.Ernst || "Onbekend",
      kans: record["Kans op herhaling"] || "Onbekend",
      summary: excerpt(record._text)
    })),
    distributions: { repeatRisk, severity },
    dominantCause
  };
}

function pendingAiAnalysis(records, label = "Alle meldingen") {
  return {
    label,
    total: records.length,
    narrative:
      records.length === 0
        ? `Voor ${label} zijn geen meldingen gevonden.`
        : "AI analyseert de geselecteerde meldingen. De grafieken zijn al bijgewerkt; kernoorzaken en oplossingsrichtingen volgen zo.",
    rootCauses: [],
    factors: [],
    solutions: [],
    sourceTips: [],
    highRisk: [],
    distributions: { repeatRisk: [], severity: [] },
    dominantCause: "",
    aiProvider: records.length === 0 ? "empty" : "pending"
  };
}

async function analyzeWithAi(records, label = "Alle meldingen") {
  const fallback = analyze(records, label);
  if (!OPENAI_API_KEY || records.length === 0) {
    return {
      ...fallback,
      aiProvider: OPENAI_API_KEY ? "local" : "local-no-key"
    };
  }

  try {
    const ai = await askOpenAiForAnalysis(records, label, fallback);
    const rootCauses =
      Array.isArray(ai.rootCauses) && ai.rootCauses.length
        ? enrichAiRootCauses(ai.rootCauses, records, fallback.rootCauses)
        : fallback.rootCauses;
    return {
      ...fallback,
      narrative: ai.narrative || fallback.narrative,
      rootCauses,
      solutions: Array.isArray(ai.solutions) && ai.solutions.length ? normalizeAiSolutions(ai.solutions) : fallback.solutions,
      sourceTips: [],
      sourceTipsStatus: "pending",
      dominantCause: rootCauses[0]?.cause || fallback.dominantCause,
      aiProvider: "openai"
    };
  } catch (error) {
    return {
      ...fallback,
      narrative: `${fallback.narrative} OpenAI kon deze analyse nu niet aanvullen; lokale analyse is gebruikt.`,
      aiProvider: "local-error",
      aiError: error.message
    };
  }
}

function normalizeAiSolutions(solutions) {
  return solutions.map((solution) => ({
    ...solution,
    title: String(solution.title || "Oplossingsrichting").trim(),
    action: cleanVisibleSolutionText(solution.action),
    impactScore: normalizeImpactScore(solution.impactScore),
    impactReason: cleanVisibleSolutionText(solution.impactReason)
  }));
}

function cleanVisibleSolutionText(value) {
  return String(value || "")
    .replace(/\bAction strength\s*:\s*(sterk|tussen|zwak|strong|medium|weak)\b\.?/gi, "")
    .replace(/\bMaatregelsterkte\s*:\s*(sterk|tussensterk|tussen|zwak)\b\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeImpactScore(value) {
  const number = Number(String(value ?? "").replace(",", "."));
  if (!Number.isFinite(number)) return 3;
  return Math.max(1, Math.min(5, Math.round(number)));
}

async function askOpenAiForAnalysis(records, label, fallback) {
  if (records.length <= AI_ANALYSIS_BATCH_SIZE) {
    return askOpenAiForAnalysisBatch(records, label, fallback);
  }

  return askOpenAiForChunkedAnalysis(records, label, fallback);
}

async function askOpenAiForChunkedAnalysis(records, label, fallback) {
  const chunks = chunkRecords(records, AI_ANALYSIS_BATCH_SIZE);
  const chunkAnalyses = await mapWithConcurrency(chunks, AI_ANALYSIS_CONCURRENCY, async (chunk, index) => {
    const chunkLabel = `${label} - analyseblok ${index + 1}/${chunks.length}`;
    const chunkFallback = analyze(chunk, chunkLabel);

    try {
      const ai = await askOpenAiForAnalysisBatch(chunk, chunkLabel, chunkFallback);
      const rootCauses = Array.isArray(ai.rootCauses) && ai.rootCauses.length
        ? enrichAiRootCauses(ai.rootCauses, chunk, chunkFallback.rootCauses)
        : chunkFallback.rootCauses;
      return {
        ...chunkFallback,
        ...ai,
        rootCauses,
        solutions: Array.isArray(ai.solutions) && ai.solutions.length ? normalizeAiSolutions(ai.solutions) : chunkFallback.solutions
      };
    } catch {
      return chunkFallback;
    }
  });

  return synthesizeChunkAnalyses(records, label, fallback, chunkAnalyses);
}

function chunkRecords(records, size) {
  const chunks = [];
  for (let index = 0; index < records.length; index += size) {
    chunks.push(records.slice(index, index + size));
  }
  return chunks;
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

async function synthesizeChunkAnalyses(records, label, fallback, chunkAnalyses) {
  const mergedFallback = mergeChunkAnalyses(records, label, fallback, chunkAnalyses);

  try {
    const ai = await askOpenAiForAnalysisSynthesis(records, label, mergedFallback, chunkAnalyses);
    const rootCauses = Array.isArray(ai.rootCauses) && ai.rootCauses.length
      ? enrichAiRootCauses(ai.rootCauses, records, mergedFallback.rootCauses)
      : mergedFallback.rootCauses;
    return {
      ...mergedFallback,
      narrative: ai.narrative || mergedFallback.narrative,
      rootCauses,
      solutions: Array.isArray(ai.solutions) && ai.solutions.length ? normalizeAiSolutions(ai.solutions) : mergedFallback.solutions,
      sourceTips: []
    };
  } catch {
    return mergedFallback;
  }
}

function mergeChunkAnalyses(records, label, fallback, chunkAnalyses) {
  const total = Math.max(records.length, 1);
  const causes = new Map();

  chunkAnalyses.forEach((analysis) => {
    (analysis.rootCauses || []).forEach((cause) => {
      const key = normalizeCauseKey(cause.cause);
      if (!key) return;
      const existing = causes.get(key) || {
        cause: cause.cause,
        evidence: cause.evidence,
        matchedCodes: [],
        count: 0,
        share: 0
      };
      existing.evidence = existing.evidence || cause.evidence;
      existing.matchedCodes.push(...(Array.isArray(cause.matchedCodes) ? cause.matchedCodes : []));
      existing.count += Number(cause.count || 0);
      causes.set(key, existing);
    });
  });

  const validRecordCodes = new Map(records.map((record) => [normalizeCode(record.Code), String(record.Code || "").trim()]).filter(([key]) => key));
  const rootCauses = [...causes.values()]
    .map((cause) => {
      const matchedCodes = validateMatchedCodes(cause.matchedCodes, validRecordCodes);
      const count = matchedCodes.length || cause.count;
      return {
        ...cause,
        matchedCodes,
        count,
        share: Math.round((count / total) * 100)
      };
    })
    .sort((a, b) => b.count - a.count || b.share - a.share || a.cause.localeCompare(b.cause, "nl"))
    .slice(0, 5);

  const solutions = chunkAnalyses.flatMap((analysis) => analysis.solutions || []).slice(0, 8);

  return {
    ...fallback,
    narrative: `${label}: in deze selectie zijn ${records.length} meldingen bekeken. De analyse zoekt naar terugkerende situaties: wat gebeurt vaker, waar wordt het werk lastig, en waar kan het team het meeste van leren? ${fallback.narrative}`,
    rootCauses: rootCauses.length ? rootCauses : fallback.rootCauses,
    solutions: solutions.length ? solutions : fallback.solutions,
    sourceTips: []
  };
}

function normalizeCauseKey(value) {
  return normalizeSearchText(value)
    .split(" ")
    .filter((word) => word.length >= 5)
    .slice(0, 6)
    .join(" ");
}

async function askOpenAiForAnalysisBatch(records, label, fallback) {
  const payload = {
    model: OPENAI_MODEL,
    input: [
      {
        role: "system",
        content: ANALYSIS_SYSTEM_PROMPT
      },
      {
        role: "user",
        content: JSON.stringify({
          opdracht: ANALYSIS_TASK_PROMPT,
          jsonSchema: {
            narrative:
              "4-6 korte B1-zinnen in het Nederlands: wat valt op, waarom is dat belangrijk, wat merkt de praktijk hiervan, en wat kan het team hiervan leren. Verhalend, warm, uitnodigend en zonder vakjargon.",
            rootCauses: [
              {
                cause: "scherpe systeemgerichte kernoorzaak",
                matchedCodes: ["meldingcode-1", "meldingcode-2"],
                count: 0,
                share: 0,
                evidence: "korte oorzaak -> effect -> incident onderbouwing op basis van omschrijving/kernoorzaak"
              }
            ],
            solutions: [
              {
                title: "gekoppelde kernoorzaak of verbeteractie",
                action: "concrete SMART-maatregel met eigenaarstype, evaluatiemoment en meetindicator, zonder action-strength-label",
                impactScore: 4,
                impactReason: "korte uitleg waarom deze maatregel naar verwachting veel of weinig verbetering oplevert"
              }
            ],
            sourceTips: []
          },
          toegestaneBronnen: KNOWLEDGE_SOURCE_DOMAINS,
          siteQuery: KNOWLEDGE_SITE_QUERY,
          selectie: label,
          totaal: records.length,
          lokaleTekstpatronen: rootCauseSignalPromptItems(fallback.rootCauses),
          lokaleVerbeteracties: improvementActionInsights(records),
          adviesStijlVoorbeelden: ADVICE_STYLE_EXAMPLES,
          meldingen: records.map((record) => ({
            code: record.Code,
            type: record["Type gebeurtenis"] || record.Meldroute,
            omschrijving: aiText(firstAvailable(record, ROOT_CAUSE_DESCRIPTION_FIELDS)),
            kernoorzaak: aiText(firstAvailable(record, ROOT_CAUSE_ANSWER_FIELDS)),
            verbeteractie: aiText(record.Verbeteracties, 420)
          }))
        })
      }
    ],
    temperature: 0.2
  };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenAI API ${response.status}: ${detail.slice(0, 220)}`);
  }

  const data = await response.json();
  const text = extractOpenAiText(data);
  return parseJsonFromModel(text);
}

async function askOpenAiForAnalysisSynthesis(records, label, fallback, chunkAnalyses) {
  const payload = {
    model: OPENAI_MODEL,
    input: [
      {
        role: "system",
        content: ANALYSIS_SYSTEM_PROMPT
      },
      {
        role: "user",
        content: JSON.stringify({
          opdracht:
            "Voeg de analyseblokken samen tot één dashboardanalyse. Cluster vergelijkbare kernoorzaken inhoudelijk. Neem matchedCodes over uit de blokken en voeg ze samen per overkoepelende kernoorzaak. Verzin geen meldingcodes. Sorteer rootCauses aflopend op matchedCodes-aantal. Antwoord uitsluitend als JSON met keys narrative, rootCauses, solutions en sourceTips.",
          jsonSchema: {
            narrative: "4-6 korte B1-zinnen over de totale selectie. Verhalend, warm, uitnodigend, leerzaam en zonder vakjargon of analyseblok-taal.",
            rootCauses: [
              {
                cause: "overkoepelende systeemgerichte kernoorzaak",
                matchedCodes: ["code uit analyseblokken"],
                count: 0,
                share: 0,
                evidence: "samenvattende evidence op basis van analyseblokken"
              }
            ],
            solutions: [
              {
                title: "gekoppelde overkoepelende kernoorzaak",
                action: "concrete SMART-maatregel",
                impactScore: 4,
                impactReason: "verwacht verbeterpotentieel"
              }
            ],
            sourceTips: []
          },
          selectie: label,
          totaal: records.length,
          lokaleTekstpatronen: rootCauseSignalPromptItems(fallback.rootCauses),
          lokaleVerbeteracties: improvementActionInsights(records),
          analyseblokken: chunkAnalyses.map((analysis, index) => ({
            blok: index + 1,
            totaal: analysis.total,
            narrative: analysis.narrative,
            rootCauses: (analysis.rootCauses || []).map((cause) => ({
              cause: cause.cause,
              evidence: cause.evidence,
              matchedCodes: cause.matchedCodes || [],
              count: cause.count,
              share: cause.share
            })),
            solutions: (analysis.solutions || []).slice(0, 4)
          }))
        })
      }
    ],
    temperature: 0.2
  };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenAI API ${response.status}: ${detail.slice(0, 220)}`);
  }

  return parseJsonFromModel(extractOpenAiText(await response.json()));
}

async function askOpenAiForSourceTips(analysis, label) {
  if (!OPENAI_API_KEY || !analysis?.rootCauses?.length) {
    return [];
  }

  const payload = {
    model: OPENAI_MODEL,
    input: [
      {
        role: "system",
        content: SOURCE_TIPS_SYSTEM_PROMPT
      },
      {
        role: "user",
        content: JSON.stringify({
          opdracht: SOURCE_TIPS_TASK_PROMPT,
          toegestaneBronnen: KNOWLEDGE_SOURCE_DOMAINS,
          siteQuery: KNOWLEDGE_SITE_QUERY,
          selectie: label,
          rootCauses: analysis.rootCauses,
          solutions: analysis.solutions,
          jsonSchema: {
            sourceTips: [
              {
                cause: "gekoppelde kernoorzaak",
                title: "korte titel",
                tip: "concrete aanvullende tip uit de bron",
                sourceTitle: "naam van bronpagina",
                sourceUrl: "https://..."
              }
            ]
          }
        })
      }
    ],
    tools: [
      {
        type: "web_search",
        search_context_size: "low"
      }
    ],
    tool_choice: "auto",
    include: ["web_search_call.action.sources"],
    temperature: 0.2
  };

  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenAI API ${response.status}: ${detail.slice(0, 220)}`);
  }

  const data = await response.json();
  const parsed = parseJsonFromModel(extractOpenAiText(data));
  return Array.isArray(parsed.sourceTips) ? validateSourceTips(parsed.sourceTips) : [];
}

async function validateSourceTips(tips) {
  const validTips = [];

  for (const tip of tips.slice(0, 6)) {
    const sourceUrl = cleanSourceUrl(tip.sourceUrl);
    if (!sourceUrl || !isAllowedKnowledgeUrl(sourceUrl)) continue;

    const reachableUrl = await reachableUrlOrEmpty(sourceUrl);
    if (!reachableUrl) continue;

    validTips.push({
      ...tip,
      sourceUrl: reachableUrl,
      sourceTitle: tip.sourceTitle || new URL(reachableUrl).hostname
    });

    if (validTips.length >= 4) break;
  }

  return validTips;
}

function cleanSourceUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (!["http:", "https:"].includes(url.protocol)) return "";

    [...url.searchParams.keys()].forEach((key) => {
      if (/^utm_/i.test(key) || /^fbclid$/i.test(key) || /^gclid$/i.test(key)) {
        url.searchParams.delete(key);
      }
    });

    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

function isAllowedKnowledgeUrl(value) {
  try {
    const host = new URL(value).hostname.replace(/^www\./, "");
    return KNOWLEDGE_SOURCE_DOMAINS.some((domain) => {
      const allowed = domain.replace(/^www\./, "");
      return host === allowed || host.endsWith(`.${allowed}`);
    });
  } catch {
    return false;
  }
}

async function reachableUrlOrEmpty(value) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);

  try {
    let response = await fetch(value, {
      method: "HEAD",
      redirect: "follow",
      signal: controller.signal
    });

    if (response.status === 405 || response.status === 403) {
      response = await fetch(value, {
        method: "GET",
        headers: { Range: "bytes=0-2048" },
        redirect: "follow",
        signal: controller.signal
      });
    }

    if (response.ok && isAllowedKnowledgeUrl(response.url)) {
      return cleanSourceUrl(response.url);
    }
  } catch {
    // Laat onbereikbare of geblokkeerde bronnen weg uit het dashboard.
  } finally {
    clearTimeout(timeout);
  }

  return "";
}

function firstAvailable(record, fields) {
  for (const field of fields) {
    if (record[field]) return record[field];
  }
  return "";
}

function rootCauseSignalPromptItems(rootCauses) {
  return rootCauses.map((item) => ({
    cause: item.cause,
    count: item.count,
    share: item.share,
    source: item.source,
    examples: item.examples
  }));
}

function extractOpenAiText(data) {
  if (data.output_text) return data.output_text;
  return (data.output || [])
    .flatMap((item) => item.content || [])
    .map((content) => content.text || "")
    .join("\n")
    .trim();
}

function parseJsonFromModel(text) {
  const cleaned = String(text || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

function buildNarrative(label, records, causes, factors) {
  if (!records.length) return `Voor ${label} zijn geen meldingen gevonden.`;
  const topCause = causes[0];
  const topFactor = factors.sort((a, b) => b.count - a.count)[0];
  const repeat = countBy(records, "Kans op herhaling")[0]?.name || "onbekend";
  const severity = countBy(records, "Ernst")[0]?.name || "onbekend";
  const parts = [
    `${label}: ${records.length} melding${records.length === 1 ? "" : "en"} geselecteerd.`,
    `Uit de omschrijvingen komt vooral ${topCause ? topCause.cause.toLowerCase() : "geen eenduidig tekstpatroon"} naar voren.`,
    `De meest voorkomende ernstinschatting is "${severity}" en de herhalingskans wordt vooral als "${repeat}" beschreven.`
  ];
  if (topFactor) {
    parts.push(`Bij de aangevinkte oorzaakfactoren komt "${topFactor.group}" het sterkst terug.`);
  }
  return parts.join(" ");
}

function summarize(records) {
  return {
    total: records.length,
    source: currentCsvName,
    datasetId: currentDatasetId,
    levels: organizationLevels(records, {}),
    type: countBy(records, "Type gebeurtenis"),
    location: countBy(records, "Locatie"),
    department: countBy(records, "Afdeling"),
    shift: countBy(records, "_shift"),
    severity: countBy(records, "Ernst"),
    repeatRisk: countBy(records, "Kans op herhaling"),
    damage: countBy(records, "Schade"),
    prisma: prismaScores(records),
    status: countBy(records, "Status"),
    riskAverage:
      records.length === 0
        ? 0
        : Math.round((records.reduce((sum, record) => sum + record._risk, 0) / records.length) * 10) / 10
  };
}

function organizationLevels(allRecords, filters = {}) {
  return Object.fromEntries(
    ORG_FIELDS.map((field) => {
      const index = ORG_FIELDS.indexOf(field);
      const relevantFilters = Object.fromEntries(
        Object.entries(filters).filter(([filterField]) => {
          if (!ORG_FIELDS.includes(filterField)) return true;
          return ORG_FIELDS.indexOf(filterField) < index;
        })
      );
      return [field, countBy(filterRecords(allRecords, relevantFilters), field)];
    })
  );
}

function prismaScores(records) {
  return factorCounts(records)
    .map((group) => ({
      ...group,
      share: records.length ? Math.round((group.count / records.length) * 100) : 0
    }))
    .filter((group) => group.count > 0)
    .sort((a, b) => b.count - a.count || a.group.localeCompare(b.group, "nl"));
}

function anonymizedRecords(records) {
  return records.map((record) => ({
    code: record.Code,
    type: record["Type gebeurtenis"] || record.Meldroute,
    locatie: record.Locatie,
    afdeling: record.Afdeling,
    datum: record._dateLabel,
    dienst: record._shift,
    ernst: record.Ernst || "Onbekend",
    kans: record["Kans op herhaling"] || "Onbekend",
    gebeurtenis: redactedExcerpt(record.Gebeurtenis),
    oorzaak: redactedExcerpt(record["Toelichting (kern)oorzaak"]),
    verbeteractie: redactedExcerpt(record.Verbeteracties),
    detail: {
      code: record.Code,
      meldroute: record.Meldroute,
      type: record["Type gebeurtenis"] || record.Meldroute,
      status: record.Status,
      klant: redactText(record.Klant),
      organisatie: redactText(record.Organisatie),
      locatie: redactText(record.Locatie),
      afdeling: redactText(record.Afdeling),
      datum: record._dateLabel,
      tijdstip: record.Incident_Datum_Tijd,
      dienst: record._shift,
      ernst: record.Ernst || "Onbekend",
      kans: record["Kans op herhaling"] || "Onbekend",
      schade: record.Schade || "Onbekend",
      gebeurtenis: redactText(record.Gebeurtenis),
      oorzaak: redactText(record["Toelichting (kern)oorzaak"]),
      toelichtingErnst: redactText(record["Toelichting ernst"]),
      toelichtingHerhaling: redactText(record["Toelichting kans op herhaling"]),
      verbeteractie: redactText(record.Verbeteracties),
      prisma: factorCounts([record])
        .flatMap((group) => group.items.map((item) => `${item.field} (${group.group})`))
        .join(", ")
    }
  }));
}

async function chatResponse(question, records, currentFilters) {
  const q = question.toLowerCase();
  let scoped = records;
  const filters = { ...currentFilters };

  if (!filters["Type gebeurtenis"]) {
    for (const type of countBy(records, "Type gebeurtenis").map((item) => item.name)) {
      if (type && q.includes(type.toLowerCase())) filters["Type gebeurtenis"] = type;
    }
  }

  if (!filters._shift) {
    for (const shift of ["Ochtend", "Middag", "Avond", "Nacht"]) {
      if (q.includes(shift.toLowerCase())) filters._shift = shift;
    }
  }

  scoped = filterRecords(records, filters);
  const result = analyze(scoped, describeFilters(filters));

  if (OPENAI_API_KEY) {
    try {
      return await askOpenAiForChat(question, scoped, filters, result);
    } catch (error) {
      return `${localChatAnswer(q, result)}\n\nOpenAI kon de chatvraag nu niet beantwoorden; lokale analyse is gebruikt.`;
    }
  }

  return localChatAnswer(q, result);
}

function localChatAnswer(q, result) {
  if (/oploss|actie|verbeter|maatregel|advies/.test(q)) {
    return [
      result.narrative,
      "Mijn advies als kwaliteitsadviseur:",
      ...result.solutions.slice(0, 4).map((item) => `- ${item.action}`)
    ].join("\n");
  }

  if (/oorzaak|waarom|root|kern/.test(q)) {
    return [
      result.narrative,
      "Waarschijnlijke kernoorzaken:",
      ...result.rootCauses.slice(0, 5).map((item) => `- ${item.cause}: ${item.count} melding(en), ${item.share}% van deze selectie.`)
    ].join("\n");
  }

  if (/risico|ernst|herhaling|prioriteit/.test(q)) {
    return [
      result.narrative,
      "Hoogste prioriteit op basis van ernst, herhalingskans en risicofactor:",
      ...result.highRisk.slice(0, 4).map((item) => `- #${item.code}: ${item.type}, ernst ${item.ernst}, kans ${item.kans}.`)
    ].join("\n");
  }

  return [
    result.narrative,
    `Ik zie vooral "${result.dominantCause.toLowerCase()}". Vraag bijvoorbeeld door op oorzaken, oplossingen, herhalingskans of een incidenttype zoals medicatie.`,
    ...result.rootCauses.slice(0, 3).map((item) => `- ${item.cause}: ${item.count} melding(en).`)
  ].join("\n");
}

async function askOpenAiForChat(question, records, filters, analysis) {
  const isRootCauseQuestion = /oorzaak|waarom|root|kern/.test(question.toLowerCase());
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      input: [
        {
          role: "system",
          content:
            "Je bent een Nederlandse kwaliteitsadviseur en data-analist. Beantwoord vragen uitsluitend over de geselecteerde incidentdata en neem het meegegeven selectieAantal als totaal van de selectie. Noem nooit namen of andere persoonsgegevens van cliënten, medewerkers of betrokkenen, ook niet als ze in de data staan. Gebruik neutrale woorden zoals client, medewerker of betrokkene. Als de vraag over root causes of kernoorzaken gaat, gebruik dan uitsluitend de velden omschrijving en kernoorzaak als inhoudelijke bron. Baseer conclusies op de meegegeven data, benoem onzekerheid, en geef concrete vervolgstappen."
        },
        {
          role: "user",
          content: JSON.stringify({
            vraag: question,
            filters,
            selectieAantal: records.length,
            analyse: analysis,
            meldingen: records.slice(0, 45).map((record) => ({
              code: record.Code,
              type: record["Type gebeurtenis"] || record.Meldroute,
              ernst: record.Ernst || "Onbekend",
              kans: record["Kans op herhaling"] || "Onbekend",
              omschrijving: aiText(firstAvailable(record, ROOT_CAUSE_DESCRIPTION_FIELDS)),
              kernoorzaak: aiText(firstAvailable(record, ROOT_CAUSE_ANSWER_FIELDS)),
              verbeteracties: isRootCauseQuestion ? undefined : aiText(record.Verbeteracties, 420)
            }))
          })
        }
      ],
      temperature: 0.2
    })
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`OpenAI API ${response.status}: ${detail.slice(0, 220)}`);
  }

  return extractOpenAiText(await response.json());
}

function describeFilters(filters) {
  const active = Object.entries(filters).filter(([, value]) => value);
  if (!active.length) return "Alle meldingen";
  return active.map(([field, value]) => `${field.replace(/^_/, "")}: ${value}`).join(", ");
}

function json(res, data) {
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function notFound(res) {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Niet gevonden");
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/reset" && req.method === "POST") {
      const records = resetDataset();
      const summary = summarize(records);
      summary.levels = organizationLevels(records, {});
      json(res, { filters: {}, summary, analysis: pendingAiAnalysis(records), records: [] });
      return;
    }

    const records = await loadRecords();

    if (url.pathname === "/api/summary") {
      const summary = summarize(records);
      summary.levels = organizationLevels(records, {});
      json(res, { summary, analysis: pendingAiAnalysis(records), records: anonymizedRecords(records) });
      return;
    }

    if (url.pathname === "/api/upload-csv" && req.method === "POST") {
      const chunks = [];
      req.on("data", (chunk) => {
        chunks.push(chunk);
      });
      req.on("end", () => {
        try {
          const filename = decodeURIComponent(req.headers["x-file-name"] || "upload.csv");
          const uploadedRecords = loadUploadedCsv(Buffer.concat(chunks), filename);
          const summary = summarize(uploadedRecords);
          summary.levels = organizationLevels(uploadedRecords, {});
          json(res, { filters: {}, summary, analysis: pendingAiAnalysis(uploadedRecords), records: anonymizedRecords(uploadedRecords) });
        } catch (error) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
      return;
    }

    if (url.pathname === "/api/selection") {
      const filters = Object.fromEntries([...url.searchParams.entries()].filter(([, value]) => value));
      const scoped = filterRecords(records, filters);
      const summary = summarize(scoped);
      summary.levels = organizationLevels(records, filters);
      json(res, {
        filters,
        summary,
        analysis: pendingAiAnalysis(scoped, describeFilters(filters)),
        records: anonymizedRecords(scoped)
      });
      return;
    }

    if (url.pathname === "/api/ai-analysis" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}");
        if (payload.datasetId && payload.datasetId !== currentDatasetId) {
          res.writeHead(409, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "Deze AI-analyse hoort bij een vorige dataset en is genegeerd." }));
          return;
        }
        const filters = payload.filters || {};
        const scoped = filterRecords(records, filters);
        analyzeWithAi(scoped, describeFilters(filters))
          .then((analysis) => json(res, { analysis, datasetId: currentDatasetId }))
          .catch((error) => {
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: error.message }));
          });
      });
      return;
    }

    if (url.pathname === "/api/source-tips" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}");
        if (payload.datasetId && payload.datasetId !== currentDatasetId) {
          res.writeHead(409, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "Deze brontips horen bij een vorige dataset en zijn genegeerd." }));
          return;
        }
        const filters = payload.filters || {};
        const label = describeFilters(filters);
        askOpenAiForSourceTips(payload.analysis || {}, label)
          .then((sourceTips) => json(res, { sourceTips, datasetId: currentDatasetId }))
          .catch((error) => {
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: error.message }));
          });
      });
      return;
    }

    if (url.pathname === "/api/chat" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        const payload = JSON.parse(body || "{}");
        if (payload.datasetId && payload.datasetId !== currentDatasetId) {
          res.writeHead(409, { "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ error: "Deze chatvraag hoort bij een vorige dataset en is genegeerd." }));
          return;
        }
        chatResponse(String(payload.question || ""), records, payload.filters || {})
          .then((answer) => json(res, { answer: redactText(answer), datasetId: currentDatasetId }))
          .catch((error) => {
            res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: error.message }));
          });
      });
      return;
    }

    const filePath = url.pathname === "/" ? "/index.html" : url.pathname;
    const safePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, "");
    const absolute = path.join(__dirname, "public", safePath);
    const ext = path.extname(absolute);
    const type =
      ext === ".js"
        ? "text/javascript; charset=utf-8"
        : ext === ".css"
          ? "text/css; charset=utf-8"
          : ext === ".svg"
            ? "image/svg+xml; charset=utf-8"
            : "text/html; charset=utf-8";
    const content = await readFile(absolute);
    res.writeHead(200, { "Content-Type": type });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      notFound(res);
      return;
    }
    res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: error.message }));
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`TriasWeb incident dashboard: http://127.0.0.1:${PORT}`);
  console.log(`CSV: ${CSV_PATH || "nog niet geladen"}`);
});
