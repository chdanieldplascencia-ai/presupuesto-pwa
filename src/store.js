// Capa de datos. Dos implementaciones con la misma interfaz:
//  - "nube": Firebase Auth + Firestore (sincroniza en tiempo real y funciona sin internet).
//  - "local": localStorage, para probar la app antes de configurar Firebase.
import { firebaseConfig } from './firebase-config.js';
import { idPago } from './calc.js';

const usarEmulador = import.meta.env.VITE_EMULADOR === '1';
export const modo = usarEmulador || firebaseConfig.apiKey ? 'nube' : 'local';

const nombreDe = (u) => u?.displayName || (u?.email || '').split('@')[0] || 'Alguien';

export async function crearBackend() {
  return modo === 'nube' ? crearNube() : crearLocal();
}

// ------------------------------------------------------------------ nube

async function crearNube() {
  const { initializeApp } = await import('firebase/app');
  const A = await import('firebase/auth');
  const F = await import('firebase/firestore');

  const cfg = usarEmulador
    ? { apiKey: 'demo-key', projectId: 'demo-presupuesto', authDomain: 'localhost', appId: 'demo' }
    : firebaseConfig;
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  auth.languageCode = 'es';
  const db = F.initializeFirestore(app, {
    localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
  });
  if (usarEmulador) {
    A.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    F.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }

  const col = (...ruta) => F.collection(db, ...ruta);
  const ref = (...ruta) => F.doc(db, ...ruta);
  const firma = () => ({
    actualizadoPor: nombreDe(auth.currentUser),
    actualizado: F.serverTimestamp(),
  });
  const conMeta = (snap) => ({ pendiente: snap.metadata.hasPendingWrites, cache: snap.metadata.fromCache });
  // Fechas del servidor: mientras la escritura no llega, se usa la hora estimada del teléfono.
  const aFecha = (v) => (v?.toDate ? v.toDate() : v ? new Date(v) : null);
  const datos = (d) => {
    const x = d.data({ serverTimestamps: 'estimate' });
    for (const k of ['cuando', 'actualizado']) if (k in x) x[k] = aFecha(x[k]);
    return x;
  };
  async function lote(fn, hid, nota) {
    const b = F.writeBatch(db);
    fn(b);
    if (nota) {
      const u = auth.currentUser;
      b.set(F.doc(col('hogares', hid, 'bitacora')), {
        ...nota,
        por: nombreDe(u),
        porEmail: (u.email || '').toLowerCase(),
        cuando: F.serverTimestamp(),
      });
    }
    await b.commit();
  }

  return {
    modo: 'nube',

    // --- sesión
    alCambiarUsuario(cb) {
      return A.onAuthStateChanged(auth, (u) =>
        cb(u ? { uid: u.uid, email: (u.email || '').toLowerCase(), nombre: nombreDe(u), verificado: u.emailVerified } : null),
      );
    },
    async entrarGoogle() {
      await A.signInWithPopup(auth, new A.GoogleAuthProvider());
    },
    async entrarCorreo(email, pass) {
      await A.signInWithEmailAndPassword(auth, email, pass);
    },
    async registrarCorreo(email, pass, nombre) {
      const { user } = await A.createUserWithEmailAndPassword(auth, email, pass);
      if (nombre) await A.updateProfile(user, { displayName: nombre });
      await A.sendEmailVerification(user);
    },
    async reenviarVerificacion() {
      await A.sendEmailVerification(auth.currentUser);
    },
    async recargarUsuario() {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true); // para que las reglas vean el correo verificado
      const u = auth.currentUser;
      return { uid: u.uid, email: (u.email || '').toLowerCase(), nombre: nombreDe(u), verificado: u.emailVerified };
    },
    async restablecer(email) {
      await A.sendPasswordResetEmail(auth, email);
    },
    async salir() {
      await A.signOut(auth);
    },

    // --- hogar (el espacio compartido por la pareja)
    alCambiarHogares(email, cb, onError) {
      const q = F.query(col('hogares'), F.where('miembros', 'array-contains', email));
      // pendiente = creado en este teléfono y aún no confirmado por el servidor.
      return F.onSnapshot(
        q,
        { includeMetadataChanges: true },
        (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data(), pendiente: d.metadata.hasPendingWrites }))),
        onError,
      );
    },
    async crearHogar(nombre, email) {
      await F.addDoc(col('hogares'), { nombre, admin: email, miembros: [email], creado: F.serverTimestamp() });
    },
    // Cada cambio se escribe junto con su entrada de bitácora en un solo lote:
    // o se guardan los dos o ninguno (también sin internet).
    async renombrarHogar(hid, nombre, nota) {
      await lote((b) => b.update(ref('hogares', hid), { nombre }), hid, nota);
    },
    async agregarMiembro(hid, email, nota) {
      await lote((b) => b.update(ref('hogares', hid), { miembros: F.arrayUnion(email.toLowerCase().trim()) }), hid, nota);
    },
    async quitarMiembro(hid, email, nota) {
      await lote((b) => b.update(ref('hogares', hid), { miembros: F.arrayRemove(email) }), hid, nota);
    },

    // --- conceptos del presupuesto
    alCambiarConceptos(hid, cb, onError) {
      return F.onSnapshot(
        col('hogares', hid, 'conceptos'),
        { includeMetadataChanges: true },
        (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() })), conMeta(s)),
        onError,
      );
    },
    async guardarConcepto(hid, c, nota) {
      const { id, ...datos } = c;
      const r = id ? ref('hogares', hid, 'conceptos', id) : F.doc(col('hogares', hid, 'conceptos'));
      await lote((b) => b.set(r, { ...datos, ...firma() }), hid, nota && { ...nota, conceptoId: r.id });
    },
    async borrarConcepto(hid, id, nota) {
      await lote((b) => b.delete(ref('hogares', hid, 'conceptos', id)), hid, nota && { ...nota, conceptoId: id });
    },
    async importar(hid, lista, borrarIds, nota) {
      const ops = [
        ...borrarIds.map((id) => (b) => b.delete(ref('hogares', hid, 'conceptos', id))),
        ...lista.map((c) => (b) => b.set(F.doc(col('hogares', hid, 'conceptos')), { ...c, ...firma() })),
      ];
      for (let i = 0; i < ops.length; i += 400) {
        const ultimo = i + 400 >= ops.length;
        await lote((b) => ops.slice(i, i + 400).forEach((op) => op(b)), hid, ultimo ? nota : null);
      }
    },

    // --- pagos marcados (por periodo)
    alCambiarPagos(hid, periodos, cb, onError) {
      const q = F.query(col('hogares', hid, 'pagos'), F.where('periodo', 'in', periodos));
      return F.onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...datos(d) }))), onError);
    },
    async marcarPago(hid, pago, pagado, nota) {
      const r = ref('hogares', hid, 'pagos', idPago(pago.conceptoId, pago.periodo));
      await lote((b) => (pagado ? b.set(r, { ...pago, ...firma() }) : b.delete(r)), hid, nota && {
        ...nota,
        conceptoId: pago.conceptoId,
        periodo: pago.periodo,
        monto: pago.monto,
      });
    },
    async obtenerPagos(hid) {
      const s = await F.getDocs(col('hogares', hid, 'pagos'));
      return s.docs.map((d) => ({ id: d.id, ...datos(d) }));
    },

    // --- bitácora (solo se agregan entradas; nadie puede editarlas ni borrarlas)
    alCambiarBitacora(hid, limite, cb, onError) {
      const q = F.query(col('hogares', hid, 'bitacora'), F.orderBy('cuando', 'desc'), F.limit(limite));
      return F.onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...datos(d) })), s.size >= limite), onError);
    },
    async obtenerBitacora(hid) {
      const s = await F.getDocs(F.query(col('hogares', hid, 'bitacora'), F.orderBy('cuando', 'desc')));
      return s.docs.map((d) => ({ id: d.id, ...datos(d) }));
    },
  };
}

// ------------------------------------------------------------------ local

function crearLocal() {
  const CLAVE = 'presupuesto-local-v1';
  const leer = () => ({ conceptos: {}, pagos: {}, bitacora: [], ...JSON.parse(localStorage.getItem(CLAVE) || '{}') });
  const escuchas = new Set();
  const emitir = () => escuchas.forEach((f) => f());
  const escribir = (fn, nota) => {
    const d = leer();
    fn(d);
    if (nota) d.bitacora = [{ id: nuevoId(), ...nota, por: 'Tú', cuando: Date.now() }, ...d.bitacora].slice(0, 1000);
    localStorage.setItem(CLAVE, JSON.stringify(d));
    emitir();
  };
  // Otra pestaña del mismo navegador cambió los datos.
  window.addEventListener('storage', (e) => e.key === CLAVE && emitir());
  const suscribir = (f) => {
    escuchas.add(f);
    f();
    return () => escuchas.delete(f);
  };
  const nuevoId = () => Math.random().toString(36).slice(2, 12);
  const firma = () => ({ actualizadoPor: 'Tú', actualizado: Date.now() });
  const conFechas = (x) => ({ ...x, cuando: x.cuando && new Date(x.cuando), actualizado: x.actualizado && new Date(x.actualizado) });

  return {
    modo: 'local',
    alCambiarUsuario(cb) {
      cb({ uid: 'local', email: 'local', nombre: 'Tú', verificado: true });
      return () => {};
    },
    alCambiarHogares(_email, cb) {
      cb([{ id: 'local', nombre: 'Este dispositivo', miembros: [] }]);
      return () => {};
    },
    alCambiarConceptos(_hid, cb) {
      return suscribir(() => cb(Object.entries(leer().conceptos).map(([id, c]) => ({ id, ...c })), {}));
    },
    async guardarConcepto(_hid, c, nota) {
      const { id, ...datos } = c;
      const cid = id || nuevoId();
      escribir((d) => (d.conceptos[cid] = { ...datos, ...firma() }), nota && { ...nota, conceptoId: cid });
    },
    async borrarConcepto(_hid, id, nota) {
      escribir((d) => delete d.conceptos[id], nota && { ...nota, conceptoId: id });
    },
    async importar(_hid, lista, borrarIds, nota) {
      escribir((d) => {
        borrarIds.forEach((id) => delete d.conceptos[id]);
        lista.forEach((c) => (d.conceptos[nuevoId()] = { ...c, ...firma() }));
      }, nota);
    },
    alCambiarPagos(_hid, periodos, cb) {
      return suscribir(() =>
        cb(
          Object.entries(leer().pagos)
            .filter(([, p]) => periodos.includes(p.periodo))
            .map(([id, p]) => conFechas({ id, ...p })),
        ),
      );
    },
    async marcarPago(_hid, pago, pagado, nota) {
      escribir(
        (d) => {
          const id = idPago(pago.conceptoId, pago.periodo);
          if (pagado) d.pagos[id] = { ...pago, ...firma() };
          else delete d.pagos[id];
        },
        nota && { ...nota, conceptoId: pago.conceptoId, periodo: pago.periodo, monto: pago.monto },
      );
    },
    async obtenerPagos() {
      return Object.entries(leer().pagos).map(([id, p]) => conFechas({ id, ...p }));
    },
    alCambiarBitacora(_hid, limite, cb) {
      return suscribir(() => {
        const b = leer().bitacora;
        cb(b.slice(0, limite).map(conFechas), b.length > limite);
      });
    },
    async obtenerBitacora() {
      return leer().bitacora.map(conFechas);
    },
    async salir() {},
  };
}
