// Datos de ejemplo para la vista previa (VITE_VISTA=1). No se usa en la app real.
// Si existe vista/hoja.tsv (copiado de la pestaña Semanal; está fuera de Git para no
// publicar montos reales en el repositorio), se usan esos conceptos; si no, unos genéricos.
import * as C from './calc.js';

const archivos = import.meta.glob('../vista/*.tsv', { query: '?raw', import: 'default', eager: true });

const EJEMPLO = [
  'Ingresos',
  'Sueldo 1\t$2,500.00\tSemanal\t\tJueves',
  'Sueldo 2\t$1,200.00\tSemanal\t\tSábado',
  'Gastos fijos',
  'Gasolina\t$150.00\tSemanal\t\tLunes',
  'Despensa\t$700.00\tSemanal\t\t',
  'Renta\t$4,000.00\tMensual\t\tDel 1 al 5 de cada mes',
  'Internet\t$350.00\tMensual\t\tDía 12 de cada mes',
  'Luz\t$300.00\tMensual\t\tCada mes',
  'Suscripciones',
  'Música\t$129.00\tMensual\t\tDía 20 de cada mes',
].join('\n');

const usuarios = {
  christian: { uid: 'christian', email: 'christian@ejemplo.com', nombre: 'Christian', verificado: true },
  sandra: { uid: 'sandra', email: 'sandra@ejemplo.com', nombre: 'Sandra', verificado: true },
};

export function datosDemo() {
  const tsv = Object.values(archivos)[0] || EJEMPLO;
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const inicioMes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  const a = (fecha, hora, min = 0) => new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate(), hora, min).getTime();

  const conceptos = {};
  C.importarDesdeHoja(tsv)
    .filter((c) => c.monto > 0)
    .forEach((c, i) => (conceptos[`c${i + 1}`] = { ...c, orden: i + 1, actualizadoPor: 'Christian', actualizado: a(inicioMes, 8) }));

  // Lo que ya venció en el mes (y en lo que va de la semana) queda marcado, alternando quién lo marcó;
  // unos cuantos se dejan sin marcar para que se vean "Atrasados".
  const vistos = new Set();
  const vencidos = [];
  const lunes = C.lunesDe(hoy);
  for (const [id, c] of Object.entries(conceptos)) {
    const ocs = [
      ...C.ocurrenciasDelMes(c, hoy.getFullYear(), hoy.getMonth()),
      ...C.ocurrencias(c, lunes).map((o) => ({ ...o, lunes })),
    ];
    for (const o of ocs) {
      const cuando = o.fecha || (/W/.test(o.periodo) ? C.sumarDias(o.lunes, 6) : null);
      const clave = C.idPago(id, o.periodo);
      if (!cuando || cuando > hoy || vistos.has(clave)) continue;
      vistos.add(clave);
      vencidos.push({ id, c, periodo: o.periodo, cuando });
    }
  }
  vencidos.sort((x, y) => x.cuando - y.cuando);

  const pagos = {};
  const bitacora = [];
  vencidos.forEach(({ id, c, periodo, cuando }, i) => {
    if (i % 8 === 5) return; // atrasado
    const u = i % 3 === 1 ? usuarios.sandra : usuarios.christian;
    const t = a(cuando, 9 + (i % 10), (i * 7) % 60);
    pagos[C.idPago(id, periodo)] = { conceptoId: id, periodo, monto: c.monto, nombre: c.nombre, seccion: c.seccion, actualizadoPor: u.nombre, actualizado: t };
    const verbo = c.seccion === 'ingresos' ? 'cobrado' : 'pagado';
    bitacora.push({
      id: `b${i}`,
      tipo: 'pago-marcado',
      texto: `marcó como ${verbo} «${c.nombre}» (${C.dinero(c.monto)} · ${C.describirPeriodo(periodo)})`,
      conceptoId: id,
      periodo,
      monto: c.monto,
      por: u.nombre,
      porEmail: u.email,
      cuando: t,
    });
  });

  const sandra = usuarios.sandra;
  bitacora.push(
    { id: 'imp', tipo: 'importacion', texto: `importó ${Object.keys(conceptos).length} conceptos desde Google Sheets`, por: 'Christian', porEmail: usuarios.christian.email, cuando: a(inicioMes, 8) },
    { id: 'inv', tipo: 'miembro-agregado', texto: `dio acceso a ${sandra.email}`, por: 'Christian', porEmail: usuarios.christian.email, cuando: a(inicioMes, 8, 5) },
  );
  bitacora.sort((x, y) => y.cuando - x.cuando);

  return {
    datos: { conceptos, pagos, bitacora },
    usuarios,
    hogar: {
      id: 'demo',
      nombre: 'Nuestro hogar',
      admin: usuarios.christian.email,
      miembros: [usuarios.christian.email, sandra.email],
    },
  };
}
