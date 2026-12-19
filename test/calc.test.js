import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../src/calc.js';

// Datos de ejemplo con la misma forma que la pestaña "Semanal" de la hoja.
const HOJA = [
  'Concepto\tMonto\tCada cuánto\tEquivale por semana\tDía de pago\t\tCada cuánto\tVeces por semana',
  'Ingresos\t\t\t\t\t\tSemanal\t1.00',
  'Sueldo A\t$2,000.00\tSemanal\t$2,000.00\tJueves\t\tQuincenal\t0.46',
  'Comisiones A\t\tSemanal\t-\t\t\tMensual\t0.23',
  'Sueldo B\t$5,200.00\tQuincenal\t$2,400.00\tQuincena',
  'Total de ingresos\t\t\t$4,400.00',
  '',
  'Gastos fijos',
  'Gasolina\t$100.00\tSemanal\t$100.00\tLunes',
  'Saldo\t$100.00\tMensual\t$23.08\tPrimer jueves de cada mes',
  'Despensa\t$300.00\tSemanal\t$300.00',
  'Celular\t$390.00\tMensual\t$90.00\tDía 25 de cada mes',
  'Escuela\t$1,300.00\tMensual\t$300.00\tDel 1 al 10 de cada mes',
  'Agua\t$100.00\tSemanal\t$100.00\tSábado',
  'Luz\t$260.00\tMensual\t$60.00\tCada mes',
  'Total de gastos fijos\t\t\t$973.08',
  '',
  'Suscripciones',
  'Streaming\t$130.00\tMensual\t$30.00\tDía 7 de cada mes',
  'Total de suscripciones\t\t\t$30.00',
  'Te queda libre cada semana\t\t\t$3,396.92',
].join('\n');

const lista = C.importarDesdeHoja(HOJA);
const r2 = (n) => Math.round(n * 100) / 100;

test('importa los conceptos de cada sección y omite totales', () => {
  assert.equal(lista.length, 11);
  assert.deepEqual(
    lista.map((c) => c.seccion),
    ['ingresos', 'ingresos', 'ingresos', 'fijos', 'fijos', 'fijos', 'fijos', 'fijos', 'fijos', 'fijos', 'suscripciones'],
  );
  assert.equal(lista[0].monto, 2000);
  assert.equal(lista[1].monto, 0);
  assert.equal(lista[2].frecuencia, 'quincenal');
});

test('interpreta los textos de "Día de pago"', () => {
  const por = Object.fromEntries(lista.map((c) => [c.nombre, c.pago]));
  assert.deepEqual(por['Sueldo A'], { tipo: 'semana', dia: 4 });
  assert.deepEqual(por['Sueldo B'], { tipo: 'quincena' });
  assert.deepEqual(por['Saldo'], { tipo: 'nsemana', n: 1, dia: 4 });
  assert.equal(por['Despensa'], null);
  assert.deepEqual(por['Celular'], { tipo: 'mes', dia: 25 });
  assert.deepEqual(por['Escuela'], { tipo: 'rango', desde: 1, hasta: 10 });
  assert.deepEqual(por['Agua'], { tipo: 'semana', dia: 6 });
  assert.deepEqual(por['Luz'], { tipo: 'libre', texto: 'Cada mes' });
  assert.deepEqual(C.interpretarDiaPago('Sabado'), { tipo: 'semana', dia: 6 });
  assert.deepEqual(C.interpretarDiaPago('último viernes del mes'), { tipo: 'nsemana', n: -1, dia: 5 });
});

test('totales iguales a la fórmula de la hoja', () => {
  const r = C.resumen(lista);
  assert.equal(r2(r.semana.ingresos), 4400);
  assert.equal(r2(r.semana.fijos), 973.08);
  assert.equal(r2(r.semana.suscripciones), 30);
  assert.equal(r2(r.semana.libre), 3396.92);
  assert.equal(r2(r.mes.ingresos), r2((4400 * 52) / 12));
  assert.equal(r2(r.pctSuscripciones * 1000), r2((30 / 4400) * 1000));
});

const buscar = (n) => lista.find((c) => c.nombre === n);
const fechas = (c, lunes) => C.ocurrencias(c, lunes).map((o) => [o.fecha && o.fecha.getDate(), o.periodo]);

test('pagos que caen en una semana normal', () => {
  const lunes = new Date(2026, 11, 14); // 14-20 dic 2026
  assert.deepEqual(fechas(buscar('Sueldo A'), lunes), [[17, '2026-W51']]);
  assert.deepEqual(fechas(buscar('Sueldo B'), lunes), [[15, '2026-12-Q1']]);
  assert.deepEqual(fechas(buscar('Celular'), lunes), []);
  assert.deepEqual(fechas(buscar('Escuela'), lunes), []);
  assert.deepEqual(fechas(buscar('Despensa'), lunes), [[null, '2026-W51']]);
  assert.deepEqual(fechas(buscar('Luz'), lunes), [[null, '2026-12']]);
});

test('semana que cruza de mes y de año', () => {
  const lunes = new Date(2026, 11, 28); // 28 dic 2026 - 3 ene 2027
  assert.deepEqual(fechas(buscar('Sueldo B'), lunes), [[31, '2026-12-Q2']]);
  assert.deepEqual(fechas(buscar('Escuela'), lunes), [[1, '2027-01']]);
  assert.deepEqual(fechas(buscar('Agua'), lunes), [[2, '2026-W53']]);
  assert.ok(C.periodosDeSemana(lunes).includes('2027-01'));
});

test('el rango del 1 al 10 usa el mismo periodo en las dos semanas', () => {
  const a = C.ocurrencias(buscar('Escuela'), new Date(2027, 0, 4)); // 4-10 ene
  assert.deepEqual(a.map((o) => o.periodo), ['2027-01']);
});

test('primer jueves y días que no existen en el mes', () => {
  assert.deepEqual(fechas(buscar('Saldo'), new Date(2027, 0, 4)), [[7, '2027-01']]);
  const dia31 = { monto: 1, frecuencia: 'mensual', pago: { tipo: 'mes', dia: 31 } };
  assert.deepEqual(fechas(dia31, new Date(2027, 1, 22)), [[28, '2027-02']]);
});

test('lunesDe y semana ISO', () => {
  assert.equal(C.lunesDe(new Date(2026, 11, 20)).getDate(), 14); // domingo -> lunes anterior
  assert.equal(C.semanaISO(new Date(2027, 0, 1)), '2026-W53');
  assert.equal(C.semanaISO(new Date(2027, 0, 4)), '2027-W01');
});

test('CSV con encabezado y una fila por concepto', () => {
  const csv = C.exportarCSV(lista);
  assert.match(csv.split('\r\n')[0], /Concepto/);
  assert.equal(csv.split('\r\n').length, lista.length + 1);
});

test('describirPeriodo', () => {
  assert.equal(C.describirPeriodo('2026-W51'), 'semana del lun 14 dic');
  assert.equal(C.describirPeriodo('2026-W53'), 'semana del lun 28 dic');
  assert.equal(C.describirPeriodo('2027-01'), 'enero 2027');
  assert.equal(C.describirPeriodo('2026-12-Q2'), '2ª quincena de diciembre 2026');
});

test('ocurrencias de un mes completo', () => {
  const de = (c) => C.ocurrenciasDelMes(c, 2026, 11).map((o) => [o.fecha && o.fecha.getDate(), o.periodo]);
  // Gasolina cada lunes: 7, 14, 21 y 28 de diciembre 2026 (no el 30 de noviembre)
  assert.deepEqual(de(buscar('Gasolina')).map((x) => x[0]), [7, 14, 21, 28]);
  // Despensa semanal sin día: una por cada semana cuyo jueves cae en diciembre
  assert.deepEqual(de(buscar('Despensa')).map((x) => x[1]), ['2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53']);
  // Escuela del 1 al 10: una sola vez, aunque toque dos semanas
  assert.deepEqual(de(buscar('Escuela')), [[1, '2026-12']]);
  assert.deepEqual(de(buscar('Sueldo B')), [[15, '2026-12-Q1'], [31, '2026-12-Q2']]);
  assert.deepEqual(de(buscar('Luz')), [[null, '2026-12']]);
  // Agua del sábado 2 de enero 2027 es de enero aunque su semana (W53) sea de diciembre
  assert.ok(C.ocurrenciasDelMes(buscar('Agua'), 2027, 0).some((o) => o.periodo === '2026-W53' && o.fecha.getDate() === 2));
  assert.ok(C.periodosDeMes(2027, 0).includes('2026-W53'));
  assert.ok(!C.periodoEnMes('2026-W53', 2027, 0));
});

test('cambios de un concepto en palabras', () => {
  const antes = { nombre: 'Luz', seccion: 'fijos', monto: 260, frecuencia: 'mensual', pago: { tipo: 'libre', texto: 'Cada mes' } };
  const despues = { ...antes, monto: 300, pago: { tipo: 'mes', dia: 10 } };
  assert.deepEqual(C.cambiosConcepto(antes, despues), [
    { campo: 'monto', antes: '$260.00', despues: '$300.00' },
    { campo: 'día de pago', antes: 'Cada mes', despues: 'Día 10 de cada mes' },
  ]);
  assert.deepEqual(C.cambiosConcepto(antes, { ...antes }), []);
});

test('CSV de pagos y de bitácora', () => {
  const pagos = [
    { conceptoId: 'x', periodo: '2026-12', monto: 260, nombre: 'Luz', seccion: 'fijos', actualizadoPor: 'Ana', actualizado: new Date(2026, 11, 3, 9, 5) },
    { conceptoId: 'borrado', periodo: '2026-W51', monto: 50, actualizadoPor: 'Beto' },
  ];
  const filas = C.exportarPagosCSV(pagos, []).split('\r\n');
  assert.equal(filas.length, 3);
  assert.equal(filas[1], '"2026-12","diciembre 2026","Luz","Gastos fijos","260.00","Pagado","Ana","2026-12-03 09:05"');
  assert.match(filas[2], /concepto borrado/);
  const b = C.exportarBitacoraCSV([{ cuando: new Date(2026, 11, 3, 9, 5), por: 'Ana', porEmail: 'a@x', tipo: 'pago-marcado', texto: 'marcó "Luz"' }]);
  assert.ok(b.includes('"marcó ""Luz"""'));
});
