const ContractsModule = {
  contratos: [],

  async abrir() {
    await this.cargar();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('contractsModal')).show();
  },

  async peticion(url, opciones = {}) {
    const respuesta = await fetch(url, {
      ...opciones,
      headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) }
    });
    const datos = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) throw new Error(datos.error || `HTTP ${respuesta.status}`);
    return datos;
  },

  async cargar() {
    try {
      const datos = await this.peticion('/api/contracts');
      this.contratos = datos.contracts || [];
    } catch (e) {
      this.contratos = [];
      showToast(t('contracts.loadError') + ': ' + e.message, 'error');
    }
    this.pintar();
  },

  escapar(texto) {
    const div = document.createElement('div');
    div.textContent = texto == null ? '' : String(texto);
    return div.innerHTML;
  },

  pintar() {
    const lista = document.getElementById('contractsList');
    document.getElementById('contractsEmpty').style.display = this.contratos.length ? 'none' : '';
    document.getElementById('contractsAdd').open = this.contratos.length === 0;
    const modos = ['report', 'enforce', 'off'];
    const etiqueta = { report: t('contracts.modeReport'), enforce: t('contracts.modeEnforce'), off: t('contracts.modeOff') };
    lista.innerHTML = this.contratos.map((c) => `
      <div class="contract-card ${c.mode === 'off' ? 'contract-off' : ''}" data-id="${this.escapar(c.id)}">
        <div class="contract-main">
          <div class="contract-name">${this.escapar(c.name)}</div>
          <div class="contract-meta">
            ${c.error
              ? `<span class="contract-error"><i class="fa fa-exclamation-triangle"></i> ${this.escapar(c.error)}</span>`
              : `${this.escapar(c.format || '')} · ${this.escapar(c.title || '')}${c.version ? ' ' + this.escapar(c.version) : ''} · ${t('contracts.operations', { count: c.operations })}`}
          </div>
        </div>
        <div class="contract-controls">
          <label class="contract-field">
            <span>${t('contracts.basePath')}</span>
            <input type="text" class="form-control-modern form-control-sm" value="${this.escapar(c.base_path)}" placeholder="/"
                   onchange="ContractsModule.cambiar('${this.escapar(c.id)}', { base_path: this.value })">
          </label>
          <label class="contract-field">
            <span>${t('contracts.mode')}</span>
            <select class="form-control-modern form-control-sm" onchange="ContractsModule.cambiar('${this.escapar(c.id)}', { mode: this.value })">
              ${modos.map((m) => `<option value="${m}" ${m === c.mode ? 'selected' : ''}>${etiqueta[m]}</option>`).join('')}
            </select>
          </label>
          <label class="contract-check">
            <input type="checkbox" ${c.validate_responses ? 'checked' : ''}
                   onchange="ContractsModule.cambiar('${this.escapar(c.id)}', { validate_responses: this.checked })">
            <span>${t('contracts.validateResponses')}</span>
          </label>
          <button type="button" class="btn-icon btn-icon-danger" title="${t('contracts.delete')}"
                  onclick="ContractsModule.borrar('${this.escapar(c.id)}')">
            <i class="fa fa-trash"></i>
          </button>
        </div>
      </div>`).join('');
  },

  leerFichero(input) {
    const fichero = input.files && input.files[0];
    if (!fichero) return;
    const lector = new FileReader();
    lector.onload = () => {
      document.getElementById('contractContent').value = lector.result;
      if (!document.getElementById('contractName').value) {
        document.getElementById('contractName').value = fichero.name.replace(/\.(json|ya?ml)$/i, '');
      }
    };
    lector.readAsText(fichero);
    input.value = '';
  },

  async crear() {
    const contenido = document.getElementById('contractContent').value.trim();
    const url = document.getElementById('contractUrl').value.trim();
    if (!contenido && !url) {
      showToast(t('contracts.needSource'), 'warning');
      return;
    }
    const boton = document.getElementById('contractCreate');
    boton.disabled = true;
    try {
      const datos = await this.peticion('/api/contracts', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('contractName').value.trim() || undefined,
          base_path: document.getElementById('contractBasePath').value.trim() || undefined,
          mode: document.getElementById('contractMode').value,
          content: contenido || undefined,
          url: contenido ? undefined : url
        })
      });
      ['contractName', 'contractBasePath', 'contractContent', 'contractUrl'].forEach((id) => { document.getElementById(id).value = ''; });
      showToast(t('contracts.created', { name: datos.contract.name, count: datos.contract.operations }), 'success');
      await this.cargar();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      boton.disabled = false;
    }
  },

  async cambiar(id, cambios) {
    try {
      await this.peticion(`/api/contracts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(cambios) });
      showToast(t('contracts.saved'), 'success');
      await this.cargar();
    } catch (e) {
      showToast(e.message, 'error');
      await this.cargar();
    }
  },

  async borrar(id) {
    const contrato = this.contratos.find((c) => c.id === id);
    if (!await Dialog.confirm(t('contracts.confirmDelete', { name: contrato ? contrato.name : id }), { peligro: true })) return;
    try {
      await this.peticion(`/api/contracts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await this.cargar();
    } catch (e) {
      showToast(e.message, 'error');
    }
  }
};
