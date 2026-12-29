/**
 * AegisBlock — Interactive Visual Element Picker (Shadow DOM isolated, v1.1)
 * Includes: robustness meter, undo history, node count preview, ArrowUp/ArrowDown navigation.
 */

(() => {
  if (window.__aegisPickerActive) return;
  window.__aegisPickerActive = true;

  const HOST_DOMAIN = location.hostname.replace(/^www\./i, "").toLowerCase();
  let selectedEl = null;
  let hoveredEl = null;
  let locked = false;
  let previewHidden = false;
  let specificity = "specific";
  let undoStack = [];

  const rootHost = document.createElement("div");
  rootHost.id = "aegisblock-picker-root";
  rootHost.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;";
  const shadow = rootHost.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .highlight {
      position: fixed; pointer-events: none;
      border: 2px solid #38bdf8;
      background: rgba(56, 189, 248, 0.16);
      border-radius: 4px;
      box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.65), 0 8px 24px rgba(56, 189, 248, 0.25);
      transition: all 60ms ease-out;
      display: none;
    }
    .tag {
      position: absolute; top: -24px; left: -2px;
      background: #0f172a; color: #e0f2fe;
      font-size: 11px; font-weight: 600;
      padding: 2px 7px; border-radius: 4px;
      border: 1px solid #38bdf8;
      white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis;
    }
    .banner {
      position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
      background: rgba(11, 15, 25, 0.94); backdrop-filter: blur(10px);
      color: #f8fafc; border: 1px solid rgba(56, 189, 248, 0.45);
      border-radius: 999px; padding: 8px 16px; font-size: 12px;
      display: flex; align-items: center; gap: 8px;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45); pointer-events: auto;
    }
    .banner kbd {
      background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2);
      border-radius: 4px; padding: 1px 5px; font-size: 10px; font-family: ui-monospace, monospace;
    }
    .panel {
      position: fixed; bottom: 20px; right: 20px; width: 378px;
      background: rgba(11, 15, 25, 0.96); backdrop-filter: blur(14px);
      color: #f1f5f9; border: 1px solid rgba(99, 102, 241, 0.45);
      border-radius: 14px; padding: 14px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
      pointer-events: auto; display: none;
    }
    .panel.visible { display: block; }
    .panel-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
    .panel-title { font-size: 13px; font-weight: 700; color: #38bdf8; }
    .close-btn { background: transparent; border: none; color: #94a3b8; cursor: pointer; font-size: 16px; padding: 2px 6px; border-radius: 6px; }
    .close-btn:hover { background: rgba(255,255,255,0.08); color: #fff; }
    .selector-input {
      width: 100%; background: #020617; border: 1px solid #334155; color: #e2e8f0;
      border-radius: 8px; padding: 8px 10px; font-size: 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; margin-bottom: 10px; outline: none;
    }
    .selector-input:focus { border-color: #38bdf8; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 9px; font-size: 11px; color: #94a3b8; }
    .robust-badge { padding: 2px 8px; border-radius: 999px; font-weight: 700; font-size: 10.5px; }
    .robust-alta { background: rgba(16,185,129,0.18); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.35); }
    .robust-media { background: rgba(245,158,11,0.18); color: #fcd34d; border: 1px solid rgba(245,158,11,0.35); }
    .robust-baja { background: rgba(244,63,94,0.18); color: #fda4af; border: 1px solid rgba(244,63,94,0.35); }
    .seg { display: flex; background: #0f172a; border-radius: 8px; padding: 2px; border: 1px solid #1e293b; }
    .seg button { background: transparent; border: none; color: #94a3b8; font-size: 11px; padding: 4px 10px; border-radius: 6px; cursor: pointer; }
    .seg button.active { background: #1e293b; color: #38bdf8; font-weight: 600; }
    .mini-actions { display: flex; gap: 6px; }
    .mini-btn { padding: 3px 8px; border-radius: 6px; font-size: 11px; background: #1e293b; color: #e2e8f0; border: 1px solid #334155; cursor: pointer; }
    .mini-btn:disabled { opacity: 0.4; cursor: default; }
    .actions { display: flex; gap: 8px; margin-top: 6px; }
    .btn { flex: 1; border: none; border-radius: 8px; padding: 8px 12px; font-size: 12px; font-weight: 600; cursor: pointer; }
    .btn:hover { opacity: 0.92; }
    .btn-ghost { background: #1e293b; color: #e2e8f0; }
    .btn-primary { background: linear-gradient(135deg, #0ea5e9, #6366f1); color: #fff; }
    .toast {
      position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
      background: #059669; color: #fff; padding: 8px 16px; border-radius: 999px;
      font-size: 12px; font-weight: 600; box-shadow: 0 10px 25px rgba(5, 150, 105, 0.4);
    }
  `;
  shadow.appendChild(style);

  const highlight = document.createElement("div");
  highlight.className = "highlight";
  const tag = document.createElement("div");
  tag.className = "tag";
  highlight.appendChild(tag);
  shadow.appendChild(highlight);

  const banner = document.createElement("div");
  banner.className = "banner";
  const bText = document.createElement("span");
  bText.textContent = "AegisBlock Selector: clic para fijar · ";
  const kUp = document.createElement("kbd");
  kUp.textContent = "↑";
  const s1 = document.createElement("span");
  s1.textContent = " padre · ";
  const kEsc = document.createElement("kbd");
  kEsc.textContent = "Esc";
  const s2 = document.createElement("span");
  s2.textContent = " salir";
  banner.append(bText, kUp, s1, kEsc, s2);
  shadow.appendChild(banner);

  const panel = document.createElement("div");
  panel.className = "panel";

  const pHeader = document.createElement("div");
  pHeader.className = "panel-header";
  const pTitle = document.createElement("div");
  pTitle.className = "panel-title";
  pTitle.textContent = `Bloquear en ${HOST_DOMAIN}`;
  const closeBtn = document.createElement("button");
  closeBtn.className = "close-btn";
  closeBtn.textContent = "✕";
  pHeader.append(pTitle, closeBtn);

  const selectorInput = document.createElement("input");
  selectorInput.type = "text";
  selectorInput.className = "selector-input";
  selectorInput.spellcheck = false;

  const modeRow = document.createElement("div");
  modeRow.className = "row";
  const modeLabel = document.createElement("span");
  modeLabel.textContent = "Precisión:";
  const seg = document.createElement("div");
  seg.className = "seg";
  const btnSpec = document.createElement("button");
  btnSpec.textContent = "Específico";
  btnSpec.className = "active";
  const btnBroad = document.createElement("button");
  btnBroad.textContent = "Amplio";
  seg.append(btnSpec, btnBroad);
  modeRow.append(modeLabel, seg);

  const robustRow = document.createElement("div");
  robustRow.className = "row";
  const robustLabel = document.createElement("span");
  robustLabel.textContent = "Robustez del selector:";
  const robustBadge = document.createElement("span");
  robustBadge.className = "robust-badge robust-alta";
  robustBadge.textContent = "Alta";
  robustRow.append(robustLabel, robustBadge);

  const matchRow = document.createElement("div");
  matchRow.className = "row";
  const matchInfo = document.createElement("span");
  matchInfo.textContent = "Afecta a 1 elemento";
  const miniActions = document.createElement("div");
  miniActions.className = "mini-actions";
  const undoBtn = document.createElement("button");
  undoBtn.className = "mini-btn";
  undoBtn.textContent = "↶ Deshacer";
  undoBtn.disabled = true;
  const parentBtn = document.createElement("button");
  parentBtn.className = "mini-btn";
  parentBtn.textContent = "↑ Padre";
  miniActions.append(undoBtn, parentBtn);
  matchRow.append(matchInfo, miniActions);

  const actions = document.createElement("div");
  actions.className = "actions";
  const previewBtn = document.createElement("button");
  previewBtn.className = "btn btn-ghost";
  previewBtn.textContent = "Previsualizar";
  const cancelBtn = document.createElement("button");
  cancelBtn.className = "btn btn-ghost";
  cancelBtn.textContent = "Cancelar";
  const applyBtn = document.createElement("button");
  applyBtn.className = "btn btn-primary";
  applyBtn.textContent = "Bloquear";
  actions.append(previewBtn, cancelBtn, applyBtn);

  panel.append(pHeader, selectorInput, modeRow, robustRow, matchRow, actions);
  shadow.appendChild(panel);
  document.documentElement.appendChild(rootHost);

  function escapeCss(str) {
    return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(str) : str.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  function evaluateRobustness(sel, matchCount) {
    if (!sel || matchCount < 0) return { level: "baja", label: "Inválido" };
    if (sel.includes(":nth-of-type") || sel.includes(":nth-child") || (sel.match(/>/g) || []).length >= 2) {
      return { level: "baja", label: "Baja (frágil)" };
    }
    if (/^#[a-zA-Z_-]/.test(sel) && !/\d{5,}/.test(sel)) {
      return { level: "alta", label: "Alta (ID estable)" };
    }
    if (/\[data-(ad-slot|testid|adunit|widget-id)/i.test(sel)) {
      return { level: "alta", label: "Alta (atributo)" };
    }
    if (matchCount > 8) {
      return { level: "baja", label: "Baja (muy amplio)" };
    }
    return { level: "media", label: "Media (clase)" };
  }

  function computeSelector(el, mode = "specific") {
    if (!el || el === document.body || el === document.documentElement) return "body";
    if (el.id && mode === "specific" && !/\d{5,}/.test(el.id)) {
      return `#${escapeCss(el.id)}`;
    }
    const tagName = el.tagName.toLowerCase();
    for (const attr of ["data-ad-slot", "data-testid", "data-adunit", "aria-label"]) {
      const val = el.getAttribute(attr);
      if (val && val.length < 50 && mode === "specific") {
        return `${tagName}[${attr}="${val.replace(/"/g, '\\"')}"]`;
      }
    }
    const classes = Array.from(el.classList || []).filter((c) => c && c.length < 40 && !/^aegis/.test(c));
    if (classes.length > 0) {
      if (mode === "broad") return `${tagName}.${escapeCss(classes[0])}`;
      return `${tagName}.${classes.slice(0, 2).map(escapeCss).join(".")}`;
    }
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && cur !== document.body && depth < 3) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${escapeCss(cur.id)}`);
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const siblings = Array.from(parent.children).filter((ch) => ch.tagName === cur.tagName);
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(cur) + 1})`;
      }
      parts.unshift(part);
      cur = parent;
      depth++;
    }
    return parts.join(" > ");
  }

  function updateMetrics(sel) {
    let count = -1;
    try {
      count = document.querySelectorAll(sel).length;
      matchInfo.textContent = count === 1 ? "Afecta a 1 elemento" : `Afecta a ${count} elementos`;
    } catch {
      matchInfo.textContent = "Selector CSS inválido";
    }
    const rob = evaluateRobustness(sel, count);
    robustBadge.className = `robust-badge robust-${rob.level}`;
    robustBadge.textContent = rob.label;
    undoBtn.disabled = undoStack.length === 0;
  }

  function pushUndo() {
    if (selectedEl) {
      undoStack.push({ el: selectedEl, selector: selectorInput.value });
      if (undoStack.length > 25) undoStack.shift();
    }
  }

  function highlightElement(el) {
    if (!el || el === rootHost || el === document.documentElement) {
      highlight.style.display = "none";
      return;
    }
    const r = el.getBoundingClientRect();
    highlight.style.display = "block";
    highlight.style.left = `${Math.max(0, r.left)}px`;
    highlight.style.top = `${Math.max(0, r.top)}px`;
    highlight.style.width = `${Math.max(0, r.width)}px`;
    highlight.style.height = `${Math.max(0, r.height)}px`;
    tag.textContent = `${el.tagName.toLowerCase()} · ${Math.round(r.width)}×${Math.round(r.height)}`;
    tag.style.top = r.top < 26 ? "4px" : "-24px";
    tag.style.left = r.top < 26 ? "4px" : "-2px";
  }

  function togglePreview(forceState) {
    const sel = selectorInput.value.trim();
    const shouldHide = typeof forceState === "boolean" ? forceState : !previewHidden;
    document.getElementById("aegisblock-picker-preview")?.remove();

    if (shouldHide && sel) {
      try {
        document.querySelectorAll(sel);
        const st = document.createElement("style");
        st.id = "aegisblock-picker-preview";
        st.textContent = `${sel} { opacity: 0.08 !important; outline: 2px dashed #f43f5e !important; }`;
        (document.head || document.documentElement).appendChild(st);
        previewHidden = true;
        previewBtn.textContent = "Mostrar";
        return;
      } catch {
        // invalid
      }
    }
    previewHidden = false;
    previewBtn.textContent = "Previsualizar";
  }

  function selectElement(el, recordUndo = false) {
    if (recordUndo) pushUndo();
    selectedEl = el;
    locked = true;
    const sel = computeSelector(el, specificity);
    selectorInput.value = sel;
    updateMetrics(sel);
    highlightElement(el);
    panel.classList.add("visible");
    togglePreview(false);
  }

  function showToast(text) {
    const t = document.createElement("div");
    t.className = "toast";
    t.textContent = text;
    shadow.appendChild(t);
    setTimeout(() => {
      t.remove();
      cleanup();
    }, 1100);
  }

  function cleanup() {
    window.__aegisPickerActive = false;
    document.getElementById("aegisblock-picker-preview")?.remove();
    document.removeEventListener("mousemove", onMouseMove, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    rootHost.remove();
  }

  function onMouseMove(e) {
    if (locked) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || el === rootHost || el === hoveredEl) return;
    hoveredEl = el;
    highlightElement(el);
  }

  function onClick(e) {
    if (e.composedPath().includes(panel) || e.composedPath().includes(banner)) return;
    e.preventDefault();
    e.stopPropagation();
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (el && el !== rootHost) {
      undoStack = [];
      selectElement(el, false);
    }
  }

  function onKeyDown(e) {
    if (e.key === "Escape") {
      e.preventDefault();
      cleanup();
    } else if (e.key === "ArrowUp") {
      const target = locked ? selectedEl : hoveredEl;
      if (target?.parentElement && target.parentElement !== document.body && target.parentElement !== document.documentElement) {
        e.preventDefault();
        if (locked) selectElement(target.parentElement, true);
        else {
          hoveredEl = target.parentElement;
          highlightElement(hoveredEl);
        }
      }
    } else if (e.key === "ArrowDown" && undoStack.length > 0 && locked) {
      e.preventDefault();
      undoBtn.click();
    }
  }

  selectorInput.addEventListener("input", () => {
    updateMetrics(selectorInput.value.trim());
    if (previewHidden) togglePreview(true);
  });

  btnSpec.addEventListener("click", () => {
    specificity = "specific";
    btnSpec.classList.add("active");
    btnBroad.classList.remove("active");
    if (selectedEl) selectElement(selectedEl, true);
  });

  btnBroad.addEventListener("click", () => {
    specificity = "broad";
    btnBroad.classList.add("active");
    btnSpec.classList.remove("active");
    if (selectedEl) selectElement(selectedEl, true);
  });

  parentBtn.addEventListener("click", () => {
    if (selectedEl?.parentElement && selectedEl.parentElement !== document.body) {
      selectElement(selectedEl.parentElement, true);
    }
  });

  undoBtn.addEventListener("click", () => {
    const prev = undoStack.pop();
    if (!prev) return;
    selectedEl = prev.el;
    selectorInput.value = prev.selector;
    updateMetrics(prev.selector);
    highlightElement(prev.el);
    if (previewHidden) togglePreview(true);
  });

  previewBtn.addEventListener("click", () => togglePreview());
  cancelBtn.addEventListener("click", cleanup);
  closeBtn.addEventListener("click", cleanup);

  applyBtn.addEventListener("click", () => {
    const sel = selectorInput.value.trim();
    if (!sel) return;
    chrome.runtime.sendMessage({
      type: "aegis_add_cosmetic_rule",
      domain: HOST_DOMAIN,
      selector: sel
    }, (res) => {
      if (res?.ok) {
        document.getElementById("aegisblock-picker-preview")?.remove();
        const instant = document.createElement("style");
        instant.textContent = `${sel} { display: none !important; }`;
        (document.head || document.documentElement).appendChild(instant);
        chrome.runtime.sendMessage({
          type: "aegis_record_blocks",
          count: 1,
          source: "cosmetic",
          pageDomain: HOST_DOMAIN
        }).catch(() => {});
        panel.classList.remove("visible");
        banner.style.display = "none";
        highlight.style.display = "none";
        showToast("Elemento bloqueado permanentemente ✓");
      } else {
        matchInfo.textContent = res?.error || "Error al guardar";
      }
    });
  });

  document.addEventListener("mousemove", onMouseMove, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
})();
