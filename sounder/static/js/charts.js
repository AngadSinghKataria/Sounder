/* Sounder — Zero-dependency pure vanilla SVG Trend Chart (Impressions + Clicks) */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs, text) {
    var node = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) {
      node.setAttribute(k, attrs[k]);
    }
    if (text !== undefined) {
      node.textContent = text;
    }
    return node;
  }

  function renderTrendChart(container) {
    var raw = container.getAttribute("data-series") || "[]";
    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      return;
    }
    if (!data.length) return;

    var W = 720;
    var H = 230;
    var padL = 44;
    var padR = 18;
    var padT = 18;
    var padB = 34;
    var innerW = W - padL - padR;
    var innerH = H - padT - padB;

    var maxImp = 4;
    data.forEach(function (d) {
      if (d.impressions > maxImp) maxImp = d.impressions;
      if (d.clicks > maxImp) maxImp = d.clicks;
    });
    // Round up cleanly
    var step = Math.ceil(maxImp / 4);
    var yMax = step * 4;

    var svg = el("svg", {
      viewBox: "0 0 " + W + " " + H,
      width: "100%",
      height: "230",
      role: "img",
      "aria-label": "Impressions and clicks trend chart"
    });

    // Horizontal grid lines + y-axis labels
    for (var g = 0; g <= 4; g++) {
      var val = Math.round((yMax / 4) * g);
      var y = padT + innerH - (innerH * g) / 4;
      svg.appendChild(
        el("line", {
          x1: padL,
          y1: y,
          x2: W - padR,
          y2: y,
          stroke: "#E7DDD0",
          "stroke-dasharray": g === 0 ? "none" : "3 3"
        })
      );
      svg.appendChild(
        el(
          "text",
          {
            x: padL - 8,
            y: y + 4,
            "text-anchor": "end",
            fill: "#8B7B6D",
            "font-size": "11"
          },
          String(val)
        )
      );
    }

    var n = data.length;
    function xAt(i) {
      if (n === 1) return padL + innerW / 2;
      return padL + (innerW * i) / (n - 1);
    }
    function yAt(v) {
      return padT + innerH - (v / yMax) * innerH;
    }

    // Build impression area + line
    var impPoints = [];
    var clickPoints = [];
    data.forEach(function (d, i) {
      impPoints.push(xAt(i).toFixed(1) + "," + yAt(d.impressions).toFixed(1));
      clickPoints.push(xAt(i).toFixed(1) + "," + yAt(d.clicks).toFixed(1));
    });

    var areaPath =
      "M " +
      xAt(0).toFixed(1) +
      "," +
      (padT + innerH) +
      " L " +
      impPoints.join(" L ") +
      " L " +
      xAt(n - 1).toFixed(1) +
      "," +
      (padT + innerH) +
      " Z";
    svg.appendChild(
      el("path", {
        d: areaPath,
        fill: "rgba(92, 58, 33, 0.10)"
      })
    );
    svg.appendChild(
      el("polyline", {
        points: impPoints.join(" "),
        fill: "none",
        stroke: "#5C3A21",
        "stroke-width": "2.4",
        "stroke-linejoin": "round",
        "stroke-linecap": "round"
      })
    );

    // Clicks area + amber line
    var clickArea =
      "M " +
      xAt(0).toFixed(1) +
      "," +
      (padT + innerH) +
      " L " +
      clickPoints.join(" L ") +
      " L " +
      xAt(n - 1).toFixed(1) +
      "," +
      (padT + innerH) +
      " Z";
    svg.appendChild(
      el("path", {
        d: clickArea,
        fill: "rgba(217, 119, 6, 0.16)"
      })
    );
    svg.appendChild(
      el("polyline", {
        points: clickPoints.join(" "),
        fill: "none",
        stroke: "#D97706",
        "stroke-width": "2.4",
        "stroke-linejoin": "round",
        "stroke-linecap": "round"
      })
    );

    // X-axis tick labels (up to 7 evenly spaced)
    var tickStep = Math.max(1, Math.ceil(n / 7));
    data.forEach(function (d, i) {
      if (i % tickStep === 0 || i === n - 1) {
        svg.appendChild(
          el(
            "text",
            {
              x: xAt(i).toFixed(1),
              y: H - 10,
              "text-anchor": "middle",
              fill: "#8B7B6D",
              "font-size": "11"
            },
            d.label
          )
        );
      }

      // Interactive point dots with native SVG <title> tooltips
      var cImp = el("circle", {
        cx: xAt(i).toFixed(1),
        cy: yAt(d.impressions).toFixed(1),
        r: n <= 10 ? "4" : "2.8",
        fill: "#5C3A21"
      });
      cImp.appendChild(el("title", {}, d.label + ": " + d.impressions + " impressions, " + d.clicks + " clicks"));
      svg.appendChild(cImp);

      var cClk = el("circle", {
        cx: xAt(i).toFixed(1),
        cy: yAt(d.clicks).toFixed(1),
        r: n <= 10 ? "4" : "2.8",
        fill: "#D97706"
      });
      cClk.appendChild(el("title", {}, d.label + ": " + d.clicks + " clicks (" + d.impressions + " impressions)"));
      svg.appendChild(cClk);
    });

    container.innerHTML = "";
    container.appendChild(svg);
  }

  document.querySelectorAll("[data-trend-chart]").forEach(renderTrendChart);
})();
