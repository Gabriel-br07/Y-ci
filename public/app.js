import { initializeApp } from
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getMessaging,
  isSupported,
  onMessage,
  onRegistered,
  onUnregistered,
  register,
  unregister,
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging.js";

// Escopo em que o SDK registra o service worker por padrão.
const SW_SCOPE = "/firebase-cloud-messaging-push-scope";
const ENABLED_KEY = "y-ci:notificacoes";

const $ = (id) => document.getElementById(id);
const enableButton = $("subscribe");
const disableButton = $("unsubscribe");
const device = $("device");
const fidField = $("fid");

const isApple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = matchMedia("(display-mode: standalone)").matches ||
  navigator.standalone === true;

function status(text) {
  $("output").textContent = text;
}

function showEnabled(fid) {
  device.hidden = !fid;
  fidField.value = fid ?? "";
  enableButton.hidden = Boolean(fid);
  disableButton.hidden = !fid;
}

function explain(error) {
  if (/push service error/i.test(error.message)) {
    return "O navegador não conseguiu falar com o serviço de push.\n" +
      "Nas configurações de privacidade, ative os serviços do Google para " +
      "mensagens push (se houver essa opção), reinicie o navegador e tente de novo.";
  }
  return `Não foi possível concluir: ${error.message}`;
}

if (isApple && !isInstalled) {
  $("ios-help").hidden = false;
}

if (!(await isSupported())) {
  status(isApple && !isInstalled
    ? "Instale o app na Tela de Início para ativar as notificações."
    : "Este navegador não é compatível com notificações push.");
  enableButton.disabled = true;
} else {
  const messaging = getMessaging(initializeApp(globalThis.firebaseConfig));

  const subscribe = () =>
    register(messaging, { vapidKey: globalThis.vapidKey });

  onRegistered(messaging, (installationId) => {
    localStorage.setItem(ENABLED_KEY, "1");
    showEnabled(installationId);
    status("Notificações ativadas neste dispositivo.");
  });

  onUnregistered(messaging, () => {
    localStorage.removeItem(ENABLED_KEY);
    showEnabled(null);
    status("Notificações desativadas neste dispositivo.");
  });

  onMessage(messaging, async ({ data }) => {
    const registration = await navigator.serviceWorker.getRegistration(SW_SCOPE);
    if (registration) await globalThis.showCiNotification(registration, data);
    status(`${data?.title ?? ""}\n${data?.body ?? ""}`);
  });

  enableButton.addEventListener("click", async () => {
    enableButton.disabled = true;
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        status("Permissão não concedida. Libere as notificações nas " +
          "configurações do navegador para este site.");
        return;
      }
      status("Registrando...");
      await subscribe();
    } catch (error) {
      status(explain(error));
    } finally {
      enableButton.disabled = false;
    }
  });

  disableButton.addEventListener("click", async () => {
    try {
      await unregister(messaging);
    } catch (error) {
      status(explain(error));
    }
  });

  // Renova o registro a cada visita, como recomenda a documentação do FCM.
  if (Notification.permission === "granted" && localStorage.getItem(ENABLED_KEY)) {
    subscribe().catch((error) => status(explain(error)));
  }
}

let toastTimer;

function toast(text) {
  const box = $("toast");
  box.textContent = text;
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), 2500);
}

$("copy").addEventListener("click", async () => {
  const id = fidField.value.trim();
  if (!id) return;
  try {
    await navigator.clipboard.writeText(id);
  } catch {
    // Sem permissão para a Clipboard API: copia pela seleção do campo.
    fidField.select();
    if (!document.execCommand("copy")) {
      toast("Não foi possível copiar. Copie o ID selecionado.");
      return;
    }
  }
  toast("✓ ID copiado");
});
