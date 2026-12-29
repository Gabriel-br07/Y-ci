// Teste simulado do service worker, sem navegador e sem o SDK real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createContext, runInContext } from "node:vm";

const read = (file) =>
  readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");

function load() {
  const listeners = {};
  const shown = [];
  const opened = [];
  let background;
  const context = createContext({
    self: {
      addEventListener: (type, handler) => { listeners[type] = handler; },
      registration: { showNotification: async (...args) => shown.push(args) },
      clients: { openWindow: async (url) => opened.push(url) },
      skipWaiting() {},
    },
    firebase: {
      initializeApp() {},
      messaging: () => ({ onBackgroundMessage: (handler) => { background = handler; } }),
    },
    importScripts: (...urls) => urls
      .filter((url) => url === "/notification.js")
      .forEach(() => runInContext(read("notification.js"), context)),
  });
  runInContext(read("firebase-messaging-sw.js"), context);
  return { listeners, shown, opened, background: () => background };
}

const click = (url) => ({
  notification: { data: { url }, close() {} },
  waitUntil: (promise) => promise,
});

test("mensagem em segundo plano vira notificação", async () => {
  const sw = load();
  await sw.background()({ data: { title: "T", body: "B", url: "u", tag: "r#1" } });
  assert.equal(sw.shown[0][0], "T");
  assert.equal(sw.shown[0][1].tag, "r#1");
  assert.equal(sw.shown[0][1].data.url, "u");
});

test("clique abre somente links do GitHub", () => {
  const sw = load();
  sw.listeners.notificationclick(click("https://github.com/o/r/pull/1"));
  sw.listeners.notificationclick(click("https://github.com.evil.example/"));
  sw.listeners.notificationclick(click(undefined));
  assert.deepEqual(sw.opened, ["https://github.com/o/r/pull/1"]);
});
