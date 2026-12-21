# Mural HDL

O blog interno das entregas da HDL, dentro da Central (menu **Equipe › Mural**). As entregas chegam sozinhas do GitHub e o time acompanha, curte, elogia, comenta e destaca as super entregas, sem abrir o GitHub. **Equipe › Perfis** mostra todo mundo da HDL, com o perfil público de cada pessoa e a vitrine de super entregas dela.

## O que vira entrega

| No GitHub | No Mural |
|---|---|
| PR mergeado | Uma entrega com título, descrição, `+linhas −linhas`, arquivos e commits |
| Release publicada | Uma entrega de release |
| Commits direto em `main`, `master` ou `staging` | Uma entrega por pessoa, repositório e dia ("3 commits em main") |

O merge de um PR também chega como push, mas esses commits são ignorados, porque o PR já é a entrega. PR fechado sem merge, rascunho de release e push em outras branches não entram.

**Nunca entra código nem diff**, só título, descrição, mensagens e números.

## Quem vê o quê

- **Todo membro ativo da HDL, convidados inclusive,** vê o Mural inteiro: autor, repositório, título, data e reações de todas as entregas.
- **Abrir a entrega** (descrição, commits, números, comentários, link do GitHub) exige acesso ao repositório. Cada repositório é ligado a um app da Central ou é livre, e vale a mesma regra dos apps: a tag do app ou `godmod`. Sem acesso, o cartão fica fechado, com cadeado, e o botão **Pedir acesso** manda o pedido para os administradores.
- A trava fica no banco: para quem não tem acesso, o conteúdo da entrega nem sai do servidor.

| Ação | Quem pode |
|---|---|
| Curtir e elogiar | Qualquer membro, inclusive em entrega fechada. Até 5 elogios por semana por pessoa, e ninguém elogia a própria entrega. |
| Comentar | Quem tem acesso ao repositório e não é convidado |
| Indicar para PIN | Quem tem acesso ao repositório e não é convidado. Não vale indicar a própria entrega. |
| Aprovar PIN, fixar direto, conceder acesso, configurar repositórios e GitHub | Proprietários e administradores |
| Acrescentar contexto ou ocultar a entrega | O autor |

**PIN (super entrega):** fica 7 dias no topo do Mural e vai para sempre para a vitrine do perfil do autor. Desafixar tira dos dois lugares.

## Administrar (proprietários e administradores)

Em **Mural › Administrar Mural**:

1. **Repositórios:** cada repositório aparece aqui na primeira entrega que o GitHub enviar, fora do Mural. Marque para incluir e escolha o app que libera o acesso, ou deixe "Livre".
2. **Pessoas e GitHub:** ligue cada pessoa às contas dela no GitHub. **Uma pessoa pode ter várias contas** (por exemplo, a pessoal e a da empresa): adicione cada uma, e as entregas de todas aparecem no perfil dela. Cada conta pertence a uma pessoa só. As contas que já fizeram entregas e não são de ninguém aparecem no topo da lista, com um seletor **"Ligar a…"**; até lá, as entregas delas mostram "@login · GitHub sem vínculo". Ligar depois atribui também as entregas antigas, e o **×** numa conta a desliga.
3. **Indicações de PIN** e **Pedidos de acesso:** aprove ou recuse. Conceder acesso dá a tag do app, que também libera o app no catálogo da Central.

## Ligar em produção

1. **Banco:** `npx supabase db push` no repositório do Prosa (`hello-prosa`), que aplica `20261222120000_mural.sql`. Depende de `20261221120000_perfil_unificado.sql`.
2. **Função:** `npx supabase functions deploy mural-github --no-verify-jwt`.
3. **Segredo:** gere um valor aleatório e rode `npx supabase secrets set MURAL_WEBHOOK_SECRET=<valor>`.
4. **GitHub:** `hdldev123` é uma conta de usuário, não uma organização, então o webhook é criado **em cada repositório** que deve aparecer no Mural (por exemplo `central-hdl`, `hello-prosa`, `mesa-pauta`). Isso exige permissão de admin no repositório. Em *repositório* › Settings › Webhooks › Add webhook:
   - Payload URL: `https://uydadfhfqfeapnktwsus.supabase.co/functions/v1/mural-github`
   - Content type: `application/json`
   - Secret: o mesmo valor do passo 3, igual em todos os repositórios
   - Eventos: *Let me select individual events* › **Pull requests**, **Pushes** e **Releases**
5. Em cada repositório, o GitHub manda um `ping`, e a função responde `{ ok: true, pong: true }` (Webhooks › Recent Deliveries). A partir daí, cada PR mergeado aparece no Mural. Inclua os repositórios e ligue as pessoas em **Administrar Mural**.

O webhook só recebe o que acontece **depois** de ligado. A importação do histórico (últimos 30 dias) ainda não existe e é o próximo passo.

## Testar localmente

Com o Supabase local do Prosa no ar (`npx supabase start`) e a Central em modo de desenvolvimento, apontada para ele (`HDL_SUPABASE_URL` e `HDL_SUPABASE_ANON`, ver o `main.js`):

```powershell
npx supabase functions serve mural-github --env-file <arquivo com MURAL_WEBHOOK_SECRET=...>
```

Depois, envie webhooks assinados com o mesmo segredo, no formato do GitHub, para `http://127.0.0.1:55421/functions/v1/mural-github`. Os testes da tradução dos eventos ficam em `supabase/functions/mural-github/eventos.test.mjs`, no repositório do Prosa.

## Próximos passos

- Importar os últimos 30 dias de cada repositório incluído.
- Ligar o GitHub pela própria pessoa (OAuth), em vez do administrador.
- Notificações da Central para comentários, elogios e PIN.
- Outras fontes de entrega: ata assinada na Mesa de Pauta e demanda concluída no Fluxo.
