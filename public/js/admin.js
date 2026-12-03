/* ============================================================================
   Örgülog — dashboard behaviour. Loaded as a file (the CSP blocks inline
   scripts and inline event handlers such as onsubmit="…").
   1. Photo size check on photo inputs (product form, site photos).
   2. Confirm before destructive submits (form[data-confirm]).
   3. Auto-submit selects marked data-autosubmit (status in the product list).
   4. Drag-and-drop ordering of the product list (tbody[data-sortable]).
   5. "Türkçeden çevir" on the product form ([data-translate]).
   Every form still works without JavaScript (ordering: the ↑/↓ buttons;
   translation: the English and German fields are typed by hand).
   ========================================================================== */
(function () {
  'use strict';

  /* ---- 1. photo size check ---------------------------------------------- */
  // Refuse an over-size photo as soon as it is chosen, so the user does not wait
  // for a long upload only to get an error. The server checks the size again
  // (see MAX_IMAGE_BYTES in src/adapters/in/admin/multipart.ts).
  function initPhotoSizeCheck() {
    document.querySelectorAll('input[type="file"][data-max-bytes]').forEach(initPhotoInput);
  }

  function initPhotoInput(input) {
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

    // The photo box says how many photos fit (data-max-photos − existing).
    var box = input.closest('[data-max-photos]');
    var maxPhotos = box ? Number(box.getAttribute('data-max-photos')) : 0;

    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      var tooBig = files.filter(function (f) { return max && f.size > max; });
      var kept = box ? box.querySelectorAll('input[name="photos"]').length -
        box.querySelectorAll('input[name="remove"]:checked').length : 0;
      var message = '';
      if (tooBig.length) {
        message = (tooBig[0].name ? '“' + tooBig[0].name + '” ' : 'Bu fotoğraf ') + mb(tooBig[0].size) +
          ' MB. Her fotoğraf en fazla ' + Math.round(max / 1048576) + ' MB olabilir. Daha küçük bir fotoğraf seçin.';
      } else if (maxPhotos && kept + files.length > maxPhotos) {
        message = 'Bir üründe en fazla ' + maxPhotos + ' fotoğraf olabilir. En fazla ' +
          Math.max(0, maxPhotos - kept) + ' fotoğraf daha seçebilirsiniz.';
      }
      note.textContent = message;
      note.hidden = !message;
      if (message) {
        input.value = '';
      } else if (files.length && input.hasAttribute('data-autosubmit') && input.form) {
        // Site photos: upload as soon as a photo is chosen.
        input.form.requestSubmit ? input.form.requestSubmit() : input.form.submit();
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

  /* ---- 4. drag-and-drop ordering ---------------------------------------- */
  // Pointer events, not HTML5 drag-and-drop: they work the same with a mouse,
  // a pen and a finger. Only the ⠿ handle starts a drag (touch-action: none in
  // admin.css), so the rest of the row still scrolls the page on a phone.
  var toast = document.getElementById('order-status');
  function say(text) {
    if (!toast) return;
    toast.textContent = text;
    clearTimeout(say.timer);
    if (text) say.timer = setTimeout(function () { toast.textContent = ''; }, 2500);
  }

  function rowIds(tbody) {
    return Array.prototype.map.call(tbody.rows, function (r) { return r.getAttribute('data-id'); });
  }

  function refreshArrows(tbody) {
    var rows = tbody.rows;
    Array.prototype.forEach.call(rows, function (r, i) {
      var up = r.querySelector('[data-move="up"]');
      var down = r.querySelector('[data-move="down"]');
      if (up) up.disabled = i === 0;
      if (down) down.disabled = i === rows.length - 1;
    });
  }

  function saveOrder(tbody, row) {
    say('Sıra kaydediliyor…');
    fetch('/admin/products/reorder', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ category: tbody.getAttribute('data-category'), ids: rowIds(tbody) }),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data.ok) throw new Error(data.error || 'Sıra kaydedilemedi.');
          say('Sıra kaydedildi.');
          row.classList.add('is-updated');
          setTimeout(function () { row.classList.remove('is-updated'); }, 1500);
        });
      })
      .catch(function (err) {
        // Show the order the server has, rather than one that was not saved.
        window.alert((err && err.message ? err.message : 'Sıra kaydedilemedi.') + ' Sayfa yenilenecek.');
        window.location.reload();
      });
  }

  function initSortable() {
    document.querySelectorAll('tbody[data-sortable]').forEach(function (tbody) {
      var dragging = null;
      var startOrder = '';
      tbody.querySelectorAll('.drag-handle').forEach(function (h) { h.hidden = false; });

      function onMove(e) {
        if (!dragging) return;
        e.preventDefault();
        var y = e.clientY;
        // Scroll the page while the pointer is near the top or bottom edge.
        if (y < 60) window.scrollBy(0, -12);
        else if (y > window.innerHeight - 60) window.scrollBy(0, 12);
        var before = null;
        var rows = tbody.rows;
        for (var i = 0; i < rows.length; i++) {
          if (rows[i] === dragging) continue;
          var rect = rows[i].getBoundingClientRect();
          if (y < rect.top + rect.height / 2) { before = rows[i]; break; }
        }
        if (before) {
          if (before !== dragging.nextElementSibling) tbody.insertBefore(dragging, before);
        } else if (dragging !== tbody.lastElementChild) {
          tbody.appendChild(dragging);
        }
      }

      function finish() {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', finish);
        document.removeEventListener('pointercancel', finish);
        if (!dragging) return;
        var row = dragging;
        dragging = null;
        row.classList.remove('is-dragging');
        document.body.classList.remove('is-sorting');
        refreshArrows(tbody);
        if (rowIds(tbody).join(',') !== startOrder) saveOrder(tbody, row);
      }

      // No setPointerCapture: moving the row in the DOM would release the capture
      // (and end the drag after one step). Listening on the document instead
      // keeps receiving the events wherever the pointer goes.
      tbody.addEventListener('pointerdown', function (e) {
        var handle = e.target.closest('.drag-handle');
        if (!handle || e.button > 0) return;
        e.preventDefault();
        dragging = handle.closest('tr');
        startOrder = rowIds(tbody).join(',');
        dragging.classList.add('is-dragging');
        document.body.classList.add('is-sorting');
        document.addEventListener('pointermove', onMove);
        document.addEventListener('pointerup', finish);
        document.addEventListener('pointercancel', finish);
      });
    });
  }

  /* ---- 5. translate from Turkish ----------------------------------------- */
  // Fills the English and German name/description from the Turkish ones. The
  // server calls the translation service; nothing is saved until "Kaydet".
  var TRANSLATED_FIELDS = ['name_en', 'description_en', 'name_de', 'description_de'];

  function initTranslate() {
    var bar = document.querySelector('[data-translate]');
    if (!bar) return;
    var form = bar.closest('form');
    var button = bar.querySelector('[data-translate-button]');
    var status = bar.querySelector('[data-translate-status]');
    var field = function (name) { return form.elements.namedItem(name); };
    bar.hidden = false;

    function show(text, kind) {
      status.textContent = text;
      status.classList.toggle('is-error', kind === 'error');
      status.classList.toggle('is-done', kind === 'done');
    }

    button.addEventListener('click', function () {
      var name = field('name').value.trim();
      var description = field('description').value.trim();
      if (!name) {
        show('Önce Türkçe ismi yazın.', 'error');
        field('name').focus();
        return;
      }
      var filled = TRANSLATED_FIELDS.some(function (n) { return field(n).value.trim() !== ''; });
      if (filled && !window.confirm('İngilizce ve Almanca alanlarda yazı var. Çeviri bunların yerine geçsin mi?')) return;

      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      show('Çevriliyor…');
      fetch('/admin/products/translate', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name: name, description: description }),
      })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            if (!res.ok || !data.ok) throw new Error(data.error || 'Çeviri yapılamadı. Yeniden deneyin.');
            var values = {
              name_en: data.en.name, description_en: data.en.description,
              name_de: data.de.name, description_de: data.de.description,
            };
            TRANSLATED_FIELDS.forEach(function (n) {
              var input = field(n);
              input.value = values[n];
              input.classList.add('is-translated');
            });
            show('Çeviri eklendi. Kontrol edip kaydedin.', 'done');
          });
        })
        .catch(function (err) {
          show(err && err.message && err.name !== 'TypeError' ? err.message : 'Sunucuya ulaşılamadı. Yeniden deneyin.', 'error');
        })
        .then(function () {
          button.disabled = false;
          button.removeAttribute('aria-busy');
        });
    });

    // The highlight marks machine text until the user edits that field.
    TRANSLATED_FIELDS.forEach(function (n) {
      field(n).addEventListener('input', function () { this.classList.remove('is-translated'); });
    });
  }

  initPhotoSizeCheck();
  initConfirm();
  initAutoSubmit();
  initSortable();
  initTranslate();
})();
