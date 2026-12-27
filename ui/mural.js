// Equipe na Central HDL: o Mural (ranking, entregas, conquistas e administração) e os Perfis, cada um na própria tela.
// O desenho do ranking e das conquistas fica em ui/ranking.js.
// Tudo entra como texto (nunca innerHTML). Quem decide o que cada pessoa vê é o banco: entrega de um
// repositório sem acesso chega "trancada", só com autor, título, repositório e reações.
import { conquistadas, contar, CONQUISTAS } from './placar.js';
import { estante, montarRanking } from './ranking.js';
import {
  avatar, avatarHdl, avatarVazio, confirmar, data, enfileirar, h, icone, iconeApp, iconeHdl, listar, montarFolhas, plural, rodada, toast, trocarFilhos,
} from './pecas.js';

const ELOGIOS = [
  ['salvou-o-dia', 'Salvou o dia'],
  ['codigo-impecavel', 'Código impecável'],
  ['ajudou-o-time', 'Ajudou o time'],
  ['resolveu-o-cliente', 'Resolveu pro cliente'],
];
const TIPO = { pr: 'PR', push: 'Commits', release: 'Release' };
const RANKING_VELHO = 5 * 60 * 1000; // ao voltar para a Central, o ranking aberto há mais tempo que isto é relido
const ESPERA_DETALHE = 160; // passar pela lista com as setas não dispara uma busca por entrega

const relativo = (iso) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `há ${plural(Math.floor(s / 86400), 'dia', 'dias')}`;
  return data(iso);
};
const nomeRepo = (r) => String(r ?? '').split('/')[1] ?? r;
const primeiroNome = (p) => String(p?.displayName ?? '?').split(/\s+/)[0];

// ---------------------------------------------------------------- Markdown leve
// Notas de versão e descrições de PR: títulos, listas, parágrafos, **negrito**, `código` e links do
// GitHub. Tudo vira nó de texto (nunca innerHTML); link para fora do GitHub fica só o texto.
function emLinha(texto) {
  const partes = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let i = 0;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    if (m.index > i) partes.push(texto.slice(i, m.index));
    if (m[1]) partes.push(h('b', {}, m[1]));
    else if (m[2]) partes.push(h('code', {}, m[2]));
    else partes.push(m[4].startsWith('https://github.com/') ? h('a', { href: m[4], target: '_blank', rel: 'noopener' }, m[3]) : m[3]);
    i = re.lastIndex;
  }
  if (i < texto.length) partes.push(texto.slice(i));
  return partes;
}

function markdown(texto) {
  const blocos = [];
  let lista = null;
  let paragrafo = null;
  const linhas = String(texto ?? '').replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '').split('\n');
  for (const bruta of linhas) {
    const linha = bruta.trimEnd();
    const item = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(linha);
    if (item) {
      const tipo = item[1] ? 'OL' : 'UL';
      if (lista?.tagName !== tipo) { lista = h(tipo.toLowerCase(), {}); blocos.push(lista); }
      lista.append(h('li', {}, emLinha(item[2])));
      paragrafo = null;
      continue;
    }
    lista = null;
    if (!linha.trim()) { paragrafo = null; continue; }
    const titulo = /^#{1,6}\s+(.*)$/.exec(linha);
    if (titulo) { blocos.push(h('h4', {}, emLinha(titulo[1]))); paragrafo = null; continue; }
    if (paragrafo) paragrafo.append(' ', ...emLinha(linha.trim()));
    else { paragrafo = h('p', {}, emLinha(linha.trim())); blocos.push(paragrafo); }
  }
  return h('div', { class: 'texto' }, blocos);
}
/** Comentário com as menções (@usuário) em destaque. */
const comMencoes = (texto) => String(texto ?? '').split(/(@[a-z0-9._-]+)/gi).map((t, i) => (i % 2 ? h('b', {}, t) : t));

/**
 * deps: { api, raizes: { mural, perfis }, appsDoCatalogo(), usuario(), ehAdmin(), abrirMeuPerfil(), aoPendencias(n), irPara(view) }
 * Devolve { mostrar(view), limpar() } com view 'mural' ou 'perfis'.
 */
export function montarEquipe(deps) {
  const { api, raizes } = deps;
  const novoEstado = () => ({
    aba: 'ranking',      // parte do Mural: 'ranking', 'entregas', 'conquistas' ou 'administrar'
    // o que as telas Ranking e Conquistas mostram e o que a pessoa escolheu nelas
    placar: { dados: null, erro: '', admin: false, em: 0, periodo: 'week', por: 'commits', torre: null, conquistasDe: null },
    feed: null,          // { posts, pinned, next, me, repos, adminPending }
    me: null,            // { id, role, admin } de quem está vendo
    carregando: false,
    erro: '',
    filtroRepo: '',
    filtroAutor: '',
    atual: null,         // id da entrega na janela da frente
    avulsa: null,        // entrega aberta a partir de um perfil que não está na lista carregada
    detalhes: new Map(), // id -> entrega com comentários, ou { erro }
    painel: new Map(),   // id -> 'elogios' | 'pin' | 'fixar' | 'autoria' | 'contexto'
    pedidos: new Set(),  // repositórios com acesso já pedido nesta sessão
    pessoas: null,
    pessoasErro: '',
    pessoa: null,        // id do perfil na janela da frente
    perfis: new Map(),   // id -> { dados, posts } ou { erro }
    admin: null,
    adminErro: '',
    contas: new Map(),   // id da pessoa -> texto em "GitHub ou e-mail" ainda não enviado (sobrevive à releitura)
  });
  let estado = novoEstado();
  let frescos = new Set();  // 'e12' ou 'p3': detalhe já buscado desde a última atualização da lista
  let pedidoFeed = 0;       // só a última busca vale (trocar o filtro no meio de uma busca)
  let pedidoRanking = 0;
  let telaMural = null;     // partes fixas da tela; redesenhar troca só os miolos (não repete a animação de entrada)
  let telaPerfis = null;
  const folhas = new Map();      // id da entrega -> janela
  const folhasPessoa = new Map();
  const campos = new Map();      // id da entrega -> campo de comentário (guarda o que foi digitado)
  const formularios = new Map(); // 'id:painel' -> formulário aberto (idem)
  const relogios = {};

  const chamar = (acao, args) => api.mural(acao, args);
  async function tentar(fn) {
    try { return await fn(); } catch (err) { toast(err.message, 'erro'); return undefined; }
  }
  const souAdmin = () => estado.me?.admin ?? deps.ehAdmin();
  const convidado = () => estado.me?.role === 'guest';
  const botao = (texto, fn, attrs = {}) => h('button', { type: 'button', ...attrs, class: `btn ${attrs.class ?? ''}`.trim(), onclick: fn }, texto);
  const nota = (texto) => h('p', { class: 'nota' }, texto);

  /** Troca o conteúdo de uma área de rolagem mantendo a posição e, quando dá, o foco. */
  function preencher(caixa, ...filhos) {
    const foco = caixa.contains(document.activeElement) ? document.activeElement.dataset.foco ?? '' : null;
    const topo = caixa.scrollTop;
    caixa.replaceChildren(...filhos.flat(Infinity).filter(Boolean));
    caixa.scrollTop = topo;
    if (foco === null) return;
    ((foco && caixa.querySelector(`[data-foco="${CSS.escape(foco)}"]`)) || caixa).focus({ preventScroll: true });
  }
  /** Rola a lista da esquerda até o item aberto; no primeiro, até o título do grupo. */
  function mostrarNaLista(lista) {
    const item = lista.querySelector('.item[aria-current]');
    if (item && item === lista.querySelector('.item')) lista.scrollTop = 0;
    else item?.scrollIntoView({ block: 'nearest' });
  }
  /** Setas, Home e End andam pela lista da esquerda já abrindo cada item. */
  const andarPelaLista = (ids, atual, abrir) => (e) => {
    const passo = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    const direto = { Home: 0, End: ids().length - 1 }[e.key];
    if ((!passo && direto === undefined) || !e.target.closest('.item') || !ids().length) return;
    e.preventDefault();
    const i = direto ?? Math.min(ids().length - 1, Math.max(0, ids().indexOf(atual()) + passo));
    abrir(ids()[i]);
    e.currentTarget.querySelector('.item[aria-current]')?.focus();
  };

  // ---------------------------------------------------------------- dados do Mural
  const postsDoPerfil = () => [...estado.perfis.values()].flatMap((x) => (x.dados ? [x.dados.showcase, x.posts] : []));
  const listas = () => [estado.feed?.pinned, estado.feed?.posts, ...postsDoPerfil()].filter(Array.isArray);
  function trocarPost(p) {
    if (!p?.id) return;
    for (const lista of listas()) {
      const i = lista.findIndex((x) => x.id === p.id);
      if (i >= 0) lista[i] = { ...lista[i], ...p };
    }
    if (estado.avulsa?.id === p.id) estado.avulsa = { ...estado.avulsa, ...p };
    const d = estado.detalhes.get(p.id);
    if (d && !d.erro) estado.detalhes.set(p.id, { ...d, ...p });
    desenharMural();
  }
  /** As entregas na ordem da lista: a que veio de um perfil, as fixadas e as recentes (sem repetir). */
  function grupos() {
    const fixadas = estado.feed?.pinned ?? [];
    const noTopo = new Set(fixadas.map((x) => x.id));
    const recentes = (estado.feed?.posts ?? []).filter((x) => !noTopo.has(x.id));
    const daLista = estado.avulsa && [...fixadas, ...recentes].some((x) => x.id === estado.avulsa.id);
    return { avulsa: estado.avulsa && !daLista ? [estado.avulsa] : [], fixadas, recentes };
  }
  const visiveis = () => Object.values(grupos()).flat();
  const acharPost = (id) => visiveis().find((x) => x.id === id);

  async function carregarFeed({ mais = false } = {}) {
    if (mais && estado.carregando) return;
    const vez = ++pedidoFeed;
    estado.carregando = true;
    if (!mais) { estado.erro = ''; frescos = new Set(); }
    desenharMural();
    try {
      const r = await chamar('feed', { antes: mais ? estado.feed?.next : null, repo: estado.filtroRepo || null, autor: estado.filtroAutor || null });
      if (vez !== pedidoFeed) return;
      if (mais && estado.feed) estado.feed = { ...r, pinned: estado.feed.pinned, posts: [...estado.feed.posts, ...r.posts] };
      else estado.feed = r;
      estado.me = r.me ?? estado.me;
      deps.aoPendencias(r.adminPending ?? 0);
    } catch (err) {
      if (vez !== pedidoFeed) return;
      estado.erro = err.message;
    }
    estado.carregando = false;
    desenharMural();
  }

  /** Os números do time: valem para o Ranking, as Conquistas e os Perfis. Enquanto a releitura não chega, ficam os anteriores. */
  async function carregarRanking() {
    const vez = ++pedidoRanking, era = estado;
    try {
      const dados = await chamar('ranking');
      if (vez !== pedidoRanking || era !== estado) return;
      Object.assign(estado.placar, { dados, erro: '', em: Date.now() });
      estado.me = dados.me;
    } catch (err) {
      if (vez !== pedidoRanking || era !== estado) return;
      estado.placar.erro = err.message;
      if (estado.placar.dados && noRanking()) toast(err.message, 'erro');
    }
    if (noRanking()) desenharMural();
    if (telaPerfis && !raizes.perfis.hidden) desenharPerfis();
  }
  const noRanking = () => !raizes.mural.hidden && ['ranking', 'conquistas'].includes(estado.aba);
  addEventListener('focus', () => { if (noRanking() && Date.now() - estado.placar.em > RANKING_VELHO) carregarRanking(); });

  async function carregarPessoas() {
    try {
      estado.pessoas = await chamar('pessoas');
      estado.pessoasErro = '';
    } catch (err) {
      estado.pessoasErro = err.message;
    }
  }

  /** Busca comentários e permissão de comentar da entrega da frente; o resto já veio na lista. */
  function garantirDetalhe(p) {
    clearTimeout(relogios.entrega);
    if (!p || p.locked || frescos.has(`e${p.id}`)) return;
    relogios.entrega = setTimeout(async () => {
      if (estado.atual !== p.id || frescos.has(`e${p.id}`)) return;
      const lote = frescos;
      lote.add(`e${p.id}`);
      try {
        const d = await chamar('entrega', { id: p.id });
        if (lote !== frescos) return; // a lista foi atualizada (ou a conta saiu) enquanto a resposta vinha
        estado.detalhes.set(p.id, d);
        trocarPost(d);
      } catch (err) {
        if (lote !== frescos) return;
        if (!estado.detalhes.get(p.id)?.commentList) estado.detalhes.set(p.id, { erro: err.message });
        desenharMural();
      }
    }, estado.detalhes.has(p.id) ? 0 : ESPERA_DETALHE);
  }

  function escolherEntrega(id) {
    if (estado.atual === id) return;
    estado.atual = id;
    desenharMural();
    const rolagem = folhas.get(id)?.querySelector('.rolagem');
    if (rolagem) rolagem.scrollTop = 0;
    mostrarNaLista(telaMural.lista);
  }

  /** Entrega clicada num perfil: abre no Mural, mesmo que não esteja entre as já carregadas. */
  async function abrirEntrega(p) {
    estado.aba = 'entregas';
    estado.atual = p.id;
    estado.avulsa = p;
    deps.irPara('mural');
    desenharMural();
    mostrarNaLista(telaMural.lista);
    if (!estado.feed) await carregarFeed();
  }

  async function abrirConquistas(id) {
    estado.aba = 'conquistas';
    estado.placar.conquistasDe = id;
    deps.irPara('mural');
    desenharMural();
    raizes.mural.querySelector('[data-foco="conquistas-de"]')?.focus({ preventScroll: true }); // o botão clicado ficou na tela de Perfis
    if (!estado.feed) await carregarFeed();
  }

  // ---------------------------------------------------------------- ações
  const curtir = (p) => tentar(async () => trocarPost(await chamar('curtir', { id: p.id, ligar: !p.likedByMe })));
  const elogiar = (p, tipo) => tentar(async () => trocarPost(await chamar('elogiar', { id: p.id, tipo, ligar: !p.myKudos?.includes(tipo) })));

  function mostrarComentarios(p, d) {
    estado.detalhes.set(p.id, d);
    trocarPost({ id: p.id, comments: d.commentList.length });
  }
  async function comentar(p, campo, enviar) {
    enviar.disabled = true;
    const d = await tentar(() => chamar('comentar', { id: p.id, texto: campo.value }));
    enviar.disabled = false;
    if (!d) return;
    campo.value = '';
    mostrarComentarios(p, d);
  }
  async function apagarComentario(p, c) {
    if (!await confirmar({ titulo: 'Apagar este comentário?', texto: 'Ele some para todo mundo.', ok: 'Apagar', perigo: true })) return;
    const d = await tentar(() => chamar('apagarComentario', { id: c.id }));
    if (d) mostrarComentarios(p, d);
  }
  async function indicarPin(p, campo, enviar) {
    enviar.disabled = true;
    const r = await tentar(() => chamar('indicarPin', { id: p.id, motivo: campo.value }));
    enviar.disabled = false;
    if (!r) return;
    largarPainel(p.id);
    trocarPost(r);
    toast('Indicação enviada. Um administrador da HDL vai avaliar.');
  }
  async function fixar(p, ligar, motivo = null, enviar = null) {
    if (!ligar && !await confirmar({ titulo: 'Tirar o PIN desta entrega?', texto: 'Ela sai do topo do Mural e da vitrine do autor.', ok: 'Tirar o PIN', perigo: true })) return;
    if (enviar) enviar.disabled = true;
    const r = await tentar(() => chamar('fixar', { id: p.id, ligar, motivo }));
    if (enviar) enviar.disabled = false;
    if (!r) return;
    largarPainel(p.id);
    trocarPost(r);
    toast(ligar ? 'Entrega fixada como super entrega por 7 dias.' : 'PIN removido.');
    await carregarFeed();
  }
  async function salvarContexto(p, campo, ocultar, enviar) {
    enviar.disabled = true;
    const r = await tentar(() => chamar('contexto', { id: p.id, texto: campo.value, ocultar: ocultar.checked }));
    enviar.disabled = false;
    if (!r) return;
    largarPainel(p.id);
    trocarPost(r);
    toast(r.hidden ? 'Entrega oculta do Mural (só você a vê).' : 'Contexto salvo.');
  }
  async function pedirAcesso(p, pedir) {
    pedir.disabled = true;
    const r = await tentar(() => chamar('pedirAcesso', { repo: p.repo }));
    if (!r) { pedir.disabled = false; return; }
    estado.pedidos.add(p.repo);
    desenharMural();
    toast(`Pedido de acesso a ${nomeRepo(p.repo)} enviado aos administradores da HDL.`);
  }
  async function reivindicar(p, pedir) {
    pedir.disabled = true;
    const r = await tentar(() => chamar('reivindicar', { id: p.id }));
    if (!r) { pedir.disabled = false; return; }
    trocarPost(r);
    toast('Reivindicação enviada. Um administrador da HDL confirma a autoria.');
  }
  async function salvarAutores(p, pessoas, enviar, automatica = false) {
    enviar.disabled = true;
    const r = await tentar(() => chamar('definirAutores', { id: p.id, pessoas }));
    enviar.disabled = false;
    if (!r) return;
    largarPainel(p.id);
    trocarPost(r);
    toast(automatica ? 'Autoria volta a vir dos commits.' : 'Autoria atualizada.');
  }

  // ---------------------------------------------------------------- peças de uma entrega
  const iconeDoRepo = (p, tamanho = 22) => {
    const app = deps.appsDoCatalogo().find((a) => a.id === p.repoApp);
    return app ? iconeApp(app, tamanho) : iconeHdl(tamanho);
  };
  const autoresDe = (p) => p.authors ?? (p.author ? [p.author] : []);
  const metaDe = (p) => [`${TIPO[p.kind] ?? p.kind}${p.number ? ` #${p.number}` : ''}`, p.kind !== 'pr' && p.ref, relativo(p.happenedAt)].filter(Boolean).join(', ');
  const autoresCurtos = (p) => {
    const autores = autoresDe(p);
    if (p.team) return 'Equipe HDL';
    if (autores.length) return listar(autores.map(primeiroNome));
    return p.sharedAccount ? 'Autoria a definir' : `@${p.githubLogin}`;
  };
  function avataresDe(p, tamanho, { juntos = false } = {}) {
    const autores = autoresDe(p);
    if (p.team) return avatarHdl(tamanho);
    if (!autores.length) return avatarVazio(tamanho);
    if (autores.length === 1) return avatar(autores[0].displayName, autores[0].username, tamanho);
    return h('span', { class: 'avatares', 'aria-hidden': 'true' }, autores.slice(0, juntos ? 2 : 3).map((a) => avatar(a.displayName, a.username, juntos ? 22 : tamanho)));
  }

  /**
   * Quem construiu. O autor é quem escreveu os commits, não a conta que publicou: com a conta compartilhada
   * (hdldev123), mostra "via @hdldev123". Release da conta compartilhada é da Equipe HDL.
   */
  function quemFez(p) {
    const autores = autoresDe(p);
    const via = p.sharedAccount ? `, via @${p.githubLogin}` : '';
    const linha = (texto, detalhe, ...mais) => h('div', { class: 'quem-fez' }, avataresDe(p, 34), h('span', {}, texto, h('small', {}, detalhe)), mais);
    if (p.team) return linha(h('b', {}, 'Equipe HDL'), `publicado por @${p.githubLogin}`);
    if (!autores.length) {
      const pedido = convidado() ? null : p.claimed
        ? h('small', {}, 'Reivindicação enviada')
        : botao('Fui eu que construí', (e) => reivindicar(p, e.currentTarget), { title: 'Diga que foi você; um administrador confirma', 'data-foco': 'fui-eu' });
      return p.sharedAccount
        ? linha(h('b', {}, 'Autoria a definir'), `conta compartilhada @${p.githubLogin}`, pedido)
        : linha(h('b', {}, `@${p.githubLogin}`), 'GitHub sem vínculo', pedido);
    }
    // a quatro (ou mais) mãos: todos levam o crédito
    const nomes = autores.flatMap((a, i) => [
      i === 0 ? null : i === autores.length - 1 ? ' e ' : ', ',
      h('button', { type: 'button', class: 'link', title: `Ver o perfil de ${a.displayName}`, 'data-foco': `autor-${a.id}`, onclick: () => abrirPerfil(a.id) }, a.displayName),
    ]);
    return linha(nomes, `${autores.length > 1 ? `${autores.length} autores` : `@${autores[0].username}`}${via}`);
  }

  function numeros(p) {
    const item = (valor, nome) => h('span', {}, h('b', {}, valor), nome);
    const conta = (n) => Number(n).toLocaleString('pt-BR');
    const partes = [];
    if (Number.isInteger(p.additions)) {
      partes.push(item(`+${conta(p.additions)}`, 'linhas novas'), item(`−${conta(p.deletions ?? 0)}`, 'removidas'));
    }
    if (Number.isInteger(p.changedFiles)) partes.push(item(conta(p.changedFiles), p.changedFiles === 1 ? 'arquivo' : 'arquivos'));
    if (p.commitsCount) partes.push(item(conta(p.commitsCount), p.commitsCount === 1 ? 'commit' : 'commits'));
    return partes.length ? h('div', { class: 'numeros' }, partes) : null;
  }

  function trancada(p) {
    const pedido = estado.pedidos.has(p.repo);
    return h('div', { class: 'fechada' }, icone('cadeado', 34),
      h('p', {}, `Você não tem acesso ao repositório ${nomeRepo(p.repo)}. Peça o acesso a um administrador da HDL.`),
      botao(pedido ? 'Pedido enviado' : 'Pedir acesso', (e) => pedirAcesso(p, e.currentTarget), { class: 'forte', disabled: pedido, 'data-foco': 'pedir' }));
  }

  /** O campo de comentário vive enquanto a Central estiver aberta: redesenhar a entrega não apaga o que foi digitado. */
  function campoDeComentario(p) {
    let form = campos.get(p.id);
    if (form) return form;
    const campo = h('textarea', { rows: '1', maxlength: '1000', placeholder: 'Escreva um comentário (use @usuário para mencionar)', 'aria-label': 'Comentário', 'data-foco': 'comentario' });
    const enviar = h('button', { type: 'submit', class: 'btn forte' }, 'Comentar');
    form = h('form', { class: 'comentar', onsubmit: (e) => { e.preventDefault(); comentar(p, campo, enviar); } }, campo, enviar);
    campos.set(p.id, form);
    return form;
  }
  function comentariosDe(p) {
    const d = estado.detalhes.get(p.id);
    if (d?.erro) return [h('h3', {}, 'Comentários'), h('p', { class: 'erro' }, d.erro), botao('Tentar de novo', () => { estado.detalhes.delete(p.id); frescos.delete(`e${p.id}`); desenharMural(); }, { 'data-foco': 'de-novo' })];
    if (!d?.commentList) return [h('h3', {}, p.comments ? plural(p.comments, 'comentário', 'comentários') : 'Comentários'), nota('Carregando…')];
    return [
      h('h3', {}, d.commentList.length ? plural(d.commentList.length, 'comentário', 'comentários') : 'Comentários'),
      h('ul', { 'aria-label': 'Comentários' }, d.commentList.map((c) => h('li', { class: 'comentario' }, avatar(c.author?.displayName, c.author?.username, 30),
        h('div', {}, h('b', {}, c.author?.displayName ?? '?'), h('small', {}, relativo(c.createdAt)),
          c.canDelete ? h('button', { type: 'button', class: 'link', onclick: () => apagarComentario(p, c) }, 'Apagar') : null,
          h('p', {}, comMencoes(c.body)))))),
      d.canComment ? campoDeComentario(p) : nota('Convidados acompanham o Mural, curtem e elogiam, mas não comentam.'),
    ];
  }

  function corpoDe(p) {
    const motivo = p.superDelivery && (p.pinReason || p.pinnedBy)
      ? h('blockquote', {}, p.pinReason || null, p.pinnedBy ? h('small', {}, `Fixada por ${p.pinnedBy.displayName}`) : null) : null;
    const partes = [h('h1', {}, p.title), p.hidden ? nota('Oculta do Mural: só você vê esta entrega.') : null, quemFez(p), motivo];
    if (p.locked) return [...partes, trancada(p)];
    return [...partes, numeros(p),
      p.authorNote ? h('div', { class: 'contexto' }, h('b', {}, 'Contexto do autor'), p.authorNote) : null,
      p.body ? markdown(p.body) : null,
      p.commits?.length ? h('ul', { class: 'commits', 'aria-label': 'Commits' }, p.commits.map((c) => h('li', {}, h('code', {}, String(c.sha).slice(0, 7)), h('span', {}, c.message)))) : null,
      p.url ? h('a', { class: 'link', href: p.url, target: '_blank', rel: 'noopener', 'data-foco': 'github' }, 'Ver no GitHub') : null,
      comentariosDe(p)];
  }

  // ---------------------------------------------------------------- painéis (elogiar, indicar, fixar, autoria, contexto)
  function largarPainel(id) {
    formularios.delete(`${id}:${estado.painel.get(id)}`);
    estado.painel.delete(id);
  }
  function fecharPainel(p) {
    const qual = estado.painel.get(p.id);
    largarPainel(p.id);
    desenharMural();
    folhas.get(p.id)?.querySelector(`footer [data-foco="${qual}"]`)?.focus({ preventScroll: true });
  }
  function alternarPainel(p, qual) {
    if (estado.painel.get(p.id) === qual) return fecharPainel(p);
    largarPainel(p.id);
    estado.painel.set(p.id, qual);
    desenharMural();
    folhas.get(p.id)?.querySelector('.painel :is(textarea, input, button:not(:disabled))')?.focus({ preventScroll: true });
  }
  const rodapeDoPainel = (p, enviar, ...antes) => h('div', { class: 'rodape' }, antes, botao('Cancelar', () => fecharPainel(p)), enviar);

  const PAINEIS = {
    pin(p) {
      const campo = h('textarea', { rows: '2', maxlength: '500', placeholder: 'Qual problema grande esta entrega resolveu?', 'aria-label': 'Motivo da indicação' });
      const enviar = h('button', { type: 'submit', class: 'btn forte' }, 'Indicar');
      return h('form', { onsubmit: (e) => { e.preventDefault(); indicarPin(p, campo, enviar); } },
        h('p', {}, 'Indique como super entrega. Um administrador da HDL aprova o PIN.'), campo, rodapeDoPainel(p, enviar));
    },
    fixar(p) {
      const campo = h('textarea', { rows: '2', maxlength: '500', placeholder: 'Qual problema grande esta entrega resolveu? (aparece no Mural)', 'aria-label': 'Motivo do PIN' });
      campo.value = p.pinReason ?? '';
      const enviar = h('button', { type: 'submit', class: 'btn forte' }, 'Fixar por 7 dias');
      return h('form', { onsubmit: (e) => { e.preventDefault(); fixar(p, true, campo.value.trim() || null, enviar); } },
        h('p', {}, 'Fixar como super entrega: fica 7 dias no topo do Mural e para sempre na vitrine do autor.'), campo, rodapeDoPainel(p, enviar));
    },
    autoria(p) {
      const atuais = new Set(autoresDe(p).map((a) => a.id));
      const caixas = (estado.pessoas ?? []).map((pe) => h('label', {},
        h('input', { type: 'checkbox', value: String(pe.id), checked: atuais.has(pe.id) }), avatar(pe.displayName, pe.username, 24), h('span', {}, pe.displayName)));
      const enviar = h('button', { type: 'submit', class: 'btn forte' }, 'Salvar autores');
      return h('form', { onsubmit: (e) => { e.preventDefault(); salvarAutores(p, [...e.currentTarget.querySelectorAll('input:checked')].map((c) => Number(c.value)), enviar); } },
        h('p', {}, 'Quem construiu esta entrega? A autoria definida aqui vale no lugar da que vem dos commits.'),
        h('div', { class: 'caixas' }, caixas.length ? caixas : nota(estado.pessoasErro || 'Carregando as pessoas…')),
        rodapeDoPainel(p, enviar, botao('Usar a autoria dos commits', (e) => salvarAutores(p, [], e.currentTarget, true), { class: 'leve' })));
    },
    contexto(p) {
      const campo = h('textarea', { rows: '2', maxlength: '500', placeholder: 'Ex.: isso resolve o fechamento manual do fim do mês', 'aria-label': 'Contexto' });
      campo.value = p.authorNote ?? '';
      const ocultar = h('input', { type: 'checkbox', checked: Boolean(p.hidden) });
      const enviar = h('button', { type: 'submit', class: 'btn forte' }, 'Salvar');
      return h('form', { onsubmit: (e) => { e.preventDefault(); salvarContexto(p, campo, ocultar, enviar); } },
        h('p', {}, 'Conte para o time o porquê desta entrega.'), campo,
        h('label', { class: 'ocultar' }, ocultar, 'Ocultar esta entrega do Mural'), rodapeDoPainel(p, enviar));
    },
  };
  function painelDe(p) {
    const qual = estado.painel.get(p.id);
    if (!qual) return null;
    if (qual === 'elogios') {
      return [h('div', { class: 'elogios', role: 'group', 'aria-label': 'Elogiar' }, ELOGIOS.map(([tipo, rotulo]) =>
        botao([rotulo, p.kudos?.[tipo] ? h('small', {}, String(p.kudos[tipo])) : null], () => elogiar(p, tipo),
          { 'aria-pressed': String(Boolean(p.myKudos?.includes(tipo))), disabled: p.mine, 'data-foco': tipo }))),
      nota(p.mine ? 'Não dá para elogiar a própria entrega.' : 'Até 5 elogios por semana.')];
    }
    if (qual === 'autoria' && !estado.pessoas) return PAINEIS.autoria(p); // ainda sem a lista de pessoas: não guarda
    const chave = `${p.id}:${qual}`;
    // o formulário aberto continua o mesmo quando a entrega é redesenhada: o texto digitado não se perde
    if (!formularios.has(chave)) formularios.set(chave, PAINEIS[qual](p));
    return formularios.get(chave);
  }

  function acoesDe(p) {
    const elogios = Object.values(p.kudos ?? {}).reduce((a, n) => a + n, 0);
    const acao = (foco, ico, texto, fn, attrs = {}) => h('button', { type: 'button', class: 'acao', 'data-foco': foco, onclick: fn, ...attrs }, icone(ico), h('span', {}, texto));
    const abre = (qual, ico, texto, attrs = {}) => acao(qual, ico, texto, () => alternarPainel(p, qual), { 'aria-expanded': String(estado.painel.get(p.id) === qual), ...attrs });
    const acoes = [
      acao('curtir', 'curtir', p.likes ? plural(p.likes, 'curtida', 'curtidas') : 'Curtir', () => curtir(p), { 'aria-pressed': String(Boolean(p.likedByMe)), title: p.likedByMe ? 'Descurtir' : 'Curtir' }),
      abre('elogios', 'elogio', elogios ? plural(elogios, 'elogio', 'elogios') : 'Elogiar', { 'aria-pressed': String(Boolean(p.myKudos?.length)), title: 'Elogiar' }),
    ];
    if (!p.locked && !convidado()) acoes.push(acao('comentar', 'balao', 'Comentar', () => irParaComentario(p)));
    if (!p.locked && !convidado() && !p.mine && !p.pinned) {
      acoes.push(abre('pin', 'pino', p.pinRequested ? 'Indicada' : 'Indicar PIN', {
        disabled: p.pinRequested, title: p.pinRequested ? 'Você já indicou esta entrega' : 'Indicar como super entrega',
      }));
    }
    if (souAdmin()) {
      acoes.push(p.pinned ? acao('desafixar', 'pino', 'Desafixar', () => fixar(p, false)) : abre('fixar', 'pino', 'Fixar', { title: 'Fixar como super entrega' }),
        abre('autoria', 'pessoa', 'Autoria', { title: 'Definir quem construiu' }));
    }
    if (p.mine) acoes.push(abre('contexto', 'lapis', 'Contexto', { title: 'Contar o porquê ou ocultar do Mural' }));
    return acoes;
  }
  function irParaComentario(p) {
    const campo = folhas.get(p.id)?.querySelector('.comentar textarea');
    campo?.scrollIntoView({ block: 'center' });
    campo?.focus({ preventScroll: true });
  }

  // ---------------------------------------------------------------- tela do Mural
  function montarMural() {
    const cabeca = h('div', {});
    const selRepo = h('select', { 'aria-label': 'Repositório', onchange: (e) => filtrar('filtroRepo', e.target.value) });
    const selPessoa = h('select', { 'aria-label': 'Pessoa', onchange: (e) => filtrar('filtroAutor', e.target.value) });
    const atualizar = botao(icone('gira', 17), () => { estado.avulsa = null; carregarFeed(); }, { class: 'quadrado', 'aria-label': 'Atualizar o Mural', title: 'Atualizar o Mural' });
    const filtros = h('div', { class: 'filtros' }, selRepo, selPessoa, atualizar);
    const lista = h('div', { class: 'lista-lateral' });
    lista.addEventListener('keydown', andarPelaLista(() => visiveis().map((p) => p.id), () => estado.atual, escolherEntrega));
    const fila = h('div', { class: 'fila ao-lado' });
    fila.addEventListener('keydown', (e) => {
      const p = acharPost(estado.atual);
      if (e.key !== 'Escape' || !p || !estado.painel.get(p.id)) return;
      e.stopPropagation();
      fecharPainel(p);
    });
    const vazia = h('div', { class: 'folha contorno vazia', '--k': '0' });
    const { ranking, conquistas, ...desenhos } = montarRanking({
      abrirPerfil, nomeRepo, abrirAdministrar: () => trocarAba('administrar', 'contas'), tentarDeNovo: carregarRanking,
    });
    const [torres, placar, quem] = ranking, [resumo, pecas] = conquistas;
    raizes.mural.replaceChildren(h('div', { class: 'coluna lateral' }, cabeca, filtros, lista, placar, resumo), torres, fila, quem, pecas); // a ordem do Tab: abas, texto, torres e cartão
    const partes = { ranking: [torres, placar, quem], entregas: [filtros, lista, fila], conquistas: [resumo, pecas] };
    telaMural = { cabeca, filtros, selRepo, selPessoa, atualizar, lista, fila, vazia, partes, ...desenhos, adm: null, desenhado: {} };
  }
  function filtrar(campo, valor) {
    estado[campo] = valor;
    estado.avulsa = null;
    estado.atual = null;
    carregarFeed();
  }
  /** `folha`: qual janela de Administrar vem para a frente, com o foco nela. */
  async function trocarAba(aba, folha) {
    estado.aba = aba;
    desenharMural();
    if (folha) telaMural.adm?.escolher(folha, { foco: true });
    if (aba === 'administrar') { await recarregarAdmin(); desenharMural(); }
    if (noRanking()) await carregarRanking(); // elogio, PIN e autoria mexem nos números
  }

  /** Só mexe no que mudou desde o último desenho (`chave` guarda o que está na tela). */
  function seMudou(nome, valor, fn) {
    const chave = JSON.stringify(valor);
    if (telaMural.desenhado[nome] === chave) return;
    telaMural.desenhado[nome] = chave;
    fn();
  }

  function itemDaLista(p) {
    return h('button', { type: 'button', class: 'item', 'data-foco': `e${p.id}`, 'aria-current': p.id === estado.atual ? 'true' : null, onclick: () => escolherEntrega(p.id) },
      avataresDe(p, 34, { juntos: true }),
      h('span', {}, h('b', {}, p.title),
        h('small', {}, p.locked ? icone('cadeado', 13) : null, [autoresCurtos(p), nomeRepo(p.repo), relativo(p.happenedAt), p.superDelivery && !p.pinned && 'super entrega', p.hidden && 'oculta'].filter(Boolean).join(', '))));
  }

  function conteudoDaLista({ avulsa, fixadas, recentes }) {
    const partes = [];
    const grupo = (titulo, posts) => { if (posts.length) partes.push(h('h2', {}, titulo), posts.map(itemDaLista)); };
    if (estado.erro) partes.push(h('p', { class: 'erro', role: 'alert' }, estado.erro));
    if (!estado.feed && !estado.erro) partes.push(h('p', {}, 'Carregando o Mural…'));
    grupo('Aberta do perfil', avulsa);
    grupo('Super entregas', fixadas);
    grupo('Recentes', recentes);
    if (estado.feed && !fixadas.length && !recentes.length) {
      partes.push(h('h2', {}, 'Nenhuma entrega por aqui ainda'), h('p', {}, estado.filtroRepo || estado.filtroAutor
        ? 'Nenhuma entrega com este filtro.'
        : souAdmin() ? 'Inclua os repositórios em Administrar. As entregas chegam do GitHub sozinhas.' : 'Quando o time mergear um PR ou publicar uma versão, ela aparece aqui.'));
    }
    if (estado.feed?.next) partes.push(botao(estado.carregando ? 'Carregando…' : 'Ver entregas anteriores', () => carregarFeed({ mais: true }), { disabled: estado.carregando, 'data-foco': 'mais' }));
    return partes;
  }

  function folhaDaEntrega(p) {
    let folha = folhas.get(p.id);
    if (!folha) {
      folha = h('section', { class: 'janela folha entrega', 'data-k': String(p.id) },
        h('button', { type: 'button', class: 'barra', onclick: () => escolherEntrega(p.id) }),
        h('div', { class: 'corpo' }, h('div', { class: 'rolagem', tabindex: '-1' }), h('div', { class: 'painel' }), h('footer')));
      folhas.set(p.id, folha);
    }
    folha.classList.toggle('super', Boolean(p.superDelivery));
    const dias = p.pinnedUntil ? Math.max(1, Math.ceil((new Date(p.pinnedUntil) - Date.now()) / 86400000)) : 0;
    const quando = !p.superDelivery ? null : h('em', {}, p.pinned ? `Super entrega, mais ${plural(dias, 'dia', 'dias')} no topo` : `Super entrega desde ${data(p.pinnedAt)}`);
    folha.querySelector('.barra').replaceChildren(...[iconeDoRepo(p), h('b', {}, nomeRepo(p.repo)), h('span', {}, metaDe(p)), quando].filter(Boolean));
    return folha;
  }
  function preencherFolha(p) {
    const folha = folhas.get(p.id);
    preencher(folha.querySelector('.rolagem'), corpoDe(p));
    const caixa = folha.querySelector('.painel');
    const painel = painelDe(p);
    caixa.hidden = !painel;
    if (!painel || caixa.firstChild !== painel) trocarFilhos(caixa, painel);
    trocarFilhos(folha.querySelector('footer'), acoesDe(p));
  }

  function desenharFila(posts) {
    const { fila, vazia } = telaMural;
    const ids = posts.map((p) => String(p.id));
    for (const [id, el] of folhas) if (!ids.includes(String(id))) { el.remove(); folhas.delete(id); }
    fila.style.setProperty('--n', String(Math.max(1, Math.min(3, ids.length))));
    if (!posts.length) {
      vazia.replaceChildren(icone(estado.carregando ? 'gira' : estado.erro ? 'nuvem' : 'busca', 80));
      vazia.classList.toggle('girando', estado.carregando);
      if (!vazia.isConnected) fila.append(vazia);
      return;
    }
    vazia.remove();
    for (const p of posts) { const el = folhaDaEntrega(p); if (!el.isConnected) fila.append(el); }
    enfileirar(fila, rodada(ids, String(estado.atual)), 2);
    preencherFolha(acharPost(estado.atual));
  }

  function desenharMural() {
    if (!telaMural) montarMural();
    const t = telaMural;
    const admin = souAdmin();
    if (!admin && estado.aba === 'administrar') estado.aba = 'ranking';
    const administrando = estado.aba === 'administrar';
    const pendentes = estado.feed?.adminPending ?? 0;
    seMudou('cabeca', [admin, estado.aba, pendentes], () => {
      const aba = (id, texto, n) => h('button', { type: 'button', 'data-foco': id, 'aria-pressed': String(estado.aba === id), onclick: () => trocarAba(id) },
        texto, n ? h('small', { class: 'selo', 'aria-label': `${n} aguardando você` }, String(n)) : null);
      trocarFilhos(t.cabeca, h('div', { class: 'abas recuada', role: 'group', 'aria-label': 'Partes do Mural' },
        aba('ranking', 'Ranking'), aba('entregas', 'Entregas'), aba('conquistas', 'Conquistas'), admin ? aba('administrar', 'Administrar', pendentes) : null));
    });
    raizes.mural.dataset.parte = estado.aba;
    for (const [nome, els] of Object.entries(t.partes)) for (const el of els) el.toggleAttribute('hidden', nome !== estado.aba); // o desenho (SVG) não tem a propriedade hidden
    if (t.adm) t.adm.caixa.hidden = !administrando;
    if (administrando) return desenharAdmin();
    estado.placar.admin = admin;
    if (estado.aba === 'ranking') return t.desenharRanking(estado.placar);
    if (estado.aba === 'conquistas') return t.desenharConquistas(estado.placar);

    const repos = estado.feed?.repos ?? [];
    seMudou('repos', [repos, estado.filtroRepo], () => t.selRepo.replaceChildren(h('option', { value: '' }, 'Repositórios'),
      ...repos.map((r) => h('option', { value: r.repo, selected: r.repo === estado.filtroRepo }, `${nomeRepo(r.repo)}${r.open ? '' : ' (sem acesso)'}`))));
    seMudou('pessoas', [(estado.pessoas ?? []).map((p) => [p.id, p.displayName]), estado.filtroAutor], () => t.selPessoa.replaceChildren(h('option', { value: '' }, 'Pessoas'),
      ...(estado.pessoas ?? []).map((p) => h('option', { value: String(p.id), selected: String(p.id) === estado.filtroAutor }, p.displayName))));
    t.atualizar.classList.toggle('girando', estado.carregando);

    const g = grupos();
    const posts = Object.values(g).flat();
    if (!posts.some((p) => p.id === estado.atual)) estado.atual = posts[0]?.id ?? null;
    const topo = t.lista.scrollTop;
    trocarFilhos(t.lista, conteudoDaLista(g));
    t.lista.scrollTop = topo;
    desenharFila(posts);
    garantirDetalhe(acharPost(estado.atual));
  }

  // ---------------------------------------------------------------- administração do Mural
  async function recarregarAdmin(r) {
    const era = estado;
    estado.adminErro = '';
    try {
      const lido = r ?? await chamar('admin');
      if (era !== estado) return; // a conta saiu enquanto a resposta vinha
      estado.admin = lido;
    } catch (err) {
      if (era !== estado) return;
      if (estado.admin) toast(err.message, 'erro'); // o que já estava na tela continua lá
      else estado.adminErro = err.message;
      return;
    }
    const a = estado.admin;
    const n = (a?.pinRequests?.length ?? 0) + (a?.accessRequests?.length ?? 0) + (a?.authorClaims?.length ?? 0);
    if (estado.feed) estado.feed.adminPending = n;
    deps.aoPendencias(n);
  }
  async function acaoAdmin(acao, args, msg) {
    const r = await tentar(() => chamar(acao, args));
    if (!r) { if (acao === 'repositorio') desenharMural(); return false; } // desfaz a caixa ou o seletor que o banco não aceitou
    await recarregarAdmin(r);
    if (msg) toast(msg);
    if (['decidirPin', 'repositorio', 'github', 'desligarGithub', 'email', 'desligarEmail', 'compartilhada', 'decidirAutoria'].includes(acao)) await carregarFeed();
    else desenharMural();
    return true;
  }

  const FOLHAS_ADMIN = { pedidos: 'Pedidos', repositorios: 'Repositórios', contas: 'Pessoas e GitHub' };
  function montarAdmin() {
    const selo = h('small', { class: 'selo', hidden: true });
    const miolos = {};
    const caixa = h('div', { class: 'fila abaixo' }, Object.entries(FOLHAS_ADMIN).map(([id, nome]) => {
      miolos[id] = h('div', { class: 'rolagem', tabindex: '-1' });
      return h('section', { class: 'janela folha', 'data-k': id },
        h('button', { type: 'button', class: 'barra' }, h('b', {}, nome), id === 'pedidos' ? selo : null),
        h('div', { class: 'corpo' }, miolos[id]));
    }));
    const escolher = montarFolhas(caixa);
    escolher('pedidos');
    raizes.mural.append(caixa);
    telaMural.adm = { caixa, miolos, selo, escolher };
  }

  function desenharAdmin() {
    if (!telaMural.adm) montarAdmin();
    const { miolos, selo } = telaMural.adm;
    const a = estado.admin;
    if (!a) {
      const aviso = () => (estado.adminErro ? [h('p', { class: 'erro', role: 'alert' }, estado.adminErro), botao('Tentar de novo', () => trocarAba('administrar'))] : nota('Carregando…'));
      for (const m of Object.values(miolos)) preencher(m, aviso());
      return;
    }
    const n = estado.feed?.adminPending ?? 0;
    selo.hidden = !n;
    selo.textContent = String(n);
    preencher(miolos.pedidos, pedidosDoMural(a));
    preencher(miolos.repositorios, repositoriosDoMural(a));
    preencher(miolos.contas, contasDoMural(a));
  }

  const pedido = ({ titulo, detalhe, citacao, nao, sim }) => h('li', {},
    h('div', {}, h('b', {}, titulo), h('small', {}, detalhe), citacao ? h('p', {}, `“${citacao}”`) : null),
    h('span', { class: 'botoes' }, botao(nao[0], nao[1]), botao(sim[0], sim[1], { class: 'forte' })));
  const listaOu = (itens, desenhar, vazio) => (itens?.length ? h('ul', { class: 'lista' }, itens.map(desenhar)) : nota(vazio));

  function pedidosDoMural(a) {
    const apps = deps.appsDoCatalogo();
    return [
      h('h2', {}, 'Indicações de PIN'), listaOu(a.pinRequests, (r) => pedido({
        titulo: r.post.title,
        detalhe: `${r.post.author?.displayName ?? `@${r.post.githubLogin}`}, ${nomeRepo(r.post.repo)}, indicada por ${r.requestedBy.displayName}`,
        citacao: r.reason,
        nao: ['Recusar', () => acaoAdmin('decidirPin', { id: r.id, aprovar: false }, 'Indicação recusada.')],
        sim: ['Aprovar PIN', () => acaoAdmin('decidirPin', { id: r.id, aprovar: true }, 'PIN aprovado: a entrega está no topo do Mural.')],
      }), 'Nenhuma indicação aguardando.'),
      h('h2', {}, 'Reivindicações de autoria'), listaOu(a.authorClaims, (r) => pedido({
        titulo: r.post.title,
        detalhe: `${r.person.displayName} diz que construiu, ${nomeRepo(r.post.repo)}, publicado por @${r.post.githubLogin}`,
        nao: ['Recusar', () => acaoAdmin('decidirAutoria', { id: r.id, aprovar: false }, 'Reivindicação recusada.')],
        sim: ['Confirmar autoria', () => acaoAdmin('decidirAutoria', { id: r.id, aprovar: true }, `Autoria confirmada: ${r.person.displayName}.`)],
      }), 'Nenhuma reivindicação aguardando.'),
      h('h2', {}, 'Pedidos de acesso'), listaOu(a.accessRequests, (r) => pedido({
        titulo: r.person.displayName,
        detalhe: `quer ver ${nomeRepo(r.repo)}, libera o app ${apps.find((x) => x.id === r.app)?.nome ?? r.app}`,
        nao: ['Recusar', () => acaoAdmin('decidirAcesso', { id: r.id, aprovar: false }, 'Pedido recusado.')],
        sim: ['Conceder acesso', () => acaoAdmin('decidirAcesso', { id: r.id, aprovar: true }, `Acesso concedido a ${r.person.displayName}.`)],
      }), 'Nenhum pedido aguardando.'),
    ];
  }

  function repositoriosDoMural(a) {
    const apps = deps.appsDoCatalogo();
    return [
      nota('Um repositório aparece aqui na primeira entrega que o GitHub enviar. Ligue-o a um app: só quem tem acesso ao app abre as entregas dele.'),
      a.repos.length ? h('ul', { class: 'lista repositorios' }, a.repos.map((r) => {
        const incluir = h('input', { type: 'checkbox', checked: r.included, 'aria-label': `Incluir ${r.repo} no Mural`, 'data-foco': `incluir-${r.repo}` });
        const app = h('select', { 'aria-label': `App de ${r.repo}`, 'data-foco': `app-${r.repo}` }, h('option', { value: '' }, 'Livre (todos abrem)'),
          apps.map((x) => h('option', { value: x.id, selected: x.id === r.app }, x.nome)),
          r.app && !apps.some((x) => x.id === r.app) ? h('option', { value: r.app, selected: true }, r.app) : null);
        const salvar = () => acaoAdmin('repositorio', { repo: r.repo, app: app.value || null, incluido: incluir.checked }, `${nomeRepo(r.repo)} atualizado.`);
        incluir.addEventListener('change', salvar);
        app.addEventListener('change', salvar);
        return h('li', {}, h('label', { class: 'marcar' }, incluir,
          h('span', {}, h('b', {}, r.repo), h('small', {}, `${plural(r.posts, 'entrega', 'entregas')}${r.included ? '' : ', fora do Mural'}`))), app);
      })) : nota('Nenhum repositório ainda. Configure o webhook do GitHub (docs/mural.md).'),
    ];
  }

  // Pessoas, contas do GitHub e e-mails de commit. O autor de uma entrega é quem escreveu os commits
  // (o e-mail do Git), mesmo quando quem publica é a conta compartilhada.
  function contasDoMural(a) {
    const etiqueta = (texto, rotulo, pergunta, desligar) => h('span', { class: 'chip' }, texto,
      h('button', { type: 'button', 'aria-label': rotulo, title: rotulo, onclick: async () => { if (await confirmar(pergunta)) desligar(); } }, icone('x', 12)));

    const compartilhadas = (a.shared ?? []).map((c) => etiqueta(c.includes('@') ? c : `@${c}`, `Desmarcar ${c}`,
      { titulo: 'Deixar de ser compartilhada?', texto: `${c} volta a poder ser autora de entregas.`, ok: 'Desmarcar' },
      () => acaoAdmin('compartilhada', { conta: c, compartilhada: false }, `${c} não é mais compartilhada.`)));

    const linhaSolta = ({ titulo, detalhe, acao, args, conta }) => {
      const pessoa = h('select', { 'aria-label': `Pessoa de ${titulo}` }, h('option', { value: '' }, 'Ligar a…'), a.people.map((p) => h('option', { value: String(p.id) }, p.displayName)));
      const ligar = botao('Ligar', () => acaoAdmin(acao, { ...args, pessoa: pessoa.value }, `${titulo} ligado a ${pessoa.selectedOptions[0].textContent}.`), { class: 'forte', disabled: true });
      pessoa.addEventListener('change', () => { ligar.disabled = !pessoa.value; });
      return h('li', {}, h('div', {}, h('b', {}, titulo), h('small', {}, detalhe)),
        h('span', { class: 'botoes' }, pessoa, ligar,
          botao('É compartilhada', () => acaoAdmin('compartilhada', { conta, compartilhada: true }, `${titulo} marcada como compartilhada.`), { title: 'Conta usada por várias pessoas: nunca é autora' })));
    };
    const soltas = [
      ...(a.unlinkedEmails ?? []).map((u) => linhaSolta({ titulo: u.email, detalhe: `${u.name ? `${u.name}, ` : ''}${plural(u.commits, 'commit', 'commits')} sem pessoa`, acao: 'email', args: { email: u.email }, conta: u.email })),
      ...(a.unlinked ?? []).map((u) => linhaSolta({ titulo: `@${u.login}`, detalhe: `${plural(u.posts, 'entrega', 'entregas')} sem pessoa`, acao: 'github', args: { login: u.login }, conta: u.login })),
    ];

    const linhaPessoa = (p) => {
      const logins = p.githubLogins ?? (p.githubLogin ? [p.githubLogin] : []);
      const campo = h('input', { placeholder: 'GitHub ou e-mail', 'aria-label': `Adicionar conta do GitHub ou e-mail de commit de ${p.displayName}`, maxlength: '254', autocomplete: 'off', spellcheck: 'false', 'data-foco': `conta-${p.id}` });
      campo.value = estado.contas.get(p.id) ?? '';
      campo.addEventListener('input', () => estado.contas.set(p.id, campo.value));
      const adicionar = async (e) => {
        e.preventDefault();
        const digitado = campo.value;
        const v = digitado.trim().replace(/^@/, '');
        if (!v) return;
        estado.contas.delete(p.id); // se der certo, a lista é refeita com o campo vazio
        const certo = await (v.includes('@') ? acaoAdmin('email', { pessoa: p.id, email: v }, `${v.toLowerCase()} ligado a ${p.displayName}.`)
          : acaoAdmin('github', { pessoa: p.id, login: v }, `@${v} ligado a ${p.displayName}.`));
        if (!certo && !estado.contas.has(p.id)) estado.contas.set(p.id, digitado);
      };
      const etiquetas = [
        ...logins.map((l) => etiqueta(`@${l}`, `Desligar @${l}`,
          { titulo: `Desligar @${l} de ${p.displayName}?`, texto: 'As entregas dessa conta voltam a ficar sem pessoa.', ok: 'Desligar' },
          () => acaoAdmin('desligarGithub', { login: l }, `@${l} desligado.`))),
        ...(p.commitEmails ?? []).map((e) => etiqueta(e, `Desligar ${e}`,
          { titulo: `Desligar ${e} de ${p.displayName}?`, texto: 'Os commits com esse e-mail voltam a ficar sem pessoa.', ok: 'Desligar' },
          () => acaoAdmin('desligarEmail', { email: e }, `${e} desligado.`))),
      ];
      return h('li', { class: 'contas-de' }, avatar(p.displayName, p.username, 30), h('b', {}, p.displayName),
        h('div', { class: 'chips', 'aria-label': `Contas e e-mails de ${p.displayName}` }, etiquetas.length ? etiquetas : h('small', {}, 'Nada ligado')),
        h('form', { class: 'adicionar', onsubmit: adicionar }, campo, h('button', { type: 'submit', class: 'btn' }, 'Adicionar')));
    };

    return [
      nota('Quem constrói é identificado pelo e-mail dos commits, mesmo quando a publicação sai pela conta compartilhada. Uma pessoa pode ter várias contas e vários e-mails.'),
      h('div', { class: 'chips' }, h('small', {}, 'Contas compartilhadas (nunca são autoras):'), compartilhadas.length ? compartilhadas : h('small', {}, 'nenhuma')),
      soltas.length ? h('ul', { class: 'lista soltas' }, soltas) : null,
      h('ul', { class: 'lista' }, a.people.map(linhaPessoa)),
    ];
  }

  // ---------------------------------------------------------------- Perfis
  /** Traz o perfil para a frente, de onde quer que a pessoa tenha clicado. */
  async function abrirPerfil(id) {
    deps.irPara('perfis');
    if (estado.pessoas && !estado.pessoas.some((p) => p.id === id)) await carregarPessoas(); // entrou na HDL depois da última leitura
    if (estado.pessoas && !estado.pessoas.some((p) => p.id === id)) toast('Pessoa não encontrada.', 'erro');
    else escolherPessoa(id);
    desenharPerfis();
    if (!estado.pessoas) { await carregarPessoas(); desenharPerfis(); }
  }
  function escolherPessoa(id) {
    const mudou = estado.pessoa !== id;
    estado.pessoa = id;
    desenharPerfis();
    const rolagem = folhasPessoa.get(id)?.querySelector('.rolagem');
    if (rolagem && mudou) rolagem.scrollTop = 0;
    mostrarNaLista(telaPerfis.lista);
  }
  function garantirPerfil(id) {
    clearTimeout(relogios.perfil);
    if (id === null || frescos.has(`p${id}`)) return;
    relogios.perfil = setTimeout(async () => {
      if (estado.pessoa !== id || frescos.has(`p${id}`)) return;
      const lote = frescos;
      lote.add(`p${id}`);
      const era = estado;
      try {
        const [dados, feed] = await Promise.all([chamar('perfil', { pessoa: id }), chamar('feed', { autor: id })]);
        if (era !== estado) return; // a conta saiu enquanto a resposta vinha
        estado.perfis.set(id, { dados, posts: feed.posts });
        estado.me = feed.me ?? estado.me;
      } catch (err) {
        if (era !== estado) return;
        if (!estado.perfis.get(id)?.dados) estado.perfis.set(id, { erro: err.message });
        else toast(err.message, 'erro');
      }
      desenharPerfis();
    }, estado.perfis.has(id) ? 0 : ESPERA_DETALHE);
  }

  const contatoDe = (p) => [p.email, Number.isInteger(p.age) ? `${p.age} anos` : null].filter(Boolean).join(', ');
  const entregaPequena = (p) => h('button', { type: 'button', class: 'mini', onclick: () => abrirEntrega(p) }, iconeDoRepo(p, 26),
    h('span', {}, h('b', {}, p.title), h('small', {}, `${metaDe(p)}${p.locked ? ', sem acesso' : ''}`)));

  function corpoDoPerfil(id) {
    const perfil = estado.perfis.get(id);
    if (perfil?.erro) return [h('p', { class: 'erro', role: 'alert' }, perfil.erro), botao('Tentar de novo', () => { estado.perfis.delete(id); frescos.delete(`p${id}`); desenharPerfis(); })];
    // enquanto o perfil não chega, já mostra o que a lista de pessoas sabe
    const p = perfil?.dados.person ?? estado.pessoas.find((x) => x.id === id);
    const logins = p.githubLogins ?? (p.githubLogin ? [p.githubLogin] : []);
    const contato = contatoDe(p);
    const topo = h('div', { class: 'perfil-topo' }, avatar(p.displayName, p.username, 92),
      h('div', {}, h('h1', {}, p.displayName),
        h('small', {}, `@${p.username}${logins.length ? `, GitHub ${logins.map((l) => `@${l}`).join(', ')}` : ''}`),
        h('p', {}, p.bio || 'Sem bio ainda.'),
        contato ? h('small', {}, contato) : null),
      p.isMe ? botao('Editar meu perfil', () => deps.abrirMeuPerfil(), { 'data-foco': 'editar' }) : null);
    if (!perfil) return [topo, nota('Carregando as entregas…')];

    const { deliveries, pins, showcase } = perfil.dados;
    const doTime = estado.placar.dados?.people.find((x) => x.id === id);
    const recentes = perfil.posts.filter((x) => !x.superDelivery);
    return [topo,
      h('div', { class: 'numeros' },
        doTime ? h('span', {}, h('b', {}, doTime.commits.week.toLocaleString('pt-BR')), doTime.commits.week === 1 ? 'commit na semana' : 'commits na semana') : null,
        h('span', {}, h('b', {}, Number(deliveries).toLocaleString('pt-BR')), Number(deliveries) === 1 ? 'entrega' : 'entregas'),
        h('span', {}, h('b', {}, Number(pins).toLocaleString('pt-BR')), Number(pins) === 1 ? 'super entrega' : 'super entregas'),
        doTime ? h('span', {}, h('b', {}, `${conquistadas(doTime)} de ${CONQUISTAS.length}`), 'conquistas') : null),
      doTime ? h('button', { type: 'button', class: 'estante', 'data-foco': 'conquistas', 'aria-label': `Ver as conquistas de ${p.displayName}`, onclick: () => abrirConquistas(id) },
        estante(doTime, doTime.id === estado.placar.dados.me.id)) : null,
      logins.length ? null : nota(p.isMe
        ? 'Seu perfil ainda não está ligado ao GitHub. Peça a um administrador para ligar, e as suas entregas aparecem aqui.'
        : 'Esta pessoa ainda não está ligada ao GitHub.'),
      h('div', { class: 'perfil-listas' },
        showcase.length ? h('div', {}, h('h2', {}, 'Vitrine de super entregas'), showcase.map(entregaPequena)) : null,
        h('div', {}, h('h2', {}, 'Entregas recentes'), recentes.length ? recentes.map(entregaPequena)
          : nota(perfil.posts.length ? 'As recentes estão na vitrine.' : 'Nenhuma entrega ainda. As entregas aparecem aqui quando chegam do GitHub.')))];
  }

  function montarPerfis() {
    const lista = h('div', { class: 'lista-lateral' });
    lista.addEventListener('keydown', andarPelaLista(() => (estado.pessoas ?? []).map((p) => p.id), () => estado.pessoa, escolherPessoa));
    const fila = h('div', { class: 'fila ao-lado' });
    raizes.perfis.replaceChildren(h('div', { class: 'coluna lateral' }, h('h1', {}, 'Perfis'), h('p', {}, 'Todo mundo da HDL. Clique numa pessoa para ver o perfil e as entregas dela.'), lista), fila);
    telaPerfis = { lista, fila };
  }

  function desenharPerfis() {
    if (!telaPerfis) montarPerfis();
    const { lista, fila } = telaPerfis;
    const pessoas = estado.pessoas ?? [];
    if (pessoas.length && !pessoas.some((p) => p.id === estado.pessoa)) estado.pessoa = (pessoas.find((p) => p.username === deps.usuario()) ?? pessoas[0]).id;
    const topo = lista.scrollTop;
    trocarFilhos(lista,
      estado.pessoas ? null : estado.pessoasErro
        ? [h('p', { class: 'erro', role: 'alert' }, estado.pessoasErro), botao('Tentar de novo', async () => { await carregarPessoas(); desenharPerfis(); })]
        : h('p', {}, 'Carregando os perfis…'),
      pessoas.map((p) => h('button', { type: 'button', class: 'item pessoa-item', 'data-foco': `p${p.id}`, 'aria-current': p.id === estado.pessoa ? 'true' : null, onclick: () => escolherPessoa(p.id) },
        avatar(p.displayName, p.username, 38), h('span', {}, h('b', {}, p.displayName), h('small', {}, p.bio || 'Sem bio ainda.')))));
    lista.scrollTop = topo;

    const ids = pessoas.map((p) => p.id);
    for (const [id, el] of folhasPessoa) if (!ids.includes(id)) { el.remove(); folhasPessoa.delete(id); }
    fila.style.setProperty('--n', String(Math.max(1, Math.min(3, ids.length))));
    if (!pessoas.length) return;
    const semana = new Map(estado.placar.dados?.people.map((p) => [p.id, p.commits.week]));
    for (const p of pessoas) {
      let folha = folhasPessoa.get(p.id);
      if (!folha) {
        folha = h('section', { class: 'janela folha perfil', 'data-k': String(p.id) },
          h('button', { type: 'button', class: 'barra', onclick: () => escolherPessoa(p.id) }), h('div', { class: 'corpo' }, h('div', { class: 'rolagem perfil', tabindex: '-1' })));
        folhasPessoa.set(p.id, folha);
        fila.append(folha);
      }
      folha.querySelector('.barra').replaceChildren(avatar(p.displayName, p.username, 24), h('b', {}, p.displayName),
        h('em', {}, semana.has(p.id) ? `${contar(semana.get(p.id), 'commits')} na semana` : `@${p.username}`));
    }
    enfileirar(fila, rodada(ids.map(String), String(estado.pessoa)), 2);
    preencher(folhasPessoa.get(estado.pessoa).querySelector('.rolagem'), corpoDoPerfil(estado.pessoa));
    garantirPerfil(estado.pessoa);
  }

  return {
    async mostrar(view) {
      const era = estado;
      if (view === 'perfis') frescos = new Set([...frescos].filter((x) => x.startsWith('e'))); // relê os perfis a cada visita
      else estado.avulsa = null;
      const desenhar = view === 'perfis' ? desenharPerfis : desenharMural;
      desenhar();
      const pessoas = estado.pessoas ? null : carregarPessoas().then(() => { if (era === estado) desenhar(); });
      const ranking = view === 'perfis' || estado.aba !== 'entregas' ? carregarRanking() : null;
      if (view === 'mural') {
        await carregarFeed();
        if (era === estado && estado.aba === 'administrar') { await recarregarAdmin(); if (era === estado) desenharMural(); }
      }
      await Promise.all([pessoas, ranking]);
    },
    /** Saiu da conta: esquece tudo o que foi carregado. */
    limpar() {
      for (const r of Object.values(relogios)) clearTimeout(r);
      estado = novoEstado();
      frescos = new Set();
      pedidoFeed += 1;
      pedidoRanking += 1;
      for (const m of [folhas, folhasPessoa, campos, formularios]) m.clear();
      telaMural = null;
      telaPerfis = null;
      raizes.mural.replaceChildren();
      raizes.perfis.replaceChildren();
    },
  };
}
