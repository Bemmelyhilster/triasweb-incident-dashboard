import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
await loadDotEnv(path.join(__dirname, ".env"));

const PORT = Number(process.env.PORT || 4173);
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const CSV_PATH =
  process.env.CSV_PATH ||
  "/Users/pimhumanaize/Documents/GitHub/Triaspect/Meld_een_(bijna-)incident_export_28-4-2026.csv";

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
    pattern: /\b(afleid|onderbreking|oproep|onverwacht|huiskamer|niet opgemerkt)\b/i,
    solution:
      "Maak onderbrekingen expliciet: pauzeer het proces, hervat met een korte herstartcheck en teken pas af na feitelijke afronding."
  },
  {
    id: "Werkdruk en personeelskrapte",
    pattern: /\b(tijdsdruk|drukke|personeelskrapte|werkdruk|haast|bezetting)\b/i,
    solution:
      "Plan risicomomenten met extra capaciteit of taakverdeling, en bescherm kritieke controles tegen ad-hoc taken."
  },
  {
    id: "Ontbrekende dubbele controle",
    pattern: /\b(dubbele controle|tweede medewerker|zelfstandig|niet.*gecontroleerd|controle.*overgeslagen)\b/i,
    solution:
      "Maak dubbele controle zichtbaar in het werkproces met reminders, escalatie bij ontbreken van controle en periodieke steekproeven."
  },
  {
    id: "Registratie en aftekenen",
    pattern: /\b(afgetekend|registratie|registratiesysteem|genoteerd|dossier|aftekening)\b/i,
    solution:
      "Koppel registratie aan het moment van handelen: geen losse eindcontrole als primaire borging, maar directe digitale vastlegging."
  },
  {
    id: "Protocolkennis en naleving",
    pattern: /\b(protocol|werkinstructie|afspraak|verplicht|procedure|scholing|training)\b/i,
    solution:
      "Herijk het protocol in teamoverleg met casuistiek, en toets of medewerkers weten wat verplicht is in uitzonderingssituaties."
  },
  {
    id: "Overdracht en communicatie",
    pattern: /\b(overdracht|communicatie|besproken|team|overleg|melding)\b/i,
    solution:
      "Gebruik een vaste overdrachtsvraag voor openstaande risico's en leg acties met eigenaar en eindtijd vast."
  },
  {
    id: "Clientgebonden risico",
    pattern: /\b(client|mevrouw|meneer|bloedsuiker|bloeddruk|pijn|onrustig|niet fit)\b/i,
    solution:
      "Vertaal clientgebonden risico naar concrete observatiepunten en maak duidelijk wanneer opschaling nodig is."
  }
];

let cachedRecords;
let currentCsvName = path.basename(CSV_PATH);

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
  const buffer = await readFile(CSV_PATH);
  cachedRecords = parseCsv(buffer.toString("latin1"));
  return cachedRecords;
}

function loadUploadedCsv(buffer, filename = "upload.csv") {
  const records = parseCsv(buffer.toString("latin1"));
  if (!records.length) {
    throw new Error("Het CSV-bestand bevat geen meldingen.");
  }
  cachedRecords = records;
  currentCsvName = filename;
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
      solution: keyword.solution,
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

function categoryInsights(records) {
  const total = Math.max(records.length, 1);
  return Object.entries(CAUSE_GROUPS)
    .flatMap(([group, fields]) =>
      fields.map((field) => {
        const matches = records.filter((record) => selected(record[field]));
        return {
          cause: `${field} (${group})`,
          count: matches.length,
          share: Math.round((matches.length / total) * 100),
          solution: solutionForCategory(group, field),
          source: "score",
          examples: matches.slice(0, 3).map((record) => ({
            code: record.Code,
            type: record["Type gebeurtenis"] || record.Meldroute,
            text: excerpt(record._text)
          }))
        };
      })
    )
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count || a.cause.localeCompare(b.cause, "nl"));
}

function solutionForCategory(group, field) {
  const specific = {
    Overdracht: "Maak overdracht concreet met een vaste risicovraag, eigenaar, deadline en terugkoppeling op openstaande acties.",
    Protocollen: "Controleer of het protocol in de praktijk uitvoerbaar is en bespreek afwijkingen met korte casuistiek in het team.",
    "Communicatie schriftelijk/mondeling":
      "Leg kritieke informatie op één herkenbare plek vast en gebruik mondelinge overdracht alleen met expliciete bevestiging.",
    Dossiervoering: "Verklein variatie in registratie door verplichte velden, korte controles en periodieke dossiersteekproeven.",
    Planning: "Bescherm risicovolle processtappen in de planning en voorkom dat ze samenvallen met piekdrukte.",
    Bediening: "Controleer of bediening van systemen of hulpmiddelen eenduidig is en oefen foutgevoelige stappen kort in.",
    Apparatuur: "Maak storingen, beschikbaarheid en gebruiksinstructies zichtbaar in een vaste controlecyclus.",
    Hulpmiddelen: "Borg dat het juiste hulpmiddel beschikbaar, bekend en passend is bij de situatie.",
    Deskundigheid: "Richt scholing op de concrete handeling waar het misging en toets of medewerkers die zelfstandig kunnen toepassen.",
    Ervaring: "Koppel minder ervaren medewerkers tijdelijk aan een duidelijke buddy of controleafspraak.",
    "Ingewerkt zijn": "Maak inwerken taakgericht: pas loslaten na aantoonbaar beheersen van kritieke processtappen.",
    Zorgvuldigheid: "Gebruik korte stop-checks op risicomomenten en laat medewerkers afwijkingen direct vastleggen.",
    Oplettendheid: "Verminder afleiding rond kritieke taken en werk met een herstartcheck na onderbrekingen.",
    "Ervaren werkdruk": "Herontwerp het piekmoment: verdeel taken, stel prioriteiten en maak escalatie bij te hoge druk normaal.",
    Veiligheidscultuur: "Maak melden en aanspreken laagdrempelig door teamreflectie zonder schuldvraag en met zichtbare opvolging.",
    "Fysieke conditie": "Vertaal lichamelijke risico's naar concrete observaties, preventieve maatregelen en tijdige opschaling.",
    "Psychische conditie": "Leg signaleringsafspraken vast en stem begeleiding af op bekende spannings- of ontregelingspatronen.",
    "Therapietrouw (cliënt houdt zich niet aan afspraken met arts)":
      "Maak afspraken begrijpelijk, controleer naleving actief en betrek arts of netwerk bij terugkerende afwijkingen.",
    Autonomie: "Weeg autonomie expliciet tegen veiligheid en leg vast welke risico's acceptabel zijn en welke niet."
  };

  if (specific[field]) return specific[field];
  if (group === "Organisatorisch") return "Verduidelijk procesafspraken, verantwoordelijkheden en overdrachtsmomenten voor deze categorie.";
  if (group === "Technisch") return "Controleer techniek, hulpmiddelen en instructies op beschikbaarheid, begrijpelijkheid en foutgevoeligheid.";
  if (group === "Medewerker") return "Ondersteun medewerkers met gerichte scholing, feedback en werkafspraken rond deze risicofactor.";
  return "Maak clientgebonden risico's concreet in signalering, begeleiding en tijdige opschaling.";
}

function excerpt(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length > 220 ? `${clean.slice(0, 217)}...` : clean;
}

function redactText(text) {
  return String(text || "")
    .replace(/\b\d{2}-\d{2}-\d{4}\b/g, "[datum]")
    .replace(/\b[A-Z][a-zà-ÿ]+,\s+[A-Z][a-zà-ÿ]+\b/g, "[naam]")
    .replace(/\b(mevrouw|meneer)\s+[A-Z][a-zà-ÿ]+\b/gi, "$1 [naam]")
    .replace(/\s+/g, " ")
    .trim();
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
    solutions: causes.slice(0, 5).map((cause) => ({ title: cause.cause, action: cause.solution })),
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
    return {
      ...fallback,
      narrative: ai.narrative || fallback.narrative,
      rootCauses: Array.isArray(ai.rootCauses) && ai.rootCauses.length ? ai.rootCauses : fallback.rootCauses,
      solutions: Array.isArray(ai.solutions) && ai.solutions.length ? ai.solutions : fallback.solutions,
      dominantCause: ai.rootCauses?.[0]?.cause || fallback.dominantCause,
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

async function askOpenAiForAnalysis(records, label, fallback) {
  const payload = {
    model: OPENAI_MODEL,
    input: [
      {
        role: "system",
        content:
          "Je bent een Nederlandse kwaliteitsadviseur en data-analist in zorgincidenten. Analyseer root causes uitsluitend uit de velden omschrijving en kernoorzaak. Gebruik geen PRISMA x-scores, verbeteracties, ernst, kans of impact als bron voor root causes. Geef praktische root causes en oplossingsrichtingen. Vermijd persoonsgegevens."
      },
      {
        role: "user",
        content: JSON.stringify({
          opdracht:
            "Destilleer kernoorzaken en oplossingsrichtingen uitsluitend uit de velden omschrijving en kernoorzaak. Gebruik geen PRISMA x-scores, ernst, kans, impact of verbeteracties als bron voor root causes. Antwoord uitsluitend als JSON met keys narrative, rootCauses en solutions.",
          jsonSchema: {
            narrative: "korte samenvatting in het Nederlands",
            rootCauses: [{ cause: "naam", count: 0, share: 0, evidence: "korte onderbouwing uit patronen" }],
            solutions: [{ title: "gekoppelde oorzaak", action: "concrete verbetermaatregel" }]
          },
          selectie: label,
          totaal: records.length,
          lokaleTekstpatronen: fallback.rootCauses,
          meldingen: records.slice(0, 45).map((record) => ({
            code: record.Code,
            type: record["Type gebeurtenis"] || record.Meldroute,
            ernst: record.Ernst || "Onbekend",
            kans: record["Kans op herhaling"] || "Onbekend",
            omschrijving: redactText(firstAvailable(record, ROOT_CAUSE_DESCRIPTION_FIELDS)),
            kernoorzaak: redactText(firstAvailable(record, ROOT_CAUSE_ANSWER_FIELDS))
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

function firstAvailable(record, fields) {
  for (const field of fields) {
    if (record[field]) return record[field];
  }
  return "";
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
    gebeurtenis: excerpt(record.Gebeurtenis),
    oorzaak: excerpt(record["Toelichting (kern)oorzaak"]),
    verbeteractie: excerpt(record.Verbeteracties)
  }));
}

async function chatResponse(question, records, currentFilters) {
  const q = question.toLowerCase();
  let scoped = records;
  const filters = { ...currentFilters };

  for (const type of countBy(records, "Type gebeurtenis").map((item) => item.name)) {
    if (type && q.includes(type.toLowerCase())) filters["Type gebeurtenis"] = type;
  }
  for (const shift of ["Ochtend", "Middag", "Avond", "Nacht"]) {
    if (q.includes(shift.toLowerCase())) filters._shift = shift;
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
            "Je bent een Nederlandse kwaliteitsadviseur en data-analist. Beantwoord vragen over de geselecteerde incidentdata. Als de vraag over root causes of kernoorzaken gaat, gebruik dan uitsluitend de velden omschrijving en kernoorzaak als inhoudelijke bron. Baseer conclusies op de meegegeven data, benoem onzekerheid, en geef concrete vervolgstappen. Vermijd persoonsgegevens."
        },
        {
          role: "user",
          content: JSON.stringify({
            vraag: question,
            filters,
            analyse: analysis,
            meldingen: records.slice(0, 45).map((record) => ({
              code: record.Code,
              type: record["Type gebeurtenis"] || record.Meldroute,
              ernst: record.Ernst || "Onbekend",
              kans: record["Kans op herhaling"] || "Onbekend",
              omschrijving: redactText(firstAvailable(record, ROOT_CAUSE_DESCRIPTION_FIELDS)),
              kernoorzaak: redactText(firstAvailable(record, ROOT_CAUSE_ANSWER_FIELDS)),
              verbeteracties: isRootCauseQuestion ? undefined : redactText(record.Verbeteracties)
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
    const records = await loadRecords();

    if (url.pathname === "/api/summary") {
      const summary = summarize(records);
      summary.levels = organizationLevels(records, {});
      json(res, { summary, analysis: analyze(records), records: anonymizedRecords(records) });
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
          json(res, { filters: {}, summary, analysis: analyze(uploadedRecords), records: anonymizedRecords(uploadedRecords) });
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
        analysis: analyze(scoped, describeFilters(filters)),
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
        const filters = payload.filters || {};
        const scoped = filterRecords(records, filters);
        analyzeWithAi(scoped, describeFilters(filters))
          .then((analysis) => json(res, { analysis }))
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
        chatResponse(String(payload.question || ""), records, payload.filters || {})
          .then((answer) => json(res, { answer }))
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
      ext === ".js" ? "text/javascript; charset=utf-8" : ext === ".css" ? "text/css; charset=utf-8" : "text/html; charset=utf-8";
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
  console.log(`CSV: ${CSV_PATH}`);
});
