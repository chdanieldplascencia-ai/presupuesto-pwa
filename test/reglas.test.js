// Pruebas de firestore.rules. Se corren con: npm run test:reglas (levanta el emulador).
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, arrayUnion,
} from 'firebase/firestore';

let env;
const A = 'ana@ejemplo.com';
const B = 'beto@ejemplo.com';
const X = 'extrano@ejemplo.com';

const db = (email, verificado = true) =>
  env.authenticatedContext(email, { email, email_verified: verificado }).firestore();

const concepto = { seccion: 'fijos', nombre: 'Luz', monto: 260, frecuencia: 'mensual', pago: null, orden: 1 };

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-presupuesto',
    firestore: { rules: fs.readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'hogares/h1'), { nombre: 'Casa', miembros: [A, B] });
    await setDoc(doc(ctx.firestore(), 'hogares/h1/conceptos/c1'), concepto);
  });
});

test('un miembro ve el hogar y sus conceptos; un extraño no', async () => {
  await assertSucceeds(getDoc(doc(db(B), 'hogares/h1')));
  await assertSucceeds(getDoc(doc(db(B), 'hogares/h1/conceptos/c1')));
  await assertFails(getDoc(doc(db(X), 'hogares/h1')));
  await assertFails(getDoc(doc(db(X), 'hogares/h1/conceptos/c1')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'hogares/h1')));
});

test('sin correo verificado no hay acceso', async () => {
  await assertFails(getDoc(doc(db(A, false), 'hogares/h1')));
});

test('la búsqueda "mis hogares" funciona y no deja listar los de otros', async () => {
  const mios = await assertSucceeds(getDocs(query(collection(db(A), 'hogares'), where('miembros', 'array-contains', A))));
  if (mios.size !== 1) throw new Error('debía encontrar 1 hogar');
  const vacio = await assertSucceeds(getDocs(query(collection(db(X), 'hogares'), where('miembros', 'array-contains', X))));
  if (vacio.size !== 0) throw new Error('no debía encontrar nada');
  await assertFails(getDocs(collection(db(X), 'hogares')));
  await assertFails(getDocs(query(collection(db(X), 'hogares'), where('miembros', 'array-contains', A))));
});

test('crear hogar solo si me incluyo', async () => {
  await assertSucceeds(setDoc(doc(db(X), 'hogares/h2'), { nombre: 'Mía', miembros: [X] }));
  await assertFails(setDoc(doc(db(X), 'hogares/h3'), { nombre: 'Trampa', miembros: [A] }));
});

test('invitar a la pareja; un extraño no puede meterse solo', async () => {
  await assertSucceeds(updateDoc(doc(db(A), 'hogares/h1'), { miembros: arrayUnion('c@ejemplo.com') }));
  await assertFails(updateDoc(doc(db(X), 'hogares/h1'), { miembros: arrayUnion(X) }));
  await assertFails(updateDoc(doc(db(A), 'hogares/h1'), { miembros: [B] })); // no se puede quitar a sí misma
  await assertFails(deleteDoc(doc(db(A), 'hogares/h1')));
});

test('conceptos: miembros escriben datos válidos', async () => {
  await assertSucceeds(setDoc(doc(db(B), 'hogares/h1/conceptos/c2'), { ...concepto, nombre: 'Internet' }));
  await assertSucceeds(setDoc(doc(db(B), 'hogares/h1/conceptos/c3'), {
    ...concepto, pago: { tipo: 'mes', dia: 25 }, actualizadoPor: 'beto', actualizado: new Date(),
  }));
  await assertFails(setDoc(doc(db(B), 'hogares/h1/conceptos/c4'), { ...concepto, monto: -5 }));
  await assertFails(setDoc(doc(db(B), 'hogares/h1/conceptos/c5'), { ...concepto, seccion: 'otra' }));
  await assertFails(setDoc(doc(db(B), 'hogares/h1/conceptos/c6'), { ...concepto, extra: 1 }));
  await assertFails(setDoc(doc(db(X), 'hogares/h1/conceptos/c7'), concepto));
  await assertSucceeds(deleteDoc(doc(db(A), 'hogares/h1/conceptos/c1')));
});

test('pagos: id con formato concepto__periodo', async () => {
  const p = { conceptoId: 'c1', periodo: '2026-12', monto: 260 };
  await assertSucceeds(setDoc(doc(db(A), 'hogares/h1/pagos/c1__2026-12'), p));
  await assertFails(setDoc(doc(db(A), 'hogares/h1/pagos/otro'), p));
  await assertFails(setDoc(doc(db(X), 'hogares/h1/pagos/c1__2026-12'), p));
  await assertSucceeds(
    getDocs(query(collection(db(B), 'hogares/h1/pagos'), where('periodo', 'in', ['2026-12', '2026-W51']))),
  );
  await assertSucceeds(deleteDoc(doc(db(B), 'hogares/h1/pagos/c1__2026-12')));
});
