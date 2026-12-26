/* Sounder — Interactive Widget Simulator with Hover/Tap Showcase Drawer (Landing & Embed Preview) */
(function () {
  "use strict";

  document.querySelectorAll("[data-widget-simulator]").forEach(function (root) {
    var dataEl = root.querySelector("[data-simulator-items]");
    var items = [];
    if (dataEl) {
      try {
        items = JSON.parse(dataEl.textContent || "[]");
      } catch (e) {
        items = [];
      }
    }
    if (!items.length) {
      items = [
        {
          name: "TuskMail",
          category: "Marketing & Growth",
          tagline: "Plain-text transactional and onboarding emails that actually hit the inbox.",
          promo_badge: "30% off first 3 mos",
          cta_label: "See demo",
          monogram: "TM",
          monogram_bg: "#B45309",
          is_priority: true,
          offerings: [
            { kind: "product", title: "Markdown Drip Sequences", description: "Behavior-triggered onboarding emails.", price_label: "$15/mo" },
            { kind: "product", title: "Inbox Placement Tester", description: "Instant Gmail & Outlook spam diagnostics.", price_label: "Free tool" }
          ],
          ad_slot: {
            mode: "sponsor",
            label: "Sponsored Partner",
            title: "Postmark Deliverability Kit by IndieDNS",
            description: "Automated SPF, DKIM, and DMARC monitoring — 15% off with SOUNDER.",
            cta: "Claim 15% off"
          }
        },
        {
          name: "PineCron",
          category: "Developer Tools",
          tagline: "Serverless cron monitoring with Slack, webhook, and dead-man alerts.",
          promo_badge: "50 monitors free",
          cta_label: "Start free",
          monogram: "PC",
          monogram_bg: "#2E6F40",
          is_priority: true,
          offerings: [
            { kind: "product", title: "Dead-Man Heartbeats", description: "One-line curl pings for cron & GitHub Actions.", price_label: "Free tier" },
            { kind: "service", title: "Reliability Setup Call", description: "30-min DevOps review of your alerting.", price_label: "$149" }
          ],
          ad_slot: {
            mode: "open",
            rate: "$59/mo",
            cta: "Sponsor slot"
          }
        }
      ];
    }

    var state = {
      style: root.getAttribute("data-initial-style") || "top-bar",
      theme: root.getAttribute("data-initial-theme") || "auto",
      accent: root.getAttribute("data-initial-accent") || "",
      host: "light",
      idx: 0,
      drawerOpen: false
    };

    var viewport = root.querySelector("[data-sim-viewport]");
    var slot = root.querySelector("[data-sim-widget-slot]");
    var boarSrc = root.getAttribute("data-boar-src") || "/static/img/assets/boar.svg";

    function resolvedTheme() {
      if (state.theme === "auto") return state.host;
      return state.theme;
    }

    function ctaBgFor(theme) {
      if (state.accent && /^#[0-9A-Fa-f]{6}$/.test(state.accent)) return state.accent;
      return theme === "dark" ? "#d97706" : "#5c3a21";
    }

    function renderDrawer(item, theme) {
      var isDark = theme === "dark";
      var border = isDark ? "#3b322b" : "#e7ddd0";
      var bg = isDark ? "#26201c" : "#ffffff";
      var soft = isDark ? "#2f2722" : "#f6efe4";
      var headBg = isDark ? "#1e1a17" : "#faf6f0";
      var fg = isDark ? "#f5efe6" : "#231f1d";
      var muted = isDark ? "#c2b5a7" : "#65574c";

      var box = document.createElement("div");
      box.style.cssText =
        "position:absolute;left:50%;transform:translateX(-50%);" +
        (state.style === "bottom-bar" ? "bottom:44px;" : "top:44px;") +
        "width:min(580px, calc(100% - 24px));background:" + bg + ";color:" + fg +
        ";border:1px solid " + border + ";border-radius:14px;box-shadow:0 16px 36px rgba(24,18,14,0.22);z-index:10;overflow:hidden;font-size:12.5px;";

      var hd = document.createElement("div");
      hd.style.cssText = "display:flex;justify-content:space-between;align-items:flex-start;gap:10px;padding:12px 14px;background:" + headBg + ";border-bottom:1px solid " + border + ";";
      var hdLeft = document.createElement("div");
      hdLeft.style.cssText = "display:flex;gap:10px;align-items:flex-start;";
      var m = document.createElement("span");
      m.style.cssText = "width:34px;height:34px;border-radius:9px;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:12px;flex-shrink:0;background:" + (item.monogram_bg || "#5C3A21");
      m.textContent = item.monogram || "SB";
      hdLeft.appendChild(m);

      var hdMeta = document.createElement("div");
      var tRow = document.createElement("div");
      tRow.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-weight:800;font-size:14px;";
      tRow.textContent = item.name;
      if (item.promo_badge) {
        var pk = document.createElement("span");
        pk.style.cssText = "background:#e6f4ea;color:#1e5631;font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;";
        pk.textContent = item.promo_badge;
        tRow.appendChild(pk);
      }
      hdMeta.appendChild(tRow);
      var sub = document.createElement("div");
      sub.style.cssText = "font-size:11.5px;color:" + muted + ";margin-top:3px;";
      sub.textContent = (item.category ? item.category + " · " : "") + item.tagline;
      hdMeta.appendChild(sub);
      hdLeft.appendChild(hdMeta);
      hd.appendChild(hdLeft);

      var closeD = document.createElement("button");
      closeD.type = "button";
      closeD.style.cssText = "border:none;background:transparent;color:" + muted + ";font-size:16px;cursor:pointer;padding:2px 6px;";
      closeD.textContent = "×";
      closeD.addEventListener("click", function () {
        state.drawerOpen = false;
        render();
      });
      hd.appendChild(closeD);
      box.appendChild(hd);

      var bd = document.createElement("div");
      bd.style.cssText = "padding:12px 14px;display:grid;gap:10px;";

      var offers = item.offerings || [];
      if (offers.length) {
        var lbl = document.createElement("div");
        lbl.style.cssText = "font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.06em;color:" + muted + ";";
        lbl.textContent = "Products & Services";
        bd.appendChild(lbl);

        var grid = document.createElement("div");
        grid.style.cssText = "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;";
        offers.slice(0, 4).forEach(function (off) {
          var c = document.createElement("div");
          c.style.cssText = "padding:8px 10px;border-radius:10px;background:" + soft + ";border:1px solid " + border + ";";
          var top = document.createElement("div");
          top.style.cssText = "display:flex;justify-content:space-between;font-size:10px;font-weight:700;margin-bottom:2px;";
          var k = document.createElement("span");
          k.style.color = muted;
          k.textContent = (off.kind || "product").toUpperCase();
          var p = document.createElement("span");
          p.style.color = isDark ? "#fbbf24" : "#b45309";
          p.textContent = off.price_label || "";
          top.appendChild(k);
          top.appendChild(p);
          c.appendChild(top);
          var tt = document.createElement("div");
          tt.style.cssText = "font-weight:700;font-size:12.5px;";
          tt.textContent = off.title + " →";
          c.appendChild(tt);
          if (off.description) {
            var dd = document.createElement("div");
            dd.style.cssText = "font-size:11px;color:" + muted + ";margin-top:2px;";
            dd.textContent = off.description;
            c.appendChild(dd);
          }
          grid.appendChild(c);
        });
        bd.appendChild(grid);
      }

      if (item.ad_slot && (item.ad_slot.mode === "sponsor" || item.ad_slot.mode === "open")) {
        var ad = document.createElement("div");
        var isOpen = item.ad_slot.mode === "open";
        ad.style.cssText =
          "display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;" +
          (isOpen
            ? "background:" + soft + ";border:1.5px dashed " + border + ";"
            : "background:" + (isDark ? "rgba(217,119,6,0.2)" : "#fef3c7") + ";border:1px solid rgba(217,119,6,0.4);");
        var al = document.createElement("div");
        var aTag = document.createElement("div");
        aTag.style.cssText = "font-size:10px;font-weight:800;text-transform:uppercase;color:" + (isDark ? "#fbbf24" : "#b45309") + ";";
        aTag.textContent = isOpen ? "Self-Sold Ad Space · " + (item.ad_slot.rate || "$49/mo") : (item.ad_slot.label || "Sponsored");
        al.appendChild(aTag);
        var aTit = document.createElement("div");
        aTit.style.cssText = "font-weight:800;font-size:12.5px;margin-top:1px;";
        aTit.textContent = isOpen ? "Sponsor " + item.name + "'s showcase slot" : (item.ad_slot.title || "Featured Sponsor");
        al.appendChild(aTit);
        if (!isOpen && item.ad_slot.description) {
          var aDesc = document.createElement("div");
          aDesc.style.cssText = "font-size:11px;color:" + muted + ";margin-top:2px;";
          aDesc.textContent = item.ad_slot.description;
          al.appendChild(aDesc);
        }
        ad.appendChild(al);

        var aBtn = document.createElement("span");
        aBtn.style.cssText = "background:" + ctaBgFor(theme) + ";color:#fff;font-size:11px;font-weight:700;padding:5px 10px;border-radius:999px;white-space:nowrap;";
        aBtn.textContent = (item.ad_slot.cta || (isOpen ? "Sponsor slot" : "Learn more")) + " →";
        ad.appendChild(aBtn);
        bd.appendChild(ad);
      }

      box.appendChild(bd);
      return box;
    }

    function render() {
      if (!viewport || !slot) return;
      viewport.classList.toggle("host-dark", state.host === "dark");
      viewport.classList.toggle("host-light", state.host !== "dark");
      viewport.style.minHeight = state.drawerOpen ? "380px" : "290px";
      slot.innerHTML = "";

      var theme = resolvedTheme();
      if (state.style === "card") {
        var card = document.createElement("div");
        card.className = "sim-widget-card theme-" + theme;

        var head = document.createElement("div");
        head.style.cssText =
          "display:flex;align-items:center;justify-content:space-between;padding:9px 12px;border-bottom:1px solid " +
          (theme === "dark" ? "#3b322b" : "#e7ddd0") +
          ";background:" +
          (theme === "dark" ? "#1e1a17" : "#faf6f0") +
          ";font-weight:700;font-size:12px;";
        var headLeft = document.createElement("span");
        headLeft.style.cssText = "display:inline-flex;align-items:center;gap:6px;";
        var img = document.createElement("img");
        img.src = boarSrc;
        img.alt = "";
        img.width = 18;
        img.height = 18;
        headLeft.appendChild(img);
        var title = document.createElement("span");
        title.textContent = "Discover indie startups";
        headLeft.appendChild(title);
        head.appendChild(headLeft);
        card.appendChild(head);

        var list = document.createElement("div");
        list.style.cssText = "padding:6px;display:grid;gap:4px;";
        items.slice(0, 3).forEach(function (item) {
          var row = document.createElement("div");
          row.style.cssText = "display:flex;gap:8px;align-items:flex-start;padding:7px;border-radius:8px;";
          var mono = document.createElement("span");
          mono.style.cssText =
            "width:24px;height:24px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;flex-shrink:0;background:" +
            (item.monogram_bg || "#5C3A21");
          mono.textContent = item.monogram || "SB";
          row.appendChild(mono);

          var body = document.createElement("div");
          var line = document.createElement("div");
          line.style.cssText = "display:flex;align-items:center;gap:5px;flex-wrap:wrap;";
          var nm = document.createElement("strong");
          nm.textContent = item.name;
          line.appendChild(nm);
          if (item.is_priority) {
            var badge = document.createElement("span");
            badge.style.cssText =
              "background:#fef3c7;color:#b45309;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;text-transform:uppercase;";
            badge.textContent = "Priority";
            line.appendChild(badge);
          }
          if (item.promo_badge) {
            var pk = document.createElement("span");
            pk.style.cssText = "background:#e6f4ea;color:#1e5631;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;";
            pk.textContent = item.promo_badge;
            line.appendChild(pk);
          }
          body.appendChild(line);
          var tg = document.createElement("div");
          tg.style.cssText = "font-size:11.5px;opacity:0.76;margin-top:2px;";
          tg.textContent = item.tagline;
          body.appendChild(tg);
          row.appendChild(body);
          list.appendChild(row);
        });
        card.appendChild(list);

        var foot = document.createElement("div");
        foot.style.cssText =
          "padding:6px 12px;font-size:11px;opacity:0.75;display:flex;justify-content:space-between;border-top:1px solid " +
          (theme === "dark" ? "#3b322b" : "#e7ddd0") +
          ";background:" +
          (theme === "dark" ? "#1e1a17" : "#faf6f0");
        var f1 = document.createElement("span");
        f1.textContent = "Powered by Sounder";
        var f2 = document.createElement("span");
        f2.textContent = "Join free →";
        foot.appendChild(f1);
        foot.appendChild(f2);
        card.appendChild(foot);

        slot.appendChild(card);
        return;
      }

      var item = items[state.idx % items.length];
      var bar = document.createElement("div");
      bar.className =
        "sim-widget-bar " +
        (state.style === "bottom-bar" ? "pos-bottom" : "pos-top") +
        " theme-" +
        theme;

      var left = document.createElement("div");
      left.style.cssText = "display:inline-flex;align-items:center;gap:6px;font-weight:700;font-size:12px;opacity:0.85;";
      var bImg = document.createElement("img");
      bImg.src = boarSrc;
      bImg.alt = "";
      bImg.width = 18;
      bImg.height = 18;
      left.appendChild(bImg);
      var bTxt = document.createElement("span");
      bTxt.textContent = "Sounder";
      left.appendChild(bTxt);

      var center = document.createElement("div");
      center.style.cssText =
        "display:flex;align-items:center;gap:6px;min-width:0;flex:1;justify-content:center;overflow:hidden;";
      var monoEl = document.createElement("span");
      monoEl.style.cssText =
        "width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:700;flex-shrink:0;background:" +
        (item.monogram_bg || "#5C3A21");
      monoEl.textContent = item.monogram || "SB";
      center.appendChild(monoEl);

      var nameEl = document.createElement("strong");
      nameEl.style.whiteSpace = "nowrap";
      nameEl.textContent = item.name;
      center.appendChild(nameEl);

      if (item.is_priority) {
        var pBadge = document.createElement("span");
        pBadge.style.cssText =
          "background:" + (theme === "dark" ? "rgba(217,119,6,0.22)" : "#fef3c7") +
          ";color:" + (theme === "dark" ? "#fbbf24" : "#b45309") +
          ";font-size:10px;font-weight:700;padding:2px 6px;border-radius:999px;text-transform:uppercase;";
        pBadge.textContent = "Priority";
        center.appendChild(pBadge);
      }

      if (item.promo_badge) {
        var perk = document.createElement("span");
        perk.style.cssText =
          "background:" + (theme === "dark" ? "rgba(46,111,64,0.28)" : "#e6f4ea") +
          ";color:" + (theme === "dark" ? "#86efac" : "#1e5631") +
          ";font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;white-space:nowrap;";
        perk.textContent = item.promo_badge;
        center.appendChild(perk);
      }

      var tagEl = document.createElement("span");
      tagEl.style.cssText = "opacity:0.78;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:250px;";
      tagEl.textContent = "— " + item.tagline;
      center.appendChild(tagEl);

      var expBtn = document.createElement("button");
      expBtn.type = "button";
      expBtn.setAttribute("data-sim-explore", "1");
      expBtn.style.cssText =
        "border:1px solid " + (theme === "dark" ? "#3b322b" : "#d5c5b1") +
        ";background:" + (theme === "dark" ? "#2f2722" : "#f3e7d3") +
        ";color:inherit;font-size:11px;font-weight:700;padding:3px 8px;border-radius:999px;cursor:pointer;white-space:nowrap;";
      expBtn.textContent = state.drawerOpen ? "Hide ▴" : "Explore ▾";
      expBtn.addEventListener("click", function () {
        state.drawerOpen = !state.drawerOpen;
        render();
      });
      center.appendChild(expBtn);

      var cta = document.createElement("span");
      cta.style.cssText =
        "background:" + ctaBgFor(theme) + ";color:#fff;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap;";
      cta.textContent = (item.cta_label || "Visit") + " →";
      center.appendChild(cta);

      var right = document.createElement("div");
      right.style.cssText = "display:inline-flex;align-items:center;gap:2px;";
      var prev = document.createElement("button");
      prev.type = "button";
      prev.style.cssText = "border:none;background:transparent;color:inherit;cursor:pointer;font-size:15px;padding:2px 5px;opacity:0.75;";
      prev.title = "Previous startup";
      prev.textContent = "‹";
      prev.addEventListener("click", function () {
        state.idx = (state.idx - 1 + items.length) % items.length;
        render();
      });
      var next = document.createElement("button");
      next.type = "button";
      next.style.cssText = "border:none;background:transparent;color:inherit;cursor:pointer;font-size:15px;padding:2px 5px;opacity:0.75;";
      next.title = "Next startup";
      next.textContent = "›";
      next.addEventListener("click", function () {
        state.idx = (state.idx + 1) % items.length;
        render();
      });
      right.appendChild(prev);
      right.appendChild(next);

      bar.appendChild(left);
      bar.appendChild(center);
      bar.appendChild(right);
      slot.appendChild(bar);

      if (state.drawerOpen) {
        slot.appendChild(renderDrawer(item, theme));
      }
    }

    root.querySelectorAll("[data-sim-style]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.style = btn.getAttribute("data-sim-style");
        if (state.style === "card") state.drawerOpen = false;
        root.querySelectorAll("[data-sim-style]").forEach(function (b) {
          b.classList.toggle("is-active", b === btn);
        });
        render();
      });
    });

    root.querySelectorAll("[data-sim-theme]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.theme = btn.getAttribute("data-sim-theme");
        root.querySelectorAll("[data-sim-theme]").forEach(function (b) {
          b.classList.toggle("is-active", b === btn);
        });
        render();
      });
    });

    root.querySelectorAll("[data-sim-host]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.host = btn.getAttribute("data-sim-host");
        root.querySelectorAll("[data-sim-host]").forEach(function (b) {
          b.classList.toggle("is-active", b === btn);
        });
        render();
      });
    });

    var styleSelect = document.querySelector("[data-embed-style-select]");
    if (styleSelect) {
      styleSelect.addEventListener("change", function () {
        state.style = styleSelect.value;
        render();
      });
    }
    var themeSelect = document.querySelector("[data-embed-theme-select]");
    if (themeSelect) {
      themeSelect.addEventListener("change", function () {
        state.theme = themeSelect.value;
        render();
      });
    }
    var accentInput = document.querySelector("[data-embed-accent-input]");
    if (accentInput) {
      accentInput.addEventListener("input", function () {
        state.accent = accentInput.value.trim();
        render();
      });
    }

    render();
  });
})();
