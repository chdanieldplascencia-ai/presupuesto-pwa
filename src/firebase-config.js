// Configuración de tu app web de Firebase.
// Dónde encontrarla: consola de Firebase → ⚙️ Configuración del proyecto → General →
// "Tus apps" → la app web → "Configuración del SDK" → "Config".
//
// Estos valores NO son secretos (Firebase los diseña para ir dentro de la app);
// la protección de los datos la dan las reglas de firestore.rules.
//
// Mientras apiKey esté vacío, la app funciona en "modo local": guarda todo solo
// en este navegador y no sincroniza.
export const firebaseConfig = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};
