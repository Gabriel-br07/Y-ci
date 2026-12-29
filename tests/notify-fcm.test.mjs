// Teste simulado: executa o script do workflow com o fetch trocado. Nada é enviado.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(
  new URL("../.github/workflows/notify-fcm.yml", import.meta.url), "utf8");
const script = workflow.split("run: |\n")[1].replace(/^ {10}/gm, "");

const dir = mkdtempSync(join(tmpdir(), "y-ci-"));
writeFileSync(join(dir, "send.cjs"), script);
writeFileSync(join(dir, "mock.cjs"), `
globalThis.fetch = async (url, options) => {
  if (url.includes("oauth2")) {
    return Response.json({ access_token: "t" }, { status: Number(process.env.AUTH_STATUS ?? 200) });
  }
  const { message } = JSON.parse(options.body);
  console.log("SENT " + JSON.stringify({ ...message, fid: undefined }));
  if (message.fid === "gone") {
    return Response.json({ error: { details: [{ errorCode: "UNREGISTERED" }] } }, { status: 404 });
  }
  if (message.fid === "offline") throw new TypeError("network");
  return Response.json({ name: "ok" });
};`);

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const account = JSON.stringify(
  { project_id: "p", client_email: "a@b", private_key: privateKey });

// execFileSync lança se o código de saída não for 0.
const run = (env) => execFileSync(
  process.execPath, ["--require", join(dir, "mock.cjs"), join(dir, "send.cjs")],
  {
    encoding: "utf8",
    env: {
      SERVICE_ACCOUNT: account, FIDS: "a", REPO: "org/repo", PR: "7",
      LINT: "success", TESTS: "success", BUILD: "success", ...env,
    },
  });

const messages = (out) =>
  [...out.matchAll(/^SENT (.*)$/gm)].map(([, json]) => JSON.parse(json));

test("envia só data para vários dispositivos, sem repetidos", () => {
  const out = run({ FIDS: "a, b\nc\na" });
  assert.equal(messages(out).length, 3);
  assert.equal(messages(out)[0].notification, undefined);
  assert.equal(messages(out)[0].data.url, "https://github.com/org/repo/pull/7");
  assert.match(out, /3 de 3/);
});

test("título reflete falha, cancelamento, sucesso e job pulado", () => {
  const title = (env) => messages(run(env))[0].data.title;
  assert.match(title({}), /passou/);
  assert.match(title({ TESTS: "failure", BUILD: "cancelled" }), /falhou/);
  assert.match(title({ BUILD: "cancelled" }), /cancelado/);
  assert.match(title({ BUILD: "skipped" }), /Verificar/);
});

test("um dispositivo com erro não impede os outros", () => {
  const out = run({ FIDS: "gone,offline,ok" });
  assert.match(out, /Dispositivo 1: não está mais registrado/);
  assert.match(out, /Dispositivo 2: falha no envio \(TypeError\)/);
  assert.match(out, /1 de 3/);
});

test("sem secrets, JSON inválido ou autenticação recusada: avisa e sai com 0", () => {
  assert.match(run({ FIDS: "" }), /::warning::Push não enviado/);
  const invalid = run({ SERVICE_ACCOUNT: "segredo-invalido" });
  assert.match(invalid, /não é um JSON válido/);
  assert.doesNotMatch(invalid, /segredo/);
  assert.match(run({ AUTH_STATUS: "401" }), /autenticação recusada \(HTTP 401\)/);
});

test("garantias de segurança do workflow", () => {
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.doesNotMatch(workflow, /:\s*write\b/);
  // Sem checkout nem actions de terceiros: nenhum código do PR é executado.
  assert.doesNotMatch(workflow, /^\s*(- )?uses:/m);
  // Valores entram só por env, nunca interpolados no script.
  assert.doesNotMatch(script, /\$\{\{/);
  assert.deepEqual(
    [...new Set([...workflow.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]))],
    ["FCM_SERVICE_ACCOUNT", "FCM_FIDS"]);
  assert.match(workflow, /user\.login == inputs\.author/);
  assert.match(workflow, /default: Gabriel-br07/);
  assert.match(workflow, /continue-on-error: true/);
  // Por padrão, só notifica quando as três validações passam.
  assert.match(workflow, /only-success:[\s\S]*?default: true/);
  for (const name of ["lint", "tests", "build"]) {
    assert.ok(workflow.includes(`inputs.${name} == 'success'`));
  }
});
