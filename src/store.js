// Capa de datos. Dos implementaciones con la misma interfaz:
//  - "nube": Firebase Auth + Firestore (sincroniza en tiempo real y funciona sin internet).
//  - "local": localStorage, para probar la app antes de configurar Firebase.
import { firebaseConfig } from './firebase-config.js';
import { idPago } from './calc.js';

const usarEmulador = import.meta.env.VITE_EMULADOR === '1';
const VISTA = import.meta.env.VITE_VISTA === '1';
export const modo = VISTA ? 'vista' : usarEmulador || firebaseConfig.apiKey ? 'nube' : 'local';

const nombreDe = (u) => u?.displayName || (u?.email || '').split('@')[0] || 'Alguien';

export async function crearBackend() {
  // Vista previa: datos de ejemplo en memoria; Firebase ni siquiera se incluye en esa copia.
  if (import.meta.env.VITE_VISTA === '1') return crearLocal((await import('./vista-demo.js')).datosDemo());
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

function crearLocal(demo = null) {
  const CLAVE = 'presupuesto-local-v1';
  // Con demo, todo vive en memoria y se reinicia al recargar. Sin demo, en localStorage
  // (si el navegador no lo deja usar, también en memoria).
  let memoria = demo ? JSON.stringify(demo.datos) : null;
  const guardado = {
    get() {
      if (demo) return memoria;
      try {
        return localStorage.getItem(CLAVE);
      } catch {
        return memoria;
      }
    },
    set(v) {
      memoria = v;
      if (!demo)
        try {
          localStorage.setItem(CLAVE, v);
        } catch {}
    },
  };
  const leer = () => ({ conceptos: {}, pagos: {}, bitacora: [], ...JSON.parse(guardado.get() || '{}') });
  const escuchas = new Set();
  const emitir = () => escuchas.forEach((f) => f());
  const escribir = (fn, nota) => {
    const d = leer();
    fn(d);
    if (nota) {
      const u = usuario();
      d.bitacora = [{ id: nuevoId(), ...nota, por: u.nombre, porEmail: u.email, cuando: Date.now() }, ...d.bitacora].slice(0, 1000);
    }
    guardado.set(JSON.stringify(d));
    emitir();
  };
  // Otra pestaña del mismo navegador cambió los datos.
  if (!demo) window.addEventListener('storage', (e) => e.key === CLAVE && emitir());
  const suscribir = (f) => {
    escuchas.add(f);
    f();
    return () => escuchas.delete(f);
  };
  const nuevoId = () => Math.random().toString(36).slice(2, 12);
  const conFechas = (x) => ({ ...x, cuando: x.cuando && new Date(x.cuando), actualizado: x.actualizado && new Date(x.actualizado) });

  // Personas y hogar: en la demo hay dos (administrador e invitada) y se puede "ver como" cualquiera.
  const usuarios = demo?.usuarios || { local: { uid: 'local', email: 'local', nombre: 'Tú', verificado: true } };
  let actual = Object.keys(usuarios)[0];
  const usuario = () => usuarios[actual];
  let alUsuario = null;
  const hogar = demo?.hogar || { id: 'local', nombre: 'Este dispositivo', miembros: [] };
  const escuchasHogar = new Set();
  const cambiarHogar = (fn, nota) => {
    fn(hogar);
    escuchasHogar.forEach((f) => f());
    if (nota) escribir(() => {}, nota);
  };
  const firma = () => ({ actualizadoPor: usuario().nombre, actualizado: Date.now() });

  return {
    modo: demo ? 'vista' : 'local',
    alCambiarUsuario(cb) {
      alUsuario = cb;
      cb(usuario());
      return () => (alUsuario = null);
    },
    verComo(id) {
      if (!usuarios[id] || id === actual) return;
      actual = id;
      alUsuario?.(usuario());
    },
    alCambiarHogares(email, cb) {
      const f = () => cb(demo && !hogar.miembros.includes(email) ? [] : [{ ...hogar, miembros: [...hogar.miembros] }]);
      escuchasHogar.add(f);
      f();
      return () => escuchasHogar.delete(f);
    },
    async crearHogar(nombre, email) {
      cambiarHogar((h) => Object.assign(h, { nombre, admin: email, miembros: [email] }));
    },
    async renombrarHogar(_hid, nombre, nota) {
      cambiarHogar((h) => (h.nombre = nombre), nota);
    },
    async agregarMiembro(_hid, email, nota) {
      const e = email.toLowerCase().trim();
      cambiarHogar((h) => !h.miembros.includes(e) && h.miembros.push(e), nota);
    },
    async quitarMiembro(_hid, email, nota) {
      cambiarHogar((h) => (h.miembros = h.miembros.filter((m) => m !== email)), nota);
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
