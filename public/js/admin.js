/* ============================================================================
   Örgülog — dashboard behaviour. Loaded as a file (the CSP blocks inline
   scripts and inline event handlers such as onsubmit="…").
   1. Photo size check on the product form.
   2. Confirm before destructive submits (form[data-confirm]).
   3. Auto-submit selects marked data-autosubmit (status in the product list).
   Every form still works without JavaScript.
   ========================================================================== */
(function () {
  'use strict';

  /* ---- 1. photo size check ---------------------------------------------- */
  // Refuse an over-size photo as soon as it is chosen, so the user does not wait
  // for a long upload only to get an error. The server checks the size again
  // (see MAX_IMAGE_BYTES in src/adapters/in/admin/routes.ts).
  function initPhotoSizeCheck() {
    var input = document.querySelector('input[type="file"][data-max-bytes]');
    if (!input) return;
    var max = Number(input.getAttribute('data-max-bytes'));
    // Round up, so a file just over the limit never reads as "20,0 MB".
    var mb = function (bytes) {
      return (Math.ceil((bytes / 1048576) * 10) / 10).toFixed(1).replace('.', ',');
    };

    var note = document.createElement('p');
    note.className = 'auth-error field-note';
    note.setAttribute('role', 'alert');
    note.hidden = true;
    (input.closest('label') || input).insertAdjacentElement('afterend', note);

    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      var tooBig = files.filter(function (f) { return max && f.size > max; });
      if (tooBig.length) {
        note.textContent =
          'Bu fotoğraf ' + mb(tooBig[0].size) + ' MB. En fazla ' + Math.round(max / 1048576) +
          ' MB yükleyebilirsiniz. Daha küçük bir fotoğraf seçin.';
        note.hidden = false;
        input.value = '';
      } else {
        note.hidden = true;
      }
    });
  }

  /* ---- 2. confirm destructive submits ----------------------------------- */
  function initConfirm() {
    document.addEventListener('submit', function (event) {
      var form = event.target;
      var message = form && form.getAttribute && form.getAttribute('data-confirm');
      if (message && !window.confirm(message)) event.preventDefault();
    });
  }

  /* ---- 3. auto-submit selects ------------------------------------------- */
  function initAutoSubmit() {
    document.querySelectorAll('select[data-autosubmit]').forEach(function (select) {
      select.addEventListener('change', function () {
        if (select.form) select.form.requestSubmit ? select.form.requestSubmit() : select.form.submit();
      });
    });
  }

  initPhotoSizeCheck();
  initConfirm();
  initAutoSubmit();
})();
