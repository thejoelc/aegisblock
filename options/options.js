(() => {
  const BUILTIN_META = [
    { id: "ads_ruleset", name: "Anuncios y popunders", desc: "21 reglas agrupadas · 210 dominios/rutas + stubs AdSense/GPT/ad_status" },
    { id: "trackers_ruleset", name: "Rastreadores y analítica", desc: "8 reglas agrupadas · 139 dominios/rutas (solo 3rd-party)" },
    { id: "malware_ruleset", name: "Malware y cryptominers", desc: "1 regla agrupada · 60 dominios maliciosos y NoCoin" },
    { id: "annoyances_ruleset", name: "Cookies y molestias (opcional)", desc: "1 regla agrupada · 54 SDKs de banners/popups (apagado por defecto)" },
    { id: "social_ruleset", name: "Rastreadores sociales (opcional)", desc: "1 regla agrupada · 35 pixels sociales (apagado por defecto)" },
    { id: "url_cleaner_ruleset", name: "Limpiador de URLs (GET seguro)", desc: "1 regla · 53 parámetros tracking, excluye OAuth/banca/DRM" },
    { id: "compiled_easylist_ruleset", name: "EasyList (compilado)", desc: "1.720 reglas · 54.619 dominios + 1.553 rutas (50 excepciones @@)" },
    { id: "compiled_es_ruleset", name: "EasyList Spanish (compilado)", desc: "572 reglas · 59 dominios + 550 rutas ES (54 excepciones @@)" },
    { id: "compiled_privacy_ruleset", name: "EasyPrivacy (compilado)", desc: "1.923 reglas · 47.967 dominios + 1.721 rutas (106 excepciones @@)" },
    { id: "compiled_nocoin_ruleset", name: "NoCoin (compilado)", desc: "106 reglas · 195 dominios + 101 rutas (4 excepciones @@)" }
  ];

  const RECOMMENDED_LISTS = [
    { name: "EasyList Spanish", url: "https://easylist-downloads.adblockplus.org/easylistspanish.txt", desc: "Anuncios en webs españolas e hispanohablantes" },
    { name: "NoCoin (Cryptojacking)", url: "https://raw.githubusercontent.com/hoshsadiq/adblock-nocoin-list/master/nocoin.txt", desc: "Bloqueo adicional de minería en navegador" },
    { name: "Actually Legitimate URL Shortener", url: "https://raw.githubusercontent.com/DandelionSprout/adfilt/master/LegitimateURLShortener.txt", desc: "Reglas complementarias de limpieza de enlaces" }
  ];

  const $ = (id) => document.getElementById(id);
  let state = null;

  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2300);
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
    if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
    if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${bytes} B`;
  }

  function formatTime(ms) {
    const s = Math.round(ms / 1000);
    if (s >= 3600) return `${(s / 3600).toFixed(1)} h`;
    if (s >= 60) return `${Math.round(s / 60)} min`;
    return `${s} s`;
  }

  function send(payload) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(payload, (res) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(res || { ok: false });
        }
      });
    });
  }

  function switchTab(tabName) {
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
    if (tabName === "inspector") loadInspector();
  }

  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTab(btn.dataset.tab);
      history.replaceState(null, "", `#${btn.dataset.tab}`);
    });
  });

  function renderBarChart(history14) {
    const svg = $("barChart");
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const NS = "http://www.w3.org/2000/svg";

    const defs = document.createElementNS(NS, "defs");
    const grad = document.createElementNS(NS, "linearGradient");
    grad.setAttribute("id", "barGrad");
    grad.setAttribute("x1", "0");
    grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0");
    grad.setAttribute("y2", "1");
    const s1 = document.createElementNS(NS, "stop");
    s1.setAttribute("offset", "0%");
    s1.setAttribute("stop-color", "#38bdf8");
    const s2 = document.createElementNS(NS, "stop");
    s2.setAttribute("offset", "100%");
    s2.setAttribute("stop-color", "#6366f1");
    grad.append(s1, s2);
    defs.appendChild(grad);
    svg.appendChild(defs);

    const w = 760;
    const h = 220;
    const padL = 36;
    const padR = 12;
    const padT = 18;
    const padB = 30;
    const chartW = w - padL - padR;
    const chartH = h - padT - padB;
    const maxVal = Math.max(5, ...history14.map((d) => d.count));

    // Horizontal grid lines
    for (let i = 0; i <= 4; i++) {
      const y = padT + (chartH / 4) * i;
      const line = document.createElementNS(NS, "line");
      line.setAttribute("x1", padL);
      line.setAttribute("x2", w - padR);
      line.setAttribute("y1", y);
      line.setAttribute("y2", y);
      line.setAttribute("stroke", "rgba(148,163,184,0.12)");
      svg.appendChild(line);

      const lbl = document.createElementNS(NS, "text");
      lbl.setAttribute("x", padL - 8);
      lbl.setAttribute("y", y + 4);
      lbl.setAttribute("text-anchor", "end");
      lbl.setAttribute("fill", "#64748b");
      lbl.setAttribute("font-size", "10");
      lbl.textContent = String(Math.round(maxVal * (1 - i / 4)));
      svg.appendChild(lbl);
    }

    const step = chartW / history14.length;
    const barW = Math.min(34, step * 0.62);

    history14.forEach((d, idx) => {
      const bh = Math.max(d.count > 0 ? 4 : 2, (d.count / maxVal) * chartH);
      const x = padL + idx * step + (step - barW) / 2;
      const y = padT + chartH - bh;

      const rect = document.createElementNS(NS, "rect");
      rect.setAttribute("x", x.toFixed(1));
      rect.setAttribute("y", y.toFixed(1));
      rect.setAttribute("width", barW.toFixed(1));
      rect.setAttribute("height", bh.toFixed(1));
      rect.setAttribute("rx", "5");
      rect.setAttribute("fill", d.count > 0 ? "url(#barGrad)" : "rgba(148,163,184,0.18)");
      const title = document.createElementNS(NS, "title");
      title.textContent = `${d.date}: ${d.count} bloqueos`;
      rect.appendChild(title);
      svg.appendChild(rect);

      const t = document.createElementNS(NS, "text");
      t.setAttribute("x", (x + barW / 2).toFixed(1));
      t.setAttribute("y", h - 10);
      t.setAttribute("text-anchor", "middle");
      t.setAttribute("fill", "#94a3b8");
      t.setAttribute("font-size", "10");
      t.textContent = d.label;
      svg.appendChild(t);
    });
  }

  function renderTopDomains(topDomains) {
    const container = $("topDomainsList");
    container.textContent = "";
    if (!topDomains || topDomains.length === 0) {
      const p = document.createElement("div");
      p.className = "empty";
      p.textContent = "Aún no hay suficientes datos. Navega un poco para ver los dominios más bloqueados.";
      container.appendChild(p);
      return;
    }
    const maxCount = topDomains[0].count || 1;
    for (const item of topDomains) {
      const row = document.createElement("div");
      row.className = "list-row";
      const meta = document.createElement("div");
      meta.className = "meta";
      const strong = document.createElement("strong");
      strong.textContent = item.domain;
      const small = document.createElement("small");
      small.textContent = `${item.count.toLocaleString("es-ES")} bloqueos`;
      meta.append(strong, small);

      const barWrap = document.createElement("div");
      barWrap.className = "domain-bar-wrap";
      const barFill = document.createElement("div");
      barFill.className = "domain-bar-fill";
      barFill.style.width = `${Math.max(4, Math.round((item.count / maxCount) * 100))}%`;
      barWrap.appendChild(barFill);

      const allowBtn = document.createElement("button");
      allowBtn.className = "btn ghost mini";
      allowBtn.textContent = "Permitir";
      allowBtn.addEventListener("click", async () => {
        const res = await send({ type: "aegis_toggle_whitelist", domain: item.domain, force: true });
        if (res.ok) {
          toast(`${item.domain} añadido a la lista blanca`);
          await loadAll();
        }
      });

      row.append(meta, barWrap, allowBtn);
      container.appendChild(row);
    }
  }

  function renderBuiltinRulesets() {
    const grid = $("builtinRulesets");
    grid.textContent = "";
    for (const meta of BUILTIN_META) {
      const item = document.createElement("label");
      item.className = "ruleset-item";
      const info = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = meta.name;
      const span = document.createElement("span");
      span.textContent = meta.desc;
      info.append(strong, span);

      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!state.rulesets[meta.id];
      input.style.cssText = "position:absolute;opacity:0;pointer-events:none;";
      input.addEventListener("change", async () => {
        await send({ type: "aegis_toggle_ruleset", rulesetId: meta.id, enabled: input.checked });
        toast(input.checked ? `${meta.name} activado` : `${meta.name} desactivado`);
        await refreshRuleCounts();
      });

      const sw = document.createElement("span");
      sw.className = "switch";
      item.append(info, input, sw);
      grid.appendChild(item);
    }
  }

  function renderImportedLists() {
    const c = $("importedListsContainer");
    c.textContent = "";
    if (!state.filterLists.length) {
      const p = document.createElement("div");
      p.className = "empty";
      p.textContent = "No has importado ninguna lista adicional todavía.";
      c.appendChild(p);
      return;
    }

    for (const list of state.filterLists) {
      const row = document.createElement("div");
      row.className = "list-row";
      const meta = document.createElement("div");
      meta.className = "meta";
      const strong = document.createElement("strong");
      strong.textContent = list.name;
      const small = document.createElement("small");
      const updated = list.updatedAt ? new Date(list.updatedAt).toLocaleString("es-ES") : "";
      small.textContent = `${list.dnrCount} reglas red · ${list.cosmeticCount} cosméticas${updated ? ` · ${updated}` : ""}${list.lastError ? ` · Error: ${list.lastError}` : ""}`;
      meta.append(strong, small);

      const grp = document.createElement("div");
      grp.className = "btn-group";

      const toggleBtn = document.createElement("button");
      toggleBtn.className = "btn ghost mini";
      toggleBtn.textContent = list.enabled ? "Pausar" : "Activar";
      toggleBtn.addEventListener("click", async () => {
        await send({ type: "aegis_toggle_filter_list", id: list.id, enabled: !list.enabled });
        toast(list.enabled ? "Lista pausada" : "Lista activada");
        await loadAll();
      });

      grp.appendChild(toggleBtn);

      if (list.url) {
        const refBtn = document.createElement("button");
        refBtn.className = "btn ghost mini";
        refBtn.textContent = "Actualizar";
        refBtn.addEventListener("click", async () => {
          refBtn.textContent = "...";
          const res = await send({ type: "aegis_refresh_filter_list", id: list.id });
          toast(res.ok ? `Actualizada (${res.stats.compiledDnr} reglas)` : (res.error || "Error"));
          await loadAll();
        });
        grp.appendChild(refBtn);
      }

      const delBtn = document.createElement("button");
      delBtn.className = "btn danger-ghost mini";
      delBtn.textContent = "Eliminar";
      delBtn.addEventListener("click", async () => {
        await send({ type: "aegis_delete_filter_list", id: list.id });
        toast("Lista eliminada");
        await loadAll();
      });
      grp.appendChild(delBtn);

      row.append(meta, grp);
      c.appendChild(row);
    }
  }

  function renderCustomRules() {
    const c = $("customRulesList");
    c.textContent = "";
    if (!state.customRules.length) {
      const p = document.createElement("div");
      p.className = "empty";
      p.textContent = "No tienes reglas de red personalizadas.";
      c.appendChild(p);
    } else {
      for (const rule of state.customRules) {
        const row = document.createElement("div");
        row.className = "list-row";
        const meta = document.createElement("div");
        meta.className = "meta";
        const code = document.createElement("code");
        code.textContent = rule;
        meta.appendChild(code);

        const del = document.createElement("button");
        del.className = "btn danger-ghost mini";
        del.textContent = "Eliminar";
        del.addEventListener("click", async () => {
          await send({ type: "aegis_remove_custom_rule", rule });
          await loadAll();
        });

        row.append(meta, del);
        c.appendChild(row);
      }
    }

    const cc = $("cosmeticRulesList");
    cc.textContent = "";
    if (!state.cosmeticRules.length) {
      const p = document.createElement("div");
      p.className = "empty";
      p.textContent = "Aún no has ocultado elementos manualmente con el selector visual.";
      cc.appendChild(p);
    } else {
      for (const r of state.cosmeticRules) {
        const row = document.createElement("div");
        row.className = "list-row";
        const meta = document.createElement("div");
        meta.className = "meta";
        const strong = document.createElement("strong");
        strong.textContent = r.domain;
        const small = document.createElement("small");
        small.textContent = r.selector;
        meta.append(strong, small);

        const del = document.createElement("button");
        del.className = "btn danger-ghost mini";
        del.textContent = "Eliminar";
        del.addEventListener("click", async () => {
          await send({ type: "aegis_remove_cosmetic_rule", id: r.id });
          await loadAll();
        });

        row.append(meta, del);
        cc.appendChild(row);
      }
    }
  }

  function renderWhitelist() {
    const c = $("whitelistContainer");
    c.textContent = "";
    if (!state.whitelist.length) {
      const p = document.createElement("div");
      p.className = "empty";
      p.textContent = "Tu lista blanca está vacía.";
      c.appendChild(p);
      return;
    }
    for (const dom of state.whitelist) {
      const row = document.createElement("div");
      row.className = "list-row";
      const meta = document.createElement("div");
      meta.className = "meta";
      const strong = document.createElement("strong");
      strong.textContent = dom;
      meta.appendChild(strong);

      const del = document.createElement("button");
      del.className = "btn danger-ghost mini";
      del.textContent = "Quitar";
      del.addEventListener("click", async () => {
        await send({ type: "aegis_toggle_whitelist", domain: dom, force: false });
        toast(`${dom} eliminado de excepciones`);
        await loadAll();
      });

      row.append(meta, del);
      c.appendChild(row);
    }
  }

  async function loadInspector() {
    const res = await send({ type: "aegis_get_inspector_log" });
    const body = $("inspectorBody");
    body.textContent = "";
    const logs = res.logs || [];
    if (!logs.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.className = "empty";
      td.textContent = "Sin registros todavía. En modo desarrollador las peticiones bloqueadas aparecerán aquí en tiempo real.";
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }

    for (const log of logs) {
      const tr = document.createElement("tr");

      const tdTime = document.createElement("td");
      tdTime.textContent = new Date(log.ts).toLocaleTimeString("es-ES");

      const tdDom = document.createElement("td");
      const strong = document.createElement("strong");
      strong.textContent = log.domain;
      tdDom.appendChild(strong);

      const tdPage = document.createElement("td");
      tdPage.textContent = log.pageDomain || "—";

      const tdType = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = `badge-type${log.action === "redirect" ? " redirect" : ""}`;
      badge.textContent = log.action === "redirect" ? "URL limpia" : log.type;
      tdType.appendChild(badge);

      const tdMod = document.createElement("td");
      tdMod.textContent = log.ruleset;

      const tdAct = document.createElement("td");
      if (log.domain && log.domain !== "desconocido") {
        const allowBtn = document.createElement("button");
        allowBtn.className = "btn ghost mini";
        allowBtn.textContent = "Permitir";
        allowBtn.addEventListener("click", async () => {
          await send({ type: "aegis_toggle_whitelist", domain: log.domain, force: true });
          toast(`${log.domain} permitido`);
          await loadAll();
        });
        tdAct.appendChild(allowBtn);
      }

      tr.append(tdTime, tdDom, tdPage, tdType, tdMod, tdAct);
      body.appendChild(tr);
    }
  }

  function renderRecommendedLists() {
    const c = $("recommendedLists");
    if (!c) return;
    c.textContent = "";
    for (const rec of RECOMMENDED_LISTS) {
      const row = document.createElement("div");
      row.className = "list-row";
      const meta = document.createElement("div");
      meta.className = "meta";
      const strong = document.createElement("strong");
      strong.textContent = rec.name;
      const small = document.createElement("small");
      small.textContent = rec.desc;
      meta.append(strong, small);

      const useBtn = document.createElement("button");
      useBtn.className = "btn ghost mini";
      useBtn.textContent = "Rellenar URL";
      useBtn.addEventListener("click", () => {
        $("listNameInput").value = rec.name;
        $("listUrlInput").value = rec.url;
        $("listNameInput").scrollIntoView({ behavior: "smooth", block: "center" });
      });

      row.append(meta, useBtn);
      c.appendChild(row);
    }
  }

  function renderCompileReport(report) {
    const card = $("compileReportCard");
    const body = $("compileReportBody");
    if (!card || !body) return;
    if (!report) {
      card.hidden = true;
      return;
    }
    card.hidden = false;
    body.textContent = "";
    const summary = document.createElement("p");
    summary.textContent = `"${report.listName}" — ${report.compiledDnr} reglas DNR (${report.groupedDomains || 0} dominios agrupados), ${report.compiledCosmetic} cosméticas, ${report.duplicates || 0} duplicadas eliminadas, ${report.ignored} ignoradas, ${report.unsupported} descartadas (sin degradar).`;
    body.appendChild(summary);

    const reasons = Object.entries(report.unsupportedReasons || {});
    if (reasons.length > 0) {
      const ul = document.createElement("p");
      ul.style.marginTop = "6px";
      ul.textContent = "Motivos de descarte: " + reasons.map(([k, v]) => `${k} (${v})`).join(", ");
      body.appendChild(ul);
    }
  }

  async function refreshRuleCounts() {
    const res = await send({ type: "aegis_get_rule_counts" });
    if (res.ok) {
      $("kpiRules").textContent = `${res.dynamicCount} / ${res.maxDynamic}`;
      const avail = res.availableStatic != null ? ` · ${res.availableStatic.toLocaleString("es-ES")} cupo estático libre` : "";
      $("kpiRulesMeta").textContent = `${res.enabledRulesets.length} rulesets activos · ${res.sessionCount || 0} sesión${avail}`;
      const qt = $("staticQuotaTag");
      if (qt && res.availableStatic != null) {
        qt.textContent = `4.354 reglas → 103.391 entradas (${res.availableStatic.toLocaleString("es-ES")} libres)`;
      }
    }
  }

  async function loadAll() {
    const res = await send({ type: "aegis_get_state" });
    if (!res.ok) return;
    state = res.state;

    const pill = $("globalStatusPill");
    pill.classList.toggle("off", !state.enabled);
    $("globalStatusText").textContent = state.enabled ? "Escudo activo" : "Desactivado";

    $("kpiTotal").textContent = state.stats.totalBlocked.toLocaleString("es-ES");
    $("kpiBreakdown").textContent = `${state.stats.networkBlocked} red · ${state.stats.cosmeticBlocked} cosméticos · ${state.stats.videoAdsSkipped} video`;
    $("kpiData").textContent = formatBytes(state.stats.dataSavedBytes);
    $("kpiTime").textContent = formatTime(state.stats.timeSavedMs);

    renderBarChart(state.stats.history14);
    renderTopDomains(state.stats.topDomains);
    renderBuiltinRulesets();
    renderRecommendedLists();
    renderCompileReport(state.lastCompileReport);
    renderImportedLists();
    renderCustomRules();
    renderWhitelist();
    await refreshRuleCounts();

    document.querySelectorAll("input[data-feature]").forEach((inp) => {
      inp.checked = !!state.features[inp.dataset.feature];
    });
  }

  // Event listeners
  $("resetStatsBtn").addEventListener("click", async () => {
    if (!confirm("¿Seguro que quieres reiniciar todas las estadísticas locales?")) return;
    await send({ type: "aegis_reset_stats" });
    toast("Estadísticas reiniciadas");
    await loadAll();
  });

  $("importListBtn").addEventListener("click", async () => {
    const name = $("listNameInput").value.trim() || "Lista personalizada";
    const url = $("listUrlInput").value.trim();
    const rawText = $("listRawInput").value;
    const msg = $("importListMsg");
    msg.className = "hint";
    msg.textContent = "Compilando reglas...";

    const res = await send({ type: "aegis_import_filter_list", name, url, rawText });
    if (res.ok) {
      msg.className = "hint ok";
      msg.textContent = `Importadas ${res.stats.compiledDnr} reglas de red y ${res.stats.compiledCosmetic} cosméticas (${res.stats.unsupported} no compatibles).`;
      $("listNameInput").value = "";
      $("listUrlInput").value = "";
      $("listRawInput").value = "";
      await loadAll();
    } else {
      msg.className = "hint err";
      msg.textContent = res.error || "Error al importar la lista";
    }
  });

  $("addCustomRuleBtn").addEventListener("click", async () => {
    const input = $("customRuleInput");
    const msg = $("customRuleMsg");
    const res = await send({ type: "aegis_add_custom_rule", rule: input.value });
    if (res.ok) {
      input.value = "";
      msg.className = "hint ok";
      msg.textContent = "Regla guardada y aplicada.";
      await loadAll();
    } else {
      msg.className = "hint err";
      msg.textContent = res.error || "Regla inválida";
    }
  });

  $("addCosmeticBtn").addEventListener("click", async () => {
    const dom = $("cosmeticDomainInput").value.trim() || "*";
    const sel = $("cosmeticSelectorInput").value.trim();
    const res = await send({ type: "aegis_add_cosmetic_rule", domain: dom, selector: sel });
    if (res.ok) {
      $("cosmeticSelectorInput").value = "";
      toast("Selector guardado");
      await loadAll();
    } else {
      toast(res.error || "Selector inválido");
    }
  });

  $("checkHealthBtn")?.addEventListener("click", async () => {
    const res = await send({ type: "aegis_check_cosmetic_health" });
    if (!res.ok) return;
    const total = res.results.length;
    const invalid = res.results.filter((r) => r.status !== "ok").length;
    toast(total === 0 ? "No hay selectores guardados" : `${total - invalid}/${total} selectores válidos (${invalid} con error)`);
  });

  $("addWhitelistBtn").addEventListener("click", async () => {
    const input = $("whitelistInput");
    const msg = $("whitelistMsg");
    const res = await send({ type: "aegis_toggle_whitelist", domain: input.value, force: true });
    if (res.ok) {
      input.value = "";
      msg.className = "hint ok";
      msg.textContent = `${res.domain} añadido a la lista blanca.`;
      await loadAll();
    } else {
      msg.className = "hint err";
      msg.textContent = res.error || "Dominio inválido";
    }
  });

  $("refreshInspectorBtn").addEventListener("click", loadInspector);
  $("clearInspectorBtn").addEventListener("click", async () => {
    await send({ type: "aegis_clear_inspector_log" });
    await loadInspector();
    toast("Registro limpiado");
  });

  document.querySelectorAll("input[data-feature]").forEach((inp) => {
    inp.addEventListener("change", async () => {
      await send({ type: "aegis_set_feature", key: inp.dataset.feature, value: inp.checked });
      toast("Preferencia guardada");
    });
  });

  $("exportBtn").addEventListener("click", async () => {
    const res = await send({ type: "aegis_export_config" });
    if (!res.ok) return;
    const blob = new Blob([JSON.stringify(res.config, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aegisblock-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast("Respaldo exportado");
  });

  $("importFileInput").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const msg = $("settingsMsg");
    try {
      const parsed = JSON.parse(await file.text());
      const res = await send({ type: "aegis_import_config", config: parsed });
      if (res.ok) {
        msg.className = "hint ok";
        msg.textContent = "Configuración importada correctamente.";
        await loadAll();
      } else {
        msg.className = "hint err";
        msg.textContent = res.error || "Error al importar";
      }
    } catch {
      msg.className = "hint err";
      msg.textContent = "El archivo no es un JSON válido.";
    }
    e.target.value = "";
  });

  $("factoryResetBtn").addEventListener("click", async () => {
    if (!confirm("¿Restablecer toda la configuración, listas y estadísticas de fábrica?")) return;
    await send({ type: "aegis_factory_reset" });
    toast("Configuración restablecida");
    await loadAll();
  });

  const initialHash = location.hash.replace("#", "");
  if (["overview", "lists", "rules", "whitelist", "inspector", "settings"].includes(initialHash)) {
    switchTab(initialHash);
  }
  loadAll();
})();
