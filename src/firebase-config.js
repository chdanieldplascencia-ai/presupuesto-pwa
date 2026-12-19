// Configuración de tu app web de Firebase.
// Dónde encontrarla: consola de Firebase → ⚙️ Configuración del proyecto → General →
// "Tus apps" → la app web → "Configuración del SDK" → "Config".
//
// Estos valores NO son secretos (Firebase los diseña para ir dentro de la app);
// la protección de los datos la dan las reglas de firestore.rules.
//
// Si apiKey se deja vacío, la app funciona en "modo local": guarda todo solo
// en este navegador y no sincroniza.
export const firebaseConfig = {
  apiKey: 'AIzaSyDn1dhqL1nO6d-JYFemNlCq6opLmR_ZC44',
  authDomain: 'presupuesto-casa-75828.firebaseapp.com',
  projectId: 'presupuesto-casa-75828',
  storageBucket: 'presupuesto-casa-75828.firebasestorage.app',
  messagingSenderId: '516090076817',
  appId: '1:516090076817:web:6d1a2b40dbaeadec0fa930',
};
