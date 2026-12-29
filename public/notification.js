// Usado pela página (primeiro plano) e pelo service worker (segundo plano).
globalThis.showCiNotification = (registration, data = {}) =>
  registration.showNotification(data.title ?? "Y-ci", {
    body: data.body ?? "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: data.tag ?? "y-ci",
    renotify: true,
    data: { url: data.url },
  });
