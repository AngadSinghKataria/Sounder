/* Sounder — Dashboard helper interactions */
(function () {
  "use strict";

  document.querySelectorAll("[data-confirm]").forEach(function (form) {
    form.addEventListener("submit", function (evt) {
      var msg = form.getAttribute("data-confirm");
      if (msg && !window.confirm(msg)) {
        evt.preventDefault();
      }
    });
  });
})();
