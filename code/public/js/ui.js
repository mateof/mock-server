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

  const ANCHO_INDICE = 'mock-server-route-nav-width';
  const ANCHO_MINIMO = 200;

  function iniciarIndiceRedimensionable() {
    const layout = document.querySelector('.route-modal-layout');
    const asa = document.getElementById('routeNavResizer');
    const panel = document.getElementById('routeNavPanel');
    if (!layout || !asa || !panel) return;

    const maximo = () => Math.max(ANCHO_MINIMO, Math.min(720, Math.round(layout.clientWidth * 0.6)));
    const anchoActual = () => Math.round(panel.getBoundingClientRect().width);
    const anunciar = () => {
      asa.setAttribute('aria-valuemin', String(ANCHO_MINIMO));
      asa.setAttribute('aria-valuemax', String(maximo()));
      asa.setAttribute('aria-valuenow', String(anchoActual()));
    };
    const aplicar = (px, persistir) => {
      const ancho = Math.round(Math.min(maximo(), Math.max(ANCHO_MINIMO, px)));
      layout.style.setProperty('--route-nav-width', `${ancho}px`);
      if (persistir) guardar(ANCHO_INDICE, String(ancho));
      anunciar();
    };

    const guardado = Number(leer(ANCHO_INDICE));
    if (guardado >= ANCHO_MINIMO) layout.style.setProperty('--route-nav-width', `${guardado}px`);

    asa.addEventListener('pointerdown', (evento) => {
      if (evento.button !== 0) return;
      evento.preventDefault();
      asa.setPointerCapture(evento.pointerId);
      const origen = evento.clientX;
      const inicial = anchoActual();
      layout.classList.add('is-resizing');
      const mover = (e) => aplicar(inicial + e.clientX - origen, false);
      const soltar = () => {
        asa.removeEventListener('pointermove', mover);
        asa.removeEventListener('pointerup', soltar);
        asa.removeEventListener('pointercancel', soltar);
        layout.classList.remove('is-resizing');
        aplicar(anchoActual(), true);
      };
      asa.addEventListener('pointermove', mover);
      asa.addEventListener('pointerup', soltar);
      asa.addEventListener('pointercancel', soltar);
    });

    asa.addEventListener('keydown', (evento) => {
      const paso = evento.shiftKey ? 80 : 24;
      const destinos = {
        ArrowLeft: () => anchoActual() - paso,
        ArrowRight: () => anchoActual() + paso,
        Home: () => ANCHO_MINIMO,
        End: () => maximo(),
      };
      if (!destinos[evento.key]) return;
      evento.preventDefault();
      aplicar(destinos[evento.key](), true);
    });

    asa.addEventListener('dblclick', () => {
      layout.style.removeProperty('--route-nav-width');
      guardar(ANCHO_INDICE, null);
      anunciar();
    });

    const modal = document.getElementById('routesModal');
    if (modal) modal.addEventListener('shown.bs.modal', anunciar);
  }

  const CAMPOS_DE_CODIGO = [
    '#respuesta',
    '#requestBodyExample',
    '[id^="sequence-response-"]',
    '[id^="condition-response-"]',
    '[id^="fallback-response-"]',
    '[id^="fc-response-"]',
    '[id^="graphql-op-response-"]',
    '[id^="ws-msg-response-"]',
    '[id^="condition-criteria-"]',
    '[id^="fc-criteria-"]',
    '[id^="prt-"]',
    '[id^="prh-"]',
  ].join(', ');
  const CAMPOS_DE_TEXTO = '#description';
  const CRITERIOS = /^(condition|fc)-criteria-/;
  const VALOR_NATIVO = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');

  const envolver = (clase, texto) => `<span class="tk-${clase}">${escapar(texto)}</span>`;

  function conPlantillas(texto, clase) {
    return texto.split(/(\{\{[\s\S]*?\}\})/).map((trozo) => {
      if (!trozo) return '';
      return /^\{\{[\s\S]*\}\}$/.test(trozo) ? envolver('template', trozo) : clase ? envolver(clase, trozo) : escapar(trozo);
    }).join('');
  }

  function colorearJson(texto) {
    const patron = /("(?:\\.|[^"\\\n])*")(\s*:)?|(\{\{[\s\S]*?\}\})|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],:])/g;
    let html = '';
    let ultimo = 0;
    for (const m of texto.matchAll(patron)) {
      html += escapar(texto.slice(ultimo, m.index));
      if (m[1]) html += m[2] ? conPlantillas(m[1], 'key') + escapar(m[2]) : conPlantillas(m[1], 'string');
      else if (m[3]) html += envolver('template', m[3]);
      else if (m[4]) html += envolver('keyword', m[4]);
      else if (m[5]) html += envolver('number', m[5]);
      else html += envolver('punct', m[6]);
      ultimo = m.index + m[0].length;
    }
    return html + escapar(texto.slice(ultimo));
  }

  function colorearMarcado(texto) {
    const patron = /(<!--[\s\S]*?(?:-->|$))|(<!\[CDATA\[[\s\S]*?(?:\]\]>|$))|(<[!?]?\/?)([\w:.-]+)([^<>]*?)(\/?\??>)|(\{\{[\s\S]*?\}\})/g;
    let html = '';
    let ultimo = 0;
    for (const m of texto.matchAll(patron)) {
      html += escapar(texto.slice(ultimo, m.index));
      if (m[1]) html += envolver('comment', m[1]);
      else if (m[2]) html += envolver('string', m[2]);
      else if (m[7]) html += envolver('template', m[7]);
      else {
        const atributos = m[5].replace(/([\w:.-]+)(\s*=\s*)?("[^"]*"|'[^']*')?|([\s\S])/g, (todo, nombre, igual, valor, otro) => {
          if (otro !== undefined) return escapar(otro);
          return envolver('attr', nombre) + (igual ? escapar(igual) : '') + (valor ? conPlantillas(valor, 'string') : '');
        });
        html += envolver('punct', m[3]) + envolver('tag', m[4]) + atributos + envolver('punct', m[6]);
      }
      ultimo = m.index + m[0].length;
    }
    return html + conPlantillas(texto.slice(ultimo));
  }

  const PALABRAS_JS = new Set(['const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'do', 'new', 'typeof', 'instanceof', 'in', 'of', 'await', 'async', 'try', 'catch', 'finally', 'throw', 'switch', 'case', 'break', 'continue', 'default', 'delete', 'void', 'class', 'this']);
  const LITERALES_JS = new Set(['true', 'false', 'null', 'undefined', 'NaN', 'Infinity']);

  function colorearJs(texto) {
    const patron = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)(\s*\()?|(===?|!==?|&&|\|\||[<>]=?|[-+*/%!?:])/g;
    let html = '';
    let ultimo = 0;
    for (const m of texto.matchAll(patron)) {
      html += escapar(texto.slice(ultimo, m.index));
      if (m[1]) html += envolver('comment', m[1]);
      else if (m[2]) html += envolver('string', m[2]);
      else if (m[3]) html += envolver('number', m[3]);
      else if (m[4]) {
        const clase = PALABRAS_JS.has(m[4]) ? 'control' : LITERALES_JS.has(m[4]) ? 'keyword' : m[5] ? 'function' : 'variable';
        html += envolver(clase, m[4]) + (m[5] ? escapar(m[5]) : '');
      } else html += envolver('operator', m[6]);
      ultimo = m.index + m[0].length;
    }
    return html + escapar(texto.slice(ultimo));
  }

  function lenguajeDe(campo) {
    if (CRITERIOS.test(campo.id)) return 'js';
    const inicio = campo.value.trimStart()[0];
    if (inicio === '{' || inicio === '[') return 'json';
    if (inicio === '<') return 'markup';
    return 'text';
  }

  const COLOREADORES = { json: colorearJson, markup: colorearMarcado, js: colorearJs, text: (texto) => conPlantillas(texto) };
  const ETIQUETAS = { json: 'JSON', markup: 'XML / HTML', js: 'JS', text: '' };

  function pintarCodigo(envoltorio) {
    const campo = envoltorio.querySelector('textarea');
    const destino = envoltorio.querySelector('.code-highlight code');
    if (!campo || !destino) return;
    const lenguaje = lenguajeDe(campo);
    const texto = campo.value;
    destino.innerHTML = COLOREADORES[lenguaje](texto) + (texto.endsWith('\n') || !texto ? ' ' : '');
    envoltorio.dataset.lang = lenguaje;
    const etiqueta = envoltorio.querySelector('.code-field-lang');
    if (etiqueta) etiqueta.textContent = ETIQUETAS[lenguaje];
    sincronizarDesplazamiento(envoltorio);
  }

  function sincronizarDesplazamiento(envoltorio) {
    const campo = envoltorio.querySelector('textarea');
    const codigo = envoltorio.querySelector('.code-highlight code');
    if (!campo || !codigo) return;
    codigo.style.transform = `translate(${-campo.scrollLeft}px, ${-campo.scrollTop}px)`;
  }

  function tituloDe(campo) {
    const grupo = campo.closest('.form-group-modern, .form-group, .mb-3');
    const etiqueta = grupo && grupo.querySelector('label');
    return etiqueta ? etiqueta.textContent.trim() : '';
  }

  function ampliar(envoltorio, abrir) {
    const campo = envoltorio.querySelector('textarea');
    const boton = envoltorio.querySelector('.code-field-expand');
    if (abrir) {
      envoltorio.querySelector('.code-field-title').textContent = tituloDe(campo);
      envoltorio.setAttribute('popover', 'manual');
      envoltorio.showPopover();
      envoltorio.classList.add('is-maximized');
    } else {
      envoltorio.classList.remove('is-maximized');
      if (envoltorio.matches(':popover-open')) envoltorio.hidePopover();
      envoltorio.removeAttribute('popover');
    }
    if (boton) {
      boton.title = t(abrir ? 'ui.restore' : 'ui.maximize');
      boton.setAttribute('aria-label', boton.title);
      boton.setAttribute('aria-pressed', String(abrir));
      boton.querySelector('.fa').className = `fa ${abrir ? 'fa-compress' : 'fa-expand'}`;
    }
    campo.focus();
    sincronizarDesplazamiento(envoltorio);
  }

  function mejorarCampo(campo, conColores) {
    if (campo.closest('.code-field')) return;
    const envoltorio = document.createElement('div');
    envoltorio.className = conColores ? 'code-field has-highlight' : 'code-field';
    campo.parentNode.insertBefore(envoltorio, campo);

    const barra = document.createElement('div');
    barra.className = 'code-field-bar';
    barra.innerHTML = `<span class="code-field-title"></span>
      <span class="code-field-lang"></span>
      <button type="button" class="code-field-expand" aria-pressed="false" title="${escapar(t('ui.maximize'))}" aria-label="${escapar(t('ui.maximize'))}"><i class="fa fa-expand" aria-hidden="true"></i></button>`;
    envoltorio.appendChild(barra);

    if (conColores) {
      const capa = document.createElement('pre');
      capa.className = 'code-highlight';
      capa.setAttribute('aria-hidden', 'true');
      capa.appendChild(document.createElement('code'));
      envoltorio.appendChild(capa);
      campo.spellcheck = false;
      campo.setAttribute('wrap', 'off');
      campo.setAttribute('autocapitalize', 'off');
      campo.setAttribute('autocomplete', 'off');
      Object.defineProperty(campo, 'value', {
        configurable: true,
        get() {
          return VALOR_NATIVO.get.call(this);
        },
        set(valor) {
          VALOR_NATIVO.set.call(this, valor);
          pintarCodigo(envoltorio);
        },
      });
      campo.addEventListener('input', () => pintarCodigo(envoltorio));
      campo.addEventListener('scroll', () => sincronizarDesplazamiento(envoltorio));
    }
    envoltorio.appendChild(campo);

    barra.querySelector('.code-field-expand').addEventListener('click', () => ampliar(envoltorio, !envoltorio.classList.contains('is-maximized')));
    envoltorio.addEventListener('keydown', (evento) => {
      if (evento.key === 'Escape' && envoltorio.classList.contains('is-maximized')) {
        evento.preventDefault();
        evento.stopPropagation();
        ampliar(envoltorio, false);
      }
    });
    if (conColores) pintarCodigo(envoltorio);
  }

  function mejorarCamposDe(raiz) {
    if (!raiz.querySelectorAll) return;
    raiz.querySelectorAll(`textarea:is(${CAMPOS_DE_CODIGO})`).forEach((campo) => mejorarCampo(campo, true));
    raiz.querySelectorAll(`textarea:is(${CAMPOS_DE_TEXTO})`).forEach((campo) => mejorarCampo(campo, false));
  }

  function iniciarCamposDeCodigo() {
    ['routesModal', 'modalLista'].forEach((id) => {
      const modal = document.getElementById(id);
      if (!modal) return;
      mejorarCamposDe(modal);
      let pendiente = false;
      new MutationObserver(() => {
        if (pendiente) return;
        pendiente = true;
        queueMicrotask(() => {
          pendiente = false;
          mejorarCamposDe(modal);
        });
      }).observe(modal, { childList: true, subtree: true });
      modal.addEventListener('hide.bs.modal', () => {
        modal.querySelectorAll('.code-field.is-maximized').forEach((envoltorio) => ampliar(envoltorio, false));
      });
    });
  }

  function iniciar() {
    iniciarApariencia();
    iniciarTabla();
    iniciarPaleta();
    iniciarAtajos();
    iniciarIndiceRedimensionable();
    iniciarCamposDeCodigo();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();

  return { abrirPaleta, alternarFiltros, usarEsquema, usarAcento, usarDensidad };
})();
