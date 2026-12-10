const { BrowserWindow } = require('electron');

const RESULT_URL = 'mock-server-prompt://answer';

function escape(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function page({ title, label, value, min, max, accept, cancel, hint }) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 18px 20px; font: 14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f4f5fb; color: #1f2333; }
  label { display: block; font-weight: 600; margin-bottom: 8px; }
  input { width: 100%; box-sizing: border-box; padding: 8px 10px; font-size: 15px; border-radius: 6px; border: 1px solid #c9cce0; background: inherit; color: inherit; }
  p { margin: 8px 0 0; font-size: 12px; color: #6a6f86; }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
  button { padding: 6px 14px; border-radius: 6px; border: 1px solid #c9cce0; background: transparent; color: inherit; font-size: 13px; cursor: pointer; }
  button[type=submit] { background: #6a5cf0; border-color: #6a5cf0; color: #fff; }
  @media (prefers-color-scheme: dark) { body { background: #1b1d2a; color: #e7e8f2; } input, button { border-color: #3a3e55; } p { color: #a3a7bd; } }
</style></head><body>
<form id="f">
  <label for="v">${escape(label)}</label>
  <input id="v" type="number" min="${min}" max="${max}" value="${escape(value)}" required autofocus>
  ${hint ? `<p>${escape(hint)}</p>` : ''}
  <div class="actions">
    <button type="button" id="c">${escape(cancel)}</button>
    <button type="submit">${escape(accept)}</button>
  </div>
</form>
<script>
  const ir = (v) => { location.href = '${RESULT_URL}?value=' + encodeURIComponent(v); };
  document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); ir(document.getElementById('v').value); });
  document.getElementById('c').addEventListener('click', () => ir(''));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') ir(''); });
  document.getElementById('v').select();
</script></body></html>`;
}

function askNumber({ parent, title, label, value, min = 1, max = 65535, accept = 'Aceptar', cancel = 'Cancelar', hint = '' }) {
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      parent,
      modal: Boolean(parent),
      width: 380,
      height: hint ? 210 : 180,
      resizable: false,
      minimizable: false,
      maximizable: false,
      title,
      show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    let answered = false;
    const finish = (result) => {
      if (answered) return;
      answered = true;
      resolve(result);
      if (!win.isDestroyed()) win.close();
    };
    win.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith(RESULT_URL)) return;
      event.preventDefault();
      const raw = new URL(url).searchParams.get('value');
      const number = Number(raw);
      finish(raw !== '' && Number.isInteger(number) && number >= min && number <= max ? number : null);
    });
    win.on('closed', () => finish(null));
    win.once('ready-to-show', () => win.show());
    win.setMenu(null);
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page({ title, label, value, min, max, accept, cancel, hint }))}`);
  });
}

module.exports = { askNumber };
