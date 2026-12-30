import './styles.css';
import * as C from './calc.js';
import { crearBackend } from './store.js';

// VISTA = la copia de demostración que se abre dentro de Claude (datos de ejemplo, sin Firebase).
const VISTA = import.meta.env.VITE_VISTA === '1';
if (!VISTA) import('virtual:pwa-register').then((m) => m.registerSW({ immediate: true })).catch(() => {});

const raiz = document.getElementById('app');
const dlg = document.getElementById('dialogo');
const avisoEl = document.getElementById('aviso');

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

const st = {
  cargando: true,
  user: null,
  hogares: null,
  hogar: null,
  conceptos: [],
  pagos: new Map(),
  meta: {},
  lunes: C.lunesDe(new Date()),
  mes: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  pagosMes: new Map(),
  bitacora: [],
  bitacoraMas: false,
  bitacoraError: false,
  limiteBitacora: 30,
  plegado: {}, // grupos que la persona abrió o cerró a mano
  tab: localStorage.getItem('tab') || 'semana',
  escala: 'semana',
  registrar: false,
  error: '',
  online: navigator.onLine,
};

let be;
const desus = {};

function set(cambios) {
  Object.assign(st, cambios);
  render();
}

function aviso(texto, tipo = '') {
  avisoEl.textContent = texto;
  avisoEl.className = `aviso visible ${tipo}`;
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => (avisoEl.className = 'aviso'), 3500);
}

const MENSAJES = {
  'auth/invalid-credential': 'Correo o contraseña incorrectos.',
  'auth/wrong-password': 'Correo o contraseña incorrectos.',
  'auth/user-not-found': 'No hay una cuenta con ese correo.',
  'auth/email-already-in-use': 'Ya existe una cuenta con ese correo. Usa "Entrar".',
  'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
  'auth/invalid-email': 'Ese correo no es válido.',
  'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos.',
  'auth/network-request-failed': 'Sin conexión a internet.',
  'auth/popup-blocked': 'El navegador bloqueó la ventana de Google. Permite ventanas emergentes o entra con correo.',
  'auth/unauthorized-domain': 'Este dominio no está autorizado en Firebase (Authentication → Configuración → Dominios autorizados).',
  'permission-denied': 'No tienes permiso para esto. ¿Tu correo está en el hogar?',
};
const mensajeError = (e) => MENSAJES[e?.code] || e?.message || String(e);

async function intentar(fn, ok) {
  try {
    await fn();
    if (ok) aviso(ok);
  } catch (e) {
    console.error(e);
    aviso(mensajeError(e), 'error');
  }
}

// ------------------------------------------------------------------ suscripciones

function cortar(...claves) {
  for (const k of claves) {
    desus[k]?.();
    desus[k] = null;
  }
}

let datosDe = null; // id del hogar cuyos conceptos y pagos se están escuchando
let reintentos = 0;

function escucharHogares() {
  cortar('hogares');
  desus.hogares = be.alCambiarHogares(
    st.user.email,
    (hogares) => {
      const guardado = localStorage.getItem('hogar');
      const hogar =
        hogares.find((h) => h.id === st.hogar?.id) || hogares.find((h) => h.id === guardado) || hogares[0] || null;
      set({ hogares, hogar });
      // Las reglas revisan el hogar en el servidor: un hogar recién creado aquí no se puede
      // leer por dentro hasta que el servidor lo confirme.
      if (!hogar) {
        if (datosDe) escucharDatos(null);
      } else if (hogar.id !== datosDe && !hogar.pendiente) {
        escucharDatos(hogar.id);
      }
    },
    (e) => aviso(mensajeError(e), 'error'),
  );
}

function errorDatos(e) {
  console.error(e);
  // Un rechazo justo después de crear el hogar o de ser invitado suele ser temporal: reintentar.
  if (e?.code === 'permission-denied' && reintentos < 5) {
    reintentos++;
    const hid = datosDe;
    datosDe = null;
    setTimeout(() => st.hogar?.id === hid && datosDe === null && escucharDatos(hid), 1000 * reintentos);
    return;
  }
  aviso(mensajeError(e), 'error');
}

function escucharDatos(hid) {
  cortar('conceptos', 'pagos', 'pagosMes', 'bitacora');
  datosDe = hid;
  set({ conceptos: [], pagos: new Map(), pagosMes: new Map(), bitacora: [], bitacoraError: false });
  if (!hid) return;
  localStorage.setItem('hogar', hid);
  desus.conceptos = be.alCambiarConceptos(
    hid,
    (lista, meta) => {
      reintentos = 0;
      set({ conceptos: C.ordenar(lista), meta });
    },
    errorDatos,
  );
  escucharPagos();
  escucharMes();
  escucharBitacora();
}

function escucharMes() {
  cortar('pagosMes');
  if (!datosDe) return;
  desus.pagosMes = be.alCambiarPagos(
    datosDe,
    C.periodosDeMes(st.mes.getFullYear(), st.mes.getMonth()),
    (lista) => set({ pagosMes: new Map(lista.map((p) => [p.id, p])) }),
    errorDatos,
  );
}

function escucharBitacora() {
  cortar('bitacora');
  if (!datosDe) return;
  desus.bitacora = be.alCambiarBitacora(
    datosDe,
    st.limiteBitacora,
    (bitacora, bitacoraMas) => set({ bitacora, bitacoraMas, bitacoraError: false }),
    (e) => {
      // Sin las reglas nuevas la bitácora no se puede leer; lo demás sigue funcionando.
      console.error(e);
      set({ bitacoraError: true });
    },
  );
}

function escucharPagos() {
  cortar('pagos');
  if (!datosDe) return;
  desus.pagos = be.alCambiarPagos(
    datosDe,
    C.periodosDeSemana(st.lunes),
    (lista) => set({ pagos: new Map(lista.map((p) => [p.id, p])) }),
    errorDatos,
  );
}

// ------------------------------------------------------------------ vistas

function render() {
  pintar(html());
}

function html() {
  const cargando = `<div class="centro"><div class="giro" aria-label="Cargando"></div></div>`;
  if (st.cargando) return cargando;
  if (!st.user) return vistaEntrar();
  if (!st.user.verificado) return vistaVerificar();
  if (st.hogares === null) return cargando;
  if (!st.hogar) return vistaCrearHogar();
  const vistas = { semana: vistaSemana, presupuesto: vistaPresupuesto, historial: vistaHistorial, ajustes: vistaAjustes };
  return `${encabezado()}<main>${(vistas[st.tab] || vistaSemana)()}</main>${navegacion()}`;
}

// Los datos pueden llegar del otro teléfono en cualquier momento y la vista se
// vuelve a dibujar. Para no borrar lo que se está escribiendo, se guardan los
// borradores de cada campo y el foco, y se reponen después de dibujar.
const borradores = new Map();
const claveCampo = (el) => {
  const f = el?.closest?.('form[data-form]');
  return f && el.name ? `${f.dataset.form}:${el.name}` : null;
};
const limpiarBorrador = (form) => {
  for (const k of [...borradores.keys()]) if (k.startsWith(form + ':')) borradores.delete(k);
};
raiz.addEventListener('input', (e) => {
  const k = claveCampo(e.target);
  if (k) borradores.set(k, e.target.value);
});

function pintar(contenido) {
  const activo = raiz.contains(document.activeElement) ? document.activeElement : null;
  const kFoco = claveCampo(activo);
  const sel = kFoco && 'selectionStart' in activo ? [activo.selectionStart, activo.selectionEnd] : null;
  raiz.innerHTML = contenido;
  for (const [k, v] of borradores) {
    const [form, name] = k.split(':');
    const el = raiz.querySelector(`form[data-form="${form}"] [name="${name}"]`);
    if (el) el.value = v;
  }
  if (kFoco) {
    const [form, name] = kFoco.split(':');
    const el = raiz.querySelector(`form[data-form="${form}"] [name="${name}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      try {
        if (sel) el.setSelectionRange(...sel);
      } catch {}
    }
  }
}

function estadoSync() {
  if (be.modo === 'vista') return { clase: 'local', texto: 'Vista previa · datos de ejemplo' };
  if (be.modo === 'local') return { clase: 'local', texto: 'Solo este dispositivo' };
  if (!st.online) return { clase: 'off', texto: 'Sin conexión · se guarda al volver' };
  if (st.meta?.pendiente) return { clase: 'pend', texto: 'Guardando…' };
  return { clase: 'ok', texto: 'Sincronizado' };
}

function encabezado() {
  const s = estadoSync();
  const quien = (id, nombre, rol) =>
    `<button data-accion="ver-como" data-quien="${id}" class="${st.user.uid === id ? 'activo' : ''}">${nombre} <small>${rol}</small></button>`;
  const barraVista =
    be.modo === 'vista'
      ? `<div class="vista-barra"><span>Vista previa con datos de ejemplo. Ver como:</span>
          ${quien('christian', 'Christian', 'administrador')}${quien('sandra', 'Sandra', 'invitada')}</div>`
      : '';
  return `${barraVista}<header class="barra">
    <div>
      <div class="hogar">${esc(st.hogar.nombre)}</div>
      <div class="sync ${s.clase}"><i></i>${esc(s.texto)}</div>
    </div>
    <div class="quien">${esc(st.user.nombre)}</div>
  </header>`;
}

function navegacion() {
  const b = (id, icono, txt) =>
    `<button data-accion="tab" data-tab="${id}" class="${st.tab === id ? 'activo' : ''}" aria-current="${st.tab === id}">
      <span class="ico">${icono}</span>${txt}</button>`;
  return `<nav class="tabs">
    ${b('semana', icoCal, 'Semana')}${b('presupuesto', icoLista, 'Presupuesto')}${b('historial', icoReloj, 'Historial')}${b('ajustes', icoAjustes, 'Ajustes')}
  </nav>`;
}

const icoReloj = `<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>`;
const icoCal = `<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>`;
const icoLista = `<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>`;
const icoAjustes = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>`;

// ---------- Semana

function itemsDeSemana() {
  const items = [];
  for (const c of st.conceptos) {
    if (!(Number(c.monto) > 0)) continue;
    for (const o of C.ocurrencias(c, st.lunes)) {
      const pago = st.pagos.get(C.idPago(c.id, o.periodo));
      items.push({ c, o, pago, ingreso: c.seccion === 'ingresos' });
    }
  }
  items.sort(
    (a, b) =>
      (a.o.fecha ? a.o.fecha.getTime() : Infinity) - (b.o.fecha ? b.o.fecha.getTime() : Infinity) ||
      Number(b.ingreso) - Number(a.ingreso),
  );
  return items;
}

function vistaSemana() {
  const items = itemsDeSemana();
  const suma = (f) => items.filter(f).reduce((s, i) => s + Number(i.c.monto), 0);
  const entra = suma((i) => i.ingreso);
  const sale = suma((i) => !i.ingreso);
  const cobrado = suma((i) => i.ingreso && i.pago);
  const pagado = suma((i) => !i.ingreso && i.pago);
  const esHoy = C.lunesDe(new Date()).getTime() === st.lunes.getTime();
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);

  const grupos = new Map();
  for (const i of items) {
    const k = i.o.fecha ? i.o.fecha.getTime() : 'sin';
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(i);
  }

  const filas = [...grupos.entries()]
    .map(([k, lista]) => {
      const titulo =
        k === 'sin'
          ? 'Sin día fijo'
          : `${C.fechaCorta(new Date(k))}${new Date(k).getTime() === hoy.getTime() ? ' · hoy' : ''}`;
      return `<h3 class="dia ${k !== 'sin' && new Date(k) < hoy ? 'pasado' : ''}">${esc(titulo)}</h3>
        <ul class="pagos">${lista.map(filaPago).join('')}</ul>`;
    })
    .join('');

  return `<section class="semana">
    <div class="navsem">
      <button class="icono" data-accion="semana" data-delta="-1" aria-label="Semana anterior">‹</button>
      <div><div class="titsem">${esc(C.tituloSemana(st.lunes))}</div>
        ${esHoy ? '<div class="sub">Esta semana</div>' : '<button class="link" data-accion="hoy">Ir a esta semana</button>'}</div>
      <button class="icono" data-accion="semana" data-delta="1" aria-label="Semana siguiente">›</button>
    </div>
    <div class="tarjetas">
      <div class="tarjeta"><span>Entra</span><b class="pos">${C.dinero(entra)}</b><small>cobrado ${C.dinero(cobrado)}</small></div>
      <div class="tarjeta"><span>Sale</span><b>${C.dinero(sale)}</b><small>pagado ${C.dinero(pagado)}</small></div>
      <div class="tarjeta"><span>Balance</span><b class="${entra - sale >= 0 ? 'pos' : 'neg'}">${C.dinero(entra - sale)}</b><small>de la semana</small></div>
    </div>
    ${
      items.length
        ? filas
        : `<div class="vacio"><p>Todavía no hay conceptos.</p>
           <button class="boton" data-accion="tab" data-tab="ajustes">Importar desde Google Sheets</button>
           <button class="boton sec" data-accion="nuevo" data-seccion="fijos">Agregar uno a mano</button></div>`
    }
  </section>`;
}

function filaPago({ c, o, pago, ingreso, soloLectura }) {
  let det = o.etiqueta || '';
  if (!det && o.desde) det = `Del ${o.desde.getDate()} al ${o.hasta.getDate()}`;
  else if (!det && !o.fecha) det = C.FRECUENCIAS[c.frecuencia]?.nombre.toLowerCase() || '';
  if (!o.etiqueta && c.pago?.tipo === 'libre' && c.pago.texto) det = c.pago.texto;
  const quien = pago ? `${ingreso ? 'Cobrado' : 'Pagado'} · ${esc(pago.actualizadoPor)}` : '';
  const sub = [det && esc(det), quien].filter(Boolean).join(' · ');
  // Lo ya marcado muestra el monto que tenía al marcarse.
  const monto = pago ? pago.monto : c.monto;
  return `<li><button class="pago ${pago ? 'hecho' : ''} ${ingreso ? 'ing' : ''}" ${
    soloLectura ? 'disabled' : `data-accion="marcar" data-id="${esc(c.id)}" data-periodo="${esc(o.periodo)}"`
  } aria-pressed="${!!pago}">
    <span class="check" aria-hidden="true"></span>
    <span class="info"><b>${esc(c.nombre)}</b>${sub ? `<small>${sub}</small>` : ''}</span>
    <span class="monto">${ingreso ? '+' : ''}${C.dinero(monto)}</span>
  </button></li>`;
}

// ---------- Historial

const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function itemsDelMes() {
  const y = st.mes.getFullYear();
  const m = st.mes.getMonth();
  const items = [];
  const usados = new Set();
  for (const c of st.conceptos) {
    for (const o of C.ocurrenciasDelMes(c, y, m)) {
      const id = C.idPago(c.id, o.periodo);
      const pago = st.pagosMes.get(id);
      if (!(Number(c.monto) > 0) && !pago) continue;
      usados.add(id);
      const etiqueta = o.desde
        ? `Del ${o.desde.getDate()} al ${o.hasta.getDate()}`
        : o.fecha
          ? C.fechaCorta(o.fecha)
          : /W/.test(o.periodo)
            ? C.describirPeriodo(o.periodo)
            : 'sin día fijo';
      // Último día para pagarlo: fin del rango, la fecha, o el fin de su periodo si no tiene día.
      const vence =
        o.hasta ||
        o.fecha ||
        (/W/.test(o.periodo)
          ? C.sumarDias(o.lunes, 6)
          : o.periodo.endsWith('-Q1')
            ? new Date(y, m, 15)
            : new Date(y, m + 1, 0));
      items.push({ c, o: { ...o, etiqueta }, pago, vence, ingreso: c.seccion === 'ingresos' });
    }
  }
  // Pagos marcados de conceptos que ya se borraron o cambiaron de fecha.
  for (const [id, p] of st.pagosMes) {
    if (usados.has(id) || !C.periodoEnMes(p.periodo, y, m)) continue;
    const c = st.conceptos.find((x) => x.id === p.conceptoId);
    items.push({
      c: c || { id: p.conceptoId, nombre: p.nombre || '(concepto borrado)', monto: p.monto, seccion: p.seccion },
      o: { periodo: p.periodo, etiqueta: C.describirPeriodo(p.periodo) },
      pago: p,
      ingreso: (c?.seccion || p.seccion) === 'ingresos',
      soloLectura: !c,
    });
  }
  const t = (i) => (i.o.fecha ? i.o.fecha.getTime() : Infinity);
  return items.sort((a, b) => t(a) - t(b) || Number(b.ingreso) - Number(a.ingreso));
}

function vistaHistorial() {
  const items = itemsDelMes();
  const monto = (i) => Number(i.pago ? i.pago.monto : i.c.monto) || 0;
  const suma = (f) => items.filter(f).reduce((s, i) => s + monto(i), 0);
  const esperadoEntra = suma((i) => i.ingreso);
  const esperadoSale = suma((i) => !i.ingreso);
  const cobrado = suma((i) => i.ingreso && i.pago);
  const pagado = suma((i) => !i.ingreso && i.pago);
  const hoy0 = new Date();
  hoy0.setHours(0, 0, 0, 0);
  const atrasados = items.filter((i) => !i.pago && i.vence < hoy0);
  const porVenir = items.filter((i) => !i.pago && !(i.vence < hoy0));
  const hechos = items.filter((i) => i.pago);
  const hoy = new Date();
  const esEste = st.mes.getFullYear() === hoy.getFullYear() && st.mes.getMonth() === hoy.getMonth();
  const titulo = `${capital(C.NOMBRES_MES[st.mes.getMonth()])} ${st.mes.getFullYear()}`;

  const lista = (arr) => `<ul class="pagos">${arr.map(filaPago).join('')}</ul>`;
  const grupo = (clave, titulo, arr, abierto, clase = '') => {
    if (!arr.length) return '';
    const open = clave in st.plegado ? st.plegado[clave] : abierto;
    return `<details class="grupo ${clase}" data-grupo="${clave}" ${open ? 'open' : ''}>
      <summary><h3 class="dia">${titulo} (${arr.length})</h3></summary>${lista(arr)}</details>`;
  };
  const bitacora = st.bitacoraError
    ? `<p class="nota">La bitácora necesita las reglas nuevas de Firestore (ver README). Lo demás funciona normal.</p>`
    : st.bitacora.length
      ? `<ul class="bitacora">${st.bitacora
          .map(
            (e) => `<li><div><b>${esc(e.por)}</b> ${esc(e.texto)}</div>
            <small>${e.cuando ? `${esc(C.fechaCorta(e.cuando))} · ${e.cuando.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}` : ''}</small></li>`,
          )
          .join('')}</ul>
        ${st.bitacoraMas ? '<button class="agregar" data-accion="mas-bitacora">Ver más</button>' : ''}`
      : `<p class="nota">Aquí aparecerá cada cambio: quién lo hizo, cuándo y qué había antes.</p>`;

  return `<section class="historial">
    <div class="navsem">
      <button class="icono" data-accion="mes" data-delta="-1" aria-label="Mes anterior">‹</button>
      <div><div class="titsem">${esc(titulo)}</div>
        ${esEste ? '<div class="sub">Este mes</div>' : '<button class="link" data-accion="este-mes">Ir a este mes</button>'}</div>
      <button class="icono" data-accion="mes" data-delta="1" aria-label="Mes siguiente">›</button>
    </div>
    <div class="tarjetas">
      <div class="tarjeta"><span>Entró</span><b class="pos">${C.dinero(cobrado)}</b><small>de ${C.dinero(esperadoEntra)}</small></div>
      <div class="tarjeta"><span>Salió</span><b>${C.dinero(pagado)}</b><small>de ${C.dinero(esperadoSale)}</small></div>
      <div class="tarjeta"><span>Balance real</span><b class="${cobrado - pagado >= 0 ? 'pos' : 'neg'}">${C.dinero(cobrado - pagado)}</b><small>cobrado − pagado</small></div>
    </div>
    ${grupo('atrasados', 'Atrasados', atrasados, true, 'atrasados')}
    ${grupo('porvenir', 'Por venir', porVenir, !atrasados.length)}
    ${grupo('hechos', 'Cobrados y pagados', hechos, true)}
    ${items.length ? '' : '<p class="nota">No hay movimientos en este mes.</p>'}
    <div class="cabsec bit"><h2>Bitácora de cambios</h2></div>
    ${bitacora}
  </section>`;
}

// ---------- Presupuesto

function vistaPresupuesto() {
  const r = C.resumen(st.conceptos);
  const t = st.escala === 'mes' ? r.mes : r.semana;
  const k = st.escala === 'mes' ? 52 / 12 : 1;
  const sufijo = st.escala === 'mes' ? 'al mes' : 'por semana';

  const secciones = C.SECCIONES.map((s) => {
    const lista = st.conceptos.filter((c) => c.seccion === s.id);
    return `<section class="seccion">
      <div class="cabsec"><h2>${s.titulo}</h2><span>${C.dinero(C.totalSeccion(st.conceptos, s.id) * k)}</span></div>
      <ul class="conceptos">
        ${lista
          .map((c) => {
            const desc = [
              Number(c.monto) ? `${C.dinero(c.monto)} ${C.FRECUENCIAS[c.frecuencia].nombre.toLowerCase()}` : 'Sin monto',
              C.describirPago(c.pago),
            ]
              .filter(Boolean)
              .join(' · ');
            return `<li><button class="concepto" data-accion="editar" data-id="${esc(c.id)}">
            <span class="info"><b>${esc(c.nombre)}</b><small>${esc(desc)}</small></span>
            <span class="monto ${Number(c.monto) ? '' : 'cero'}">${C.dinero(C.porSemana(c) * k)}</span>
          </button></li>`;
          })
          .join('')}
      </ul>
      <button class="agregar" data-accion="nuevo" data-seccion="${s.id}">+ Agregar a ${s.titulo.toLowerCase()}</button>
    </section>`;
  }).join('');

  return `<section class="presupuesto">
    <div class="segmento" role="tablist">
      <button data-accion="escala" data-escala="semana" class="${st.escala === 'semana' ? 'activo' : ''}">Por semana</button>
      <button data-accion="escala" data-escala="mes" class="${st.escala === 'mes' ? 'activo' : ''}">Por mes</button>
    </div>
    <div class="resumen">
      <div class="libre"><span>Te queda libre ${sufijo}</span><b class="${t.libre >= 0 ? 'pos' : 'neg'}">${C.dinero(t.libre)}</b></div>
      <dl>
        <div><dt>Ingresos</dt><dd>${C.dinero(t.ingresos)}</dd></div>
        <div><dt>Gastos fijos</dt><dd>${C.dinero(t.fijos)}</dd></div>
        <div><dt>Suscripciones</dt><dd>${C.dinero(t.suscripciones)}</dd></div>
        <div><dt>Total de gastos</dt><dd>${C.dinero(t.gastos)}</dd></div>
        <div><dt>Ingreso que va a suscripciones</dt><dd>${(r.pctSuscripciones * 100).toFixed(1)}%</dd></div>
      </dl>
      ${st.escala === 'mes' ? '<p class="nota">Un mes tiene en promedio 52/12 semanas (unas 4.33).</p>' : ''}
    </div>
    ${secciones}
  </section>`;
}

// ---------- Ajustes

// El administrador es quien creó el hogar. Los hogares creados antes de existir el campo
// "admin" no lo traen: ahí es el primer correo de la lista (las reglas usan el mismo criterio).
const adminDe = (h) => h?.admin || h?.miembros?.[0] || '';

function vistaAjustes() {
  const local = be.modo === 'local';
  const admin = adminDe(st.hogar);
  const soyAdmin = st.user.email === admin;
  const miembros = (st.hogar.miembros || [])
    .map((m) => {
      const etiquetas = [m === admin && 'administrador', m === st.user.email && 'tú'].filter(Boolean).join(', ');
      return `<li><span>${esc(m)}${etiquetas ? ` <em>(${etiquetas})</em>` : ''}</span>
      ${soyAdmin && m !== admin ? `<button class="link peligro" data-accion="quitar" data-email="${esc(m)}">Quitar</button>` : ''}</li>`;
    })
    .join('');

  return `<section class="ajustes">
    ${
      local
        ? `<div class="caja aviso-local"><b>Modo local.</b> Los datos se guardan solo en este navegador y no se comparten.
           Para usarla entre dos personas, configura Firebase (ver README).</div>`
        : `<div class="caja">
      <h2>Hogar</h2>
      <form data-form="renombrar" class="enlinea">
        <input name="nombre" value="${esc(st.hogar.nombre)}" maxlength="60" aria-label="Nombre del hogar" required>
        <button class="boton sec">Guardar</button>
      </form>
      <h3>Quiénes tienen acceso</h3>
      <ul class="miembros">${miembros}</ul>
      ${
        soyAdmin
          ? `<form data-form="invitar" class="enlinea">
        <input name="email" type="email" placeholder="correo de tu pareja" required autocomplete="off">
        <button class="boton">Agregar</button>
      </form>
      <p class="nota">Esa persona entra a la app con ese correo (Google o correo y contraseña) y verá este hogar.</p>`
          : `<p class="nota">Solo el administrador (${esc(admin)}) puede agregar o quitar personas.</p>`
      }
    </div>`
    }
    <div class="caja">
      <h2>Datos</h2>
      <button class="boton" data-accion="importar">Importar desde Google Sheets</button>
      <button class="boton sec" data-accion="exportar">Exportar presupuesto (CSV)</button>
      ${be.obtenerPagos ? '<button class="boton sec" data-accion="exportar-pagos">Exportar pagos marcados (CSV)</button>' : ''}
      <button class="boton sec" data-accion="exportar-bitacora">Exportar bitácora (CSV)</button>
      <p class="nota">Los archivos CSV se abren en Google Sheets o Excel.</p>
    </div>
    ${
      local
        ? ''
        : `<div class="caja">
      <h2>Cuenta</h2>
      <p>${esc(st.user.email)}</p>
      <button class="boton sec" data-accion="salir">Cerrar sesión</button>
    </div>`
    }
  </section>`;
}

// ---------- Acceso

function vistaEntrar() {
  const r = st.registrar;
  return `<section class="acceso">
    <img src="./icon.svg" alt="" class="logo">
    <h1>Presupuesto semanal</h1>
    <p class="sub">Las finanzas de la casa, para los dos, siempre al día.</p>
    <button class="boton google" data-accion="google">
      <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
      Entrar con Google</button>
    <div class="sep"><span>o con correo</span></div>
    <form data-form="correo" class="pila">
      ${r ? '<input name="nombre" placeholder="Tu nombre" autocomplete="given-name" required>' : ''}
      <input name="email" type="email" placeholder="Correo" autocomplete="email" required>
      <input name="pass" type="password" placeholder="Contraseña" autocomplete="${r ? 'new-password' : 'current-password'}" minlength="6" required>
      <button class="boton">${r ? 'Crear cuenta' : 'Entrar'}</button>
    </form>
    ${st.error ? `<p class="error">${esc(st.error)}</p>` : ''}
    <div class="enlaces">
      <button class="link" data-accion="alternar-registro">${r ? 'Ya tengo cuenta' : 'Crear cuenta con correo'}</button>
      ${r ? '' : '<button class="link" data-accion="olvide">Olvidé mi contraseña</button>'}
    </div>
  </section>`;
}

function vistaVerificar() {
  return `<section class="acceso">
    <h1>Verifica tu correo</h1>
    <p>Te enviamos un enlace a <b>${esc(st.user.email)}</b>. Ábrelo y luego vuelve aquí.</p>
    <button class="boton" data-accion="ya-verifique">Ya lo verifiqué</button>
    <button class="boton sec" data-accion="reenviar">Reenviar el correo</button>
    <button class="link" data-accion="salir">Usar otra cuenta</button>
    ${st.error ? `<p class="error">${esc(st.error)}</p>` : ''}
  </section>`;
}

function vistaCrearHogar() {
  return `<section class="acceso">
    <h1>Hola, ${esc(st.user.nombre)}</h1>
    <p>Todavía no estás en ningún hogar.</p>
    <div class="caja">
      <p><b>¿Tu pareja ya empezó?</b> Pídele que te agregue en Ajustes con tu correo
        <b>${esc(st.user.email)}</b>. El hogar aparecerá aquí solo.</p>
    </div>
    <p class="sub">Si eres el primero, crea el hogar:</p>
    <form data-form="crear-hogar" class="pila">
      <input name="nombre" value="Nuestro hogar" maxlength="60" required aria-label="Nombre del hogar">
      <button class="boton">Crear hogar</button>
    </form>
    <button class="link" data-accion="salir">Cerrar sesión</button>
  </section>`;
}

// ------------------------------------------------------------------ diálogos

function abrir(html) {
  dlg.innerHTML = html;
  dlg.showModal();
}

const opciones = (pares, sel) =>
  pares.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(sel) ? 'selected' : ''}>${esc(t)}</option>`).join('');

function dialogoConcepto(c) {
  const p = c.pago || {};
  const dias = C.DIAS.map((d, i) => [i, d]);
  const diasLunes = [...dias.slice(1), dias[0]];
  abrir(`<form data-form="concepto" data-id="${esc(c.id || '')}" class="formulario">
    <h2>${c.id ? 'Editar' : 'Nuevo'} concepto</h2>
    <label>Nombre<input name="nombre" value="${esc(c.nombre || '')}" maxlength="80" required></label>
    <label>Sección<select name="seccion">${opciones(C.SECCIONES.map((s) => [s.id, s.titulo]), c.seccion)}</select></label>
    <div class="dos">
      <label>Monto<input name="monto" type="number" inputmode="decimal" step="0.01" min="0" value="${c.monto ?? ''}" required></label>
      <label>Cada cuánto<select name="frecuencia">${opciones(Object.entries(C.FRECUENCIAS).map(([k, f]) => [k, f.nombre]), c.frecuencia || 'semanal')}</select></label>
    </div>
    <label>Día de pago<select name="tipo">${opciones(
      [
        ['', 'Sin día fijo'],
        ['semana', 'Un día de cada semana'],
        ['mes', 'Un día de cada mes'],
        ['rango', 'Entre dos días del mes'],
        ['nsemana', 'Primer / último … del mes'],
        ['quincena', 'Días 15 y último del mes'],
        ['libre', 'Otro (escribir)'],
      ],
      p.tipo || '',
    )}</select></label>
    <div class="sub" data-sub="semana"><label>Día<select name="dia">${opciones(diasLunes, p.dia ?? 1)}</select></label></div>
    <div class="sub" data-sub="mes"><label>Día del mes<input name="diaMes" type="number" min="1" max="31" value="${p.tipo === 'mes' ? p.dia : 1}" required></label></div>
    <div class="sub dos" data-sub="rango">
      <label>Del día<input name="desde" type="number" min="1" max="31" value="${p.desde ?? 1}" required></label>
      <label>Al día<input name="hasta" type="number" min="1" max="31" value="${p.hasta ?? 10}" required></label>
    </div>
    <div class="sub dos" data-sub="nsemana">
      <label>Cuál<select name="n">${opciones([1, 2, 3, 4, -1].map((n) => [n, C.ORDINALES[n]]), p.n ?? 1)}</select></label>
      <label>Día<select name="diaN">${opciones(diasLunes, p.tipo === 'nsemana' ? p.dia : 4)}</select></label>
    </div>
    <div class="sub" data-sub="libre"><label>Descripción<input name="texto" value="${esc(p.texto || '')}" maxlength="60" placeholder="Ej. cada mes" required></label></div>
    <p class="equivale" aria-live="polite"></p>
    <div class="acciones">
      ${c.id ? '<button type="button" class="link peligro" data-accion-dlg="borrar">Borrar</button>' : '<span></span>'}
      <span><button type="button" class="boton sec" data-accion-dlg="cerrar">Cancelar</button>
      <button class="boton">Guardar</button></span>
    </div>
  </form>`);
  const f = dlg.querySelector('form');
  const actualizar = () => {
    const tipo = f.tipo.value;
    for (const s of f.querySelectorAll('[data-sub]')) {
      const ver = s.dataset.sub === tipo;
      s.hidden = !ver;
      s.querySelectorAll('input,select').forEach((i) => (i.disabled = !ver));
    }
    const semanal = C.porSemana({ monto: f.monto.value, frecuencia: f.frecuencia.value });
    f.querySelector('.equivale').textContent = `Equivale a ${C.dinero(semanal)} por semana · ${C.dinero((semanal * 52) / 12)} al mes`;
  };
  f.addEventListener('input', actualizar);
  f.addEventListener('change', actualizar);
  actualizar();
  if (!c.id) f.nombre.focus();
}

function leerConcepto(f) {
  const tipo = f.tipo.value;
  const pagos = {
    '': null,
    semana: { tipo, dia: +f.dia.value },
    mes: { tipo, dia: +f.diaMes.value },
    rango: { tipo, desde: Math.min(+f.desde.value, +f.hasta.value), hasta: Math.max(+f.desde.value, +f.hasta.value) },
    nsemana: { tipo, n: +f.n.value, dia: +f.diaN.value },
    quincena: { tipo },
    libre: { tipo, texto: f.texto.value.trim() },
  };
  const id = f.dataset.id || undefined;
  const anterior = st.conceptos.find((c) => c.id === id);
  const mismos = st.conceptos.filter((c) => c.seccion === f.seccion.value);
  return {
    ...(id ? { id } : {}),
    seccion: f.seccion.value,
    nombre: f.nombre.value.trim(),
    monto: Math.round(Number(f.monto.value) * 100) / 100,
    frecuencia: f.frecuencia.value,
    pago: pagos[tipo],
    orden:
      anterior && anterior.seccion === f.seccion.value
        ? anterior.orden ?? 0
        : Math.max(0, ...mismos.map((c) => c.orden ?? 0)) + 1,
  };
}

function dialogoImportar() {
  abrir(`<form data-form="revisar-import" class="formulario">
    <h2>Importar desde Google Sheets</h2>
    <ol class="pasos">
      <li>Abre tu hoja, pestaña <b>Semanal</b>.</li>
      <li>Selecciona de la celda <b>A1</b> a la última fila de la columna <b>E</b> (o toda la hoja).</li>
      <li>Copia (Ctrl+C o mantén presionado → Copiar) y pega aquí.</li>
    </ol>
    <textarea name="texto" rows="8" placeholder="Pega aquí…" required></textarea>
    <div class="acciones"><span></span><span>
      <button type="button" class="boton sec" data-accion-dlg="cerrar">Cancelar</button>
      <button class="boton">Revisar</button></span></div>
  </form>`);
}

let porImportar = [];
function dialogoRevisarImport(lista) {
  porImportar = lista;
  const filas = C.SECCIONES.map((s) => {
    const items = lista.map((c, i) => ({ c, i })).filter(({ c }) => c.seccion === s.id);
    if (!items.length) return '';
    return `<h3>${s.titulo}</h3><ul class="revisar">${items
      .map(
        ({ c, i }) => `<li><label><input type="checkbox" name="i" value="${i}" ${c.monto > 0 ? 'checked' : ''}>
        <span class="info"><b>${esc(c.nombre)}</b><small>${C.dinero(c.monto)} ${C.FRECUENCIAS[c.frecuencia].nombre.toLowerCase()}${
          c.pago ? ' · ' + esc(C.describirPago(c.pago)) : ''
        }</small></span></label></li>`,
      )
      .join('')}</ul>`;
  }).join('');
  abrir(`<form data-form="importar" class="formulario">
    <h2>Revisa antes de importar</h2>
    ${lista.length ? '<p class="nota">Los que no tienen monto vienen sin marcar.</p>' : '<p class="error">No encontré conceptos. ¿Copiaste desde la fila de "Ingresos"?</p>'}
    ${filas}
    ${
      st.conceptos.length
        ? `<label class="check-linea"><input type="checkbox" name="reemplazar"> Borrar los ${st.conceptos.length} conceptos que ya hay en la app</label>`
        : ''
    }
    <div class="acciones"><span></span><span>
      <button type="button" class="boton sec" data-accion-dlg="cerrar">Cancelar</button>
      <button class="boton" ${lista.length ? '' : 'disabled'}>Importar</button></span></div>
  </form>`);
}

// ------------------------------------------------------------------ acciones

// Confirmación propia: algunos visores (como la vista previa dentro de Claude) bloquean confirm().
function confirmar(texto, boton) {
  return new Promise((listo) => {
    let d = document.getElementById('confirmar');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'confirmar';
      document.body.append(d);
    }
    d.innerHTML = `<div class="formulario"><p class="pregunta">${esc(texto)}</p>
      <div class="acciones"><span></span><span>
        <button type="button" class="boton sec" data-r="0">Cancelar</button>
        <button type="button" class="boton rojo" data-r="1">${esc(boton)}</button></span></div></div>`;
    let hecho = false;
    const fin = (v) => {
      if (hecho) return;
      hecho = true;
      if (d.open) d.close();
      listo(v);
    };
    d.onclick = (e) => {
      const b = e.target.closest('[data-r]');
      if (b) fin(b.dataset.r === '1');
      else if (e.target === d) fin(false);
    };
    d.onclose = () => fin(false);
    d.showModal();
  });
}

function descargar(nombre, texto) {
  if (VISTA) return aviso('En la vista previa no se descargan archivos; en la app real sí.');
  const blob = new Blob(['\ufeff' + texto], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${nombre}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const acciones = {
  tab(b) {
    localStorage.setItem('tab', b.dataset.tab);
    set({ tab: b.dataset.tab });
    window.scrollTo(0, 0);
  },
  semana(b) {
    set({ lunes: C.sumarDias(st.lunes, 7 * Number(b.dataset.delta)), pagos: new Map() });
    escucharPagos();
  },
  hoy() {
    set({ lunes: C.lunesDe(new Date()), pagos: new Map() });
    escucharPagos();
  },
  escala(b) {
    set({ escala: b.dataset.escala });
  },
  marcar(b) {
    const c = st.conceptos.find((x) => x.id === b.dataset.id);
    if (!c) return;
    const periodo = b.dataset.periodo;
    const id = C.idPago(c.id, periodo);
    const anterior = st.pagos.get(id) || st.pagosMes.get(id);
    const pagado = b.getAttribute('aria-pressed') !== 'true';
    const ingreso = c.seccion === 'ingresos';
    const monto = pagado ? Number(c.monto) || 0 : Number(anterior?.monto ?? c.monto) || 0;
    const verbo = pagado
      ? ingreso ? 'marcó como cobrado' : 'marcó como pagado'
      : ingreso ? 'desmarcó el cobro de' : 'desmarcó el pago de';
    intentar(() =>
      be.marcarPago(st.hogar.id, { conceptoId: c.id, periodo, monto, nombre: c.nombre, seccion: c.seccion }, pagado, {
        tipo: pagado ? 'pago-marcado' : 'pago-desmarcado',
        texto: `${verbo} «${c.nombre}» (${C.dinero(monto)} · ${C.describirPeriodo(periodo)})`,
      }),
    );
  },
  mes(b) {
    set({ mes: new Date(st.mes.getFullYear(), st.mes.getMonth() + Number(b.dataset.delta), 1), pagosMes: new Map() });
    escucharMes();
  },
  'este-mes'() {
    set({ mes: new Date(new Date().getFullYear(), new Date().getMonth(), 1), pagosMes: new Map() });
    escucharMes();
  },
  'mas-bitacora'() {
    st.limiteBitacora += 50;
    escucharBitacora();
  },
  editar(b) {
    const c = st.conceptos.find((x) => x.id === b.dataset.id);
    if (c) dialogoConcepto(c);
  },
  nuevo(b) {
    dialogoConcepto({ seccion: b.dataset.seccion, frecuencia: 'semanal' });
  },
  importar: dialogoImportar,
  exportar() {
    descargar('presupuesto', C.exportarCSV(st.conceptos));
  },
  'exportar-pagos'() {
    intentar(async () => descargar('pagos', C.exportarPagosCSV(await be.obtenerPagos(st.hogar.id), st.conceptos)));
  },
  'exportar-bitacora'() {
    intentar(async () => descargar('bitacora', C.exportarBitacoraCSV(await be.obtenerBitacora(st.hogar.id))));
  },
  async quitar(b) {
    const email = b.dataset.email;
    if (!(await confirmar(`¿Quitar a ${email} del hogar? Ya no podrá ver los datos.`, 'Quitar'))) return;
    intentar(() => be.quitarMiembro(st.hogar.id, email, { tipo: 'miembro-quitado', texto: `quitó el acceso a ${email}` }), 'Listo');
  },
  'ver-como'(b) {
    be.verComo?.(b.dataset.quien);
  },
  salir() {
    intentar(() => be.salir());
  },
  google() {
    set({ error: '' });
    be.entrarGoogle().catch((e) => {
      if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/cancelled-popup-request') set({ error: mensajeError(e) });
    });
  },
  'alternar-registro'() {
    set({ registrar: !st.registrar, error: '' });
  },
  olvide() {
    const email = raiz.querySelector('input[name=email]')?.value.trim();
    if (!email) return set({ error: 'Escribe tu correo arriba y vuelve a tocar "Olvidé mi contraseña".' });
    be.restablecer(email).then(
      () => aviso('Te enviamos un correo para cambiar la contraseña.'),
      (e) => set({ error: mensajeError(e) }),
    );
  },
  async 'ya-verifique'() {
    try {
      const u = await be.recargarUsuario();
      if (!u.verificado) return set({ error: 'Aún no aparece verificado. Revisa tu correo (y la carpeta de spam).' });
      set({ user: u, error: '', hogares: null });
      escucharHogares();
    } catch (e) {
      set({ error: mensajeError(e) });
    }
  },
  reenviar() {
    intentar(() => be.reenviarVerificacion(), 'Correo reenviado');
  },
};

const formularios = {
  async correo(f) {
    const email = f.email.value.trim();
    const pass = f.pass.value;
    set({ error: '' });
    try {
      if (st.registrar) await be.registrarCorreo(email, pass, f.nombre.value.trim());
      else await be.entrarCorreo(email, pass);
    } catch (e) {
      set({ error: mensajeError(e) });
    }
  },
  'crear-hogar'(f) {
    limpiarBorrador('crear-hogar');
    intentar(() => be.crearHogar(f.nombre.value.trim(), st.user.email));
  },
  renombrar(f) {
    intentar(async () => {
      const nombre = f.nombre.value.trim();
      if (nombre !== st.hogar.nombre)
        await be.renombrarHogar(st.hogar.id, nombre, {
          tipo: 'hogar-renombrado',
          texto: `cambió el nombre del hogar: «${st.hogar.nombre}» → «${nombre}»`,
        });
      limpiarBorrador('renombrar');
    }, 'Nombre guardado');
  },
  invitar(f) {
    const email = f.email.value.trim().toLowerCase();
    intentar(async () => {
      await be.agregarMiembro(st.hogar.id, email, { tipo: 'miembro-agregado', texto: `dio acceso a ${email}` });
      limpiarBorrador('invitar');
      f.reset();
    }, `Listo. ${email} ya puede entrar.`);
  },
  concepto(f) {
    const c = leerConcepto(f);
    dlg.close();
    const anterior = st.conceptos.find((x) => x.id === c.id);
    const desc = (x) => `${C.dinero(x.monto)} ${C.FRECUENCIAS[x.frecuencia].nombre.toLowerCase()}`;
    let nota = null;
    if (!anterior) nota = { tipo: 'concepto-creado', texto: `agregó «${c.nombre}» (${desc(c)})` };
    else {
      const cambios = C.cambiosConcepto(anterior, c);
      if (cambios.length)
        nota = {
          tipo: 'concepto-editado',
          texto: `cambió «${anterior.nombre}»: ${cambios.map((x) => `${x.campo} ${x.antes} → ${x.despues}`).join('; ')}`,
          cambios,
        };
    }
    intentar(() => be.guardarConcepto(st.hogar.id, c, nota));
  },
  'revisar-import'(f) {
    dialogoRevisarImport(C.importarDesdeHoja(f.texto.value));
  },
  importar(f) {
    const elegidos = [...f.querySelectorAll('input[name=i]:checked')].map((i) => porImportar[+i.value]);
    const reemplazar = f.reemplazar?.checked;
    dlg.close();
    const base = reemplazar ? 0 : Math.max(0, ...st.conceptos.map((c) => c.orden ?? 0));
    const lista = elegidos.map((c, i) => ({ ...c, orden: base + i + 1 }));
    intentar(async () => {
      const borrar = reemplazar ? st.conceptos.map((c) => c.id) : [];
      await be.importar(st.hogar.id, lista, borrar, {
        tipo: 'importacion',
        texto: `importó ${lista.length} conceptos desde Google Sheets${borrar.length ? ` y borró los ${borrar.length} anteriores` : ''}`,
      });
    }, `Se importaron ${lista.length} conceptos`);
  },
};

raiz.addEventListener('click', (e) => {
  const b = e.target.closest('[data-accion]');
  if (b && acciones[b.dataset.accion]) acciones[b.dataset.accion](b, e);
});

// Los formularios se mandan con clic en su botón o Enter, sin el envío del navegador:
// algunos visores (como la vista previa dentro de Claude) no lo permiten.
function enviar(f) {
  if (!f || !formularios[f.dataset.form] || !f.reportValidity()) return;
  formularios[f.dataset.form](f);
}
for (const el of [raiz, dlg]) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    const f = b?.closest('form[data-form]');
    if (!f || b.type !== 'submit') return;
    e.preventDefault();
    enviar(f);
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
    const f = e.target.closest('form[data-form]');
    if (!f) return;
    e.preventDefault();
    enviar(f);
  });
  el.addEventListener('submit', (e) => e.preventDefault());
}

dlg.addEventListener('click', (e) => {
  if (e.target === dlg) return dlg.close(); // clic fuera del cuadro
  const b = e.target.closest('[data-accion-dlg]');
  if (!b) return;
  if (b.dataset.accionDlg === 'cerrar') dlg.close();
  if (b.dataset.accionDlg === 'borrar') {
    const f = dlg.querySelector('form');
    confirmar(`¿Borrar «${f.nombre.value}»?`, 'Borrar').then((si) => {
      if (!si) return;
      dlg.close();
      const c = st.conceptos.find((x) => x.id === f.dataset.id);
      intentar(() =>
        be.borrarConcepto(st.hogar.id, f.dataset.id, {
          tipo: 'concepto-borrado',
          texto: `borró «${c?.nombre}» (${C.dinero(c?.monto)} ${C.FRECUENCIAS[c?.frecuencia]?.nombre.toLowerCase() || ''})`,
        }),
      );
    });
  }
});

raiz.addEventListener(
  'toggle',
  (e) => {
    const g = e.target.closest?.('details[data-grupo]');
    if (g) st.plegado[g.dataset.grupo] = g.open;
  },
  true,
);

window.addEventListener('online', () => set({ online: true }));
window.addEventListener('offline', () => set({ online: false }));

// Al volver a la app otro lunes, que muestre la semana nueva.
let lunesActual = C.lunesDe(new Date()).getTime();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !st.hogar) return;
  const ahora = C.lunesDe(new Date()).getTime();
  if (ahora !== lunesActual) {
    lunesActual = ahora;
    acciones.hoy();
  }
});

// ------------------------------------------------------------------ inicio

(async () => {
  render();
  try {
    be = await crearBackend();
  } catch (e) {
    console.error(e);
    pintar(`<p class="error centro">No se pudo iniciar: ${esc(mensajeError(e))}</p>`);
    return;
  }
  be.alCambiarUsuario((u) => {
    borradores.clear();
    cortar('hogares', 'conceptos', 'pagos', 'pagosMes', 'bitacora');
    datosDe = null;
    set({ user: u, cargando: false, hogares: null, hogar: null, conceptos: [], pagos: new Map(), error: '' });
    if (u?.verificado) escucharHogares();
  });
})();
