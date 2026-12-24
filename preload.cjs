// Ponte mínima entre a interface (sem acesso ao Node) e o processo principal.
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.erro);
  return r.data;
};

contextBridge.exposeInMainWorld('central', {
  /** atualizar: relê o catálogo do GitHub em vez da cópia em memória. */
  estado: (opts) => call('estado', opts),
  instalar: (id, opts) => call('instalar', id, opts),
  abrir: (id) => call('abrir', id),
  desinstalar: (id) => call('desinstalar', id),
  config: () => call('config'),
  salvarConfig: (cfg) => call('salvar-config', cfg),
  info: () => call('central'),
  verificarCentral: () => call('verificar-central'),
  reiniciar: () => call('reiniciar-central'),
  abrirRegistros: () => call('abrir-registros'),
  /** Conta HDL: a interface recebe só nome, usuário e cor; os tokens ficam no processo principal. */
  conta: () => call('conta'),
  entrar: (email, senha) => call('entrar', email, senha),
  sair: () => call('sair-conta'),
  cadastrar: (dados) => call('cadastrar', dados),
  verificarConta: () => call('verificar-conta'),
  /** Perfil unificado da Conta HDL (nome, sobrenome, nascimento, e-mail, bio): vale para todos os apps. */
  meuPerfil: () => call('meu-perfil'),
  salvarPerfil: (dados) => call('salvar-perfil', dados),
  /** Mural HDL: acao de uma lista fechada (feed, entrega, curtir, comentar, indicarPin, admin...). */
  mural: (acao, args) => call('mural', acao, args),
  /** Administração da Conta HDL (o banco confere se a pessoa é proprietária ou administradora). */
  pessoas: () => call('pessoas'),
  convidar: (email, papel, tags) => call('convidar', email, papel, tags),
  definirTags: (id, tags) => call('definir-tags', id, tags),
  revogarConvite: (id) => call('revogar-convite', id),
  aprovar: (id) => call('aprovar', id),
  recusar: (id) => call('recusar', id),
  definirCargo: (id, papel) => call('definir-cargo', id, papel),
  removerMembro: (id) => call('remover-membro', id),
  reativar: (id, papel) => call('reativar', id, papel),
  regraApp: (appId, restrito) => call('regra-app', appId, restrito),
  acessoApp: (appId, ids) => call('acesso-app', appId, ids),
  /** Só para o proprietário da HDL (o banco confere de novo): [{ id, email }] -> { changed, members }. */
  migrarEmails: (lista) => call('migrar-emails', lista),
  /** Skills da HDL no Claude Code (só leitura): o estado do último ciclo. */
  skills: () => call('skills'),
  copiar: (texto) => call('copiar', texto),
  /** Eventos: estado, progresso, ocupado, abrindo, central-status, conta, skills. */
  on: (event, fn) => {
    if (!['estado', 'progresso', 'ocupado', 'abrindo', 'central-status', 'conta', 'skills'].includes(event)) return;
    ipcRenderer.on(event, (_e, payload) => fn(payload));
  },
});
