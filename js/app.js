import { KintsugiEngine } from "./kintsugi-engine.js";

const canvas = document.getElementById("kintsugi-canvas");
const fieldSection = document.getElementById("field-section");
const markerSvg = document.getElementById("marker-svg");
const hoverLabel = document.getElementById("hover-label");
const hoverNum = hoverLabel.querySelector(".hover-label__num");
const hoverName = hoverLabel.querySelector(".hover-label__name");
const hoverTag = hoverLabel.querySelector(".hover-label__tag");

const storyPanel = document.getElementById("story-panel");
const storyClose = document.getElementById("story-close");
const storyNumber = document.getElementById("story-number");
const storyPlaceholderBadge = document.getElementById("story-placeholder-badge");
const storyTitle = document.getElementById("story-title");
const storyOriginal = document.getElementById("story-original");
const storyMeta = document.getElementById("story-meta");
const storyBody = document.getElementById("story-body");
const storyMarkers = document.getElementById("story-markers");
const storyRitualStatus = document.getElementById("story-ritual-status");

const ritualHint = document.getElementById("ritual-hint");
const ritualStep = document.getElementById("ritual-step");
const ritualPrompt = document.getElementById("ritual-prompt");

const cupGrid = document.getElementById("cup-grid");
const statTotal = document.getElementById("stat-total");
const statReal = document.getElementById("stat-real");

const filterBtns = Array.from(document.querySelectorAll(".filter-btn"));
const indexFilterBtns = Array.from(document.querySelectorAll(".index-filter-btn"));
const shuffleBtn = document.getElementById("shuffle-btn");
const stickers = Array.from(document.querySelectorAll(".sticker"));

let allCups = [];
let currentCupData = null;
let currentCupRect = null;

// =========================================================
// CUSTOM GOLD RING CURSOR (fine pointer / desktop only)
// =========================================================
function initGoldCursor() {
  const isFine = window.matchMedia("(pointer: fine)").matches;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!isFine) return;

  const cursorEl = document.getElementById("gold-cursor");
  document.body.classList.add("has-custom-cursor");

  let mx = window.innerWidth * 0.5;
  let my = window.innerHeight * 0.5;
  let cx = mx;
  let cy = my;

  window.addEventListener("pointermove", (e) => {
    mx = e.clientX;
    my = e.clientY;
    cursorEl.classList.add("is-visible");
    if (reduced) {
      cursorEl.style.transform = `translate3d(${mx}px, ${my}px, 0)`;
    }
    // Parallax category stickers subtly
    if (!reduced) {
      const nx = (mx / window.innerWidth - 0.5) * 2;
      const ny = (my / window.innerHeight - 0.5) * 2;
      stickers.forEach((st) => {
        const d = parseFloat(st.dataset.depth || "0.5");
        const baseRot = st.classList.contains("sticker--1")
          ? -42
          : st.classList.contains("sticker--2")
          ? 28
          : 41;
        st.style.transform = `translate3d(${(nx * 14 * d).toFixed(1)}px, ${(ny * 10 * d).toFixed(1)}px, 0) rotate(${baseRot}deg)`;
      });
    }
  });

  window.addEventListener("pointerdown", () => cursorEl.classList.add("is-clicking"));
  window.addEventListener("pointerup", () => cursorEl.classList.remove("is-clicking"));
  document.addEventListener("mouseleave", () => cursorEl.classList.remove("is-visible"));

  // Hover expansion on interactive controls
  document.addEventListener("pointerover", (e) => {
    if (e.target.closest("a, button, .cup-card, .marker-phrase, .story-marker-item")) {
      cursorEl.classList.add("is-hovering");
    }
  });
  document.addEventListener("pointerout", (e) => {
    if (e.target.closest("a, button, .cup-card, .marker-phrase, .story-marker-item")) {
      cursorEl.classList.remove("is-hovering");
    }
  });

  if (!reduced) {
    const loop = () => {
      cx += (mx - cx) * 0.22;
      cy += (my - cy) * 0.22;
      cursorEl.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}

// =========================================================
// WRITE-UP PANEL & GOLD MARKER LEADER LINES
// =========================================================
function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderStory(cup, state, cupRect) {
  currentCupData = cup;
  currentCupRect = cupRect;

  if (!cup || state === "field") {
    fieldSection.classList.remove("is-focused");
    storyPanel.classList.remove("is-open");
    storyPanel.setAttribute("aria-hidden", "true");
    ritualHint.hidden = true;
    clearMarkers();
    return;
  }

  fieldSection.classList.add("is-focused");
  hoverLabel.classList.remove("is-visible");

  // Update ritual hint pill
  ritualHint.hidden = false;
  if (state === "mended") {
    ritualStep.textContent = "02 MEND";
    ritualPrompt.textContent = "Click vessel to release gold seams";
    storyRitualStatus.textContent = "MENDED IN GOLD · CLICK TO RELEASE";
  } else if (state === "releasing") {
    ritualStep.textContent = "03 RELEASE";
    ritualPrompt.textContent = "Gold lifting into drifting dust";
    storyRitualStatus.textContent = "RELEASING GOLD SEAMS…";
  } else if (state === "whole") {
    ritualStep.textContent = "04 WHOLE";
    ritualPrompt.textContent = "Click vessel to shatter again";
    storyRitualStatus.textContent = "REPAIRED. REMEMBERED. REBORN.";
  }

  // Only rebuild story DOM when switching to a newly selected cup or opening fresh
  if (storyPanel.dataset.cupId !== cup.id || !storyPanel.classList.contains("is-open")) {
    storyPanel.dataset.cupId = cup.id;
    storyNumber.textContent = `No. ${cup.number}`;
    storyPlaceholderBadge.hidden = !cup.placeholder;
    storyTitle.textContent = cup.name;

    if (cup.originalName) {
      storyOriginal.textContent = cup.originalName;
      storyOriginal.hidden = false;
    } else {
      storyOriginal.hidden = true;
    }

    const metaParts = [cup.maker, cup.category];
    if (cup.place) metaParts.push(cup.place);
    if (cup.year && cup.year !== "—") metaParts.push(cup.year);
    if (cup.priceNote) metaParts.push(cup.priceNote);
    storyMeta.textContent = metaParts.filter(Boolean).join(" · ");

    // Build multi-paragraph write-up with interactive marker phrases
    storyBody.innerHTML = "";
    const markers = cup.markers || [];
    (cup.writeup || []).forEach((paraText, idx) => {
      const p = document.createElement("p");
      p.className = "story-para";
      let html = escapeHtml(paraText);
      markers.forEach((m, mi) => {
        if (!m.phrase) return;
        const escapedPhrase = escapeHtml(m.phrase);
        if (html.includes(escapedPhrase)) {
          html = html.replace(
            escapedPhrase,
            `<span class="marker-phrase" data-marker-index="${mi}">${escapedPhrase}</span>`
          );
        }
      });
      p.innerHTML = html;
      storyBody.appendChild(p);

      // Staggered gold-peel reveal
      setTimeout(() => {
        p.classList.add("is-revealed");
      }, 220 + idx * 170);
    });

    // Build gold marker legend
    if (markers.length) {
      storyMarkers.hidden = false;
      storyMarkers.innerHTML = "";
      markers.forEach((m, mi) => {
        const item = document.createElement("div");
        item.className = "story-marker-item";
        item.dataset.markerIndex = String(mi);
        item.innerHTML = `
          <span class="story-marker-item__dot"></span>
          <span class="story-marker-item__label">${escapeHtml(m.label)}</span>
          <span>— ${escapeHtml(m.note || "")}</span>
        `;
        storyMarkers.appendChild(item);
      });
    } else {
      storyMarkers.hidden = true;
      storyMarkers.innerHTML = "";
    }

    storyPanel.classList.add("is-open");
    storyPanel.setAttribute("aria-hidden", "false");

    // Draw SVG marker leader lines after panel layout settles
    setTimeout(() => {
      if (currentCupData && currentCupData.id === cup.id) {
        drawMarkers(cup, currentCupRect);
      }
    }, 360);
  }
}

function clearMarkers() {
  markerSvg.innerHTML = "";
}

function setActiveMarker(idx) {
  document.querySelectorAll(".marker-phrase, .story-marker-item").forEach((el) => {
    el.classList.toggle("is-active", idx !== null && Number(el.dataset.markerIndex) === idx);
  });
  markerSvg.querySelectorAll(".marker-line").forEach((line) => {
    line.classList.toggle("is-active", idx !== null && Number(line.dataset.markerIndex) === idx);
  });
}

function drawMarkers(cup, cupRect) {
  clearMarkers();
  if (!cup || !cupRect || !cup.markers || !cup.markers.length) return;

  const isMobile = window.innerWidth <= 720;
  const fieldRect = fieldSection.getBoundingClientRect();
  const panelRect = storyPanel.getBoundingClientRect();
  const svgNS = "http://www.w3.org/2000/svg";

  cup.markers.forEach((m, idx) => {
    const px = cupRect.left + m.x * cupRect.width;
    const py = cupRect.top + m.y * cupRect.height;

    // Leader line to panel on desktop
    if (!isMobile && panelRect.width > 0) {
      const targetEl =
        storyPanel.querySelector(`.story-marker-item[data-marker-index="${idx}"]`) ||
        storyPanel.querySelector(`.marker-phrase[data-marker-index="${idx}"]`);
      const targetBox = targetEl ? targetEl.getBoundingClientRect() : panelRect;
      const ex = panelRect.left - fieldRect.left - 4;
      const ey = clampNum(
        targetBox.top - fieldRect.top + targetBox.height * 0.5,
        panelRect.top - fieldRect.top + 28,
        panelRect.bottom - fieldRect.top - 24
      );
      const kneeX = px + Math.min(92, Math.max(36, (ex - px) * 0.42));

      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", `M ${px.toFixed(1)} ${py.toFixed(1)} L ${kneeX.toFixed(1)} ${ey.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`);
      path.setAttribute("class", "marker-line");
      path.dataset.markerIndex = String(idx);
      markerSvg.appendChild(path);
    }

    // Glowing gold dot on the cup
    const outer = document.createElementNS(svgNS, "circle");
    outer.setAttribute("cx", px.toFixed(1));
    outer.setAttribute("cy", py.toFixed(1));
    outer.setAttribute("r", "7");
    outer.setAttribute("class", "marker-dot-outer");
    markerSvg.appendChild(outer);

    const inner = document.createElementNS(svgNS, "circle");
    inner.setAttribute("cx", px.toFixed(1));
    inner.setAttribute("cy", py.toFixed(1));
    inner.setAttribute("r", "2.8");
    inner.setAttribute("class", "marker-dot-inner");
    markerSvg.appendChild(inner);
  });
}

function clampNum(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// Highlight marker lines on hover over phrases or marker items
storyPanel.addEventListener("pointerover", (e) => {
  const el = e.target.closest(".marker-phrase, .story-marker-item");
  if (el) setActiveMarker(Number(el.dataset.markerIndex));
});

storyPanel.addEventListener("pointerout", (e) => {
  const el = e.target.closest(".marker-phrase, .story-marker-item");
  if (el) setActiveMarker(null);
});

// =========================================================
// COLLECTION INDEX GRID (SCROLL SECTION)
// =========================================================
function renderIndexGrid(filterCategory = "All") {
  cupGrid.innerHTML = "";
  const list = allCups.filter((c) => filterCategory === "All" || c.category === filterCategory);

  list.forEach((cup, i) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "cup-card reveal";
    card.style.transitionDelay = `${Math.min(i * 55, 280)}ms`;
    card.dataset.cupId = cup.id;

    card.innerHTML = `
      <div class="cup-card__top">
        <span class="cup-card__num">No. ${escapeHtml(cup.number)}</span>
        ${cup.placeholder ? '<span class="placeholder-pill">PLACEHOLDER</span>' : '<span class="placeholder-pill" style="border-color: rgba(255,226,138,0.6); color:#ffe28a;">REAL PIECE</span>'}
      </div>
      <div class="cup-card__media">
        <img src="${escapeHtml(cup.image)}" alt="${escapeHtml(cup.name)}" loading="lazy" />
      </div>
      <h3 class="cup-card__title">${escapeHtml(cup.name)}</h3>
      ${cup.originalName ? `<p class="cup-card__orig">${escapeHtml(cup.originalName)}</p>` : ""}
      <div class="cup-card__meta">
        <span>${escapeHtml(cup.category)} · ${escapeHtml(cup.maker)}</span>
        <span class="cup-card__cta">MEND →</span>
      </div>
    `;

    // Hover 3D tilt + spotlight
    card.addEventListener("pointermove", (e) => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width;
      const y = (e.clientY - r.top) / r.height;
      card.style.setProperty("--mx", `${(x * 100).toFixed(1)}%`);
      card.style.setProperty("--my", `${(y * 100).toFixed(1)}%`);
      const rx = (0.5 - y) * 7;
      const ry = (x - 0.5) * 7;
      card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) translateY(-4px)`;
    });

    card.addEventListener("pointerleave", () => {
      card.style.transform = "";
    });

    card.addEventListener("click", () => {
      fieldSection.scrollIntoView({ behavior: "smooth" });
      setTimeout(() => {
        engine.selectCupById(cup.id);
      }, 280);
    });

    cupGrid.appendChild(card);
  });

  observeReveals();
}

function observeReveals() {
  const els = document.querySelectorAll(".reveal:not(.is-inview)");
  if (!("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("is-inview"));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-inview");
          io.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12 }
  );
  els.forEach((el) => io.observe(el));
}

// =========================================================
// BOOT ENGINE & WIRE CONTROLS
// =========================================================
const engine = new KintsugiEngine(canvas, {
  onHoverChange(cup, x, y) {
    const cursorEl = document.getElementById("gold-cursor");
    if (cup && !currentCupData) {
      hoverNum.textContent = `No. ${cup.number}`;
      hoverName.textContent = cup.name;
      hoverTag.textContent = cup.placeholder ? "PLACEHOLDER" : cup.category;
      hoverLabel.style.left = `${x}px`;
      hoverLabel.style.top = `${y}px`;
      hoverLabel.classList.add("is-visible");
      cursorEl.classList.add("is-hovering");
    } else {
      hoverLabel.classList.remove("is-visible");
      if (!cup) cursorEl.classList.remove("is-hovering");
      else cursorEl.classList.add("is-hovering");
    }
  },
  onHoverMove(x, y) {
    if (!currentCupData) {
      hoverLabel.style.left = `${x}px`;
      hoverLabel.style.top = `${y}px`;
    }
  },
  onStateChange(cup, state, rect) {
    renderStory(cup, state, rect);
  },
  onLayoutUpdate(cup, rect) {
    currentCupRect = rect;
    if (cup && storyPanel.classList.contains("is-open")) {
      drawMarkers(cup, rect);
    }
  },
  onFilterReset(cat) {
    syncFilterUI(cat);
  }
});

// Expose engine for clean automated verification / debugging
window.__kintsugi = engine;

function syncFilterUI(cat) {
  filterBtns.forEach((b) => b.classList.toggle("is-active", b.dataset.filter === cat));
  indexFilterBtns.forEach((b) => b.classList.toggle("is-active", b.dataset.filter === cat));
}

filterBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const cat = btn.dataset.filter;
    syncFilterUI(cat);
    engine.setFilter(cat);
    renderIndexGrid(cat);
  });
});

indexFilterBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    const cat = btn.dataset.filter;
    syncFilterUI(cat);
    engine.setFilter(cat);
    renderIndexGrid(cat);
  });
});

shuffleBtn.addEventListener("click", () => {
  engine.shuffle();
});

storyClose.addEventListener("click", () => {
  engine.closeActiveCup();
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    engine.closeActiveCup();
  }
});

async function init() {
  initGoldCursor();
  observeReveals();

  const res = await fetch("data/cups.json");
  allCups = await res.json();

  const realCount = allCups.filter((c) => !c.placeholder).length;
  const placeholderCount = allCups.length - realCount;
  statTotal.textContent = `${allCups.length} VESSELS`;
  statReal.textContent = `${realCount} REAL · ${placeholderCount} PLACEHOLDER${placeholderCount === 1 ? "" : "S"}`;

  renderIndexGrid("All");
  await engine.loadCups(allCups);
}

init().catch((err) => {
  console.error("Failed to initialize KINTSUGI:", err);
});
