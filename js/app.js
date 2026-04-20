/* ─────────────────────────────────────────────────────────────────
   Mapa interactivo Censo 2022 – Provincia del Chaco
   Leaflet + chroma.js
───────────────────────────────────────────────────────────────── */

const GEOJSON_URL   = "data/localidades.geojson";
const IND_URL       = "data/indicadores.json";
const MASK_URL      = "data/chaco_mask.geojson";
const PROV_KEY      = "__provincia__";
const N_LEYENDA     = 6;

let map, geojsonLayer, legend;
let geoData, indicadores, indMap;
let indActual = null;

// ── inicialización ────────────────────────────────────────────────
async function init() {
  map = L.map("map", { zoomControl: true });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "© OpenStreetMap contributors",
    maxZoom: 15,
  }).addTo(map);

  [geoData, indicadores] = await Promise.all([
    fetch(GEOJSON_URL).then(r => r.json()),
    fetch(IND_URL).then(r => r.json()),
  ]);
  const maskData = await fetch(MASK_URL).then(r => r.json());

  // Máscara: cubre todo lo que está fuera de Chaco con fondo blanco
  L.geoJSON(maskData, {
    style: {
      fillColor: "#f4f6f8",
      fillOpacity: 1,
      color: "#f4f6f8",
      weight: 0,
    },
    interactive: false,
  }).addTo(map);

  indMap = Object.fromEntries(indicadores.map(i => [i.id, i]));
  poblarSelector();

  const primerInd = indicadores[0].id;
  document.getElementById("select-indicador").value = primerInd;
  renderIndicador(primerInd);

  // Ajustar al extent real de Chaco (bounds calculados del GeoJSON)
  const chacoBounds = [[-28.07, -63.43], [-24.08, -58.37]];
  map.fitBounds(chacoBounds, { padding: [8, 8] });
}

// ── selector ──────────────────────────────────────────────────────
function poblarSelector() {
  const sel = document.getElementById("select-indicador");
  sel.innerHTML = "";
  indicadores.forEach(ind => {
    const opt = document.createElement("option");
    opt.value = ind.id;
    opt.textContent = ind.label;
    sel.appendChild(opt);
  });
  sel.addEventListener("change", () => renderIndicador(sel.value));
}

// ── render principal ──────────────────────────────────────────────
function renderIndicador(id) {
  indActual = id;
  const ind = indMap[id];

  // valor provincial
  const provVal = ind.valores[PROV_KEY];
  document.getElementById("valor-prov").innerHTML =
    `Chaco: <span>${fmtVal(ind, provVal)}</span>`;

  // escala de colores por cuantiles (evita que un outlier domine)
  const vals = Object.entries(ind.valores)
    .filter(([k]) => k !== PROV_KEY)
    .map(([, v]) => v)
    .filter(v => v != null)
    .sort((a, b) => a - b);

  const palette = ind.tipo === "ranking"
    ? chroma.scale(["#dde4f5", "#063565"]).colors(N_LEYENDA)
    : chroma.scale(["#f0f5e8", "#8a9a46", "#063565"]).colors(N_LEYENDA);

  // breaks en cuantiles para N_LEYENDA segmentos
  const quantileBreaks = Array.from({ length: N_LEYENDA }, (_, i) => {
    const idx = Math.round((i / (N_LEYENDA - 1)) * (vals.length - 1));
    return vals[idx];
  });

  const colorFn = v => {
    if (v == null) return "#cccccc";
    const scale = chroma.scale(palette).domain(quantileBreaks);
    return scale(v).hex();
  };

  const minV = vals[0];
  const maxV = vals[vals.length - 1];

  // capa GeoJSON
  if (geojsonLayer) map.removeLayer(geojsonLayer);
  geojsonLayer = L.geoJSON(geoData, {
    style: feature => styleFeature(feature, ind, colorFn),
    onEachFeature: (feature, layer) => bindEvents(feature, layer, ind, colorFn),
  }).addTo(map);

  // leyenda con los breaks reales de cuantiles
  actualizarLeyenda(ind, quantileBreaks, colorFn);

  // tabla
  actualizarTabla(ind);

  // panel - limpiar selección
  mostrarPanelHint();
}

function styleFeature(feature, ind, colorFn) {
  const mun = feature.properties.municipio;
  const v = ind.valores[mun];
  return {
    fillColor: colorFn(v),
    fillOpacity: 0.75,
    color: "#fff",
    weight: 1,
  };
}

// ── eventos por feature ───────────────────────────────────────────
function bindEvents(feature, layer, ind, colorFn) {
  const mun = feature.properties.municipio;

  layer.on("mouseover", e => {
    layer.setStyle({ weight: 2.5, color: "#222", fillOpacity: 0.9 });
    layer.bringToFront();
    const content = tooltipContent(mun, ind);
    layer.bindTooltip(content, { sticky: true, className: "leaflet-tooltip-custom" }).openTooltip();
  });

  layer.on("mouseout", () => {
    geojsonLayer.resetStyle(layer);
    layer.closeTooltip();
  });

  layer.on("click", () => {
    map.fitBounds(layer.getBounds(), { padding: [30, 30] });
    mostrarPanelMunicipio(mun, ind);
    // resaltar en tabla
    document.querySelectorAll("#tabla tbody tr").forEach(tr => {
      tr.classList.toggle("selected-row", tr.dataset.mun === mun);
    });
  });
}

// ── tooltip ───────────────────────────────────────────────────────
function tooltipContent(mun, ind) {
  const v = ind.valores[mun];
  let html = `<strong>${mun}</strong><br>`;

  if (ind.tipo === "ranking") {
    const rank = (ind.ranking[mun] || []).slice(0, 3);
    html += `<em>Trabajadores: ${fmtNumero(v)}</em><br><small>`;
    rank.forEach(([sec, pct]) => { html += `${sec}: ${pct}%<br>`; });
    html += "</small>";
  } else if (ind.tipo === "valor_con_desglose") {
    html += `${ind.label}: <strong>${fmtVal(ind, v)}</strong>`;
  } else {
    html += `${ind.label}: <strong>${fmtVal(ind, v)}</strong>`;
  }
  return html;
}

// ── panel lateral ─────────────────────────────────────────────────
function mostrarPanelHint() {
  const panel = document.getElementById("panel");
  panel.innerHTML = `
    <h2>Detalle por municipio</h2>
    <p class="hint">Hacé click en un municipio del mapa para ver todos sus indicadores.</p>
  `;
}

function mostrarPanelMunicipio(mun, ind) {
  const panel = document.getElementById("panel");
  panel.innerHTML = `<h2>${mun}</h2>`;

  if (ind.tipo === "ranking") {
    // Panel con todos los sectores
    const ranking = ind.ranking[mun] || [];
    const total = ind.valores[mun];
    const pEl = document.createElement("div");
    pEl.innerHTML = `<div class="ind-row"><span class="ind-label">Total trabajadores</span><span class="ind-val">${fmtNumero(total)}</span></div>`;
    panel.appendChild(pEl);
    const tit = document.createElement("div");
    tit.className = "desglose-title";
    tit.textContent = "Distribución por sector";
    panel.appendChild(tit);
    ranking.forEach(([sec, pct]) => {
      const row = document.createElement("div");
      row.className = "bar-row";
      row.innerHTML = `
        <div class="bar-label"><span>${sec}</span><span>${pct}%</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.min(pct,100)}%"></div></div>
      `;
      panel.appendChild(row);
    });
  } else if (ind.tipo === "valor_con_desglose") {
    // Valor principal + desglose completo
    const v = ind.valores[mun];
    const pEl = document.createElement("div");
    pEl.innerHTML = `<div class="ind-row"><span class="ind-label">${ind.label}</span><span class="ind-val">${fmtVal(ind, v)}</span></div>`;
    panel.appendChild(pEl);
    if (ind.desglose && ind.desglose[mun]) {
      const tit = document.createElement("div");
      tit.className = "desglose-title";
      tit.textContent = ind.label_desglose || "Detalle";
      panel.appendChild(tit);
      const cats = ind.cats_desglose || Object.keys(ind.desglose[mun]);
      cats.forEach(cat => {
        const pct = ind.desglose[mun][cat];
        const row = document.createElement("div");
        row.className = "bar-row";
        row.innerHTML = `
          <div class="bar-label"><span>${cat}</span><span>${pct != null ? pct + "%" : "—"}</span></div>
          <div class="bar-track"><div class="bar-fill" style="width:${Math.min(pct || 0, 100)}%"></div></div>
        `;
        panel.appendChild(row);
      });
    }
    // Mostrar también el resto de indicadores simples
    appendOtrosIndicadores(panel, mun, ind.id);
  } else {
    // Panel con todos los indicadores para este municipio
    const v = ind.valores[mun];
    const pEl = document.createElement("div");
    pEl.innerHTML = `<div class="ind-row"><span class="ind-label">${ind.label}</span><span class="ind-val highlight">${fmtVal(ind, v)}</span></div>`;
    panel.appendChild(pEl);
    appendOtrosIndicadores(panel, mun, ind.id);
  }
}

function appendOtrosIndicadores(panel, mun, currentId) {
  const otros = indicadores.filter(i => i.id !== currentId && i.tipo !== "ranking");
  if (!otros.length) return;
  const sep = document.createElement("div");
  sep.className = "desglose-title";
  sep.style.marginTop = "12px";
  sep.textContent = "Otros indicadores";
  panel.appendChild(sep);
  otros.forEach(i => {
    const v = i.valores[mun];
    const row = document.createElement("div");
    row.className = "ind-row";
    row.innerHTML = `<span class="ind-label">${i.label}</span><span class="ind-val">${fmtVal(i, v)}</span>`;
    panel.appendChild(row);
  });
}

// ── leyenda ───────────────────────────────────────────────────────
function actualizarLeyenda(ind, breaks, colorFn) {
  if (legend) map.removeControl(legend);
  legend = L.control({ position: "bottomleft" });
  legend.onAdd = () => {
    const div = L.DomUtil.create("div", "legend");
    let html = `<strong>${ind.label}</strong><br>`;
    // mostrar breaks de mayor a menor
    const uniqueBreaks = [...new Set(breaks)].reverse();
    uniqueBreaks.forEach(v => {
      html += `<i style="background:${colorFn(v)}"></i>${fmtVal(ind, v)}<br>`;
    });
    if (Object.values(ind.valores).some(v => v == null)) {
      html += `<i style="background:#ccc"></i>Sin datos<br>`;
    }
    div.innerHTML = html;
    return div;
  };
  legend.addTo(map);
}

// ── tabla ─────────────────────────────────────────────────────────
function actualizarTabla(ind) {
  const tbody = document.querySelector("#tabla tbody");
  tbody.innerHTML = "";

  const provVal = ind.valores[PROV_KEY];
  const provRow = tbody.insertRow();
  provRow.className = "prov-row";
  provRow.insertCell().textContent = "Provincia del Chaco";
  const provTd = provRow.insertCell();
  provTd.className = "col-val";
  provTd.textContent = fmtVal(ind, provVal);

  const muns = Object.keys(ind.valores)
    .filter(k => k !== PROV_KEY)
    .sort((a, b) => a.localeCompare(b, "es"));

  muns.forEach(mun => {
    const tr = tbody.insertRow();
    tr.dataset.mun = mun;
    tr.insertCell().textContent = mun;
    const td = tr.insertCell();
    td.className = "col-val";
    td.textContent = fmtVal(ind, ind.valores[mun]);
    tr.addEventListener("click", () => {
      mostrarPanelMunicipio(mun, ind);
      // zoom en el mapa
      if (geojsonLayer) {
        geojsonLayer.eachLayer(layer => {
          if (layer.feature.properties.municipio === mun) {
            map.fitBounds(layer.getBounds(), { padding: [30, 30] });
          }
        });
      }
    });
  });

  // actualizar cabecera de columna de valor
  document.querySelector("#tabla thead .col-val").textContent = ind.label;
}

// ── formato de valores ────────────────────────────────────────────
function fmtVal(ind, v) {
  if (v == null) return "—";
  if (ind.formato === "porcentaje") return v.toFixed(1) + "%";
  if (ind.formato === "numero") return fmtNumero(v);
  return String(v);
}

function fmtNumero(v) {
  if (v == null) return "—";
  return Math.round(v).toLocaleString("es-AR");
}

// ── arranque ──────────────────────────────────────────────────────
init().catch(err => {
  console.error(err);
  document.getElementById("map").innerHTML =
    `<p style="padding:20px;color:red">Error cargando datos: ${err.message}</p>`;
});
