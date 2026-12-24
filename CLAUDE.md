# central-hdl: regras para o Claude Code

- As skills da HDL (repositório `hdl-skills`, marketplace `hdl-solucoes`) são obrigatórias neste repositório. A Central HDL instala e atualiza as skills no Claude Code de cada pessoa; o `.claude/settings.json` só liga os plugins.
- Toda demanda (feature, correção, melhoria) segue `/hdl-engenharia:fluxo-desenvolvimento`.
- Toda demanda é registrada no **Fluxo**, o backlog da Central HDL, com `/hdl-engenharia:fluxo-demandas`, no projeto **CENTRAL** (`.hdl/fluxo.json`). O registro é feito logo depois do plano e antes de construir, mesmo em correções pequenas. Cada pessoa registra com o próprio login, e o PR cita as chaves.
- Se as skills `hdl-engenharia:*` não aparecerem na sessão, não comece a demanda. Peça que a pessoa abra a Central HDL, entre com a conta HDL, confira em **Configurações › Skills do Claude Code** que está "Em dia" e reinicie o Claude Code. Não instale as skills pelo GitHub nem com `claude plugin marketplace add`; sem a Central (macOS ou Linux), siga a seção "Instalar" do README do `hdl-skills`.
- Não use as cópias antigas desses fluxos, mesmo que apareçam: `hdl-fluxo-desenvolvimento`, `fluxo-inicial-demandas`, `fluxo-multiagente-demandas` e `fluxo-inicial-projetos`.
