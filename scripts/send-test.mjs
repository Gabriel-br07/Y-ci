// Envio REAL de uma notificação de teste, com o mesmo script do workflow.
// Uso: node scripts/send-test.mjs /caminho/chave-ci-notifier.json
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const keyPath = process.argv[2];
if (!keyPath) {
  console.error("Uso: node scripts/send-test.mjs /caminho/chave-ci-notifier.json");
  process.exit(2);
}

let fid = process.env.FCM_FIDS?.trim();
if (!fid) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  fid = (await prompt.question("ID (FID) do dispositivo de teste: ")).trim();
  prompt.close();
}
// Um único dispositivo: o teste não deve alcançar outras pessoas.
if (!/^[\w-]+$/.test(fid)) {
  console.error("Informe exatamente um ID de dispositivo.");
  process.exit(2);
}

const workflow = readFileSync(
  new URL("../.github/workflows/notify-fcm.yml", import.meta.url), "utf8");
const script = workflow.split("run: |\n")[1].replace(/^ {10}/gm, "");

const { status, stdout } = spawnSync(process.execPath, ["-"], {
  input: script,
  encoding: "utf8",
  stdio: ["pipe", "pipe", "inherit"],
  env: {
    ...process.env,
    SERVICE_ACCOUNT: readFileSync(keyPath, "utf8"),
    FIDS: fid,
    REPO: "Gabriel-br07/Y-ci",
    PR: "0",
    LINT: "success",
    TESTS: "success",
    BUILD: "success",
    GITHUB_STEP_SUMMARY: "",
  },
});
process.stdout.write(stdout);
// O workflow nunca falha; aqui o código de saída precisa refletir o resultado.
process.exit(status === 0 && stdout.includes("1 de 1") ? 0 : 1);
