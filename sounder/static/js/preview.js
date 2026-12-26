/* Sounder — Interactive Widget Simulator (Landing Page & Dashboard Embed Preview) */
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
          name: "AcornMetrics",
          tagline: "Cookie-free product funnels and churn alerts built for indie SaaS teams.",
          monogram: "AM",
          monogram_bg: "#5C3A21",
          is_priority: true
        },
        {
          name: "PineCron",
          tagline: "Serverless cron monitoring with Slack, webhook, and dead-man alerts.",
          monogram: "PC",
          monogram_bg: "#2E6F40",
          is_priority: true
        },
        {
          name: "BrambleForms",
          tagline: "Fast multi-step waitlist and feedback forms with zero-code Notion sync.",
          monogram: "BF",
          monogram_bg: "#B45309",
          is_priority: false
        }
      ];
    }

    var state = {
      style: root.getAttribute("data-initial-style") || "top-bar",
      theme: root.getAttribute("data-initial-theme") || "auto",
      host: "light",
      idx: 0
    };

    var viewport = root.querySelector("[data-sim-viewport]");
    var slot = root.querySelector("[data-sim-widget-slot]");
    var boarSrc = root.getAttribute("data-boar-src") || "/static/img/assets/boar.svg";

    function resolvedTheme() {
      if (state.theme === "auto") return state.host;
      return state.theme;
    }

    function render() {
      if (!viewport || !slot) return;
      viewport.classList.toggle("host-dark", state.host === "dark");
      viewport.classList.toggle("host-light", state.host !== "dark");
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
          line.style.cssText = "display:flex;align-items:center;gap:6px;flex-wrap:wrap;";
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
        "display:flex;align-items:center;gap:7px;min-width:0;flex:1;justify-content:center;overflow:hidden;";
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
          "background:" +
          (theme === "dark" ? "rgba(217,119,6,0.22)" : "#fef3c7") +
          ";color:" +
          (theme === "dark" ? "#fbbf24" : "#b45309") +
          ";font-size:10px;font-weight:700;padding:2px 6px;border-radius:999px;text-transform:uppercase;";
        pBadge.textContent = "Priority";
        center.appendChild(pBadge);
      }

      var tagEl = document.createElement("span");
      tagEl.style.cssText =
        "opacity:0.78;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:340px;";
      tagEl.textContent = "— " + item.tagline;
      center.appendChild(tagEl);

      var cta = document.createElement("span");
      cta.style.cssText =
        "background:" +
        (theme === "dark" ? "#d97706" : "#5c3a21") +
        ";color:#fff;font-size:11px;font-weight:700;padding:3px 9px;border-radius:999px;white-space:nowrap;";
      cta.textContent = "Visit →";
      center.appendChild(cta);

      var right = document.createElement("div");
      right.style.cssText = "display:inline-flex;align-items:center;gap:4px;";
      var rot = document.createElement("button");
      rot.type = "button";
      rot.style.cssText =
        "border:none;background:transparent;color:inherit;cursor:pointer;font-size:14px;padding:2px 6px;opacity:0.75;";
      rot.title = "Rotate startup";
      rot.textContent = "↻";
      rot.addEventListener("click", function () {
        state.idx = (state.idx + 1) % items.length;
        render();
      });
      right.appendChild(rot);

      bar.appendChild(left);
      bar.appendChild(center);
      bar.appendChild(right);
      slot.appendChild(bar);
    }

    root.querySelectorAll("[data-sim-style]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.style = btn.getAttribute("data-sim-style");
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

    // Also sync if an embed form select changes on /dashboard/embed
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

    render();
  });
})();
