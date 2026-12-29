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

const sentAny = (out) => out.includes("SENT ");
const dynamic = JSON.stringify(
  { "Guarda": "success", "Funções": "failure", "Esquema": "cancelled", "Infra": "skipped" });

test("checks-json gera uma linha por validação e substitui os inputs fixos", () => {
  const out = run({ CHECKS_JSON: dynamic, LINT: "", TESTS: "", BUILD: "" });
  const shown = messages(out)[0].data.body;
  for (const line of ["Guarda: passou", "Funções: falhou", "Esquema: cancelado", "Infra: pulado"]) {
    assert.ok(shown.includes(line), line);
  }
  assert.doesNotMatch(shown, /Lint/);
  assert.match(messages(out)[0].data.title, /falhou/);
});

test("only-success vale para checks-json", () => {
  assert.equal(sentAny(run({ CHECKS_JSON: dynamic, ONLY_SUCCESS: "true" })), false);
  assert.equal(sentAny(run({ CHECKS_JSON: '{"A":"skipped"}', ONLY_SUCCESS: "true" })), false);
  assert.equal(sentAny(run({ CHECKS_JSON: '{"A":"success"}', ONLY_SUCCESS: "true" })), true);
  assert.equal(sentAny(run({ CHECKS_JSON: dynamic, ONLY_SUCCESS: "false" })), true);
});

test("checks-json inválido: avisa, não envia e não repete o conteúdo", () => {
  const invalid = [
    "{segredo", "[]", "{}", "null", '"segredo"', '{"segredo":"ok"}', '{"segredo":["success"]}',
    '{"segredo":{"result":"success"}}', '{" ":"success"}', '{"a\\nsegredo":"success"}',
    JSON.stringify({ ["segredo".repeat(20)]: "success" }),
    JSON.stringify(Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`segredo${i}`, "success"]))),
  ];
  for (const value of invalid) {
    const out = run({ CHECKS_JSON: value });
    assert.match(out, /::warning::.*checks-json/, value);
    assert.equal(sentAny(out), false, value);
    assert.doesNotMatch(out, /segredo/, value);
  }
  assert.match(run({ BUILD: "" }), /informe checks-json ou lint, tests e build/);
});

test("com muitas validações o push mostra as falhas primeiro e resume o resto", () => {
  const checks = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [`Check ${i} ${"x".repeat(80)}`, i === 49 ? "failure" : "success"]));
  const { data } = messages(run({ CHECKS_JSON: JSON.stringify(checks) }))[0];
  assert.match(data.body.split("\n")[1], /^Check 49 .*: falhou$/);
  assert.match(data.body, /e mais 42/);
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 4000);
});
