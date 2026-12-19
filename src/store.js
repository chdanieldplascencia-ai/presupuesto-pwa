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
    async renombrarHogar(hid, nombre) {
      await F.updateDoc(ref('hogares', hid), { nombre });
    },
    async agregarMiembro(hid, email) {
      await F.updateDoc(ref('hogares', hid), { miembros: F.arrayUnion(email.toLowerCase().trim()) });
    },
    async quitarMiembro(hid, email) {
      await F.updateDoc(ref('hogares', hid), { miembros: F.arrayRemove(email) });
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
    async guardarConcepto(hid, c) {
      const { id, ...datos } = c;
      const r = id ? ref('hogares', hid, 'conceptos', id) : F.doc(col('hogares', hid, 'conceptos'));
      await F.setDoc(r, { ...datos, ...firma() });
    },
    async borrarConcepto(hid, id) {
      await F.deleteDoc(ref('hogares', hid, 'conceptos', id));
    },
    async guardarVarios(hid, lista) {
      for (let i = 0; i < lista.length; i += 400) {
        const b = F.writeBatch(db);
        for (const c of lista.slice(i, i + 400)) b.set(F.doc(col('hogares', hid, 'conceptos')), { ...c, ...firma() });
        await b.commit();
      }
    },

    // --- pagos marcados (por periodo)
    alCambiarPagos(hid, periodos, cb, onError) {
      const q = F.query(col('hogares', hid, 'pagos'), F.where('periodo', 'in', periodos));
      return F.onSnapshot(q, (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), onError);
    },
    async marcarPago(hid, conceptoId, periodo, pagado, monto) {
      const r = ref('hogares', hid, 'pagos', idPago(conceptoId, periodo));
      if (pagado) await F.setDoc(r, { conceptoId, periodo, monto, ...firma() });
      else await F.deleteDoc(r);
    },
  };
}

// ------------------------------------------------------------------ local

function crearLocal() {
  const CLAVE = 'presupuesto-local-v1';
  const leer = () => JSON.parse(localStorage.getItem(CLAVE) || '{"conceptos":{},"pagos":{}}');
  const escuchas = new Set();
  const emitir = () => escuchas.forEach((f) => f());
  const escribir = (fn) => {
    const d = leer();
    fn(d);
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
    async guardarConcepto(_hid, c) {
      const { id, ...datos } = c;
      escribir((d) => (d.conceptos[id || nuevoId()] = { ...datos, ...firma() }));
    },
    async borrarConcepto(_hid, id) {
      escribir((d) => delete d.conceptos[id]);
    },
    async guardarVarios(_hid, lista) {
      escribir((d) => lista.forEach((c) => (d.conceptos[nuevoId()] = { ...c, ...firma() })));
    },
    alCambiarPagos(_hid, periodos, cb) {
      return suscribir(() =>
        cb(
          Object.entries(leer().pagos)
            .filter(([, p]) => periodos.includes(p.periodo))
            .map(([id, p]) => ({ id, ...p })),
        ),
      );
    },
    async marcarPago(_hid, conceptoId, periodo, pagado, monto) {
      escribir((d) => {
        const id = idPago(conceptoId, periodo);
        if (pagado) d.pagos[id] = { conceptoId, periodo, monto, ...firma() };
        else delete d.pagos[id];
      });
    },
    async salir() {},
  };
}
