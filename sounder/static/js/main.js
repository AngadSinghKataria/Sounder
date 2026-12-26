/* Sounder — Shared UI interactions (mobile nav, dismissible alerts, copy buttons) */
(function () {
  "use strict";

  var navToggle = document.querySelector("[data-nav-toggle]");
  var header = document.querySelector(".site-header");
  if (navToggle && header) {
    navToggle.addEventListener("click", function () {
      var expanded = header.classList.toggle("nav-open");
      navToggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    });
  }

  document.querySelectorAll("[data-dismiss-alert]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var alert = btn.closest(".alert");
      if (alert) {
        alert.remove();
      }
    });
  });

  document.querySelectorAll("[data-copy-target]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var targetId = btn.getAttribute("data-copy-target");
      var el = document.getElementById(targetId);
      if (!el) return;
      var text = el.value !== undefined ? el.value : el.textContent.trim();
      var orig = btn.textContent;
      function done() {
        btn.textContent = "Copied!";
        setTimeout(function () {
          btn.textContent = orig;
        }, 1800);
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(function () {
          fallbackCopy(text);
          done();
        });
      } else {
        fallbackCopy(text);
        done();
      }
    });
  });

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } catch (e) {}
    document.body.removeChild(ta);
  }
})();
