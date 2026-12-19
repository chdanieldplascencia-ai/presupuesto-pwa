// Pruebas de firestore.rules. Se corren con: npm run test:reglas (levanta el emulador).
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, query, where, getDocs, arrayUnion, arrayRemove,
  addDoc, writeBatch, serverTimestamp, orderBy, limit,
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

test('crear hogar: me incluyo y quedo como administrador', async () => {
  await assertSucceeds(setDoc(doc(db(X), 'hogares/h2'), { nombre: 'Mía', admin: X, miembros: [X] }));
  await assertFails(setDoc(doc(db(X), 'hogares/h3'), { nombre: 'Trampa', admin: X, miembros: [A] }));
  await assertFails(setDoc(doc(db(X), 'hogares/h4'), { nombre: 'Ajena', admin: A, miembros: [X, A] }));
  await assertFails(setDoc(doc(db(X), 'hogares/h5'), { nombre: 'Sin admin', miembros: [X] }));
});

test('hogar sin campo admin: el primer correo es el administrador', async () => {
  // h1 = { miembros: [A, B] } sin "admin" (como los hogares creados antes de este cambio)
  await assertSucceeds(updateDoc(doc(db(A), 'hogares/h1'), { miembros: arrayUnion('c@ejemplo.com') }));
  await assertSucceeds(updateDoc(doc(db(A), 'hogares/h1'), { miembros: arrayRemove('c@ejemplo.com') }));
  await assertSucceeds(updateDoc(doc(db(A), 'hogares/h1'), { miembros: arrayRemove(B) }));
});

test('el invitado no puede quitar al administrador ni agregar o quitar a nadie', async () => {
  await assertFails(updateDoc(doc(db(B), 'hogares/h1'), { miembros: arrayRemove(A) }));
  await assertFails(updateDoc(doc(db(B), 'hogares/h1'), { miembros: [B] }));
  await assertFails(updateDoc(doc(db(B), 'hogares/h1'), { miembros: [B, A] })); // reordenar para volverse "primero"
  await assertFails(updateDoc(doc(db(B), 'hogares/h1'), { miembros: arrayUnion('c@ejemplo.com') }));
  await assertFails(updateDoc(doc(db(B), 'hogares/h1'), { admin: B }));
  await assertSucceeds(updateDoc(doc(db(B), 'hogares/h1'), { nombre: 'Casa nueva' }));
});

test('hogar con campo admin: igual, y el admin no puede quitarse ni cederse', async () => {
  await env.withSecurityRulesDisabled((ctx) =>
    setDoc(doc(ctx.firestore(), 'hogares/h9'), { nombre: 'Casa', admin: A, miembros: [B, A] }),
  );
  await assertFails(updateDoc(doc(db(B), 'hogares/h9'), { miembros: arrayRemove(A) }));
  await assertSucceeds(updateDoc(doc(db(A), 'hogares/h9'), { miembros: arrayUnion('c@ejemplo.com') }));
  await assertFails(updateDoc(doc(db(A), 'hogares/h9'), { miembros: arrayRemove(A) }));
  await assertFails(updateDoc(doc(db(A), 'hogares/h9'), { admin: B }));
});

test('un extraño no puede meterse solo ni borrar el hogar', async () => {
  await assertFails(updateDoc(doc(db(X), 'hogares/h1'), { miembros: arrayUnion(X) }));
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

test('bitácora: los miembros agregan entradas firmadas, nadie las cambia ni borra', async () => {
  const entrada = (email) => ({ tipo: 'pago-marcado', texto: 'marcó como pagado «Luz»', por: 'beto', porEmail: email, cuando: serverTimestamp() });
  const r = await assertSucceeds(addDoc(collection(db(B), 'hogares/h1/bitacora'), entrada(B)));
  await assertFails(addDoc(collection(db(B), 'hogares/h1/bitacora'), entrada(A))); // hacerse pasar por otro
  await assertFails(addDoc(collection(db(B), 'hogares/h1/bitacora'), { ...entrada(B), cuando: new Date(2020, 0, 1) })); // fecha inventada
  await assertFails(addDoc(collection(db(X), 'hogares/h1/bitacora'), entrada(X)));
  await assertFails(updateDoc(doc(db(B), 'hogares/h1/bitacora', r.id), { texto: 'otra cosa' }));
  await assertFails(deleteDoc(doc(db(A), 'hogares/h1/bitacora', r.id))); // ni el administrador
  await assertSucceeds(getDocs(query(collection(db(A), 'hogares/h1/bitacora'), orderBy('cuando', 'desc'), limit(30))));
  await assertFails(getDocs(collection(db(X), 'hogares/h1/bitacora')));
});

test('bitácora: un cambio y su entrada se guardan juntos en un lote', async () => {
  const d = db(B);
  const b = writeBatch(d);
  b.set(doc(d, 'hogares/h1/pagos/c1__2026-12'), { conceptoId: 'c1', periodo: '2026-12', monto: 260, nombre: 'Luz', seccion: 'fijos' });
  b.set(doc(collection(d, 'hogares/h1/bitacora')), {
    tipo: 'pago-marcado', texto: 'marcó como pagado «Luz»', conceptoId: 'c1', periodo: '2026-12', monto: 260,
    por: 'beto', porEmail: B, cuando: serverTimestamp(),
  });
  await assertSucceeds(b.commit());
  const b2 = writeBatch(d);
  b2.update(doc(d, 'hogares/h1'), { nombre: 'Casa B' });
  b2.set(doc(collection(d, 'hogares/h1/bitacora')), {
    tipo: 'hogar-renombrado', texto: 'x', por: 'beto', porEmail: B, cuando: serverTimestamp(), extra: 1,
  });
  await assertFails(b2.commit()); // si la entrada no es válida, tampoco se guarda el cambio
});
