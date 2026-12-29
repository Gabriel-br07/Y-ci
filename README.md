# Y-ci

Workflow reutilizável que comenta no PR o resultado de lint, testes e build e menciona o responsável.

## Como usar

No workflow do repositório chamador, disparado por `pull_request`:

```yaml
jobs:
  # ... jobs lint, tests e build

  notify:
    needs: [lint, tests, build]
    if: ${{ always() && github.event_name == 'pull_request' }}
    permissions:
      pull-requests: write
    uses: Gabriel-br07/Y-ci/.github/workflows/notify.yml@<SHA-do-commit>
    with:
      lint: ${{ needs.lint.result }}
      tests: ${{ needs.tests.result }}
      build: ${{ needs.build.result }}
      manager: login-do-responsavel
```

- `always()` é obrigatório: sem ele o GitHub pula o `notify` quando um job anterior falha.
- `permissions` é obrigatório quando o token padrão do repositório é somente leitura.
  O workflow chamado não consegue ter mais permissão do que o job chamador concede.

## Push nos dispositivos (Firebase Cloud Messaging)

`notify-fcm.yml` é independente do comentário no PR: não usa `pull-requests: write`
e uma falha no envio não reprova o CI.

1. Em cada dispositivo, abra <https://ycatu-ci.web.app>, toque em **Ativar notificações**
   e copie o ID. No iPhone/iPad, antes adicione o site à Tela de Início.
2. No repositório **chamador**, crie os secrets:
   - `FCM_SERVICE_ACCOUNT`: JSON da conta `ci-notifier`
     (`gh secret set FCM_SERVICE_ACCOUNT -R dono/repo < chave.json`);
   - `FCM_FIDS`: os IDs autorizados, um por linha.
3. Adicione o job ao workflow chamador:

```yaml
  notify-push:
    needs: [lint, tests, build]
    if: ${{ always() && github.event_name == 'pull_request' }}
    permissions: {}
    uses: Gabriel-br07/Y-ci/.github/workflows/notify-fcm.yml@<SHA-do-commit>
    with:
      lint: ${{ needs.lint.result }}
      tests: ${{ needs.tests.result }}
      build: ${{ needs.build.result }}
      author: Gabriel-br07
    secrets:
      FCM_SERVICE_ACCOUNT: ${{ secrets.FCM_SERVICE_ACCOUNT }}
      FCM_FIDS: ${{ secrets.FCM_FIDS }}
```

Só quem tem o ID em `FCM_FIDS` recebe: abrir a página não autoriza ninguém.
Para remover um dispositivo, desative na página e apague o ID do secret.
PRs vindos de fork não recebem secrets, então não geram push.

Testes (simulados): `node --test tests/*.test.mjs`

Envio real para um único dispositivo de teste (o comando pede o ID; mantenha a chave fora do repositório):

```bash
node scripts/send-test.mjs /caminho/chave-ci-notifier.json
```

## Quando o push e o e-mail são enviados

Por padrão, **só quando lint, testes e build passam**. Para também avisar falhas e
cancelamentos, adicione `only-success: false` no `with:` do job chamador.

## Quantidade dinâmica de validações (`checks-json`)

`notify-email.yml` e `notify-fcm.yml` aceitam um objeto `{"nome": "resultado"}` no input
`checks-json`, no lugar de `lint`, `tests` e `build`:

```yaml
  notify-email:
    needs: [unit, api, infra]
    if: ${{ always() && github.event_name == 'pull_request' }}
    permissions: {}
    uses: Gabriel-br07/Y-ci/.github/workflows/notify-email.yml@<SHA-do-commit>
    with:
      only-success: false
      checks-json: >-
        {
          "Testes unitários": "${{ needs.unit.result }}",
          "API": "${{ needs.api.result }}",
          "Infra": "${{ needs.infra.result }}"
        }
    secrets:
      RESEND_API_KEY: ${{ secrets.RESEND_API_KEY }}
      EMAIL_TO: ${{ secrets.EMAIL_TO }}
      EMAIL_FROM: ${{ secrets.EMAIL_FROM }}
```

- De 1 a 50 validações, nomes de até 100 caracteres (no exemplo acima, sem aspas nem barra invertida).
- Resultados aceitos: `success`, `failure`, `cancelled` e `skipped`.
- Com `checks-json` preenchido, `lint`, `tests` e `build` são ignorados.
- JSON inválido: nada é enviado e a execução mostra um aviso, sem reprovar o CI.
- Com `only-success` (padrão), um job **pulado** também impede o envio.
- Os nomes aparecem no e-mail e no push: não use informação sigilosa neles.
- O push mostra até 8 validações, com as que falharam primeiro; o e-mail mostra todas.

## E-mail (Resend)

`notify-email.yml` envia o resultado por e-mail, sem permissões no GitHub e sem reprovar o CI.

Secrets no repositório **chamador**:

- `RESEND_API_KEY`: chave do Resend, só com permissão de envio;
- `EMAIL_TO`: destinatários, separados por vírgula ou um por linha;
- `EMAIL_FROM` (opcional): remetente em um domínio verificado no Resend. Sem domínio
  verificado, o Resend só entrega para o e-mail da própria conta.

```yaml
  notify-email:
    needs: [lint, tests, build]
    if: ${{ always() && github.event_name == 'pull_request' }}
    permissions: {}
    uses: Gabriel-br07/Y-ci/.github/workflows/notify-email.yml@<SHA-do-commit>
    with:
      lint: ${{ needs.lint.result }}
      tests: ${{ needs.tests.result }}
      build: ${{ needs.build.result }}
      author: Gabriel-br07
    secrets:
      RESEND_API_KEY: ${{ secrets.RESEND_API_KEY }}
      EMAIL_TO: ${{ secrets.EMAIL_TO }}
      EMAIL_FROM: ${{ secrets.EMAIL_FROM }}
```

A animação do topo é `public/email/orbit.gif`, servida pelo Hosting (publique antes de
enviar). Para regerar: `node scripts/build-email-gif.mjs`.

O plano gratuito permite 100 e-mails por dia e 3.000 por mês, contando cada destinatário.

## Comportamento do comentário no PR

- Um novo comentário só é publicado quando algum resultado muda.
- Em PR de fork o token é somente leitura: o relatório vai para o resumo da execução,
  sem comentário e sem menção.
