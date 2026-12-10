const CallbacksEditor = {
  contador: 0,

  escapar(texto) {
    const div = document.createElement('div');
    div.textContent = texto == null ? '' : String(texto);
    return div.innerHTML;
  },

  alternar() {
    const cuerpo = document.querySelector('#divCallbacks .collapsible-body');
    cuerpo.style.display = cuerpo.style.display === 'none' ? 'block' : 'none';
  },

  cabecerasComoTexto(headers) {
    let lista = headers;
    if (typeof headers === 'string') {
      try {
        lista = JSON.parse(headers);
      } catch {
        lista = [];
      }
    }
    if (!Array.isArray(lista)) lista = Object.entries(lista || {}).map(([name, value]) => ({ name, value }));
    return lista.map((h) => `${h.name}: ${h.value}`).join('\n');
  },

  cabecerasDesdeTexto(texto) {
    return String(texto || '')
      .split('\n')
      .map((linea) => linea.trim())
      .filter(Boolean)
      .map((linea) => {
        const corte = linea.indexOf(':');
        return corte < 0 ? null : { name: linea.slice(0, corte).trim(), value: linea.slice(corte + 1).trim() };
      })
      .filter((h) => h && h.name);
  },

  anadir(datos = {}) {
    this.contador++;
    const n = this.contador;
    const metodo = String(datos.method || 'POST').toUpperCase();
    const activo = datos.active !== undefined ? datos.active : datos.activo !== 0;
    const tarjeta = document.createElement('div');
    tarjeta.className = 'condition-card callback-card';
    tarjeta.id = `callback-${n}`;
    tarjeta.innerHTML = `
      <div class="condition-header">
        <div class="d-flex align-items-center gap-2">
          <i class="fa fa-reply"></i>
          <input type="text" class="form-control-modern form-control-sm" id="callback-name-${n}" style="max-width: 220px;"
                 placeholder="${t('form.callbackName')}" value="${this.escapar(datos.name || datos.nombre || '')}">
          <label class="d-flex align-items-center gap-1 mb-0" style="font-size: 0.8rem; color: var(--text-secondary);">
            <input type="checkbox" id="callback-active-${n}" ${activo ? 'checked' : ''}> ${t('form.callbackActive')}
          </label>
        </div>
        <button type="button" class="btn-icon btn-icon-danger" onclick="CallbacksEditor.quitar(${n})" title="${t('buttons.delete')}">
          <i class="fa fa-trash"></i>
        </button>
      </div>
      <div class="condition-body">
        <div class="d-flex gap-2 flex-wrap">
          <div class="form-group-modern" style="flex: 0 0 110px;">
            <label class="form-label-modern">${t('form.callbackMethod')}</label>
            <select class="form-control-modern" id="callback-method-${n}">
              ${['POST', 'PUT', 'PATCH', 'GET', 'DELETE'].map((m) => `<option ${m === metodo ? 'selected' : ''}>${m}</option>`).join('')}
            </select>
          </div>
          <div class="form-group-modern" style="flex: 1; min-width: 260px;">
            <label class="form-label-modern">${t('form.callbackUrl')}</label>
            <input type="text" class="form-control-modern" id="callback-url-${n}" placeholder="\${APP_URL}/webhooks/payments"
                   value="${this.escapar(datos.url || '')}">
          </div>
        </div>
        <div class="d-flex gap-2 flex-wrap">
          <div class="form-group-modern" style="flex: 0 0 140px;">
            <label class="form-label-modern">${t('form.callbackDelay')}</label>
            <input type="number" min="0" step="500" class="form-control-modern" id="callback-delay-${n}" value="${parseInt(datos.delay_ms, 10) || 0}">
          </div>
          <div class="form-group-modern" style="flex: 0 0 120px;">
            <label class="form-label-modern">${t('form.callbackRetries')}</label>
            <input type="number" min="0" max="10" class="form-control-modern" id="callback-retries-${n}" value="${parseInt(datos.retries, 10) || 0}">
          </div>
          <div class="form-group-modern" style="flex: 1; min-width: 220px;">
            <label class="form-label-modern">${t('form.callbackWhen')}</label>
            <input type="text" class="form-control-modern" id="callback-when-${n}" placeholder="body.amount > 100"
                   value="${this.escapar(datos.when || datos.criteria || '')}">
          </div>
        </div>
        <div class="form-group-modern">
          <label class="form-label-modern">${t('form.callbackHeaders')}</label>
          <textarea class="form-control-modern font-monospace" rows="2" id="callback-headers-${n}" placeholder="Authorization: Bearer \${TOKEN}">${this.escapar(this.cabecerasComoTexto(datos.headers))}</textarea>
        </div>
        <div class="form-group-modern">
          <label class="form-label-modern">${t('form.callbackBody')}</label>
          <textarea class="form-control-modern font-monospace" rows="3" id="callback-body-${n}" placeholder='{"paymentId": {{response.body.id}}, "status": "CONFIRMED"}'>${this.escapar(datos.body || '')}</textarea>
        </div>
      </div>`;
    document.getElementById('callbacksContainer').appendChild(tarjeta);
    this.actualizar();
  },

  quitar(n) {
    const tarjeta = document.getElementById(`callback-${n}`);
    if (tarjeta) tarjeta.remove();
    this.actualizar();
  },

  actualizar() {
    const total = document.querySelectorAll('#callbacksContainer .callback-card').length;
    document.getElementById('noCallbacksMsg').style.display = total ? 'none' : 'block';
    const badge = document.getElementById('callbacksBadge');
    badge.textContent = total ? String(total) : '';
    badge.style.display = total ? '' : 'none';
  },

  obtener() {
    return Array.from(document.querySelectorAll('#callbacksContainer .callback-card')).map((tarjeta) => {
      const n = tarjeta.id.replace('callback-', '');
      const valor = (campo) => document.getElementById(`callback-${campo}-${n}`).value;
      return {
        name: valor('name').trim() || undefined,
        active: document.getElementById(`callback-active-${n}`).checked,
        method: valor('method'),
        url: valor('url').trim(),
        delay_ms: parseInt(valor('delay'), 10) || 0,
        retries: parseInt(valor('retries'), 10) || 0,
        when: valor('when').trim() || undefined,
        headers: this.cabecerasDesdeTexto(valor('headers')),
        body: valor('body') || undefined
      };
    });
  },

  fijar(lista) {
    this.limpiar();
    (lista || []).forEach((c) => this.anadir(c));
  },

  limpiar() {
    document.getElementById('callbacksContainer').innerHTML = '';
    this.contador = 0;
    this.actualizar();
  },

  async guardar(routeId) {
    const respuesta = await fetch(`/api/routes/${routeId}/callbacks`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callbacks: this.obtener() })
    });
    if (!respuesta.ok) {
      const error = await respuesta.json().catch(() => ({}));
      showToast(error.error || t('form.callbackSaveError'), 'error');
    }
  }
};
