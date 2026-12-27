# Mural HDL

O blog interno das entregas da HDL, dentro da Central (menu **Mural**). As entregas chegam sozinhas do GitHub e o time acompanha, curte, elogia, comenta e destaca as super entregas, sem abrir o GitHub. O Mural tem as partes **Ranking** (a que abre primeiro), **Entregas**, **Conquistas** e, para administradores, **Administrar**. **Perfis** mostra todo mundo da HDL, com o perfil público de cada pessoa, os commits da semana, as conquistas e a vitrine de super entregas dela.

## O que vira entrega

| No GitHub | No Mural |
|---|---|
| PR mergeado | Uma entrega com título, descrição, `+linhas −linhas`, arquivos e commits |
| Release publicada | Uma entrega de release |
| Commits direto em `main`, `master` ou `staging` | Uma entrega por pessoa, repositório e dia ("3 commits em main") |

O merge de um PR também chega como push, mas esses commits são ignorados, porque o PR já é a entrega. PR fechado sem merge, rascunho de release e push em outras branches não entram.

**Nunca entra código nem diff**, só título, descrição, mensagens e números.

## Quem é o autor de uma entrega

O autor é **quem escreveu os commits** (nome e e-mail do autor no Git), não a conta que publicou. Isso importa porque a HDL publica na `main` pela conta compartilhada `hdldev123`.

- **Contas compartilhadas** (a `hdldev123` já vem marcada) nunca são autoras. Na entrega aparece "via @hdldev123" ao lado de quem construiu.
- **PR:** os autores são os dos commits enviados à branch do PR. O webhook guarda os pushes das branches de feature e, no merge, credita quem escreveu os commits.
- **Commits direto na `main` ou `staging`:** cada um traz o autor. Commits assinados pela identidade compartilhada viram uma entrega por commit, com a mensagem como título.
- **Duas pessoas no mesmo PR:** as duas são autoras ("Matheus e Davydson"), e a entrega conta no perfil de ambas. Linhas `Co-authored-by: Nome <email>` também contam.
- **Release publicada pela conta compartilhada:** entrega da **Equipe HDL**, sem contar no perfil de ninguém.
- **Autoria a definir:** quando não dá para saber, por exemplo num commit com o e-mail da própria conta compartilhada ou num PR de antes desta regra. A pessoa clica **"Fui eu que construí"**, e um proprietário ou administrador confirma. O administrador também pode usar **Autoria** na entrega para definir direto.

**Condição para funcionar:** cada sócio faz os commits com o próprio nome e e-mail no Git (`git config user.name` e `git config user.email`), mesmo que o push e o PR saiam pela conta compartilhada. Depois, o administrador liga cada e-mail à pessoa em **Mural › Administrar**.

## Ranking

Uma torre por pessoa, da mais alta para a mais baixa, por **commits** ou por **entregas**, na **semana** (de segunda a domingo), no **mês** ou **desde o início**. Os números vêm prontos do banco (`public.mural_ranking`); a ordem, os empates e os textos ficam em `ui/placar.js`, e o desenho em `ui/ranking.js`.

**O que conta como commit**

- Todo commit que chega ao GitHub num repositório incluído no Mural, inclusive em branch que ainda não virou entrega.
- Vale o **dia em que o commit foi feito**, no horário de Brasília, e não o do merge.
- Cada commit conta **uma vez**: mergear o PR ou levar `staging` para `main` não soma de novo. Commit de merge não conta. Reescrever commits já enviados (`rebase` ou `--amend` com push forçado) cria commits novos para o GitHub, e eles contam de novo.
- O crédito é de quem escreveu, pela mesma regra de autoria acima. Num commit com `Co-authored-by`, todos os autores recebem. Numa entrega com a autoria definida por um administrador, vale a definição dele.
- Commit de quem não está ligado a ninguém entra só no total da equipe e aparece como **"sem autoria"**. Para administradores, o atalho **Dizer de quem** abre **Administrar › Pessoas e GitHub**, onde o e-mail aparece mesmo antes do merge. Commit feito com o e-mail da conta compartilhada só se resolve pela entrega, no botão **Autoria**.
- Entrega oculta e repositório não incluído ficam de fora.

**Lugares:** empate divide o lugar (1º, 2º, 2º, 4º). Quem está zerado no período fica no fim, sem lugar, e quem nunca teve commit nem entrega não aparece. Com mais de dez pessoas, as torres mostram as dez mais altas, sem deixar de fora quem está vendo.

**Dias seguidos:** contam só os dias úteis com commit. Fim de semana, feriado nacional, segunda e terça de Carnaval, Sexta-feira Santa e Corpus Christi não quebram a sequência, e quem ainda não fez commit hoje não a perdeu.

**Desde quando:** a contagem começa no primeiro dia com dados no Mural, que a tela mostra em **Desde o início**. Os PRs mergeados antes desta versão entraram pelo dia do merge, porque o banco não guardava cada commit deles. Por isso, neles um commit com dois autores soma dois no total da equipe, e um PR direto para `main` sem autores guardados conta só como entrega.

## Conquistas

Doze peças por pessoa. Todo mundo da HDL vê as de todo mundo, em **Mural › Conquistas** e no perfil.

| Conquista | Como se ganha |
|---|---|
| Primeira entrega | Ter uma entrega no Mural |
| Cem commits | Somar 100 commits |
| Dez dias | 10 dias úteis seguidos com commit |
| Super entrega | Ter uma entrega fixada no topo |
| Trinca | Ter três super entregas |
| Salva-vidas | 5 elogios "Salvou o dia" |
| Lapidado | 5 elogios "Código impecável" |
| Mão amiga | 5 elogios "Ajudou o time" |
| Voz do cliente | 5 elogios "Resolveu pro cliente" |
| Andarilho | 3 repositórios no mesmo mês |
| A quatro mãos | 5 entregas com outra pessoa |
| Primeiro lugar | Terminar um mês na frente em commits |

Em **Dez dias** e **Andarilho**, quem ainda não chegou lá vê a contagem de agora, e não o recorde antigo, porque os dias seguidos e o mês recomeçam.

Nada fica gravado como "ganho": o progresso é calculado a cada leitura. Se uma super entrega é desafixada ou uma entrega é ocultada, a conquista que dependia dela volta a faltar.

**Quem fechou a semana na frente** mostra as últimas cinco semanas com commit; a atual aparece como "até agora".

## Quem vê o quê

- **Ranking e Conquistas** aparecem para todo membro ativo da HDL, convidados inclusive. Eles mostram só números e nomes de repositório, nunca o conteúdo de uma entrega.

- **Todo membro ativo da HDL, convidados inclusive,** vê o Mural inteiro: autor, repositório, título, data e reações de todas as entregas.
- **Abrir a entrega** (descrição, commits, números, comentários, link do GitHub) exige acesso ao repositório. Cada repositório é ligado a um app da Central ou é livre, e vale a mesma regra dos apps: a tag do app ou `godmod`. Sem acesso, a entrega fica fechada, com cadeado, e o botão **Pedir acesso** manda o pedido para os administradores.
- A trava fica no banco: para quem não tem acesso, o conteúdo da entrega nem sai do servidor.

| Ação | Quem pode |
|---|---|
| Curtir e elogiar | Qualquer membro, inclusive em entrega fechada. Até 5 elogios por semana por pessoa, e ninguém elogia a própria entrega. |
| Comentar | Quem tem acesso ao repositório e não é convidado |
| Indicar para PIN | Quem tem acesso ao repositório e não é convidado. Não vale indicar a própria entrega. |
| Aprovar PIN, fixar direto, conceder acesso, configurar repositórios e GitHub | Proprietários e administradores |
| Acrescentar contexto ou ocultar a entrega | O autor |

**PIN (super entrega):** fica 7 dias no topo do Mural e vai para sempre para a vitrine do perfil do autor. Desafixar tira dos dois lugares.

## Dados pessoais e prazos

- **O que é guardado:** nome, e-mail e conta do GitHub de quem fez cada commit, com o dia, o repositório e a branch. Servem para dar o crédito certo nas entregas, no ranking e nas conquistas. O código nunca é guardado.
- **Quem vê:** os números por pessoa aparecem para todo membro ativo da HDL, convidados inclusive. E-mails de commit aparecem só para proprietários e administradores, em **Administrar**.
- **Prazo:** o commit que não virou entrega e não é de ninguém do time, ou que é de repositório fora do Mural, é apagado 120 dias depois de chegar. Os outros ficam enquanto a entrega existir, porque fazem parte da contagem.
- **Pedido de eliminação:** apagar as linhas da pessoa em `mural.commits`, `mural.post_contributors`, `mural.branch_commits` e nos autores guardados em `mural.posts.commits`.
- **Base legal:** ainda precisa ser validada com o jurídico.

## Administrar (proprietários e administradores)

Em **Mural › Administrar**, em três janelas (**Pedidos**, **Repositórios** e **Pessoas e GitHub**):

1. **Repositórios:** cada repositório aparece aqui na primeira entrega que o GitHub enviar, fora do Mural. Marque para incluir e escolha o app que libera o acesso, ou deixe "Livre".
2. **Pessoas, GitHub e e-mails de commit:** ligue a cada pessoa os **e-mails de commit** dela, que é como o Mural sabe quem construiu quando a publicação sai pela conta compartilhada, e as contas do GitHub. Uma pessoa pode ter várias contas e vários e-mails, e cada um pertence a uma pessoa só. As contas e e-mails que já apareceram e não são de ninguém ficam no topo, com **"Ligar a…"** e **"É compartilhada"**. O **×** desliga.
3. **Reivindicações de autoria**, **Indicações de PIN** e **Pedidos de acesso:** aprove ou recuse. Conceder acesso dá a tag do app, que também libera o app no catálogo da Central.

## Ligar em produção

1. **Banco:** `npx supabase db push` no repositório do Prosa (`hello-prosa`), que aplica `20261222120000_mural.sql`. Depende de `20261221120000_perfil_unificado.sql`.
2. **Função:** `npx supabase functions deploy mural-github --no-verify-jwt`.
3. **Segredo:** gere um valor aleatório e rode `npx supabase secrets set MURAL_WEBHOOK_SECRET=<valor>`.
4. **GitHub:** `hdldev123` é uma conta de usuário, não uma organização, então o webhook é criado **em cada repositório** que deve aparecer no Mural (por exemplo `central-hdl`, `hello-prosa`, `mesa-pauta`). Isso exige permissão de admin no repositório. Em *repositório* › Settings › Webhooks › Add webhook:
   - Payload URL: `https://uydadfhfqfeapnktwsus.supabase.co/functions/v1/mural-github`
   - Content type: `application/json`
   - Secret: o mesmo valor do passo 3, igual em todos os repositórios
   - Eventos: *Let me select individual events* › **Pull requests**, **Pushes** e **Releases**
5. Em cada repositório, o GitHub manda um `ping`, e a função responde `{ ok: true, pong: true }` (Webhooks › Recent Deliveries). A partir daí, cada PR mergeado aparece no Mural. Inclua os repositórios e ligue as pessoas em **Mural › Administrar**.

O webhook só recebe o que acontece **depois** de ligado. A importação do histórico (últimos 30 dias) ainda não existe e é o próximo passo.

### Ranking e conquistas (Central 1.15.0)

Nesta ordem, no repositório do Prosa, com a `main` atualizada:

1. `npx supabase db push`, que aplica `20270105120000_mural_ranking.sql`. Ela cria a tabela dos commits por dia, preenche com o que o Mural já tem e cria a função `mural_ranking`.
2. `npx supabase functions deploy mural-github --no-verify-jwt`, que passa a enviar o dia de cada commit de branch. Sem este passo, o commit conta no dia em que chegou ao GitHub.
3. Publicar a Central 1.15.0.

O webhook e os segredos não mudam. Se a Central sair antes da migração, o Ranking diz que esta parte ainda não foi ligada no servidor, e o resto do Mural funciona normalmente. As Centrais antigas continuam funcionando depois da migração. Para desfazer: `supabase/reverter/20270105120000_mural_ranking.sql`.

## Testar localmente

Com o Supabase local do Prosa no ar (`npx supabase start`) e a Central em modo de desenvolvimento, apontada para ele (`HDL_SUPABASE_URL` e `HDL_SUPABASE_ANON`, ver o `main.js`):

```powershell
npx supabase functions serve mural-github --env-file <arquivo com MURAL_WEBHOOK_SECRET=...>
```

Depois, envie webhooks assinados com o mesmo segredo, no formato do GitHub, para `http://127.0.0.1:55421/functions/v1/mural-github`. Os testes da tradução dos eventos ficam em `supabase/functions/mural-github/eventos.test.mjs`, no repositório do Prosa.

## Próximos passos

- Importar os últimos 30 dias de cada repositório incluído (o ranking passaria a contar esse período também).
- Ligar o GitHub pela própria pessoa (OAuth), em vez do administrador.
- Notificações da Central para comentários, elogios e PIN.
- Outras fontes de entrega: ata assinada na Mesa de Pauta e demanda concluída no Fluxo.
