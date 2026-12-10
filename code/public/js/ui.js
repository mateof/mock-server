const UI = (() => {
  const CLAVES = {
    esquema: 'mock-server-color-scheme',
    acento: 'mock-server-accent',
    densidad: 'mock-server-density',
  };
  const ESQUEMAS = ['system', 'light', 'dark'];
  const DENSIDADES = ['comfortable', 'compact'];
  const raiz = document.documentElement;
  const sistemaOscuro = matchMedia('(prefers-color-scheme: dark)');
  const sinMovimiento = matchMedia('(prefers-reduced-motion: reduce)');
  const esMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

  const leer = (clave) => {
    try {
      return localStorage.getItem(clave);
    } catch {
      return null;
    }
  };

  const guardar = (clave, valor) => {
    try {
      if (valor === null) localStorage.removeItem(clave);
      else localStorage.setItem(clave, valor);
    } catch {}
  };

  const esquemaGuardado = () => {
    const valor = leer(CLAVES.esquema);
    return valor === 'light' || valor === 'dark' ? valor : 'system';
  };

  const esquemaEfectivo = (esquema) => (esquema === 'system' ? (sistemaOscuro.matches ? 'dark' : 'light') : esquema);

  function conTransicion(cambio) {
    if (!document.startViewTransition || sinMovimiento.matches) {
      cambio();
      return;
    }
    document.startViewTransition(cambio);
  }

  function pintarEsquema() {
    const esquema = esquemaGuardado();
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.content = esquema === 'system' ? 'light dark' : esquema;
    raiz.dataset.bsTheme = esquemaEfectivo(esquema);
    document.querySelectorAll('[data-scheme]').forEach((boton) => {
      boton.setAttribute('aria-checked', String(boton.dataset.scheme === esquema));
    });
    const nota = document.getElementById('appearanceSystemNote');
    if (nota) {
      nota.textContent = esquema === 'system'
        ? t('ui.systemNow', { modo: t(sistemaOscuro.matches ? 'ui.systemDark' : 'ui.systemLight') })
        : '';
    }
  }

  function pintarAcento() {
    const acento = leer(CLAVES.acento) || 'indigo';
    raiz.dataset.accent = acento;
    document.querySelectorAll('[data-accent]').forEach((boton) => {
      if (boton === raiz) return;
      boton.setAttribute('aria-checked', String(boton.dataset.accent === acento));
    });
  }

  function pintarDensidad() {
    const densidad = DENSIDADES.includes(leer(CLAVES.densidad)) ? leer(CLAVES.densidad) : 'comfortable';
    raiz.dataset.density = densidad;
    document.querySelectorAll('[data-density]').forEach((boton) => {
      if (boton === raiz) return;
      boton.setAttribute('aria-checked', String(boton.dataset.density === densidad));
    });
  }

  function pintarApariencia() {
    pintarEsquema();
    pintarAcento();
    pintarDensidad();
  }

  function usarEsquema(esquema) {
    if (!ESQUEMAS.includes(esquema)) return;
    guardar(CLAVES.esquema, esquema === 'system' ? null : esquema);
    conTransicion(pintarEsquema);
  }

  function usarAcento(acento) {
    guardar(CLAVES.acento, acento === 'indigo' ? null : acento);
    conTransicion(pintarAcento);
  }

  function usarDensidad(densidad) {
    if (!DENSIDADES.includes(densidad)) return;
    guardar(CLAVES.densidad, densidad === 'comfortable' ? null : densidad);
    pintarDensidad();
  }

  function iniciarApariencia() {
    document.querySelectorAll('[data-scheme]').forEach((boton) => {
      boton.addEventListener('click', () => usarEsquema(boton.dataset.scheme));
    });
    document.querySelectorAll('.appearance-swatches [data-accent]').forEach((boton) => {
      boton.addEventListener('click', () => usarAcento(boton.dataset.accent));
    });
    document.querySelectorAll('.appearance-segmented [data-density]').forEach((boton) => {
      boton.addEventListener('click', () => usarDensidad(boton.dataset.density));
    });
    document.querySelectorAll('.appearance-segmented').forEach((grupo) => {
      grupo.addEventListener('keydown', (evento) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(evento.key)) return;
        const botones = [...grupo.querySelectorAll('[role="radio"]')];
        const actual = botones.indexOf(document.activeElement);
        if (actual < 0) return;
        const siguiente = botones[(actual + (evento.key === 'ArrowRight' ? 1 : -1) + botones.length) % botones.length];
        siguiente.focus();
        siguiente.click();
        evento.preventDefault();
      });
    });
    sistemaOscuro.addEventListener('change', pintarEsquema);
    window.addEventListener('storage', (evento) => {
      if (Object.values(CLAVES).includes(evento.key)) pintarApariencia();
    });
    document.querySelectorAll('[data-shortcut-mod]').forEach((kbd) => {
      kbd.textContent = esMac ? '⌘K' : 'Ctrl K';
    });
    pintarApariencia();
  }

  const FILTROS_OCULTOS = ['filterMethod', 'filterType', 'filterCode', 'filterRegex', 'filterWait', 'filterActivo'];

  function filtrosActivos() {
    return FILTROS_OCULTOS.filter((id) => {
      const campo = document.getElementById(id);
      return campo && campo.value !== '';
    }).length;
  }

  function abrirFiltros(abrir) {
    const panel = document.getElementById('moreFilters');
    const boton = document.getElementById('moreFiltersToggle');
    if (!panel || !boton) return;
    panel.classList.toggle('is-open', abrir);
    boton.setAttribute('aria-expanded', String(abrir));
    panel.inert = !abrir;
  }

  function alternarFiltros() {
    const panel = document.getElementById('moreFilters');
    if (panel) abrirFiltros(!panel.classList.contains('is-open'));
  }

  function pintarFiltros() {
    const contador = document.getElementById('moreFiltersCount');
    if (!contador) return;
    const activos = filtrosActivos();
    contador.textContent = String(activos);
    contador.hidden = activos === 0;
  }

  function pintarTotal(tabla) {
    const total = document.getElementById('routesCount');
    if (!total || !tabla) return;
    const info = tabla.page.info();
    total.textContent = info.recordsDisplay === info.recordsTotal
      ? t('ui.countAll', { total: info.recordsTotal })
      : t('ui.countFiltered', { shown: info.recordsDisplay, total: info.recordsTotal });
  }

  function iniciarTabla() {
    const elemento = document.getElementById('dtList');
    if (!elemento || !window.jQuery) return;
    abrirFiltros(filtrosActivos() > 0);
    pintarFiltros();
    const $tabla = window.jQuery(elemento);
    $tabla.on('draw.dt', () => {
      pintarFiltros();
      if (window.jQuery.fn.dataTable.isDataTable(elemento)) pintarTotal($tabla.DataTable());
    });
    if (window.jQuery.fn.dataTable && window.jQuery.fn.dataTable.isDataTable(elemento)) pintarTotal($tabla.DataTable());

    elemento.addEventListener('dblclick', (evento) => {
      const fila = evento.target.closest('tbody tr');
      if (!fila || evento.target.closest('button, input, select, a, label, .badge-clickable, .route-tags, .order-controls')) return;
      const editar = fila.querySelector('.btn-icon-warning');
      if (editar) editar.click();
    });
  }

  const paleta = {
    elementos: [],
    visibles: [],
    activo: 0,
  };

  const normalizar = (texto) => String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

  const escapar = (texto) => String(texto ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function hayModalAbierto() {
    return !!document.querySelector('.modal.show, .app-dialog.is-open');
  }

  function accionesDePaleta() {
    const acciones = [];
    const grupoAcciones = t('ui.groupActions');
    if (typeof window.openModal === 'function' && document.getElementById('routesModal')) {
      acciones.push({ grupo: grupoAcciones, icono: 'fa-plus', texto: t('ui.cmdNewRoute'), atajo: 'N', ejecutar: () => window.openModal('create') });
    }
    if (document.getElementById('filterRouteValue')) {
      acciones.push({ grupo: grupoAcciones, icono: 'fa-filter', texto: t('ui.cmdFocusSearch'), atajo: '/', ejecutar: enfocarBusqueda });
    }
    if (typeof window.openList === 'function') {
      acciones.push({ grupo: grupoAcciones, icono: 'fa-hourglass-half', texto: t('ui.cmdPending'), ejecutar: () => window.openList() });
    }
    if (window.EnvModule && typeof window.EnvModule.openManager === 'function') {
      acciones.push({ grupo: grupoAcciones, icono: 'fa-cubes', texto: t('ui.cmdEnvironments'), ejecutar: () => window.EnvModule.openManager() });
    }
    if (typeof window.openConnectionModal === 'function') {
      acciones.push({ grupo: grupoAcciones, icono: 'fa-signal', texto: t('ui.cmdConnection'), ejecutar: () => window.openConnectionModal() });
    }
    document.querySelectorAll('#toolsDropdownMenu .dropdown-item-modern').forEach((boton) => {
      const titulo = boton.querySelector('.tool-title');
      const icono = boton.querySelector('.fa');
      if (!titulo) return;
      acciones.push({
        grupo: grupoAcciones,
        icono: icono ? [...icono.classList].find((c) => c.startsWith('fa-')) : 'fa-wrench',
        texto: titulo.textContent.trim(),
        detalle: (boton.querySelector('.tool-desc') || {}).textContent || '',
        ejecutar: () => boton.click(),
      });
    });

    const grupoIr = t('ui.groupNavigate');
    document.querySelectorAll('.app-tabs .app-tab').forEach((pestana) => {
      const icono = pestana.querySelector('.fa');
      acciones.push({
        grupo: grupoIr,
        icono: icono ? [...icono.classList].find((c) => c.startsWith('fa-')) : 'fa-arrow-right',
        texto: pestana.querySelector('.btn-nav-label').textContent.trim(),
        ejecutar: () => pestana.click(),
      });
    });

    const grupoApariencia = t('ui.groupAppearance');
    acciones.push(
      { grupo: grupoApariencia, icono: 'fa-sun-o', texto: t('ui.cmdSchemeLight'), ejecutar: () => usarEsquema('light') },
      { grupo: grupoApariencia, icono: 'fa-moon-o', texto: t('ui.cmdSchemeDark'), ejecutar: () => usarEsquema('dark') },
      { grupo: grupoApariencia, icono: 'fa-desktop', texto: t('ui.cmdSchemeSystem'), ejecutar: () => usarEsquema('system') },
      { grupo: grupoApariencia, icono: 'fa-align-justify', texto: t('ui.cmdDensity'), ejecutar: () => usarDensidad(raiz.dataset.density === 'compact' ? 'comfortable' : 'compact') },
    );
    return acciones;
  }

  function rutasDePaleta() {
    const elemento = document.getElementById('dtList');
    if (!elemento || !window.jQuery || !window.jQuery.fn.dataTable.isDataTable(elemento) || typeof window.openModal !== 'function') return [];
    const grupo = t('ui.groupRoutes');
    return window.jQuery(elemento).DataTable().rows().data().toArray().map((ruta) => ({
      grupo,
      ruta,
      texto: ruta.ruta,
      ejecutar: () => window.openModal('edit', ruta.id),
    }));
  }

  function coincide(elemento, terminos) {
    const pajar = normalizar(`${elemento.texto} ${elemento.detalle || ''} ${elemento.ruta ? elemento.ruta.tipo : ''}`);
    return terminos.every((termino) => pajar.includes(termino));
  }

  function pintarPaleta() {
    const entrada = document.getElementById('paletteInput');
    const lista = document.getElementById('paletteList');
    const consulta = entrada.value.trim();
    const terminos = normalizar(consulta).split(/\s+/).filter(Boolean);
    const acciones = paleta.elementos.filter((e) => !e.ruta && coincide(e, terminos));
    const rutas = paleta.elementos.filter((e) => e.ruta && coincide(e, terminos)).slice(0, terminos.length ? 50 : 8);
    paleta.visibles = terminos.length ? [...rutas, ...acciones] : [...acciones, ...rutas];
    paleta.activo = Math.min(paleta.activo, Math.max(paleta.visibles.length - 1, 0));

    if (!paleta.visibles.length) {
      lista.innerHTML = `<li class="palette-empty" role="presentation">${escapar(t('ui.noResults', { q: consulta }))}</li>`;
      entrada.removeAttribute('aria-activedescendant');
      return;
    }

    let grupo = null;
    lista.innerHTML = paleta.visibles.map((elemento, indice) => {
      let html = '';
      if (elemento.grupo !== grupo) {
        grupo = elemento.grupo;
        html += `<li class="palette-group" role="presentation">${escapar(grupo)}</li>`;
      }
      const seleccionado = indice === paleta.activo;
      if (elemento.ruta) {
        const r = elemento.ruta;
        const meta = r.activo === 0 ? t('ui.inactive') : `${r.codigo || ''} · ${r.tiporespuesta || ''}`;
        html += `<li id="palette-item-${indice}" class="palette-item" role="option" aria-selected="${seleccionado}" data-indice="${indice}">
          <span class="badge-modern badge-${escapar(r.tipo)}">${escapar(String(r.tipo).toUpperCase())}</span>
          <span class="palette-route">${escapar(r.ruta)}</span>
          <span class="palette-meta">${escapar(meta)}</span>
        </li>`;
      } else {
        html += `<li id="palette-item-${indice}" class="palette-item" role="option" aria-selected="${seleccionado}" data-indice="${indice}">
          <i class="fa ${escapar(elemento.icono)}" aria-hidden="true"></i>
          <span>${escapar(elemento.texto)}</span>
          ${elemento.atajo ? `<kbd class="app-kbd palette-meta">${escapar(elemento.atajo)}</kbd>` : elemento.detalle ? `<span class="palette-meta">${escapar(elemento.detalle)}</span>` : ''}
        </li>`;
      }
      return html;
    }).join('');
    entrada.setAttribute('aria-activedescendant', `palette-item-${paleta.activo}`);
  }

  function marcarActivo(indice) {
    if (!paleta.visibles.length) return;
    paleta.activo = (indice + paleta.visibles.length) % paleta.visibles.length;
    document.querySelectorAll('#paletteList .palette-item').forEach((item) => {
      item.setAttribute('aria-selected', String(Number(item.dataset.indice) === paleta.activo));
    });
    const actual = document.getElementById(`palette-item-${paleta.activo}`);
    if (actual) actual.scrollIntoView({ block: 'nearest' });
    document.getElementById('paletteInput').setAttribute('aria-activedescendant', `palette-item-${paleta.activo}`);
  }

  function ejecutar(indice) {
    const elemento = paleta.visibles[indice];
    const dialogo = document.getElementById('commandPalette');
    if (!elemento) return;
    dialogo.close();
    setTimeout(elemento.ejecutar, 0);
  }

  function abrirPaleta() {
    const dialogo = document.getElementById('commandPalette');
    if (!dialogo || dialogo.open) return;
    paleta.elementos = [...accionesDePaleta(), ...rutasDePaleta()];
    paleta.activo = 0;
    const entrada = document.getElementById('paletteInput');
    entrada.value = '';
    pintarPaleta();
    dialogo.showModal();
    entrada.focus();
  }

  function iniciarPaleta() {
    const dialogo = document.getElementById('commandPalette');
    if (!dialogo) return;
    const entrada = document.getElementById('paletteInput');
    const lista = document.getElementById('paletteList');
    entrada.addEventListener('input', () => {
      paleta.activo = 0;
      pintarPaleta();
    });
    entrada.addEventListener('keydown', (evento) => {
      if (evento.key === 'ArrowDown') marcarActivo(paleta.activo + 1);
      else if (evento.key === 'ArrowUp') marcarActivo(paleta.activo - 1);
      else if (evento.key === 'Enter') ejecutar(paleta.activo);
      else return;
      evento.preventDefault();
    });
    lista.addEventListener('mousemove', (evento) => {
      const item = evento.target.closest('.palette-item');
      if (item && Number(item.dataset.indice) !== paleta.activo) marcarActivo(Number(item.dataset.indice));
    });
    lista.addEventListener('click', (evento) => {
      const item = evento.target.closest('.palette-item');
      if (item) ejecutar(Number(item.dataset.indice));
    });
    dialogo.addEventListener('click', (evento) => {
      if (evento.target === dialogo) dialogo.close();
    });
  }

  function enfocarBusqueda() {
    const campo = document.getElementById('filterRouteValue');
    if (!campo) return;
    campo.focus();
    campo.select();
  }

  function escribiendo(objetivo) {
    return !!objetivo.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], .CodeMirror, .monaco-editor, .terminal');
  }

  function iniciarAtajos() {
    document.addEventListener('keydown', (evento) => {
      if ((evento.metaKey || evento.ctrlKey) && !evento.altKey && !evento.shiftKey && evento.key.toLowerCase() === 'k') {
        const dialogo = document.getElementById('commandPalette');
        if (!dialogo) return;
        evento.preventDefault();
        if (dialogo.open) dialogo.close();
        else if (!hayModalAbierto()) abrirPaleta();
        return;
      }
      if (evento.metaKey || evento.ctrlKey || evento.altKey || evento.defaultPrevented) return;
      if (escribiendo(evento.target) || hayModalAbierto() || document.querySelector('dialog[open]')) return;
      if (evento.key === '/' && document.getElementById('filterRouteValue')) {
        evento.preventDefault();
        enfocarBusqueda();
      } else if (evento.key.toLowerCase() === 'n' && typeof window.openModal === 'function' && document.getElementById('routesModal')) {
        evento.preventDefault();
        window.openModal('create');
      }
    });
    const campo = document.getElementById('filterRouteValue');
    if (campo) {
      campo.addEventListener('keydown', (evento) => {
        if (evento.key === 'Escape' && campo.value) {
          evento.preventDefault();
          window.clearFilter('filterRouteValue');
        }
      });
    }
  }

  function iniciar() {
    iniciarApariencia();
    iniciarTabla();
    iniciarPaleta();
    iniciarAtajos();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  return { abrirPaleta, alternarFiltros, usarEsquema, usarAcento, usarDensidad };
})();
