let state = {
  filters: {},
  records: [],
  summary: null,
  analysis: null
};
let analysisRequestId = 0;
const ORG_FIELDS = ["Klant", "Organisatie", "Locatie", "Afdeling"];
const CHART_COLORS = ["#188d54", "#3976ee", "#d88f1f", "#db376b", "#6f7a75", "#74d68a", "#8c6ee8", "#2f9ca0"];

const $ = (selector) => document.querySelector(selector);

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    let message = `Serverfout: ${response.status}`;
    try {
      const payload = await response.json();
      if (payload.error) message = payload.error;
    } catch {
      // Houd de standaardmelding als de server geen JSON teruggeeft.
    }
    throw new Error(message);
  }
  return response.json();
}

function setText(id, value) {
  $(id).textContent = value;
}

function count(summary, field, value) {
  const item = summary[field]?.find((entry) => entry.name === value);
  return item?.count || 0;
}

function render(data) {
  state = { ...state, ...data };
  const { summary, analysis, records, filters } = state;
  const activeLabel = describeFilters(filters);
  const pending = isAnalysisPending(analysis);

  setText("#selectionBadge", activeLabel);
  setText("#recordCount", `${analysis.total} melding${analysis.total === 1 ? "" : "en"}`);
  $("#narrative").classList.remove("analysis-thinking");
  setText("#narrative", analysis.narrative);
  setText("#kpiTotal", summary.total);
  setText("#kpiDamage", count(summary, "damage", "Ja"));
  setText("#kpiRepeat", count(summary, "repeatRisk", "De kans is best groot"));
  setText("#csvSource", summary.source || "Huidige export");

  renderOrgFilters(summary.levels || {});
  renderChart("#typeChart", summary.type, "Type gebeurtenis");
  renderDonutChart("#shiftChart", summary.shift, "_shift");
  renderDonutChart("#severityChart", summary.severity, "Ernst");
  renderPrismaRadar(summary.prisma || []);
  renderPrismaScores(summary.prisma || []);
  renderRootCauses(analysis.rootCauses, pending);
  renderSolutions(analysis.solutions, pending, analysis);
  renderSourceTips(analysis.sourceTips || [], pending || analysis.sourceTipsStatus === "pending", analysis.sourceTipsStatus);
  renderTable(records);
}

function isAnalysisPending(analysis) {
  return analysis?.aiProvider === "pending";
}

function renderOrgFilters(levels) {
  ORG_FIELDS.forEach((field) => {
    const select = document.querySelector(`[data-org-field="${field}"]`);
    if (!select) return;
    const selected = state.filters?.[field] || "";
    const rows = levels[field] || [];
    select.innerHTML = [
      `<option value="">Alle ${field.toLowerCase()}</option>`,
      ...rows.map((row) => `<option value="${escapeHtml(row.name)}">${escapeHtml(row.name)} (${row.count})</option>`)
    ].join("");
    select.value = selected;
  });
}

function describeFilters(filters = {}) {
  const active = Object.entries(filters).filter(([, value]) => value);
  if (!active.length) return "Alle meldingen";
  return active.map(([field, value]) => `${field.replace(/^_/, "")}: ${value}`).join(", ");
}

function renderDonutChart(selector, rows, field) {
  const root = $(selector);
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  const radius = 42;
  const center = 52;
  const circumference = Math.PI * 2 * radius;
  let offset = 0;
  const slices = rows.slice(0, 6).map((row, index) => {
    const length = total ? (row.count / total) * circumference : 0;
    const dash = `${Math.max(0, length - 1)} ${circumference}`;
    const currentOffset = -offset;
    offset += length;
    const active = state.filters?.[field] === row.name ? " is-active" : "";
    return `
      <circle
        class="donut-slice${active}"
        cx="${center}"
        cy="${center}"
        r="${radius}"
        fill="none"
        stroke="${CHART_COLORS[index % CHART_COLORS.length]}"
        stroke-width="16"
        stroke-dasharray="${dash}"
        stroke-dashoffset="${currentOffset}"
        data-field="${escapeHtml(field)}"
        data-value="${escapeHtml(row.name)}"
      />
    `;
  });
  const legend = rows
    .slice(0, 6)
    .map((row, index) => {
      const share = total ? Math.round((row.count / total) * 100) : 0;
      const active = state.filters?.[field] === row.name ? " active" : "";
      return `
        <button class="chart-legend${active}" type="button" data-field="${escapeHtml(field)}" data-value="${escapeHtml(row.name)}">
          <i style="background:${CHART_COLORS[index % CHART_COLORS.length]}"></i>
          <span title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</span>
          <strong>${row.count}</strong>
          <em>${share}%</em>
        </button>
      `;
    })
    .join("");

  root.innerHTML = `
    <div class="donut-wrap">
      <svg viewBox="0 0 104 104" role="img" aria-label="${escapeHtml(field)} verdeling">
        <circle cx="${center}" cy="${center}" r="${radius}" fill="none" stroke="#e8eeee" stroke-width="16"></circle>
        <g transform="rotate(-90 ${center} ${center})">${slices.join("")}</g>
        <text x="${center}" y="${center - 2}" text-anchor="middle" class="donut-total">${total}</text>
        <text x="${center}" y="${center + 14}" text-anchor="middle" class="donut-label">totaal</text>
      </svg>
    </div>
    <div class="chart-legend-list">${legend}</div>
  `;
}

function renderPrismaRadar(groups) {
  const root = $("#prismaRadar");
  if (!groups.length) {
    root.innerHTML = `<p class="empty">Geen PRISMA-scores in deze selectie.</p>`;
    return;
  }

  const labels = ["Organisatorisch", "Technisch", "Medewerker", "Client"];
  const displayLabels = ["Organisatie", "Techniek", "Medewerker", "Client"];
  const values = labels.map((label) => groups.find((group) => group.group === label)?.count || 0);
  const max = Math.max(...values, 1);
  const center = 110;
  const radius = 62;
  const points = values.map((value, index) => radarPoint(index, labels.length, center, radius * (value / max)));
  const grid = [0.33, 0.66, 1]
    .map((scale) => {
      const gridPoints = labels.map((_, index) => radarPoint(index, labels.length, center, radius * scale));
      return `<polygon points="${gridPoints.map((point) => `${point.x},${point.y}`).join(" ")}"></polygon>`;
    })
    .join("");
  const axes = labels
    .map((label, index) => {
      const end = radarPoint(index, labels.length, center, radius);
      const text = radarLabelPoint(index, center, radius);
      const anchor = index === 1 ? "start" : index === 3 ? "end" : "middle";
      const baseline = index === 0 ? "auto" : index === 2 ? "hanging" : "middle";
      return `
        <line x1="${center}" y1="${center}" x2="${end.x}" y2="${end.y}"></line>
        <text x="${text.x}" y="${text.y}" text-anchor="${anchor}" dominant-baseline="${baseline}">${escapeHtml(displayLabels[index])}</text>
      `;
    })
    .join("");
  const dots = points
    .map((point, index) => `<circle cx="${point.x}" cy="${point.y}" r="4"><title>${labels[index]}: ${values[index]}</title></circle>`)
    .join("");
  const legend = labels
    .map((label, index) => {
      const share = state.summary?.total ? Math.round((values[index] / state.summary.total) * 100) : 0;
      return `<span><strong>${escapeHtml(displayLabels[index])}</strong>${values[index]} (${share}%)</span>`;
    })
    .join("");

  root.innerHTML = `
    <svg class="radar-svg" viewBox="0 0 220 220" role="img" aria-label="PRISMA radarplot">
      <g class="radar-grid">${grid}${axes}</g>
      <polygon class="radar-area" points="${points.map((point) => `${point.x},${point.y}`).join(" ")}"></polygon>
      <polyline class="radar-line" points="${points.map((point) => `${point.x},${point.y}`).join(" ")} ${points[0].x},${points[0].y}"></polyline>
      <g class="radar-dots">${dots}</g>
    </svg>
    <div class="radar-legend">${legend}</div>
  `;
}

function radarLabelPoint(index, center, radius) {
  const offset = 30;
  if (index === 0) return { x: center, y: center - radius - offset };
  if (index === 1) return { x: center + radius + 18, y: center };
  if (index === 2) return { x: center, y: center + radius + 24 };
  return { x: center - radius - 18, y: center };
}

function radarPoint(index, total, center, radius) {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / total;
  return {
    x: Math.round((center + Math.cos(angle) * radius) * 10) / 10,
    y: Math.round((center + Math.sin(angle) * radius) * 10) / 10
  };
}

function renderChart(selector, rows, field) {
  const root = $(selector);
  const max = Math.max(...rows.map((row) => row.count), 1);
  root.innerHTML = rows
    .slice(0, 8)
    .map((row) => {
      const active = state.filters?.[field] === row.name ? " active" : "";
      const width = Math.max(3, (row.count / max) * 100);
      return `
        <button class="bar-row${active}" type="button" data-field="${escapeHtml(field)}" data-value="${escapeHtml(row.name)}">
          <span class="bar-topline">
            <span class="bar-label" title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</span>
            <span class="bar-value">${row.count}</span>
          </span>
          <span class="bar-track">
            <span class="bar-fill" style="width:${width}%"></span>
          </span>
        </button>
      `;
    })
    .join("");
}

function renderRootCauses(causes, pending = false) {
  if (pending) {
    $("#rootCauses").innerHTML = loadingCard("Kernoorzaken worden bepaald", "De AI leest de omschrijvingen en kernoorzaken en vult dit onderdeel zodra de analyse klaar is.");
    return;
  }

  $("#rootCauses").innerHTML =
    sortedRootCauses(causes)
      .map((cause) => {
        const strength = patternStrength(cause);
        return `
          <article class="insight">
            <strong>${escapeHtml(cause.cause)}</strong>
            <p>${
              cause.evidence
                ? escapeHtml(cause.evidence)
                : `${cause.count} melding${cause.count === 1 ? "" : "en"} (${cause.share}%) wijzen hierop in de velden omschrijving en kernoorzaak.`
            }</p>
            <div class="meter-label">
              <span>${escapeHtml(strength.label)}</span>
              ${cause.count ? `<em>${escapeHtml(cause.count)} melding${cause.count === 1 ? "" : "en"}</em>` : ""}
            </div>
            <div class="meter" aria-label="${escapeHtml(strength.label)}"><span style="width:${Math.max(8, strength.meter)}%"></span></div>
          </article>
        `;
      })
      .join("") || `<article class="insight"><strong>Geen patroon</strong><p>Deze selectie bevat te weinig tekstsignalen voor een duidelijke oorzaak.</p></article>`;
}

function sortedRootCauses(causes) {
  return [...causes].sort((a, b) => {
    const aStrength = patternStrengthValue(a);
    const bStrength = patternStrengthValue(b);
    return bStrength - aStrength || Number(b.count || 0) - Number(a.count || 0) || String(a.cause || "").localeCompare(String(b.cause || ""), "nl");
  });
}

function patternStrength(cause) {
  const share = patternStrengthValue(cause);

  if (share > 0 && share < 1) {
    return { label: "Patroonsterkte <1%", meter: 1 };
  }

  if (share >= 1) {
    const rounded = Math.round(share * 10) / 10;
    return {
      label: `Patroonsterkte ${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`,
      meter: Math.min(100, rounded)
    };
  }

  return { label: "Patroonsterkte niet berekend", meter: 0 };
}

function patternStrengthValue(cause) {
  const total = Number(state.analysis?.total || state.summary?.total || 0);
  const count = Number(cause.count || 0);
  const rawShare = Number(cause.share);
  const computedShare = count > 0 && total > 0 ? (count / total) * 100 : 0;
  return computedShare || (Number.isFinite(rawShare) && rawShare > 0 ? rawShare : 0);
}

function renderSolutions(solutions, pending = false, analysis = {}) {
  if (pending) {
    $("#solutions").innerHTML = loadingCard("Oplossingsrichtingen volgen", "De AI combineert meldtekst, verbeteracties en kennisbronnen tot contextspecifieke adviezen.");
    return;
  }

  if (analysis.aiProvider === "local-error") {
    $("#solutions").innerHTML = `<article class="action empty"><strong>AI-analyse kon niet worden opgehaald</strong><p>Probeer de selectie opnieuw of controleer de verbinding met de AI-service.</p></article>`;
    return;
  }

  $("#solutions").innerHTML =
    solutions
      .map((solution) => {
        const impact = impactMeta(solution.impactScore);
        return `
          <article class="action">
            <strong>${escapeHtml(solution.title)}</strong>
            <p>${escapeHtml(solution.action)}</p>
            <div class="impact-score" aria-label="Verbeterpotentieel ${impact.label}">
              <span>Verbeterpotentieel</span>
              <strong>${escapeHtml(impact.label)}</strong>
              <div class="impact-dots" aria-hidden="true">
                ${[1, 2, 3, 4, 5].map((dot) => `<i class="${dot <= impact.score ? "filled" : ""}"></i>`).join("")}
              </div>
            </div>
            ${solution.impactReason ? `<p class="impact-reason">${escapeHtml(solution.impactReason)}</p>` : ""}
          </article>
        `;
      })
      .join("") || `<article class="action empty"><strong>Geen oplossingsrichting gevonden</strong><p>De AI vond voor deze selectie geen concrete maatregel op basis van de beschikbare meldtekst en verbeteracties.</p></article>`;
}

function impactMeta(value) {
  const score = Number.isFinite(Number(value)) ? Math.max(1, Math.min(5, Math.round(Number(value)))) : 3;
  const label = score >= 4 ? "Hoog" : score === 3 ? "Middel" : "Laag";
  return { score, label };
}

function renderSourceTips(tips, pending = false, status = "") {
  if (pending) {
    $("#sourceTips").innerHTML = loadingCard("Kennisbronnen worden geraadpleegd", "Aanvullende tips verschijnen zodra de AI de toegestane bronnen heeft verwerkt.", "source-tip loading-card");
    return;
  }

  if (status === "error") {
    $("#sourceTips").innerHTML = `<article class="source-tip empty"><strong>Kennisbronnen konden niet worden opgehaald</strong><p>De analyse is beschikbaar, maar de aanvullende brontips konden nu niet worden geladen.</p></article>`;
    return;
  }

  $("#sourceTips").innerHTML =
    tips
      .map(
        (tip) => `
          <article class="source-tip">
            <span class="source-tip-cause">${escapeHtml(tip.cause || "Algemeen")}</span>
            <strong>${escapeHtml(tip.title || "Tip")}</strong>
            <p>${escapeHtml(tip.tip || "")}</p>
            ${
              tip.sourceUrl
                ? `<a href="${escapeHtml(tip.sourceUrl)}" target="_blank" rel="noreferrer">${escapeHtml(tip.sourceTitle || tip.sourceUrl)}</a>`
                : `<em>Geen bronlink beschikbaar</em>`
            }
          </article>
        `
      )
      .join("") || `<article class="source-tip empty"><strong>Nog geen bronvermelde tips</strong><p>De AI zoekt aanvullende tips zodra de online analyse klaar is.</p></article>`;
}

function loadingCard(title, text, className = "insight loading-card") {
  return `
    <article class="${className}">
      <div class="loading-title">
        <span class="thought-bubble" aria-hidden="true">
          <span></span><span></span><span></span>
        </span>
        <strong>${escapeHtml(title)}</strong>
      </div>
      <p>${escapeHtml(text)}</p>
    </article>
  `;
}

function renderPrismaScores(groups) {
  $("#prismaScores").innerHTML =
    groups
      .map((group) => {
        const max = Math.max(...group.items.map((item) => item.count), 1);
        const items = group.items
          .slice(0, 8)
          .map(
            (item) => `
              <button class="prisma-row" type="button" data-field="${escapeHtml(item.field)}" data-value="__selected__">
                <span class="bar-label" title="${escapeHtml(item.field)}">${escapeHtml(item.field)}</span>
                <span class="bar-value">${item.count}</span>
                <span class="bar-track"><span class="bar-fill" style="width:${Math.max(8, (item.count / max) * 100)}%"></span></span>
              </button>
            `
          )
          .join("");
        return `
          <section class="prisma-group">
            <div class="prisma-head">
              <strong>${escapeHtml(group.group)}</strong>
              <span>${group.count}</span>
            </div>
            ${items}
          </section>
        `;
      })
      .join("") || `<p class="empty">Geen PRISMA-scores in deze selectie.</p>`;
}

function renderTable(records) {
  const query = $("#recordSearch").value.trim().toLowerCase();
  const filtered = records
    .map((record, index) => ({ record, index }))
    .filter(({ record }) => JSON.stringify(record).toLowerCase().includes(query));
  $("#recordsTable").innerHTML = filtered
    .map(
      ({ record, index }) => `
        <tr
          class="record-row"
          data-record-index="${index}"
          data-code="${escapeHtml(record.code)}"
          title="Klik om melding #${escapeHtml(record.code || index + 1)} te openen"
          tabindex="0"
        >
          <td>#${escapeHtml(record.code)}</td>
          <td>${escapeHtml(record.type)}</td>
          <td>${escapeHtml(record.datum)}</td>
          <td>${escapeHtml(record.dienst)}</td>
          <td>${escapeHtml(record.ernst)}</td>
          <td>${escapeHtml(record.kans)}</td>
        </tr>
      `
    )
    .join("");
}

function openRecordModal(row) {
  const index = Number(row?.dataset.recordIndex);
  const code = row?.dataset.code;
  const record =
    Number.isInteger(index) && state.records[index]
      ? state.records[index]
      : state.records.find((item) => String(item.code) === String(code));
  if (!record) return;
  const detail = record.detail || record;
  $("#modalTitle").textContent = `Melding #${detail.code || record.code}`;
  $("#modalMeta").textContent = [detail.type, detail.datum, detail.dienst].filter(Boolean).join(" · ");
  $("#modalBody").innerHTML = `
    <div class="detail-grid">
      ${detailItem("Status", detail.status)}
      ${detailItem("Klant", detail.klant)}
      ${detailItem("Organisatie", detail.organisatie)}
      ${detailItem("Locatie", detail.locatie)}
      ${detailItem("Afdeling", detail.afdeling)}
      ${detailItem("Ernst", detail.ernst)}
      ${detailItem("Kans op herhaling", detail.kans)}
      ${detailItem("Schade", detail.schade)}
      ${detailItem("Tijdstip", detail.tijdstip)}
      ${detailItem("PRISMA", detail.prisma || "Geen score")}
    </div>
    ${detailSection("Gebeurtenis / omschrijving", detail.gebeurtenis)}
    ${detailSection("Kernoorzaak", detail.oorzaak)}
    ${detailSection("Toelichting ernst", detail.toelichtingErnst)}
    ${detailSection("Toelichting kans op herhaling", detail.toelichtingHerhaling)}
    ${detailSection("Verbeteractie", detail.verbeteractie)}
  `;
  $("#recordModal").classList.add("open");
  $("#recordModal").setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
}

function handleRecordRowOpen(event) {
  const row = event.target.closest(".record-row");
  if (!row) return;
  event.preventDefault();
  event.stopPropagation();
  openRecordModal(row);
}

function closeRecordModal() {
  $("#recordModal").classList.remove("open");
  $("#recordModal").setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
}

function detailItem(label, value) {
  return `
    <div class="detail-item">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value || "Onbekend")}</strong>
    </div>
  `;
}

function detailSection(title, value) {
  if (!value) return "";
  return `
    <section class="detail-section">
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(value)}</p>
    </section>
  `;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function focusAnalysisText() {
  const narrative = $("#narrative");
  if (!narrative) return;
  narrative.setAttribute("tabindex", "-1");
  requestAnimationFrame(() => {
    narrative.scrollIntoView({ behavior: "smooth", block: "start" });
    narrative.focus({ preventScroll: true });
  });
}

async function loadSelection(filters, options = {}) {
  const requestId = ++analysisRequestId;
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([field, value]) => {
    if (value) params.set(field, value);
  });
  const query = params.toString();
  const data = await fetchJson(`/api/selection${query ? `?${query}` : ""}`);
  render(data);
  if (options.focusAnalysis) focusAnalysisText();
  requestAiAnalysis(data.filters || {}, requestId);
}

async function loadEmptyStart() {
  const requestId = ++analysisRequestId;
  const data = await fetchJson("/api/reset", { method: "POST" });
  $("#recordSearch").value = "";
  render(data);
  if (data.summary?.total > 0) requestAiAnalysis(data.filters || {}, requestId);
}

async function select(field, value, options = {}) {
  if (!field) {
    await loadSelection({}, options);
    return;
  }

  const filters = { ...state.filters };
  if (value) {
    filters[field] = value;
  } else {
    delete filters[field];
  }

  if (ORG_FIELDS.includes(field)) {
    const index = ORG_FIELDS.indexOf(field);
    ORG_FIELDS.slice(index + 1).forEach((lowerField) => delete filters[lowerField]);
  }

  await loadSelection(filters, options);
}

async function requestAiAnalysis(filters, requestId) {
  const datasetId = state.summary?.datasetId;
  showAnalysisThinking();
  try {
    const response = await fetchJson("/api/ai-analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filters, datasetId })
    });
    if (requestId !== analysisRequestId) return;
    if (response.datasetId && response.datasetId !== state.summary?.datasetId) return;
    state.analysis = response.analysis;
    render({ ...state, analysis: response.analysis });
    if (response.analysis?.sourceTipsStatus === "pending") {
      requestSourceTips(filters, response.analysis, requestId);
    }
  } catch (error) {
    if (requestId !== analysisRequestId) return;
    hideAnalysisThinking();
    addMessage("assistant", `De AI-analyse kon niet worden bijgewerkt. ${error.message}`);
  }
}

async function requestSourceTips(filters, analysis, requestId) {
  const datasetId = state.summary?.datasetId;
  try {
    const response = await fetchJson("/api/source-tips", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filters, analysis, datasetId })
    });
    if (requestId !== analysisRequestId) return;
    if (response.datasetId && response.datasetId !== state.summary?.datasetId) return;
    const nextAnalysis = {
      ...state.analysis,
      sourceTips: response.sourceTips || [],
      sourceTipsStatus: "done"
    };
    state.analysis = nextAnalysis;
    render({ ...state, analysis: nextAnalysis });
  } catch (error) {
    if (requestId !== analysisRequestId) return;
    const nextAnalysis = {
      ...state.analysis,
      sourceTips: [],
      sourceTipsStatus: "error"
    };
    state.analysis = nextAnalysis;
    render({ ...state, analysis: nextAnalysis });
    addMessage("assistant", `De aanvullende kennisbronnen konden niet worden opgehaald. ${error.message}`);
  }
}

function showAnalysisThinking() {
  const narrative = $("#narrative");
  if (!narrative) return;
  narrative.classList.add("analysis-thinking");
  narrative.dataset.originalText = narrative.textContent;
  narrative.innerHTML = `
    <span class="thought-bubble" aria-hidden="true">
      <span></span><span></span><span></span>
    </span>
    <span>${escapeHtml(narrative.dataset.originalText)} AI werkt de analyse bij...</span>
  `;
}

function hideAnalysisThinking() {
  $("#narrative")?.classList.remove("analysis-thinking");
}

function addMessage(role, text) {
  const el = document.createElement("div");
  el.className = `message ${role}`;
  if (role === "assistant") {
    el.innerHTML = formatAssistantMessage(text);
  } else {
    el.textContent = text;
  }
  $("#chatLog").appendChild(el);
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  return el;
}

function formatAssistantMessage(text) {
  const normalized = String(text || "")
    .replace(/\s+(#{1,4}\s+)/g, "\n$1")
    .replace(/\s+(-\s+)/g, "\n$1")
    .replace(/\s+(\d+\.\s+)/g, "\n$1");
  const lines = normalized.split(/\r?\n/);
  const html = [];
  let listItems = [];
  let numberedItems = [];

  const flushList = () => {
    if (!listItems.length) return;
    html.push(`<ul>${listItems.map((item) => `<li>${formatInlineMarkdown(item)}</li>`).join("")}</ul>`);
    listItems = [];
  };

  const flushNumberedList = () => {
    if (!numberedItems.length) return;
    html.push(`<ol>${numberedItems.map((item) => `<li>${formatInlineMarkdown(item)}</li>`).join("")}</ol>`);
    numberedItems = [];
  };

  const flushLists = () => {
    flushList();
    flushNumberedList();
  };

  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      flushLists();
      return;
    }

    const heading = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      flushLists();
      html.push(`<h3>${formatInlineMarkdown(heading[1])}</h3>`);
      return;
    }

    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      flushNumberedList();
      listItems.push(bullet[1]);
      return;
    }

    const numbered = trimmed.match(/^\d+\.\s+(.+)$/);
    if (numbered) {
      flushList();
      numberedItems.push(numbered[1]);
      return;
    }

    flushLists();
    html.push(`<p>${formatInlineMarkdown(trimmed)}</p>`);
  });

  flushLists();
  return html.join("");
}

function formatInlineMarkdown(value) {
  return escapeHtml(value).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

function addThinkingMessage() {
  const el = document.createElement("div");
  el.className = "message assistant thinking";
  el.innerHTML = `
    <span class="thought-bubble" aria-hidden="true">
      <span></span><span></span><span></span>
    </span>
    <span>AI denkt na over de geselecteerde meldingen...</span>
  `;
  $("#chatLog").appendChild(el);
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  return el;
}

$("#recordsTable").addEventListener("click", handleRecordRowOpen);

$("#recordsTable").addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    handleRecordRowOpen(event);
  }
});

document.addEventListener("click", (event) => {
  if (event.target.closest("[data-close-modal]")) {
    closeRecordModal();
    return;
  }

  const button = event.target.closest("[data-field]");
  if (!button) return;
  select(button.dataset.field, button.dataset.value, { focusAnalysis: true }).catch((error) => addMessage("assistant", error.message));
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && $("#recordModal")?.classList.contains("open")) {
    closeRecordModal();
  }
});

$("#resetSelection").addEventListener("click", () => {
  select("", "", { focusAnalysis: true }).catch((error) => addMessage("assistant", error.message));
});

$("#downloadPdf").addEventListener("click", () => {
  window.print();
});

$("#csvUpload").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const requestId = ++analysisRequestId;
  setText("#csvSource", `Laden: ${file.name}`);
  try {
    const response = await fetchJson("/api/upload-csv", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name)
      },
      body: await file.arrayBuffer()
    });
    closeRecordModal();
    $("#recordSearch").value = "";
    state = { filters: {}, records: [], summary: null, analysis: null };
    render(response);
    requestAiAnalysis({}, requestId);
    addMessage("assistant", `CSV geladen: ${file.name}. Ik analyseer nu deze export.`);
  } catch (error) {
    addMessage("assistant", `CSV kon niet worden geladen. ${error.message}`);
    setText("#csvSource", state.summary?.source || "Huidige export");
  } finally {
    event.target.value = "";
  }
});

document.querySelectorAll("[data-org-field]").forEach((selectEl) => {
  selectEl.addEventListener("change", () => {
    select(selectEl.dataset.orgField, selectEl.value, { focusAnalysis: true }).catch((error) => addMessage("assistant", error.message));
  });
});

$("#recordSearch").addEventListener("input", () => renderTable(state.records));

$("#chatInput").addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    $("#chatForm").requestSubmit();
  }
});

$("#chatForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const question = $("#chatInput").value.trim();
  if (!question) return;
  const button = $("#chatForm button");
  const datasetId = state.summary?.datasetId;
  $("#chatInput").value = "";
  addMessage("user", question);
  const thinking = addThinkingMessage();
  button.disabled = true;
  button.textContent = "AI denkt...";
  try {
    const response = await fetchJson("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, filters: state.filters, datasetId })
    });
    if (response.datasetId && response.datasetId !== state.summary?.datasetId) return;
    thinking.remove();
    addMessage("assistant", response.answer || "Ik kreeg geen inhoudelijk antwoord terug van de AI.");
  } catch (error) {
    thinking.remove();
    addMessage("assistant", `De AI-assistent kon nu geen antwoord geven. ${error.message}`);
  } finally {
    button.disabled = false;
    button.textContent = "Vraag AI";
  }
});

loadEmptyStart().catch((error) => {
  document.body.innerHTML = `<main><section class="panel"><h1>Dashboard kon niet laden</h1><p>${escapeHtml(error.message)}</p></section></main>`;
});
