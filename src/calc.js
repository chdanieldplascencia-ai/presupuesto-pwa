// Lógica pura del presupuesto: cálculos, fechas de pago e importación.
// No depende del navegador ni de Firebase, así se puede probar con Node.

export const FRECUENCIAS = {
  semanal: { nombre: 'Semanal', factor: 1 },
  quincenal: { nombre: 'Quincenal', factor: 24 / 52 },
  mensual: { nombre: 'Mensual', factor: 12 / 52 },
};

export const SECCIONES = [
  { id: 'ingresos', titulo: 'Ingresos', esIngreso: true },
  { id: 'fijos', titulo: 'Gastos fijos' },
  { id: 'suscripciones', titulo: 'Suscripciones' },
];

export const DIAS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DIAS_CORTOS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const ORDINALES = { 1: 'Primer', 2: 'Segundo', 3: 'Tercer', 4: 'Cuarto', [-1]: 'Último' };

const SEMANAS_POR_MES = 52 / 12;

// ---------- Cálculos (los mismos de la hoja) ----------

export function porSemana(c) {
  const monto = Number(c.monto) || 0;
  const f = FRECUENCIAS[c.frecuencia]?.factor ?? 1;
  return monto * f;
}

export function resumen(conceptos) {
  const tot = { ingresos: 0, fijos: 0, suscripciones: 0 };
  for (const c of conceptos) {
    if (c.seccion in tot) tot[c.seccion] += porSemana(c);
  }
  const gastos = tot.fijos + tot.suscripciones;
  const semana = {
    ingresos: tot.ingresos,
    fijos: tot.fijos,
    suscripciones: tot.suscripciones,
    gastos,
    libre: tot.ingresos - gastos,
  };
  const mes = Object.fromEntries(Object.entries(semana).map(([k, v]) => [k, v * SEMANAS_POR_MES]));
  const pctSuscripciones = tot.ingresos ? tot.suscripciones / tot.ingresos : 0;
  return { semana, mes, pctSuscripciones };
}

export function totalSeccion(conceptos, seccion) {
  return conceptos.filter((c) => c.seccion === seccion).reduce((s, c) => s + porSemana(c), 0);
}

// ---------- Fechas ----------

export function lunesDe(fecha) {
  const d = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  const dia = d.getDay(); // 0 = domingo
  d.setDate(d.getDate() - ((dia + 6) % 7));
  return d;
}

export function sumarDias(fecha, n) {
  return new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate() + n);
}

const diasEnMes = (y, m) => new Date(y, m + 1, 0).getDate();
const pad = (n) => String(n).padStart(2, '0');
export const claveMes = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

export function semanaISO(fecha) {
  const d = new Date(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()));
  const dia = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dia); // jueves de esa semana
  const inicio = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const n = Math.ceil(((d - inicio) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad(n)}`;
}

function enRango(d, desde, hasta) {
  return d >= desde && d <= hasta;
}

// Meses que toca una semana (uno o dos).
function mesesDeSemana(lunes) {
  const dom = sumarDias(lunes, 6);
  const meses = [[lunes.getFullYear(), lunes.getMonth()]];
  if (dom.getMonth() !== lunes.getMonth()) meses.push([dom.getFullYear(), dom.getMonth()]);
  return meses;
}

function nEsimoDia(y, m, n, diaSemana) {
  if (n === -1) {
    const ultimo = new Date(y, m, diasEnMes(y, m));
    return sumarDias(ultimo, -((ultimo.getDay() - diaSemana + 7) % 7));
  }
  const primero = new Date(y, m, 1);
  const offset = (diaSemana - primero.getDay() + 7) % 7;
  const d = new Date(y, m, 1 + offset + 7 * (n - 1));
  return d.getMonth() === m ? d : null;
}

/**
 * Pagos de un concepto que caen en la semana que empieza en `lunes`.
 * Cada ocurrencia trae `periodo`: la clave con la que se marca como pagado
 * (semana ISO para lo semanal, mes "AAAA-MM" para lo mensual, "AAAA-MM-Q1/Q2" para quincenas).
 * Así un pago mensual marcado en una semana sigue marcado si aparece en la siguiente.
 */
export function ocurrencias(c, lunes) {
  const dom = sumarDias(lunes, 6);
  const p = c.pago || null;
  const semana = semanaISO(lunes);
  const out = [];
  switch (p?.tipo) {
    case 'semana': {
      const d = sumarDias(lunes, (Number(p.dia) + 6) % 7);
      out.push({ fecha: d, periodo: semana });
      break;
    }
    case 'mes': {
      for (const [y, m] of mesesDeSemana(lunes)) {
        const d = new Date(y, m, Math.min(Number(p.dia), diasEnMes(y, m)));
        if (enRango(d, lunes, dom)) out.push({ fecha: d, periodo: claveMes(d) });
      }
      break;
    }
    case 'rango': {
      for (const [y, m] of mesesDeSemana(lunes)) {
        const dim = diasEnMes(y, m);
        const desde = new Date(y, m, Math.min(Number(p.desde), dim));
        const hasta = new Date(y, m, Math.min(Number(p.hasta), dim));
        if (desde <= dom && hasta >= lunes) {
          out.push({ fecha: desde < lunes ? lunes : desde, desde, hasta, periodo: claveMes(desde) });
        }
      }
      break;
    }
    case 'nsemana': {
      for (const [y, m] of mesesDeSemana(lunes)) {
        const d = nEsimoDia(y, m, Number(p.n), Number(p.dia));
        if (d && enRango(d, lunes, dom)) out.push({ fecha: d, periodo: claveMes(d) });
      }
      break;
    }
    case 'quincena': {
      for (const [y, m] of mesesDeSemana(lunes)) {
        const q1 = new Date(y, m, 15);
        const q2 = new Date(y, m, diasEnMes(y, m));
        if (enRango(q1, lunes, dom)) out.push({ fecha: q1, periodo: `${claveMes(q1)}-Q1` });
        if (enRango(q2, lunes, dom)) out.push({ fecha: q2, periodo: `${claveMes(q2)}-Q2` });
      }
      break;
    }
    default: {
      // Sin día fijo: lo semanal sale cada semana; lo mensual o quincenal
      // aparece todas las semanas de su periodo hasta que se marque.
      const jueves = sumarDias(lunes, 3);
      if (c.frecuencia === 'mensual') out.push({ fecha: null, periodo: claveMes(jueves) });
      else if (c.frecuencia === 'quincenal')
        out.push({ fecha: null, periodo: `${claveMes(jueves)}-Q${jueves.getDate() <= 15 ? 1 : 2}` });
      else out.push({ fecha: null, periodo: semana });
    }
  }
  return out;
}

/** Todas las claves de periodo que pueden aparecer en una semana (para consultar pagos). */
export function periodosDeSemana(lunes) {
  const set = new Set([semanaISO(lunes)]);
  for (const [y, m] of mesesDeSemana(lunes)) {
    const k = `${y}-${pad(m + 1)}`;
    set.add(k).add(`${k}-Q1`).add(`${k}-Q2`);
  }
  return [...set];
}

export function idPago(conceptoId, periodo) {
  return `${conceptoId}__${periodo}`;
}

// ---------- Textos ----------

export function describirPago(p) {
  if (!p) return '';
  switch (p.tipo) {
    case 'semana':
      return `Cada ${DIAS[p.dia].toLowerCase()}`;
    case 'mes':
      return `Día ${p.dia} de cada mes`;
    case 'rango':
      return `Del ${p.desde} al ${p.hasta} de cada mes`;
    case 'nsemana':
      return `${ORDINALES[p.n]} ${DIAS[p.dia].toLowerCase()} de cada mes`;
    case 'quincena':
      return 'Días 15 y último de cada mes';
    case 'libre':
      return p.texto || '';
    default:
      return '';
  }
}

export function fechaCorta(d) {
  return `${DIAS_CORTOS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]}`;
}

export function tituloSemana(lunes) {
  const dom = sumarDias(lunes, 6);
  if (lunes.getMonth() === dom.getMonth()) return `${lunes.getDate()} al ${dom.getDate()} de ${MESES[dom.getMonth()]}`;
  return `${lunes.getDate()} ${MESES[lunes.getMonth()]} al ${dom.getDate()} ${MESES[dom.getMonth()]}`;
}

const fmt = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
export const dinero = (n) => fmt.format(Number(n) || 0);

// ---------- Importar desde la hoja ----------

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const DIA_INDICE = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const ORD_INDICE = { primer: 1, primero: 1, segundo: 2, tercer: 3, tercero: 3, cuarto: 4, ultimo: -1 };

/** Convierte el texto libre de "Día de pago" de la hoja en un dato con forma fija. */
export function interpretarDiaPago(texto) {
  const t = sinAcentos(texto || '');
  if (!t) return null;
  if (t in DIA_INDICE) return { tipo: 'semana', dia: DIA_INDICE[t] };
  let m = t.match(/^cada (\w+)$/);
  if (m && m[1] in DIA_INDICE) return { tipo: 'semana', dia: DIA_INDICE[m[1]] };
  m = t.match(/^(primer|primero|segundo|tercer|tercero|cuarto|ultimo) (\w+)/);
  if (m && m[2] in DIA_INDICE) return { tipo: 'nsemana', n: ORD_INDICE[m[1]], dia: DIA_INDICE[m[2]] };
  m = t.match(/del (\d{1,2}) al (\d{1,2})/);
  if (m) return { tipo: 'rango', desde: +m[1], hasta: +m[2] };
  if (/quincena|15 y (ultimo|30)/.test(t)) return { tipo: 'quincena' };
  m = t.match(/^(?:el )?dia (\d{1,2})/);
  if (m) return { tipo: 'mes', dia: +m[1] };
  return { tipo: 'libre', texto: String(texto).trim() };
}

function interpretarMonto(s) {
  const limpio = String(s || '').replace(/[^0-9.\-]/g, '');
  return limpio ? Number(limpio) : 0;
}

function interpretarFrecuencia(s) {
  const t = sinAcentos(s || '');
  if (t.startsWith('quin')) return 'quincenal';
  if (t.startsWith('men')) return 'mensual';
  return 'semanal';
}

/**
 * Lee lo que se pega al copiar la pestaña "Semanal" de Google Sheets (columnas A a E,
 * separadas por tabulador). Los encabezados de sección cambian la sección y los
 * renglones de totales se ignoran.
 */
export function importarDesdeHoja(texto) {
  const secciones = { ingresos: 'ingresos', 'gastos fijos': 'fijos', suscripciones: 'suscripciones' };
  const ignorar = /^(total|te queda|parte de|concepto$|presupuesto|los montos|vista mensual)/;
  let seccion = null;
  const lista = [];
  for (const linea of String(texto).split(/\r?\n/)) {
    const celdas = linea.split('\t');
    const nombre = (celdas[0] || '').trim();
    const clave = sinAcentos(nombre);
    if (!clave || ignorar.test(clave)) continue;
    if (clave in secciones) {
      seccion = secciones[clave];
      continue;
    }
    if (!seccion) continue;
    lista.push({
      seccion,
      nombre,
      monto: interpretarMonto(celdas[1]),
      frecuencia: interpretarFrecuencia(celdas[2]),
      pago: interpretarDiaPago(celdas[4]),
    });
  }
  return lista;
}

/** CSV con el mismo orden de columnas que la hoja, para abrirlo en Google Sheets. */
export function exportarCSV(conceptos) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const filas = [['Sección', 'Concepto', 'Monto', 'Cada cuánto', 'Equivale por semana', 'Día de pago']];
  for (const s of SECCIONES) {
    for (const c of conceptos.filter((x) => x.seccion === s.id)) {
      filas.push([
        s.titulo,
        c.nombre,
        (Number(c.monto) || 0).toFixed(2),
        FRECUENCIAS[c.frecuencia]?.nombre,
        porSemana(c).toFixed(2),
        describirPago(c.pago),
      ]);
    }
  }
  return filas.map((f) => f.map(q).join(',')).join('\r\n');
}

export function ordenar(conceptos) {
  const orden = Object.fromEntries(SECCIONES.map((s, i) => [s.id, i]));
  return [...conceptos].sort(
    (a, b) =>
      (orden[a.seccion] ?? 9) - (orden[b.seccion] ?? 9) ||
      (a.orden ?? 0) - (b.orden ?? 0) ||
      String(a.nombre).localeCompare(String(b.nombre), 'es'),
  );
}

// ---------- Historial

export const NOMBRES_MES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Lunes de una semana ISO ("2026-W51"). */
export function lunesDeSemanaISO(clave) {
  const [, y, w] = clave.match(/^(\d{4})-W(\d{2})$/).map(Number);
  return sumarDias(lunesDe(new Date(y, 0, 4)), (w - 1) * 7);
}

/** Texto legible de una clave de periodo: semana, mes o quincena. */
export function describirPeriodo(periodo) {
  if (/^\d{4}-W\d{2}$/.test(periodo)) return `semana del ${fechaCorta(lunesDeSemanaISO(periodo))}`;
  const m = periodo.match(/^(\d{4})-(\d{2})(?:-Q([12]))?$/);
  if (!m) return periodo;
  const mes = `${NOMBRES_MES[+m[2] - 1]} ${m[1]}`;
  return m[3] ? `${m[3] === '1' ? '1ª' : '2ª'} quincena de ${mes}` : mes;
}

function semanasQueTocan(y, m) {
  const ultimo = new Date(y, m + 1, 0);
  const lunes = [];
  for (let l = lunesDe(new Date(y, m, 1)); l <= ultimo; l = sumarDias(l, 7)) lunes.push(l);
  return lunes;
}

/** Claves de periodo a consultar para un mes (semanas que lo tocan + mes + quincenas). */
export function periodosDeMes(y, m) {
  const k = claveMes(new Date(y, m, 1));
  return [...semanasQueTocan(y, m).map(semanaISO), k, `${k}-Q1`, `${k}-Q2`];
}

/** ¿El periodo pertenece a este mes? (una semana pertenece al mes de su jueves, como en ISO) */
export function periodoEnMes(periodo, y, m) {
  if (/^\d{4}-W\d{2}$/.test(periodo)) {
    const jueves = sumarDias(lunesDeSemanaISO(periodo), 3);
    return jueves.getFullYear() === y && jueves.getMonth() === m;
  }
  return periodo.startsWith(claveMes(new Date(y, m, 1)));
}

/**
 * Todos los pagos que tocan a un concepto en un mes, sin repetir periodo.
 * Con fecha: los que caen dentro del mes. Sin día fijo: los periodos del mes.
 */
export function ocurrenciasDelMes(c, y, m) {
  const vistos = new Set();
  const out = [];
  for (const lunes of semanasQueTocan(y, m)) {
    for (const o of ocurrencias(c, lunes)) {
      const fecha = o.desde || o.fecha;
      const enMes = fecha ? fecha.getFullYear() === y && fecha.getMonth() === m : periodoEnMes(o.periodo, y, m);
      if (!enMes || vistos.has(o.periodo)) continue;
      vistos.add(o.periodo);
      out.push({ ...o, fecha, lunes });
    }
  }
  return out;
}

/** Lista de cambios entre dos versiones de un concepto, en palabras. */
export function cambiosConcepto(antes, despues) {
  const seccion = (id) => SECCIONES.find((s) => s.id === id)?.titulo || id;
  const campos = [
    ['nombre', 'nombre', (c) => c.nombre],
    ['seccion', 'sección', (c) => seccion(c.seccion)],
    ['monto', 'monto', (c) => dinero(c.monto)],
    ['frecuencia', 'frecuencia', (c) => FRECUENCIAS[c.frecuencia]?.nombre.toLowerCase()],
    ['pago', 'día de pago', (c) => describirPago(c.pago) || 'sin día fijo'],
  ];
  return campos
    .map(([campo, etiqueta, f]) => ({ campo: etiqueta, antes: f(antes), despues: f(despues) }))
    .filter((x) => x.antes !== x.despues);
}

const csv = (filas) =>
  filas.map((f) => f.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
const fechaHora = (d) =>
  d instanceof Date && !isNaN(d)
    ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    : '';

/** CSV de todos los pagos marcados. `conceptos` sirve para poner el nombre si el pago no lo trae. */
export function exportarPagosCSV(pagos, conceptos) {
  const porId = Object.fromEntries(conceptos.map((c) => [c.id, c]));
  const filas = [...pagos]
    .sort((a, b) => String(a.periodo).localeCompare(String(b.periodo)) || (a.actualizado ?? 0) - (b.actualizado ?? 0))
    .map((p) => {
      const c = porId[p.conceptoId];
      const seccion = p.seccion || c?.seccion;
      return [
        p.periodo,
        describirPeriodo(p.periodo),
        p.nombre || c?.nombre || '(concepto borrado)',
        SECCIONES.find((s) => s.id === seccion)?.titulo || '',
        (Number(p.monto) || 0).toFixed(2),
        seccion === 'ingresos' ? 'Cobrado' : 'Pagado',
        p.actualizadoPor,
        fechaHora(p.actualizado),
      ];
    });
  return csv([['Periodo', 'Descripción del periodo', 'Concepto', 'Sección', 'Monto', 'Estado', 'Marcado por', 'Fecha'], ...filas]);
}

export function exportarBitacoraCSV(entradas) {
  return csv([
    ['Fecha', 'Quién', 'Correo', 'Acción', 'Detalle'],
    ...entradas.map((e) => [fechaHora(e.cuando), e.por, e.porEmail, e.tipo, e.texto]),
  ]);
}
