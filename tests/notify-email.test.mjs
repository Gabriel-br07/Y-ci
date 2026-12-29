// Teste simulado: executa o script do workflow com o fetch trocado. Nada é enviado.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const workflow = readFileSync(
  new URL("../.github/workflows/notify-email.yml", import.meta.url), "utf8");
const script = workflow.split("run: |\n")[1].replace(/^ {10}/gm, "");

const dir = mkdtempSync(join(tmpdir(), "y-ci-"));
writeFileSync(join(dir, "send.cjs"), script);
writeFileSync(join(dir, "mock.cjs"), `
globalThis.fetch = async (url, options) => {
  console.log("SENT " + JSON.stringify({ url, headers: options.headers, body: JSON.parse(options.body) }));
  if (process.env.MODE === "offline") throw new TypeError("network");
  if (process.env.MODE === "403") {
    return Response.json({ name: "validation_error", message: "gestor@exemplo.com" }, { status: 403 });
  }
  return Response.json({ id: "1" });
};`);

// execFileSync lança se o código de saída não for 0.
const run = (env) => execFileSync(
  process.execPath, ["--require", join(dir, "mock.cjs"), join(dir, "send.cjs")],
  {
    encoding: "utf8",
    env: {
      RESEND_API_KEY: "chave", EMAIL_TO: "a@exemplo.com", REPO: "org/repo", PR: "7",
      LINT: "success", TESTS: "success", BUILD: "success", ...env,
    },
  });

const sent = (out) => JSON.parse(out.match(/^SENT (.*)$/m)[1]);

test("envia HTML e texto com o link do PR, sem destinatários repetidos", () => {
  const out = run({ EMAIL_TO: "a@exemplo.com, b@exemplo.com\na@exemplo.com" });
  const { headers, body } = sent(out);
  assert.equal(headers["user-agent"], "y-ci-notify");
  assert.deepEqual(body.to, ["a@exemplo.com", "b@exemplo.com"]);
  assert.match(body.from, /onboarding@resend\.dev/);
  assert.match(body.text, /https:\/\/github\.com\/org\/repo\/pull\/7/);
  assert.match(body.html, /href="https:\/\/github\.com\/org\/repo\/pull\/7"/);
  assert.match(body.html, /passou/);
  // A imagem precisa ser HTTPS e existir no que o Hosting publica.
  for (const [, file] of body.html.matchAll(/https:\/\/ycatu-ci\.web\.app\/(email\/[\w.]+)/g)) {
    assert.ok(readFileSync(new URL(`../public/${file}`, import.meta.url)).length > 0);
  }
  assert.match(body.html, /<img src="https:\/\/ycatu-ci\.web\.app\/email\/orbit\.gif"[^>]* alt=""/);
  assert.match(body.text, /Lint: passou/);
  assert.match(out, /2 destinatário/);
});

test("assunto reflete o resultado e EMAIL_FROM substitui o remetente", () => {
  const body = sent(run({ TESTS: "failure", EMAIL_FROM: "ci@exemplo.com" })).body;
  assert.match(body.subject, /falhou · PR #7 · org\/repo/);
  assert.equal(body.from, "ci@exemplo.com");
});

test("sem secrets, erro do Resend ou de rede: avisa, sai com 0 e não expõe dados", () => {
  assert.match(run({ EMAIL_TO: "" }), /::warning::E-mail não enviado/);
  const refused = run({ MODE: "403" }).split("\n").filter((l) => l.startsWith("::"));
  assert.match(refused[0], /HTTP 403 validation_error/);
  assert.doesNotMatch(refused[0], /@/);
  assert.match(run({ MODE: "offline" }), /TypeError/);
});

test("valores são escapados no HTML", () => {
  const { html } = sent(run({ LINT: "<img src=x>" })).body;
  assert.doesNotMatch(html, /<img src=x>/);
  assert.match(html, /&#60;img/);
});

test("garantias de segurança do workflow", () => {
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.doesNotMatch(workflow, /^\s*(- )?uses:/m);
  assert.doesNotMatch(script, /\$\{\{/);
  assert.match(workflow, /user\.login == inputs\.author/);
  assert.match(workflow, /continue-on-error: true/);
  // Por padrão, só notifica quando as três validações passam.
  assert.match(workflow, /only-success:[\s\S]*?default: true/);
  for (const name of ["lint", "tests", "build"]) {
    assert.ok(workflow.includes(`inputs.${name} == 'success'`));
  }
});
