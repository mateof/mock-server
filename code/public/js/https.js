const HttpsModule = {
  estado: null,
  p12: null,

  async abrir() {
    await this.cargar();
    bootstrap.Modal.getOrCreateInstance(document.getElementById('httpsModal')).show();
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
      this.pintar(await this.peticion('/api/https'));
    } catch (e) {
      showToast(e.message, 'error');
    }
  },

  escapar(texto) {
    const div = document.createElement('div');
    div.textContent = texto == null ? '' : String(texto);
    return div.innerHTML;
  },

  async copiar(texto, mensaje) {
    try {
      await navigator.clipboard.writeText(texto);
    } catch {
      const area = document.createElement('textarea');
      area.value = texto;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    showToast(mensaje || t('https.copied'), 'success');
  },

  async copiarDescarga(nombre) {
    try {
      const respuesta = await fetch(`/api/https/download/${nombre}`);
      if (!respuesta.ok) throw new Error((await respuesta.json()).error);
      await this.copiar(await respuesta.text());
    } catch (e) {
      showToast(e.message, 'error');
    }
  },

  async descargarP12() {
    const clave = await Dialog.prompt(t('https.p12PasswordPrompt'), { titulo: t('https.downloadP12'), placeholder: '' });
    if (clave === null) return;
    window.location.href = `/api/https/download/bundle.p12?password=${encodeURIComponent(clave)}`;
  },

  avisos(estado) {
    return estado.warnings.map((aviso) => {
      if (aviso.startsWith('missing_addresses:')) {
        const direcciones = aviso.split(':')[1];
        return `<div class="alert-modern alert-modern-warning mb-2"><i class="fa fa-exclamation-triangle alert-icon"></i>
          <div class="alert-content"><div class="alert-text">${t('https.warnMissing', { addresses: this.escapar(direcciones) })}</div></div>
          ${estado.ca ? `<button type="button" class="btn-modern btn-modern-secondary btn-sm" onclick="HttpsModule.emitir(true)">${t('https.reissue')}</button>` : ''}</div>`;
      }
      const textos = { no_ca: t('https.warnNoCa'), no_certificate: t('https.warnNoCert'), expired: t('https.warnExpired'), expires_soon: t('https.warnSoon'), ca_deleted: t('https.warnCaDeleted') };
      return `<div class="alert-modern alert-modern-warning mb-2"><i class="fa fa-exclamation-triangle alert-icon"></i>
        <div class="alert-content"><div class="alert-text">${this.escapar(textos[aviso] || aviso)}</div></div></div>`;
    }).join('');
  },

  detalle(c) {
    return `
      <div class="https-detail">
        <div><span>${t('https.subject')}</span><code>${this.escapar(c.subject)}</code></div>
        ${c.names && c.names.length ? `<div><span>${t('https.names')}</span><code>${c.names.map((n) => this.escapar(n)).join(', ')}</code></div>` : ''}
        <div><span>${t('https.validUntil')}</span>${this.escapar(new Date(c.valid_to).toLocaleDateString())} (${t('https.daysLeft', { days: c.days_left })})</div>
        <div><span>SHA-256</span><code class="https-fingerprint">${this.escapar(c.sha256)}</code>
          <button type="button" class="btn-icon" title="${t('https.copy')}" onclick="HttpsModule.copiar('${this.escapar(c.sha256)}')"><i class="fa fa-copy"></i></button></div>
      </div>`;
  },

  pintar(estado) {
    this.estado = estado;
    document.getElementById('httpsEnabled').checked = estado.enabled;
    document.getElementById('httpsPort').value = estado.port;
    ['httpsEnabled', 'httpsPort', 'httpsSave'].forEach((id) => { document.getElementById(id).disabled = estado.managed_by_env; });
    document.getElementById('httpsEnvNote').style.display = estado.managed_by_env ? '' : 'none';
    document.getElementById('httpsWarnings').innerHTML = this.avisos(estado);

    const urls = document.getElementById('httpsUrls');
    if (estado.listening) {
      urls.innerHTML = `<div class="https-ok"><i class="fa fa-check-circle"></i> ${t('https.listening')}</div>` + estado.urls.map((u) => `
        <div class="https-url"><code>${this.escapar(u)}</code>
          <button type="button" class="btn-icon" title="${t('https.copy')}" onclick="HttpsModule.copiar('${this.escapar(u)}')"><i class="fa fa-copy"></i></button></div>`).join('');
    } else {
      urls.innerHTML = estado.error ? `<div class="contract-error"><i class="fa fa-times-circle"></i> ${this.escapar(estado.error)}</div>` : `<div class="form-text">${t('https.notListening')}</div>`;
    }

    document.getElementById('httpsCa').innerHTML = estado.ca
      ? `${this.detalle(estado.ca)}
        <div class="https-actions">
          <a class="btn-modern btn-modern-secondary btn-sm" href="/api/https/download/ca.pem"><i class="fa fa-download"></i> .pem</a>
          <a class="btn-modern btn-modern-secondary btn-sm" href="/api/https/download/ca.cer"><i class="fa fa-download"></i> .cer (Windows, Android)</a>
          <a class="btn-modern btn-modern-secondary btn-sm" href="/api/https/download/ca.mobileconfig"><i class="fa fa-apple"></i> ${t('https.iosProfile')}</a>
          <button type="button" class="btn-modern btn-modern-secondary btn-sm" onclick="HttpsModule.copiarDescarga('ca.pem')"><i class="fa fa-copy"></i> ${t('https.copyPem')}</button>
          <button type="button" class="btn-modern btn-modern-secondary btn-sm" onclick="HttpsModule.crearCa(true)"><i class="fa fa-refresh"></i> ${t('https.recreateCa')}</button>
          <button type="button" class="btn-modern btn-modern-danger btn-sm" onclick="HttpsModule.borrarCa()"><i class="fa fa-trash"></i> ${t('https.delete')}</button>
        </div>`
      : `<p class="form-text">${t('https.noCa')}</p>
        <button type="button" class="btn-modern btn-modern-primary btn-sm" onclick="HttpsModule.crearCa(false)"><i class="fa fa-plus"></i> ${t('https.createCa')}</button>`;

    const cert = estado.certificate;
    document.getElementById('httpsCert').innerHTML = cert
      ? `<div class="form-text mb-1">${cert.source === 'issued' ? t('https.sourceIssued') : t('https.sourceCustom')}</div>${this.detalle(cert)}
        <div class="https-actions">
          <a class="btn-modern btn-modern-secondary btn-sm" href="/api/https/download/certificate.pem"><i class="fa fa-download"></i> certificate.pem</a>
          <a class="btn-modern btn-modern-secondary btn-sm" href="/api/https/download/fullchain.pem"><i class="fa fa-download"></i> fullchain.pem</a>
          <a class="btn-modern btn-modern-secondary btn-sm" href="/api/https/download/key.pem"><i class="fa fa-key"></i> key.pem</a>
          <button type="button" class="btn-modern btn-modern-secondary btn-sm" onclick="HttpsModule.descargarP12()"><i class="fa fa-download"></i> .p12</button>
          <button type="button" class="btn-modern btn-modern-secondary btn-sm" onclick="HttpsModule.copiarDescarga('fullchain.pem')"><i class="fa fa-copy"></i> ${t('https.copyPem')}</button>
          <button type="button" class="btn-modern btn-modern-danger btn-sm" onclick="HttpsModule.borrarCertificado()"><i class="fa fa-trash"></i> ${t('https.delete')}</button>
        </div>`
      : `<p class="form-text">${t('https.noCert')}</p>`;

    const hosts = document.getElementById('httpsHosts');
    hosts.value = (cert && cert.source === 'issued' ? Array.from(new Set([...cert.names, ...estado.suggested_hosts])) : estado.suggested_hosts).join('\n');
    document.getElementById('httpsIssueBox').open = !cert && Boolean(estado.ca);
  },

  async accion(promesa, mensaje) {
    try {
      this.pintar(await promesa);
      if (mensaje) showToast(mensaje, 'success');
    } catch (e) {
      showToast(e.message, 'error');
    }
  },

  guardar() {
    const port = parseInt(document.getElementById('httpsPort').value, 10);
    return this.accion(this.peticion('/api/https', { method: 'PUT', body: JSON.stringify({ enabled: document.getElementById('httpsEnabled').checked, port }) }), t('https.saved'));
  },

  async crearCa(reemplazar) {
    if (reemplazar && !await Dialog.confirm(t('https.confirmRecreateCa'), { peligro: true })) return;
    await this.accion(this.peticion('/api/https/ca', { method: 'POST', body: JSON.stringify({ replace: reemplazar }) }), t('https.caCreated'));
  },

  async borrarCa() {
    if (!await Dialog.confirm(t('https.confirmDeleteCa'), { peligro: true })) return;
    await this.accion(this.peticion('/api/https/ca', { method: 'DELETE' }));
  },

  async emitir(conDireccionesActuales) {
    let hosts = document.getElementById('httpsHosts').value.split(/[\s,]+/).map((h) => h.trim()).filter(Boolean);
    if (conDireccionesActuales && this.estado) hosts = Array.from(new Set([...hosts, ...this.estado.suggested_hosts]));
    await this.accion(this.peticion('/api/https/certificate', { method: 'POST', body: JSON.stringify({ hosts }) }), t('https.issued'));
  },

  leerP12(input) {
    const fichero = input.files && input.files[0];
    if (!fichero) return;
    const lector = new FileReader();
    lector.onload = () => {
      this.p12 = String(lector.result).replace(/^data:[^,]*,/, '');
      document.getElementById('httpsP12Name').textContent = fichero.name;
    };
    lector.readAsDataURL(fichero);
    input.value = '';
  },

  async subir() {
    const cuerpo = this.p12
      ? { pfx: this.p12, password: document.getElementById('httpsP12Password').value }
      : { cert: document.getElementById('httpsCustomCert').value, key: document.getElementById('httpsCustomKey').value };
    await this.accion(this.peticion('/api/https/certificate', { method: 'PUT', body: JSON.stringify(cuerpo) }), t('https.uploaded'));
    this.p12 = null;
    document.getElementById('httpsP12Name').textContent = '';
    ['httpsCustomCert', 'httpsCustomKey', 'httpsP12Password'].forEach((id) => { document.getElementById(id).value = ''; });
  },

  async borrarCertificado() {
    if (!await Dialog.confirm(t('https.confirmDeleteCert'), { peligro: true })) return;
    await this.accion(this.peticion('/api/https/certificate', { method: 'DELETE' }));
  }
};
