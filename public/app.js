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
  renderRootCauses(analysis.rootCauses);
  renderSolutions(analysis.solutions);
  renderTable(records);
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
  const values = labels.map((label) => groups.find((group) => group.group === label)?.count || 0);
  const max = Math.max(...values, 1);
  const center = 86;
  const radius = 58;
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
      const text = radarPoint(index, labels.length, center, radius + 20);
      return `
        <line x1="${center}" y1="${center}" x2="${end.x}" y2="${end.y}"></line>
        <text x="${text.x}" y="${text.y}" text-anchor="middle">${escapeHtml(shortPrismaLabel(label))}</text>
      `;
    })
    .join("");
  const dots = points
    .map((point, index) => `<circle cx="${point.x}" cy="${point.y}" r="4"><title>${labels[index]}: ${values[index]}</title></circle>`)
    .join("");
  const legend = labels
    .map((label, index) => {
      const share = state.summary?.total ? Math.round((values[index] / state.summary.total) * 100) : 0;
      return `<span><strong>${escapeHtml(shortPrismaLabel(label))}</strong>${values[index]} (${share}%)</span>`;
    })
    .join("");

  root.innerHTML = `
    <svg class="radar-svg" viewBox="0 0 172 172" role="img" aria-label="PRISMA radarplot">
      <g class="radar-grid">${grid}${axes}</g>
      <polygon class="radar-area" points="${points.map((point) => `${point.x},${point.y}`).join(" ")}"></polygon>
      <polyline class="radar-line" points="${points.map((point) => `${point.x},${point.y}`).join(" ")} ${points[0].x},${points[0].y}"></polyline>
      <g class="radar-dots">${dots}</g>
    </svg>
    <div class="radar-legend">${legend}</div>
  `;
}

function radarPoint(index, total, center, radius) {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / total;
  return {
    x: Math.round((center + Math.cos(angle) * radius) * 10) / 10,
    y: Math.round((center + Math.sin(angle) * radius) * 10) / 10
  };
}

function shortPrismaLabel(label) {
  return label === "Organisatorisch" ? "Org." : label;
}

function renderChart(selector, rows, field) {
  const root = $(selector);
  const max = Math.max(...rows.map((row) => row.count), 1);
  root.innerHTML = rows
    .slice(0, 8)
    .map((row) => {
      const active = state.filters?.[field] === row.name ? " active" : "";
      return `
        <button class="bar-row${active}" type="button" data-field="${escapeHtml(field)}" data-value="${escapeHtml(row.name)}">
          <span class="bar-label" title="${escapeHtml(row.name)}">${escapeHtml(row.name)}</span>
          <span class="bar-value">${row.count}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${Math.max(8, (row.count / max) * 100)}%"></span></span>
        </button>
      `;
    })
    .join("");
}

function renderRootCauses(causes) {
  $("#rootCauses").innerHTML =
    causes
      .map(
        (cause) => `
          <article class="insight">
            <strong>${escapeHtml(cause.cause)}</strong>
            <p>${cause.count} melding${cause.count === 1 ? "" : "en"} (${cause.share}%) wijzen hierop in de velden omschrijving en kernoorzaak.</p>
            <div class="meter"><span style="width:${Math.max(8, cause.share)}%"></span></div>
          </article>
        `
      )
      .join("") || `<article class="insight"><strong>Geen patroon</strong><p>Deze selectie bevat te weinig tekstsignalen voor een duidelijke oorzaak.</p></article>`;
}

function renderSolutions(solutions) {
  $("#solutions").innerHTML =
    solutions
      .map(
        (solution) => `
          <article class="action">
            <strong>${escapeHtml(solution.title)}</strong>
            <p>${escapeHtml(solution.action)}</p>
          </article>
        `
      )
      .join("") || `<article class="action"><strong>Verdiepen</strong><p>Bekijk de onderliggende meldingen en vraag de AI om een smallere selectie.</p></article>`;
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
  const filtered = records.filter((record) => JSON.stringify(record).toLowerCase().includes(query));
  $("#recordsTable").innerHTML = filtered
    .map(
      (record) => `
        <tr title="${escapeHtml(record.gebeurtenis || "")}">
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

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function loadSelection(filters) {
  const requestId = ++analysisRequestId;
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([field, value]) => {
    if (value) params.set(field, value);
  });
  const query = params.toString();
  const data = await fetchJson(`/api/selection${query ? `?${query}` : ""}`);
  render(data);
  requestAiAnalysis(data.filters || {}, requestId);
}

async function select(field, value) {
  if (!field) {
    await loadSelection({});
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

  await loadSelection(filters);
}

async function requestAiAnalysis(filters, requestId) {
  showAnalysisThinking();
  try {
    const response = await fetchJson("/api/ai-analysis", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filters })
    });
    if (requestId !== analysisRequestId) return;
    state.analysis = response.analysis;
    render({ ...state, analysis: response.analysis });
  } catch (error) {
    if (requestId !== analysisRequestId) return;
    hideAnalysisThinking();
    addMessage("assistant", `De AI-analyse kon niet worden bijgewerkt. ${error.message}`);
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
  el.textContent = text;
  $("#chatLog").appendChild(el);
  $("#chatLog").scrollTop = $("#chatLog").scrollHeight;
  return el;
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

document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-field]");
  if (!button) return;
  select(button.dataset.field, button.dataset.value).catch((error) => addMessage("assistant", error.message));
});

$("#resetSelection").addEventListener("click", () => {
  select("", "").catch((error) => addMessage("assistant", error.message));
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
    select(selectEl.dataset.orgField, selectEl.value).catch((error) => addMessage("assistant", error.message));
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
  $("#chatInput").value = "";
  addMessage("user", question);
  const thinking = addThinkingMessage();
  button.disabled = true;
  button.textContent = "AI denkt...";
  try {
    const response = await fetchJson("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, filters: state.filters })
    });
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

loadSelection({}).catch((error) => {
  document.body.innerHTML = `<main><section class="panel"><h1>Dashboard kon niet laden</h1><p>${escapeHtml(error.message)}</p></section></main>`;
});
