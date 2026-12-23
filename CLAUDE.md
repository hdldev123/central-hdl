# central-hdl: regras para o Claude Code

- As skills da HDL (repositório `hdl-skills`, marketplace `hdl-solucoes`) são obrigatórias neste repositório. O `.claude/settings.json` declara o marketplace e liga os plugins.
- Toda demanda (feature, correção, melhoria) segue `/hdl-engenharia:fluxo-desenvolvimento`.
- Toda demanda é registrada no **Fluxo**, o backlog da Central HDL, com `/hdl-engenharia:fluxo-demandas`. O registro é feito logo depois do plano e antes de construir, mesmo em correções pequenas. Cada pessoa registra com o próprio login, e o PR cita as chaves.
- Se as skills `hdl-engenharia:*` não aparecerem na sessão, não comece a demanda. Com a autorização da pessoa, rode uma vez neste computador `claude plugin install <plugin>@hdl-solucoes` para cada plugin do `.claude/settings.json` e peça que ela reinicie o Claude Code. Se faltar acesso ao `hdl-skills`, ela pede a um administrador da HDL. O passo a passo está na seção "Instalar" do README do `hdl-skills`.
- Não use as cópias antigas desses fluxos, mesmo que apareçam: `hdl-fluxo-desenvolvimento`, `fluxo-inicial-demandas`, `fluxo-multiagente-demandas` e `fluxo-inicial-projetos`.
