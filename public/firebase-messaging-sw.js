// Registrado antes do SDK: o clique do FCM só abre links do próprio domínio.
self.addEventListener("notificationclick", (event) => {
  const url = event.notification.data?.url;
  if (!url?.startsWith("https://github.com/")) return;

  event.notification.close();
  event.waitUntil(self.clients.openWindow(url));
});

self.addEventListener("install", () => self.skipWaiting());

importScripts("/config.js", "/notification.js");

importScripts(
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js"
);

importScripts(
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js"
);

firebase.initializeApp(globalThis.firebaseConfig);

firebase.messaging().onBackgroundMessage((payload) =>
  globalThis.showCiNotification(self.registration, payload.data)
);
