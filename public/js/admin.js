// Admin product form: refuse an over-size photo as soon as it is chosen, so the
// user does not wait for a long upload only to get an error. The server checks
// the size again (see MAX_IMAGE_BYTES in src/adapters/in/admin/routes.ts).
(function () {
  var input = document.querySelector('input[type="file"][data-max-bytes]');
  if (!input) return;
  var max = Number(input.getAttribute('data-max-bytes'));
  var mb = function (bytes) {
    return (bytes / 1048576).toFixed(1).replace('.', ',');
  };

  var note = document.createElement('p');
  note.className = 'auth-error field-note';
  note.setAttribute('role', 'alert');
  note.hidden = true;
  (input.closest('label') || input).insertAdjacentElement('afterend', note);

  input.addEventListener('change', function () {
    var file = input.files && input.files[0];
    if (file && max && file.size > max) {
      note.textContent =
        'Bu fotoğraf ' + mb(file.size) + ' MB. En fazla ' + Math.round(max / 1048576) +
        ' MB yükleyebilirsiniz. Daha küçük bir fotoğraf seçin.';
      note.hidden = false;
      input.value = '';
    } else {
      note.hidden = true;
    }
  });
})();
