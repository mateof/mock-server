const TrafficImport = {
  abrir() {
    document.getElementById('trafficPreview').style.display = 'none';
    this.formatoCambiado();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('importTrafficModal')).show();
  },

  formato() {
    const elegido = document.getElementById('trafficFormat').value;
    if (elegido !== 'auto') return elegido;
    const texto = document.getElementById('trafficContent').value.trim();
    if (/^curl\s/i.test(texto)) return 'curl';
    if (/"log"\s*:/.test(texto.slice(0, 2000))) return 'har';
    if (/_postman_id|schema\.getpostman\.com/.test(texto.slice(0, 4000))) return 'postman';
    return 'auto';
  },

  formatoCambiado() {
    const formato = this.formato();
    const mostrar = (clase, visible) => document.querySelectorAll(`#importTrafficModal .${clase}`)
      .forEach((el) => { el.style.display = visible ? '' : 'none'; });
    mostrar('traffic-har', formato === 'har' || formato === 'auto');
    mostrar('traffic-postman', formato === 'postman' || formato === 'auto');
    mostrar('traffic-curl', formato === 'curl');
  },

  leerFichero(input) {
    const fichero = input.files && input.files[0];
    if (!fichero) return;
    const lector = new FileReader();
    lector.onload = () => {
      document.getElementById('trafficContent').value = lector.result;
      document.getElementById('trafficFileName').textContent = fichero.name;
      this.formatoCambiado();
    };
    lector.readAsText(fichero);
    input.value = '';
  },

  escapar(texto) {
    const div = document.createElement('div');
    div.textContent = texto == null ? '' : String(texto);
    return div.innerHTML;
  },

  async enviar(enSeco) {
    const contenido = document.getElementById('trafficContent').value.trim();
    if (!contenido) {
      showToast(t('trafficImport.empty'), 'warning');
      return;
    }
    const valor = (id) => document.getElementById(id).value.trim();
    const etiqueta = valor('trafficTag');
    const cuerpo = {
      content: contenido,
      format: document.getElementById('trafficFormat').value,
      mode: valor('trafficMode'),
      activate: document.getElementById('trafficActivate').checked,
      exclude_static: document.getElementById('trafficStatic').checked,
      include_without_examples: document.getElementById('trafficNoExamples').checked,
      host: valor('trafficHost') || undefined,
      path_prefix: valor('trafficPrefix') || undefined,
      tag: etiqueta || undefined,
      response: this.formato() === 'curl' ? document.getElementById('trafficResponse').value : undefined,
      dry_run: enSeco
    };
    const botones = ['trafficPreviewBtn', 'trafficImportBtn'].map((id) => document.getElementById(id));
    botones.forEach((b) => { b.disabled = true; });
    try {
      const respuesta = await fetch('/api/import/traffic', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo)
      });
      const datos = await respuesta.json();
      if (!respuesta.ok) throw new Error(datos.error || `HTTP ${respuesta.status}`);
      this.pintar(datos);
      if (!enSeco) {
        showToast(t('trafficImport.done', { created: datos.created, updated: datos.updated, skipped: datos.skipped }), 'success');
        if (typeof tabla !== 'undefined') tabla.ajax.reload(null, false);
      }
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      botones.forEach((b) => { b.disabled = false; });
    }
  },

  pintar(datos) {
    const motivos = {
      exists: t('trafficImport.reasonExists'), static: t('trafficImport.reasonStatic'), binary: t('trafficImport.reasonBinary'),
      other_host: t('trafficImport.reasonHost'), outside_prefix: t('trafficImport.reasonPrefix'), no_example: t('trafficImport.reasonNoExample'),
      reserved: t('trafficImport.reasonReserved'), no_response: t('trafficImport.reasonNoResponse')
    };
    const acciones = {
      would_import: t('trafficImport.actionWould'), created: t('trafficImport.actionCreated'),
      updated: t('trafficImport.actionUpdated'), skipped: t('trafficImport.actionSkipped')
    };
    document.getElementById('trafficSummary').textContent = datos.dry_run
      ? t('trafficImport.previewSummary', { format: datos.format.toUpperCase(), count: datos.would_import, skipped: datos.skipped })
      : t('trafficImport.done', { created: datos.created, updated: datos.updated, skipped: datos.skipped });
    document.getElementById('trafficResults').innerHTML = datos.results.map((r) => `
      <tr class="traffic-${this.escapar(r.action)}">
        <td>${this.escapar(acciones[r.action] || r.action)}</td>
        <td>${this.escapar(String(r.method || '').toUpperCase())}</td>
        <td class="font-monospace">${this.escapar(r.path)}</td>
        <td>${this.escapar(r.status || '')}</td>
        <td>${this.escapar(r.reason ? (motivos[r.reason] || r.reason) : r.response_type || '')}</td>
      </tr>`).join('');
    document.getElementById('trafficPreview').style.display = '';
  }
};

document.addEventListener('DOMContentLoaded', () => {
  const area = document.getElementById('trafficContent');
  if (area) area.addEventListener('input', () => TrafficImport.formatoCambiado());
});
