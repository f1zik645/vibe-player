// firebase.js
const { initializeApp } = require('firebase/app');
const { getDatabase, ref, set, onValue, push, remove, update } = require('firebase/database');

const firebaseConfig = {
  apiKey: "AIzaSyDgyx-KJ1Hk5HVEK25DT2yyfPPwM5F8aSY",
  authDomain: "vibe-player-multiplayer.firebaseapp.com",
  projectId: "vibe-player-multiplayer",
  storageBucket: "vibe-player-multiplayer.firebasestorage.app",
  messagingSenderId: "979403629253",
  appId: "1:979403629253:web:57b91a6bb03c54100346ac",
  // Добавляем databaseURL вручную для Realtime Database
  databaseURL: "https://vibe-player-multiplayer-default-rtdb.firebaseio.com"
};

// Инициализируем Firebase
const app = initializeApp(firebaseConfig);
const db = getDatabase(app);

// Экспортируем только то, что нужно для main.js
module.exports = { db, ref, set, onValue, push, remove, update };