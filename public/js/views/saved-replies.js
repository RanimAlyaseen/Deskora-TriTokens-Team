import { $, api, bindForm, html, mount, toast } from '../lib.js';
import { tr } from '../i18n.js';

export async function openSavedReplies(editor) {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const dialog = document.createElement('dialog');
  dialog.id = 'reply-library';
  dialog.className = 'modal';
  dialog.setAttribute('aria-labelledby', 'library-title');
  document.body.appendChild(dialog);
  dialog.addEventListener('close', () => { dialog.remove(); editor.focus(); }, { once: true });
  mount(dialog, html`<h2 id="library-title">${tr('Saved replies')}</h2><p>${tr('Loading…')}</p>`);
  dialog.showModal();

  function showList(templates) {
    mount(dialog, html`<div class="stack">
      <h2 id="library-title">${tr('Saved replies')}</h2>
      ${templates.length ? templates.map(item => html`<button type="button" class="btn btn-ghost" data-template="${item.id}">${item.name}</button>`)
        : html`<p class="muted">${tr('No saved replies yet.')}</p>`}
      <div class="row-end"><button type="button" class="btn btn-ghost" id="close-library">${tr('Close')}</button>
        <button type="button" class="btn" id="new-template">${tr('New saved reply')}</button></div>
    </div>`);
    $('#close-library', dialog).onclick = () => dialog.close();
    $('#new-template', dialog).onclick = () => showForm(templates);
    for (const button of dialog.querySelectorAll('[data-template]')) {
      button.onclick = () => {
        const item = templates.find(entry => entry.id === Number(button.dataset.template));
        if (editor.value.length - (end - start) + item.body.length > editor.maxLength) {
          toast('This reply would exceed the message length limit.', 'error');
          return;
        }
        editor.setRangeText(item.body, start, end, 'end');
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        dialog.close();
      };
    }
  }

  function showForm(templates) {
    mount(dialog, html`<form class="stack">
      <h2 id="library-title">${tr('New saved reply')}</h2>
      <div class="form-error" hidden></div>
      <label>${tr('Name')}<input name="name" maxlength="80" required></label>
      <label>${tr('Message')}<textarea name="body" rows="5" maxlength="10000" required></textarea></label>
      <div class="row-end"><button type="button" class="btn btn-ghost">${tr('Cancel')}</button>
        <button type="submit" class="btn">${tr('Save for team')}</button></div>
    </form>`);
    $('input', dialog).focus();
    $('button[type=button]', dialog).onclick = () => showList(templates);
    bindForm($('form', dialog), async input => {
      const { template } = await api('POST', '/api/reply-templates', input);
      if (dialog.open) showList([...templates, template]);
    });
  }

  try {
    const { templates } = await api('GET', '/api/reply-templates');
    if (dialog.open) showList(templates);
  } catch (error) {
    dialog.close();
    toast(error.message, 'error');
  }
}
