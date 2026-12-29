(() => {
  let currentState = null;

  const $ = (id) => document.getElementById(id);
  const powerBtn = $("powerBtn");
  const statusLabel = $("statusLabel");
  const sensitiveBanner = $("sensitiveBanner");
  const siteDomain = $("siteDomain");
  const siteSub = $("siteSub");
  const whitelistBtn = $("whitelistBtn");
  const tempPauseBtn = $("tempPauseBtn");
  const cleanUrlBar = $("cleanUrlBar");
  const cleanUrlTitle = $("cleanUrlTitle");
  const cleanUrlParams = $("cleanUrlParams");
  const copyCleanBtn = $("copyCleanBtn");
  const tabBlockedVal = $("tabBlockedVal");
  const totalBlockedVal = $("totalBlockedVal");
  const savedVal = $("savedVal");
  const timeSavedVal = $("timeSavedVal");
  const sparkChart = $("sparkChart");
  const troubleToggleBtn = $("troubleToggleBtn");
  const troubleDrawer = $("troubleDrawer");
  const troubleArrow = $("troubleArrow");
  const ovDisableCosmetic = $("ovDisableCosmetic");
  const ovDisableScripts = $("ovDisableScripts");
  const ovReloadBtn = $("ovReloadBtn");
  const pickerBtn = $("pickerBtn");
  const inspectorBtn = $("inspectorBtn");
  const openDashboardBtn = $("openDashboardBtn");
  const toastEl = $("toast");

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove("show"), 2000);
  }

  function formatNumber(n) {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
    if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
    return n.toLocaleString("es-ES");
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function formatTime(ms) {
    const s = Math.round(ms / 1000);
    if (s >= 3600) return `${(s / 3600).toFixed(1)} h ahorradas`;
    if (s >= 60) return `${Math.round(s / 60)} min ahorrados`;
    return `${s} s ahorrados`;
  }

  function renderSparkline(history14) {
    const last7 = (history14 || []).slice(-7);
    while (sparkChart.firstChild) sparkChart.removeChild(sparkChart.firstChild);

    const NS = "http://www.w3.org/2000/svg";
    const defs = document.createElementNS(NS, "defs");
    const grad = document.createElementNS(NS, "linearGradient");
    grad.setAttribute("id", "aegisSparkGrad");
    grad.setAttribute("x1", "0");
    grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0");
    grad.setAttribute("y2", "1");
    const s1 = document.createElementNS(NS, "stop");
    s1.setAttribute("offset", "0%");
    s1.setAttribute("stop-color", "#38bdf8");
    s1.setAttribute("stop-opacity", "0.42");
    const s2 = document.createElementNS(NS, "stop");
    s2.setAttribute("offset", "100%");
    s2.setAttribute("stop-color", "#6366f1");
    s2.setAttribute("stop-opacity", "0.02");
    grad.append(s1, s2);
    defs.appendChild(grad);
    sparkChart.appendChild(defs);

    const w = 320;
    const h = 42;
    const padX = 6;
    const padY = 6;
    const maxVal = Math.max(5, ...last7.map((d) => d.count));

    const pts = last7.map((d, i) => {
      const x = padX + (i / Math.max(1, last7.length - 1)) * (w - padX * 2);
      const y = h - padY - (d.count / maxVal) * (h - padY * 2);
      return [x, y];
    });

    if (pts.length >= 2) {
      const lineD = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
      const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z`;

      const area = document.createElementNS(NS, "path");
      area.setAttribute("d", areaD);
      area.setAttribute("fill", "url(#aegisSparkGrad)");
      sparkChart.appendChild(area);

      const line = document.createElementNS(NS, "path");
      line.setAttribute("d", lineD);
      line.setAttribute("fill", "none");
      line.setAttribute("stroke", "#38bdf8");
      line.setAttribute("stroke-width", "2");
      line.setAttribute("stroke-linecap", "round");
      line.setAttribute("stroke-linejoin", "round");
      sparkChart.appendChild(line);

      const last = pts[pts.length - 1];
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", last[0].toFixed(1));
      dot.setAttribute("cy", last[1].toFixed(1));
      dot.setAttribute("r", "3");
      dot.setAttribute("fill", "#e0f2fe");
      dot.setAttribute("stroke", "#38bdf8");
      dot.setAttribute("stroke-width", "1.5");
      sparkChart.appendChild(dot);
    }
  }

  function render(state) {
    currentState = state;
    const { enabled, activeTab, stats, rulesets, features } = state;

    powerBtn.classList.remove("active", "site-paused");
    statusLabel.classList.remove("paused", "off");
    sensitiveBanner.hidden = !activeTab.sensitive;

    if (!enabled) {
      statusLabel.textContent = "Desactivado globalmente";
      statusLabel.classList.add("off");
    } else if (activeTab.tempPauseExpiresAt > Date.now()) {
      const minsLeft = Math.max(1, Math.ceil((activeTab.tempPauseExpiresAt - Date.now()) / 60000));
      powerBtn.classList.add("site-paused");
      statusLabel.textContent = `Pausa temporal (${minsLeft} min restantes)`;
      statusLabel.classList.add("paused");
    } else if (activeTab.whitelisted) {
      powerBtn.classList.add("site-paused");
      statusLabel.textContent = "Pausado en este sitio";
      statusLabel.classList.add("paused");
    } else if (activeTab.sensitive) {
      powerBtn.classList.add("active");
      statusLabel.textContent = "Modo sensible (protección segura)";
    } else {
      powerBtn.classList.add("active");
      statusLabel.textContent = "Protección activa";
    }

    if (activeTab.isWebPage && activeTab.domain) {
      siteDomain.textContent = activeTab.domain;
      siteSub.textContent = !enabled
        ? "Escudo global desactivado"
        : activeTab.tempPauseExpiresAt > Date.now()
          ? "Regla de sesión temporal activa"
          : activeTab.whitelisted
            ? "En lista blanca permanente"
            : "Escudo activo en esta pestaña";

      whitelistBtn.disabled = false;
      whitelistBtn.classList.toggle("whitelisted", activeTab.whitelisted);
      whitelistBtn.textContent = activeTab.whitelisted ? "Reactivar" : "Pausar sitio";

      tempPauseBtn.disabled = !enabled;
      const isPausedTemp = activeTab.tempPauseExpiresAt > Date.now();
      tempPauseBtn.classList.toggle("active", isPausedTemp);
      tempPauseBtn.textContent = isPausedTemp ? "Reanudar" : "5 min";

      troubleToggleBtn.disabled = false;
      ovDisableCosmetic.checked = !!activeTab.siteOverride?.disableCosmetic;
      ovDisableScripts.checked = !!activeTab.siteOverride?.disableScripts;
      pickerBtn.disabled = activeTab.sensitive;
    } else {
      siteDomain.textContent = "Página del navegador";
      siteSub.textContent = "No se bloquean páginas internas";
      whitelistBtn.disabled = true;
      tempPauseBtn.disabled = true;
      troubleToggleBtn.disabled = true;
      pickerBtn.disabled = true;
    }

    if (activeTab.cleanUrl?.changed) {
      cleanUrlBar.hidden = false;
      const n = activeTab.cleanUrl.removed.length;
      cleanUrlTitle.textContent = `${n} parámetro${n === 1 ? "" : "s"} de rastreo detectado${n === 1 ? "" : "s"}`;
      cleanUrlParams.textContent = activeTab.cleanUrl.removed.map((r) => `${r.key}`).join(", ");
    } else {
      cleanUrlBar.hidden = true;
    }

    tabBlockedVal.textContent = formatNumber(activeTab.blocked || 0);
    totalBlockedVal.textContent = formatNumber(stats.totalBlocked || 0);
    savedVal.textContent = formatBytes(stats.dataSavedBytes || 0);
    timeSavedVal.textContent = formatTime(stats.timeSavedMs || 0);

    renderSparkline(stats.history14);

    document.querySelectorAll("input[data-ruleset]").forEach((inp) => {
      inp.checked = !!rulesets[inp.dataset.ruleset];
    });
    document.querySelectorAll("input[data-feature]").forEach((inp) => {
      inp.checked = !!features[inp.dataset.feature];
    });
  }

  function refresh() {
    chrome.runtime.sendMessage({ type: "aegis_get_state" }, (res) => {
      if (chrome.runtime.lastError || !res?.ok) return;
      render(res.state);
    });
  }

  function notifyActiveTabUpdate() {
    if (currentState?.activeTab?.id != null) {
      chrome.tabs.sendMessage(currentState.activeTab.id, { type: "aegis_config_updated" }).catch(() => {});
    }
  }

  powerBtn.addEventListener("click", () => {
    if (!currentState) return;
    const next = !currentState.enabled;
    chrome.runtime.sendMessage({ type: "aegis_set_enabled", enabled: next }, () => {
      notifyActiveTabUpdate();
      showToast(next ? "AegisBlock activado" : "AegisBlock pausado");
      refresh();
    });
  });

  whitelistBtn.addEventListener("click", () => {
    const dom = currentState?.activeTab?.domain;
    if (!dom) return;
    chrome.runtime.sendMessage({ type: "aegis_toggle_whitelist", domain: dom }, (res) => {
      if (res?.ok) {
        notifyActiveTabUpdate();
        showToast(res.whitelisted ? `Pausado en ${dom}` : `Reactivado en ${dom}`);
        refresh();
      }
    });
  });

  tempPauseBtn.addEventListener("click", () => {
    const tab = currentState?.activeTab;
    if (!tab || tab.id == null) return;
    const cancel = tab.tempPauseExpiresAt > Date.now();
    chrome.runtime.sendMessage({
      type: "aegis_temp_pause_tab",
      tabId: tab.id,
      domain: tab.domain,
      minutes: 5,
      cancel
    }, () => {
      notifyActiveTabUpdate();
      showToast(cancel ? "Pausa temporal cancelada" : "Pausado 5 min en esta pestaña");
      refresh();
    });
  });

  copyCleanBtn.addEventListener("click", async () => {
    const info = currentState?.activeTab?.cleanUrl;
    if (!info?.cleanUrl) return;
    try {
      await navigator.clipboard.writeText(info.cleanUrl);
      const reasons = info.removed.map((r) => `${r.key}`).join(", ");
      showToast(`Copiado sin: ${reasons}`);
    } catch {
      showToast("No se pudo copiar al portapapeles");
    }
  });

  troubleToggleBtn.addEventListener("click", () => {
    const isHidden = troubleDrawer.hidden;
    troubleDrawer.hidden = !isHidden;
    troubleArrow.textContent = isHidden ? "▴" : "▾";
  });

  ovDisableCosmetic.addEventListener("change", () => {
    const dom = currentState?.activeTab?.domain;
    if (!dom) return;
    chrome.runtime.sendMessage({
      type: "aegis_set_site_override",
      domain: dom,
      disableCosmetic: ovDisableCosmetic.checked
    }, () => {
      notifyActiveTabUpdate();
      showToast(ovDisableCosmetic.checked ? "Cosmético desactivado aquí" : "Cosmético reactivado");
    });
  });

  ovDisableScripts.addEventListener("change", () => {
    const dom = currentState?.activeTab?.domain;
    if (!dom) return;
    chrome.runtime.sendMessage({
      type: "aegis_set_site_override",
      domain: dom,
      disableScripts: ovDisableScripts.checked
    }, () => {
      notifyActiveTabUpdate();
      showToast(ovDisableScripts.checked ? "Scriptlets desactivados aquí" : "Scriptlets reactivados");
    });
  });

  ovReloadBtn.addEventListener("click", () => {
    if (currentState?.activeTab?.id != null) {
      chrome.tabs.reload(currentState.activeTab.id);
      window.close();
    }
  });

  document.querySelectorAll("input[data-ruleset]").forEach((inp) => {
    inp.addEventListener("change", () => {
      chrome.runtime.sendMessage({
        type: "aegis_toggle_ruleset",
        rulesetId: inp.dataset.ruleset,
        enabled: inp.checked
      }, () => {
        showToast(inp.checked ? "Módulo activado" : "Módulo desactivado");
      });
    });
  });

  document.querySelectorAll("input[data-feature]").forEach((inp) => {
    inp.addEventListener("change", () => {
      chrome.runtime.sendMessage({
        type: "aegis_set_feature",
        key: inp.dataset.feature,
        value: inp.checked
      }, () => {
        notifyActiveTabUpdate();
      });
    });
  });

  pickerBtn.addEventListener("click", () => {
    const tabId = currentState?.activeTab?.id;
    chrome.runtime.sendMessage({ type: "aegis_launch_picker", tabId }, (res) => {
      if (res?.ok) window.close();
      else showToast(res?.error || "No disponible en esta página");
    });
  });

  function openOptions(tabHash = "") {
    const url = chrome.runtime.getURL(`options/options.html${tabHash}`);
    chrome.tabs.create({ url });
    window.close();
  }

  openDashboardBtn.addEventListener("click", () => openOptions(""));
  inspectorBtn.addEventListener("click", () => openOptions("#inspector"));

  refresh();
})();
