// Equipe na Central HDL: o Mural (blog interno das entregas) e os Perfis.
// Tudo entra como texto (nunca innerHTML). Quem decide o que cada pessoa vê é o banco: entrega de um
// repositório sem acesso chega "trancada", só com autor, título, repositório e reações.

const ELOGIOS = [
  ['salvou-o-dia', 'Salvou o dia'],
  ['codigo-impecavel', 'Código impecável'],
  ['ajudou-o-time', 'Ajudou o time'],
  ['resolveu-o-cliente', 'Resolveu pro cliente'],
];
const TIPO = { pr: 'PR', push: 'Commits', release: 'Release' };

const relativo = (iso) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(s)) return '';
  if (s < 60) return 'agora';
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `há ${Math.floor(s / 86400)} d`;
  return new Date(iso).toLocaleDateString('pt-BR');
};
const nomeRepo = (r) => String(r ?? '').split('/')[1] ?? r;

/**
 * deps: { api, h, svg, toast, iniciais, raiz, appsDoCatalogo(), abrirMeuPerfil(), aoPendencias(n), irPara(view) }
 * Devolve { mostrar(view), limpar() } com view 'mural' ou 'perfis'.
 */
export function montarEquipe(deps) {
  const { api, h, svg, toast, iniciais, raiz } = deps;
  const ICONE = {
    curtir: () => svg('M7 11v9H4v-9z', 'M7 11l4-7a2 2 0 0 1 3 2l-1 4h5a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7'),
    elogio: () => svg('M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z'),
    comentario: () => svg('M4 5h16v11H8l-4 4z'),
    pin: () => svg('M9 3h6l-1 6 3 3H7l3-3z', 'M12 12v9'),
    cadeado: () => svg('M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'),
    voltar: () => svg('M15 6l-6 6 6 6'),
    lapis: () => svg('M4 20h4L19 9l-4-4L4 16z'),
  };

  const estado = {
    view: 'mural',
    feed: null,          // { posts, pinned, next, me, repos, adminPending }
    carregando: false,
    erro: '',
    filtroRepo: '',
    filtroAutor: '',
    detalhes: new Map(), // id -> entrega aberta (com comentários) | 'carregando'
    expandidos: new Set(),
    painel: new Map(),   // id -> 'elogios' | 'pin' | 'contexto' | 'trancado'
    pessoas: null,
    perfil: null,        // perfil público aberto (view perfis)
    perfilFeed: null,
    admin: null,
    adminAberto: false,
  };

  const chamar = (acao, args) => api.mural(acao, args);
  async function tentar(fn) {
    try { return await fn(); } catch (err) { toast(err.message, 'erro'); return undefined; }
  }

  // ---------------------------------------------------------------- dados
  const listas = () => [estado.feed?.posts, estado.feed?.pinned, estado.perfilFeed?.posts, estado.perfil?.showcase];
  function trocarPost(p) {
    if (!p?.id) return;
    for (const lista of listas()) {
      if (!Array.isArray(lista)) continue;
      const i = lista.findIndex((x) => x.id === p.id);
      if (i >= 0) lista[i] = { ...lista[i], ...p };
    }
    const d = estado.detalhes.get(p.id);
    if (d && typeof d === 'object') estado.detalhes.set(p.id, { ...d, ...p });
    redesenharCartao(p.id);
  }
  const acharPost = (id) => listas().flatMap((l) => (Array.isArray(l) ? l : [])).find((x) => x.id === id);

  async function carregarFeed({ mais = false } = {}) {
    if (estado.carregando) return;
    estado.carregando = true;
    if (!mais) estado.erro = '';
    if (!mais) desenhar();
    try {
      const r = await chamar('feed', { antes: mais ? estado.feed?.next : null, repo: estado.filtroRepo || null, autor: estado.filtroAutor || null });
      if (mais && estado.feed) estado.feed = { ...r, pinned: estado.feed.pinned, posts: [...estado.feed.posts, ...r.posts] };
      else estado.feed = r;
      deps.aoPendencias(r.adminPending ?? 0);
    } catch (err) {
      estado.erro = err.message;
    } finally {
      estado.carregando = false;
      desenhar();
    }
  }

  async function carregarPessoas() {
    try { estado.pessoas = await chamar('pessoas'); } catch (err) { estado.erro = err.message; }
  }

  async function abrirPerfilPublico(id) {
    estado.view = 'perfis';
    estado.perfil = 'carregando';
    estado.perfilFeed = null;
    deps.irPara?.('perfis');
    desenhar();
    try {
      const [p, f] = await Promise.all([chamar('perfil', { pessoa: id }), chamar('feed', { autor: id })]);
      estado.perfil = p;
      estado.perfilFeed = f;
      if (!estado.feed) estado.feed = { ...f, posts: [], pinned: [] }; // papel e "admin" para os botões dos cartões
    } catch (err) {
      estado.perfil = null;
      toast(err.message, 'erro');
    }
    desenhar();
  }

  // ---------------------------------------------------------------- ações
  async function alternarExpandido(p) {
    if (p.locked) {
      estado.painel.set(p.id, estado.painel.get(p.id) === 'trancado' ? null : 'trancado');
      return redesenharCartao(p.id);
    }
    if (estado.expandidos.has(p.id)) {
      estado.expandidos.delete(p.id);
      return redesenharCartao(p.id);
    }
    estado.expandidos.add(p.id);
    if (typeof estado.detalhes.get(p.id) !== 'object') {
      estado.detalhes.set(p.id, 'carregando');
      redesenharCartao(p.id);
      const d = await tentar(() => chamar('entrega', { id: p.id }));
      if (d) estado.detalhes.set(p.id, d);
      else { estado.detalhes.delete(p.id); estado.expandidos.delete(p.id); }
    }
    redesenharCartao(p.id);
  }

  const curtir = (p) => tentar(async () => trocarPost(await chamar('curtir', { id: p.id, ligar: !p.likedByMe })));
  const elogiar = (p, tipo) => tentar(async () => trocarPost(await chamar('elogiar', { id: p.id, tipo, ligar: !p.myKudos?.includes(tipo) })));

  async function comentar(p, campo, botao) {
    botao.disabled = true;
    const d = await tentar(() => chamar('comentar', { id: p.id, texto: campo.value }));
    botao.disabled = false;
    if (!d) return;
    estado.detalhes.set(p.id, d);
    trocarPost({ id: p.id, comments: d.commentList.length });
  }
  async function apagarComentario(p, c) {
    if (!confirm('Apagar este comentário?')) return;
    const d = await tentar(() => chamar('apagarComentario', { id: c.id }));
    if (!d) return;
    estado.detalhes.set(p.id, d);
    trocarPost({ id: p.id, comments: d.commentList.length });
  }
  async function indicarPin(p, campo, botao) {
    botao.disabled = true;
    const r = await tentar(() => chamar('indicarPin', { id: p.id, motivo: campo.value }));
    botao.disabled = false;
    if (!r) return;
    estado.painel.delete(p.id);
    trocarPost(r);
    toast('Indicação enviada. Um administrador da HDL vai avaliar.');
  }
  // O motivo vem do painel "fixar" do cartão: o Electron não tem window.prompt() (devolve nada e o PIN nunca saía).
  async function fixar(p, ligar, motivo = null, botao = null) {
    if (!ligar && !confirm('Tirar o PIN desta entrega? Ela sai do topo do Mural e da vitrine do autor.')) return;
    if (botao) botao.disabled = true;
    const r = await tentar(() => chamar('fixar', { id: p.id, ligar, motivo }));
    if (botao) botao.disabled = false;
    if (!r) return;
    estado.painel.delete(p.id);
    toast(ligar ? 'Entrega fixada como super entrega por 7 dias.' : 'PIN removido.');
    if (estado.view === 'mural') await carregarFeed();
    else trocarPost(r);
  }
  async function salvarContexto(p, campo, ocultar, botao) {
    botao.disabled = true;
    const r = await tentar(() => chamar('contexto', { id: p.id, texto: campo.value, ocultar: ocultar.checked }));
    botao.disabled = false;
    if (!r) return;
    estado.painel.delete(p.id);
    trocarPost(r);
    toast(r.hidden ? 'Entrega oculta do Mural (só você a vê).' : 'Contexto salvo.');
  }
  async function pedirAcesso(p, botao) {
    botao.disabled = true;
    const r = await tentar(() => chamar('pedirAcesso', { repo: p.repo }));
    if (!r) { botao.disabled = false; return; }
    botao.textContent = 'Pedido enviado';
    toast(`Pedido de acesso a ${nomeRepo(p.repo)} enviado aos administradores da HDL.`);
  }

  // ---------------------------------------------------------------- peças
  function avatar(pessoa, tamanho = '') {
    const nome = pessoa?.displayName ?? '?';
    const el = h('span', { class: `avatar ${tamanho}`.trim(), 'aria-hidden': 'true' }, iniciais(nome) || '?');
    if (pessoa?.avatarColor) el.style.backgroundColor = pessoa.avatarColor;
    return el;
  }

  /**
   * Quem construiu. O autor é quem escreveu os commits, não a conta que publicou: com a conta compartilhada
   * (hdldev123), mostra "via @hdldev123". Release da conta compartilhada é da Equipe HDL.
   */
  function autorDe(p) {
    const autores = p.authors ?? (p.author ? [p.author] : []);
    const via = p.sharedAccount ? ` · via @${p.githubLogin}` : '';
    if (p.team) {
      return h('span', { class: 'post-autor' }, h('span', { class: 'avatar avatar-p equipe', 'aria-hidden': 'true' }, 'HDL'),
        h('span', { class: 'post-autor-txt' }, h('b', {}, 'Equipe HDL'), h('small', { class: 'mono' }, `publicado por @${p.githubLogin}`)));
    }
    if (!autores.length) {
      const guest = estado.feed?.me?.role === 'guest';
      const reivindicacao = guest ? null : p.claimed
        ? h('small', { class: 'post-reivindicado mono' }, 'reivindicação enviada')
        : h('button', { type: 'button', class: 'link-btn post-reivindicar', title: 'Diga que foi você; um administrador confirma', onclick: (e) => reivindicar(p, e.currentTarget) }, 'Fui eu que construí');
      return h('span', { class: 'post-autor' }, h('span', { class: 'avatar avatar-p sem-vinculo', 'aria-hidden': 'true' }, '?'),
        p.sharedAccount
          ? h('span', { class: 'post-autor-txt' }, h('b', {}, 'Autoria a definir'), h('small', { class: 'mono' }, `conta compartilhada @${p.githubLogin}`))
          : h('span', { class: 'post-autor-txt' }, h('b', {}, `@${p.githubLogin}`), h('small', { class: 'mono' }, 'GitHub sem vínculo')),
        reivindicacao);
    }
    if (autores.length === 1) {
      const a = autores[0];
      return h('button', { type: 'button', class: 'post-autor', title: `Ver o perfil de ${a.displayName}`, onclick: () => abrirPerfilPublico(a.id) },
        avatar(a, 'avatar-p'), h('span', { class: 'post-autor-txt' }, h('b', {}, a.displayName), h('small', { class: 'mono' }, `@${a.username}${via}`)));
    }
    // a quatro (ou mais) mãos: todos levam o crédito
    const nomes = autores.flatMap((a, i) => [
      i === 0 ? null : i === autores.length - 1 ? ' e ' : ', ',
      h('button', { type: 'button', class: 'link-autor', title: `Ver o perfil de ${a.displayName}`, onclick: () => abrirPerfilPublico(a.id) }, a.displayName),
    ]);
    return h('span', { class: 'post-autor varios' },
      h('span', { class: 'avatares', 'aria-hidden': 'true' }, autores.slice(0, 3).map((a) => avatar(a, 'avatar-p'))),
      h('span', { class: 'post-autor-txt' }, h('b', {}, nomes), h('small', { class: 'mono' }, `${autores.length} autores${via}`)));
  }

  async function reivindicar(p, botao) {
    botao.disabled = true;
    const r = await tentar(() => chamar('reivindicar', { id: p.id }));
    if (!r) { botao.disabled = false; return; }
    trocarPost(r);
    toast('Reivindicação enviada. Um administrador da HDL confirma a autoria.');
  }

  async function salvarAutores(p, caixas, botao, automatica = false) {
    botao.disabled = true;
    const pessoas = automatica ? [] : caixas.filter((c) => c.checked).map((c) => Number(c.value));
    const r = await tentar(() => chamar('definirAutores', { id: p.id, pessoas }));
    botao.disabled = false;
    if (!r) return;
    estado.painel.delete(p.id);
    trocarPost(r);
    toast(automatica ? 'Autoria volta a vir dos commits.' : 'Autoria atualizada.');
  }

  function numeros(p) {
    if (p.locked) return null;
    const partes = [];
    if (Number.isInteger(p.additions)) partes.push(h('span', { class: 'mais' }, `+${p.additions}`), h('span', { class: 'menos' }, `−${p.deletions ?? 0}`));
    if (Number.isInteger(p.changedFiles)) partes.push(h('span', {}, `${p.changedFiles} ${p.changedFiles === 1 ? 'arquivo' : 'arquivos'}`));
    if (p.commitsCount) partes.push(h('span', {}, `${p.commitsCount} ${p.commitsCount === 1 ? 'commit' : 'commits'}`));
    return partes.length ? h('div', { class: 'post-numeros mono' }, partes) : null;
  }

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
      if (titulo) { blocos.push(h('h4', { class: 'md-titulo' }, emLinha(titulo[1]))); paragrafo = null; continue; }
      if (paragrafo) paragrafo.append(' ', ...emLinha(linha.trim()));
      else { paragrafo = h('p', {}, emLinha(linha.trim())); blocos.push(paragrafo); }
    }
    return h('div', { class: 'post-corpo md' }, blocos);
  }

  /** O começo do texto em uma linha, sem marcação: aparece no card fechado (clicar abre tudo). */
  function resumo(p) {
    if (p.locked || !p.body || estado.expandidos.has(p.id)) return null;
    const texto = String(p.body).replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)
      .map((l) => l.trim()).filter((l) => l && !/^#{1,6}\s/.test(l))
      .map((l) => l.replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'))
      .join(' ');
    if (!texto) return null;
    const curto = texto.length > 260 ? `${texto.slice(0, 260).replace(/\s+\S*$/, '')}…` : texto;
    return h('button', { type: 'button', class: 'post-resumo', title: 'Ler tudo', onclick: () => alternarExpandido(p) },
      curto, texto.length > 260 ? h('span', { class: 'post-ler-mais' }, ' Ler tudo') : null);
  }

  function corpoAberto(p) {
    const d = estado.detalhes.get(p.id);
    if (d === 'carregando') return h('p', { class: 'post-carregando' }, 'Abrindo a entrega…');
    if (!d || typeof d !== 'object') return null;
    const partes = [];
    if (d.authorNote) partes.push(h('div', { class: 'post-contexto' }, h('span', { class: 'mono rotulo' }, 'CONTEXTO DO AUTOR'), h('p', {}, d.authorNote)));
    if (d.body) partes.push(markdown(d.body));
    if (d.commits?.length) {
      partes.push(h('ul', { class: 'post-commits mono' }, d.commits.map((c) => h('li', {}, h('code', {}, String(c.sha).slice(0, 7)), ` ${c.message}`))));
    }
    if (d.url) partes.push(h('a', { class: 'link-btn post-link', href: d.url, target: '_blank', rel: 'noopener' }, 'Ver no GitHub'));
    partes.push(h('ul', { class: 'comentarios', 'aria-label': 'Comentários' }, (d.commentList ?? []).map((c) => h('li', { class: 'comentario' },
      avatar(c.author, 'avatar-p'),
      h('div', {}, h('div', { class: 'comentario-cab' }, h('b', {}, c.author?.displayName ?? '?'), h('small', {}, relativo(c.createdAt)),
        c.canDelete ? h('button', { type: 'button', class: 'link-btn comentario-apagar', onclick: () => apagarComentario(p, c) }, 'Apagar') : null),
      h('p', {}, c.body))))));
    if (d.canComment) {
      const campo = h('textarea', { rows: '2', maxlength: '1000', placeholder: 'Escreva um comentário (use @usuário para mencionar)', 'aria-label': 'Comentário' });
      const botao = h('button', { type: 'submit', class: 'btn btn-p' }, 'Comentar');
      partes.push(h('form', { class: 'comentar', onsubmit: (e) => { e.preventDefault(); comentar(p, campo, botao); } }, campo, botao));
    } else {
      partes.push(h('p', { class: 'post-nota' }, 'Convidados acompanham o Mural, curtem e elogiam, mas não comentam.'));
    }
    return h('div', { class: 'post-aberto' }, partes);
  }

  function fecharPainel(p) {
    estado.painel.delete(p.id);
    redesenharCartao(p.id);
  }

  function painelDe(p) {
    const qual = estado.painel.get(p.id);
    if (qual === 'trancado') {
      const botao = h('button', { type: 'button', class: 'btn btn-p', onclick: (e) => pedirAcesso(p, e.currentTarget) }, 'Pedir acesso');
      return h('div', { class: 'post-painel trancado', role: 'status' }, ICONE.cadeado(),
        h('p', {}, `Você não tem acesso ao repositório ${nomeRepo(p.repo)}. Peça o acesso a um administrador da HDL.`), botao);
    }
    if (qual === 'elogios') {
      return h('div', { class: 'post-painel elogios', role: 'group', 'aria-label': 'Elogiar' }, ELOGIOS.map(([tipo, rotulo]) =>
        h('button', { type: 'button', class: 'chip-elogio', 'aria-pressed': String(Boolean(p.myKudos?.includes(tipo))), disabled: p.mine, onclick: () => elogiar(p, tipo) },
          rotulo, p.kudos?.[tipo] ? h('small', { class: 'mono' }, String(p.kudos[tipo])) : null)),
      h('small', { class: 'post-nota' }, p.mine ? 'Não dá para elogiar a própria entrega.' : 'Até 5 elogios por semana.'));
    }
    if (qual === 'pin') {
      const campo = h('textarea', { rows: '2', maxlength: '500', placeholder: 'Qual problema grande esta entrega resolveu?', 'aria-label': 'Motivo da indicação' });
      const botao = h('button', { type: 'submit', class: 'btn btn-p' }, 'Indicar');
      return h('form', { class: 'post-painel', onsubmit: (e) => { e.preventDefault(); indicarPin(p, campo, botao); } },
        h('p', {}, 'Indique como super entrega. Um administrador da HDL aprova o PIN.'), campo,
        h('div', { class: 'post-painel-acoes' }, h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => fecharPainel(p) }, 'Cancelar'), botao));
    }
    if (qual === 'fixar') {
      const campo = h('textarea', { rows: '2', maxlength: '500', placeholder: 'Qual problema grande esta entrega resolveu? (aparece no Mural)', 'aria-label': 'Motivo do PIN' });
      campo.value = p.pinReason ?? '';
      const botao = h('button', { type: 'submit', class: 'btn btn-p' }, 'Fixar por 7 dias');
      return h('form', { class: 'post-painel', onsubmit: (e) => { e.preventDefault(); fixar(p, true, campo.value.trim() || null, botao); } },
        h('p', {}, 'Fixar como super entrega: fica 7 dias no topo do Mural e para sempre na vitrine do autor.'), campo,
        h('div', { class: 'post-painel-acoes' }, h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => fecharPainel(p) }, 'Cancelar'), botao));
    }
    if (qual === 'autoria') {
      const atuais = new Set((p.authors ?? []).map((a) => a.id));
      const caixas = (estado.pessoas ?? []).map((pe) => {
        const c = h('input', { type: 'checkbox', value: String(pe.id) });
        c.checked = atuais.has(pe.id);
        return { c, pe };
      });
      const salvar = h('button', { type: 'button', class: 'btn btn-p', onclick: (e) => salvarAutores(p, caixas.map((x) => x.c), e.currentTarget) }, 'Salvar autores');
      return h('div', { class: 'post-painel' },
        h('p', {}, 'Quem construiu esta entrega? A autoria definida aqui vale no lugar da que vem dos commits.'),
        h('div', { class: 'autoria-opcoes' }, caixas.map(({ c, pe }) => h('label', { class: 'autoria-opcao' }, c, avatar(pe, 'avatar-p'), pe.displayName))),
        h('div', { class: 'post-painel-acoes' },
          h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: (e) => salvarAutores(p, [], e.currentTarget, true) }, 'Usar a autoria dos commits'),
          h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => fecharPainel(p) }, 'Cancelar'), salvar));
    }
    if (qual === 'contexto') {
      const atual = estado.detalhes.get(p.id);
      const campo = h('textarea', { rows: '2', maxlength: '500', placeholder: 'Ex.: isso resolve o fechamento manual do fim do mês', 'aria-label': 'Contexto' });
      campo.value = (typeof atual === 'object' && atual?.authorNote) || p.authorNote || '';
      const ocultar = h('input', { type: 'checkbox' });
      ocultar.checked = Boolean(p.hidden);
      const botao = h('button', { type: 'submit', class: 'btn btn-p' }, 'Salvar');
      return h('form', { class: 'post-painel', onsubmit: (e) => { e.preventDefault(); salvarContexto(p, campo, ocultar, botao); } },
        h('p', {}, 'Conte para o time o porquê desta entrega.'), campo,
        h('label', { class: 'post-ocultar' }, ocultar, 'Ocultar esta entrega do Mural'),
        h('div', { class: 'post-painel-acoes' }, h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => fecharPainel(p) }, 'Cancelar'), botao));
    }
    return null;
  }

  function alternarPainel(p, qual) {
    estado.painel.set(p.id, estado.painel.get(p.id) === qual ? null : qual);
    redesenharCartao(p.id);
  }

  const totalElogios = (p) => Object.values(p.kudos ?? {}).reduce((a, n) => a + n, 0);
  const metaDe = (p) => `${TIPO[p.kind] ?? p.kind}${p.number ? ` #${p.number}` : ''}${p.ref && p.kind !== 'pr' ? ` · ${p.ref}` : ''} · ${relativo(p.happenedAt)}`;
  const chipRepo = (p) => h('span', { class: `chip-repo mono${p.locked ? ' trancado' : ''}`, title: p.locked ? 'Você não tem acesso a este repositório' : p.repo },
    p.locked ? ICONE.cadeado() : null, nomeRepo(p.repo));
  const tituloDe = (p, classe = 'post-titulo') => h('button', { type: 'button', class: classe,
    'aria-expanded': String(p.locked ? estado.painel.get(p.id) === 'trancado' : estado.expandidos.has(p.id)), onclick: () => alternarExpandido(p) }, p.title);

  function acoesDe(p) {
    const admin = estado.feed?.me?.admin;
    const guest = estado.feed?.me?.role === 'guest';
    const elogios = totalElogios(p);
    const acoes = [
      h('button', { type: 'button', class: 'acao', 'aria-pressed': String(Boolean(p.likedByMe)), title: 'Curtir', onclick: () => curtir(p) },
        ICONE.curtir(), h('span', {}, p.likes ? String(p.likes) : 'Curtir')),
      h('button', { type: 'button', class: 'acao', 'aria-pressed': String(Boolean(p.myKudos?.length)), 'aria-expanded': String(estado.painel.get(p.id) === 'elogios'), title: 'Elogiar', onclick: () => alternarPainel(p, 'elogios') },
        ICONE.elogio(), h('span', {}, elogios ? String(elogios) : 'Elogiar')),
      h('button', { type: 'button', class: 'acao', title: p.locked ? 'Sem acesso ao repositório' : 'Comentários', onclick: () => alternarExpandido(p) },
        ICONE.comentario(), h('span', {}, p.comments ? String(p.comments) : 'Comentar')),
    ];
    if (!p.locked && !guest && !p.mine && !p.pinned) {
      acoes.push(h('button', { type: 'button', class: 'acao', 'aria-pressed': String(Boolean(p.pinRequested)), disabled: p.pinRequested,
        title: p.pinRequested ? 'Você já indicou esta entrega' : 'Indicar como super entrega', onclick: () => alternarPainel(p, 'pin') },
      ICONE.pin(), h('span', {}, p.pinRequested ? 'Indicada' : 'Indicar PIN')));
    }
    if (admin) {
      acoes.push(p.pinned
        ? h('button', { type: 'button', class: 'acao', onclick: () => fixar(p, false) }, ICONE.pin(), h('span', {}, 'Desafixar'))
        : h('button', { type: 'button', class: 'acao', 'aria-expanded': String(estado.painel.get(p.id) === 'fixar'), title: 'Fixar como super entrega',
          onclick: () => alternarPainel(p, 'fixar') }, ICONE.pin(), h('span', {}, 'Fixar')));
    }
    if (admin) acoes.push(h('button', { type: 'button', class: 'acao', 'aria-expanded': String(estado.painel.get(p.id) === 'autoria'), title: 'Definir quem construiu', onclick: () => alternarPainel(p, 'autoria') }, ICONE.lapis(), h('span', {}, 'Autoria')));
    if (p.mine) acoes.push(h('button', { type: 'button', class: 'acao', onclick: () => alternarPainel(p, 'contexto') }, ICONE.lapis(), h('span', {}, 'Contexto')));
    return h('footer', { class: 'post-acoes' }, acoes);
  }

  function cartao(p) {
    if (p.superDelivery) return cartaoSuper(p);
    const aberto = estado.expandidos.has(p.id);
    return h('article', { class: `post${p.locked ? ' trancado' : ''}${p.hidden ? ' oculto' : ''}`, 'data-id': String(p.id) },
      h('header', { class: 'post-cab' }, autorDe(p), h('span', { class: 'post-meta mono' }, metaDe(p)), chipRepo(p)),
      p.hidden ? h('div', { class: 'post-nota' }, 'Oculta do Mural: só você vê esta entrega.') : null,
      tituloDe(p),
      resumo(p),
      numeros(p),
      aberto && !p.locked ? corpoAberto(p) : null,
      acoesDe(p),
      painelDe(p));
  }

  /**
   * Super entrega: um "bilhete" — a história à esquerda (título, por que foi super, autor) e, depois da
   * picotada, o placar com os números. Fica assim para sempre, não só nos 7 dias no topo.
   */
  function cartaoSuper(p) {
    const aberto = estado.expandidos.has(p.id);
    const dias = p.pinnedUntil ? Math.ceil((new Date(p.pinnedUntil) - Date.now()) / 86400000) : 0;
    const quando = p.pinned
      ? `no topo por mais ${dias} ${dias === 1 ? 'dia' : 'dias'}`
      : `super entrega desde ${new Date(p.pinnedAt).toLocaleDateString('pt-BR')}`;
    const elogios = totalElogios(p);
    const linha = (valor, rotulo, classe = '') => h('div', { class: `placar-linha ${classe}`.trim() }, h('b', { class: 'mono' }, valor), h('small', {}, rotulo));

    const placar = p.locked
      ? [h('span', { class: 'placar-cadeado' }, ICONE.cadeado()), h('p', { class: 'placar-nota' }, 'Números só para quem tem acesso ao repositório.')]
      : [
        Number.isInteger(p.additions) ? linha(`+${p.additions}`, 'linhas novas', 'mais') : null,
        Number.isInteger(p.deletions) ? linha(`−${p.deletions}`, 'linhas removidas', 'menos') : null,
        h('div', { class: 'placar-mini mono' },
          Number.isInteger(p.changedFiles) ? h('span', {}, h('b', {}, String(p.changedFiles)), p.changedFiles === 1 ? ' arquivo' : ' arquivos') : null,
          p.commitsCount ? h('span', {}, h('b', {}, String(p.commitsCount)), p.commitsCount === 1 ? ' commit' : ' commits') : null),
      ];
    const destaques = ELOGIOS.filter(([tipo]) => p.kudos?.[tipo]).map(([tipo, rotulo]) => h('li', {}, rotulo, h('span', { class: 'mono' }, `×${p.kudos[tipo]}`)));

    return h('article', { class: `post fixado${p.locked ? ' trancado' : ''}${p.hidden ? ' oculto' : ''}`, 'data-id': String(p.id) },
      h('div', { class: 'bilhete' },
        h('div', { class: 'bilhete-historia' },
          h('div', { class: 'bilhete-topo mono' },
            h('span', { class: 'bilhete-rotulo' }, '// SUPER ENTREGA'),
            h('span', { class: 'bilhete-quando' }, p.pinnedBy ? `fixada por ${p.pinnedBy.displayName} · ${quando}` : quando)),
          tituloDe(p, 'post-titulo bilhete-titulo'),
          p.pinReason ? h('blockquote', { class: 'bilhete-motivo' }, p.pinReason) : null,
          resumo(p),
          h('header', { class: 'post-cab' }, autorDe(p), h('span', { class: 'post-meta mono' }, metaDe(p)), chipRepo(p)),
          // tudo do lado da história: o picotado atravessa o bilhete inteiro
          p.hidden ? h('div', { class: 'post-nota' }, 'Oculta do Mural: só você vê esta entrega.') : null,
          aberto && !p.locked ? corpoAberto(p) : null,
          acoesDe(p),
          painelDe(p)),
        h('aside', { class: 'bilhete-placar', 'aria-label': 'Números da entrega' },
          placar,
          h('div', { class: 'placar-elogios' },
            h('span', { class: 'mono' }, h('b', {}, String(elogios)), elogios === 1 ? ' elogio' : ' elogios'),
            destaques.length ? h('ul', {}, destaques) : null))));
  }

  function redesenharCartao(id) {
    const p = acharPost(id);
    if (!p) return;
    // o mesmo post pode aparecer duas vezes (fixado e na lista): redesenha os dois
    for (const el of raiz.querySelectorAll(`article.post[data-id="${Number(id)}"]`)) el.replaceWith(cartao(p));
  }

  // ---------------------------------------------------------------- telas
  const vazio = (titulo, texto) => h('div', { class: 'vazio-caixa' }, ICONE.comentario(), h('h2', {}, titulo), h('p', {}, texto));

  function filtros() {
    const repos = estado.feed?.repos ?? [];
    const selRepo = h('select', { 'aria-label': 'Repositório', onchange: (e) => { estado.filtroRepo = e.target.value; carregarFeed(); } },
      h('option', { value: '' }, 'Todos os repositórios'),
      repos.map((r) => h('option', { value: r.repo, selected: r.repo === estado.filtroRepo }, `${nomeRepo(r.repo)}${r.open ? '' : ' (sem acesso)'}`)));
    const selPessoa = h('select', { 'aria-label': 'Pessoa', onchange: (e) => { estado.filtroAutor = e.target.value; carregarFeed(); } },
      h('option', { value: '' }, 'Todas as pessoas'),
      (estado.pessoas ?? []).map((p) => h('option', { value: String(p.id), selected: String(p.id) === estado.filtroAutor }, p.displayName)));
    const acoes = [selRepo, selPessoa, h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => carregarFeed() }, 'Atualizar')];
    if (estado.feed?.me?.admin) {
      const n = estado.feed.adminPending ?? 0;
      acoes.push(h('button', { type: 'button', class: 'btn btn-p', 'aria-expanded': String(estado.adminAberto), onclick: alternarAdmin },
        'Administrar Mural', n ? h('small', { class: 'selo mono' }, String(n)) : null));
    }
    return h('div', { class: 'mural-filtros' }, acoes);
  }

  function telaMural() {
    const partes = [filtros()];
    if (estado.adminAberto) partes.push(telaAdmin());
    if (estado.erro) partes.push(h('p', { class: 'entrada-erro', role: 'alert' }, estado.erro));
    if (!estado.feed) {
      if (!estado.erro) partes.push(h('p', { class: 'post-carregando' }, 'Carregando o Mural…'));
      return partes;
    }
    if (estado.feed.pinned.length) {
      partes.push(h('h2', { class: 'mono rotulo' }, 'SUPER ENTREGAS'), h('div', { class: 'posts' }, estado.feed.pinned.map(cartao)));
    }
    partes.push(h('h2', { class: 'mono rotulo' }, 'ENTREGAS RECENTES'));
    if (!estado.feed.posts.length) {
      partes.push(vazio('Nenhuma entrega por aqui ainda', estado.feed.me?.admin
        ? 'Inclua os repositórios em "Administrar Mural". As entregas chegam do GitHub sozinhas.'
        : 'Quando o time mergear um PR ou publicar uma versão, ela aparece aqui.'));
    } else {
      // a entrega fixada já está no topo: não repete o bilhete na lista
      const noTopo = new Set(estado.feed.pinned.map((x) => x.id));
      partes.push(h('div', { class: 'posts' }, estado.feed.posts.filter((x) => !noTopo.has(x.id)).map(cartao)));
    }
    if (estado.feed.next) {
      partes.push(h('button', { type: 'button', class: 'btn btn-sec mural-mais', disabled: estado.carregando, onclick: () => carregarFeed({ mais: true }) },
        estado.carregando ? 'Carregando…' : 'Ver entregas anteriores'));
    }
    return partes;
  }

  const contatoDe = (p) => [p.email, Number.isInteger(p.age) ? `${p.age} anos` : null].filter(Boolean).join(' · ');

  function cartaoPessoa(p) {
    const contato = p.contactVisible ? contatoDe(p) : '';
    return h('button', { type: 'button', class: 'pessoa-card', onclick: () => abrirPerfilPublico(p.id) },
      avatar(p, 'avatar-g'),
      h('b', {}, p.displayName), h('small', { class: 'mono' }, `@${p.username}`),
      h('p', {}, p.bio || 'Sem bio ainda.'),
      contato ? h('small', { class: 'pessoa-contato' }, contato) : null);
  }

  function telaPerfis() {
    if (estado.perfil === 'carregando') return [h('p', { class: 'post-carregando' }, 'Abrindo o perfil…')];
    if (estado.perfil) return telaPerfil();
    if (estado.erro && !estado.pessoas) return [h('p', { class: 'entrada-erro', role: 'alert' }, estado.erro)];
    if (!estado.pessoas) return [h('p', { class: 'post-carregando' }, 'Carregando os perfis…')];
    return [h('p', { class: 'pessoas-intro' }, 'Todo mundo da HDL. Clique numa pessoa para ver o perfil e as entregas dela.'),
      h('div', { class: 'grade-pessoas' }, estado.pessoas.map(cartaoPessoa))];
  }

  function telaPerfil() {
    const { person: p, deliveries, pins, showcase } = estado.perfil;
    const logins = p.githubLogins ?? (p.githubLogin ? [p.githubLogin] : []);
    const contato = contatoDe(p);
    const partes = [
      h('button', { type: 'button', class: 'link-btn perfil-voltar', onclick: () => { estado.perfil = null; desenhar(); } }, ICONE.voltar(), 'Todos os perfis'),
      h('section', { class: 'perfil-publico' },
        avatar(p, 'avatar-xg'),
        h('div', { class: 'perfil-publico-txt' },
          h('h2', {}, p.displayName),
          h('small', { class: 'mono' }, `@${p.username}${logins.length ? ` · GitHub ${logins.map((l) => `@${l}`).join(' · ')}` : ''}`),
          h('p', {}, p.bio || 'Sem bio ainda.'),
          contato ? h('small', { class: 'pessoa-contato' }, contato) : null),
        h('div', { class: 'perfil-numeros' },
          h('span', {}, h('b', {}, String(deliveries)), h('small', {}, deliveries === 1 ? 'entrega' : 'entregas')),
          h('span', {}, h('b', {}, String(pins)), h('small', {}, pins === 1 ? 'super entrega' : 'super entregas'))),
        p.isMe ? h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => deps.abrirMeuPerfil() }, 'Editar meu perfil') : null),
    ];
    if (!logins.length) {
      partes.push(h('p', { class: 'post-nota' }, p.isMe
        ? 'Seu perfil ainda não está ligado ao GitHub. Peça a um administrador para ligar, e as suas entregas aparecem aqui.'
        : 'Esta pessoa ainda não está ligada ao GitHub.'));
    }
    if (showcase.length) partes.push(h('h2', { class: 'mono rotulo' }, 'VITRINE DE SUPER ENTREGAS'), h('div', { class: 'posts' }, showcase.map(cartao)));
    partes.push(h('h2', { class: 'mono rotulo' }, 'ENTREGAS RECENTES'));
    const posts = estado.perfilFeed?.posts ?? [];
    partes.push(posts.length ? h('div', { class: 'posts' }, posts.map(cartao)) : vazio('Nenhuma entrega ainda', 'As entregas aparecem aqui quando chegam do GitHub.'));
    return partes;
  }

  // ---------------------------------------------------------------- administração
  async function alternarAdmin() {
    estado.adminAberto = !estado.adminAberto;
    if (estado.adminAberto) await recarregarAdmin();
    desenhar();
  }
  async function recarregarAdmin(r) {
    estado.admin = r ?? await tentar(() => chamar('admin'));
    const n = (estado.admin?.pinRequests?.length ?? 0) + (estado.admin?.accessRequests?.length ?? 0) + (estado.admin?.authorClaims?.length ?? 0);
    if (estado.feed) estado.feed.adminPending = n;
    deps.aoPendencias(n);
  }
  async function acaoAdmin(acao, args, msg) {
    const r = await tentar(() => chamar(acao, args));
    if (!r) return;
    await recarregarAdmin(r);
    if (msg) toast(msg);
    if (['decidirPin', 'repositorio', 'github', 'desligarGithub', 'email', 'desligarEmail', 'compartilhada', 'decidirAutoria'].includes(acao)) await carregarFeed();
    else desenhar();
  }

  function telaAdmin() {
    const a = estado.admin;
    if (!a) return h('section', { class: 'mural-admin' }, h('p', { class: 'post-carregando' }, 'Carregando…'));
    const apps = deps.appsDoCatalogo();
    const blocos = [];

    blocos.push(h('h3', {}, 'Indicações de PIN'), a.pinRequests.length
      ? h('ul', { class: 'admin-lista' }, a.pinRequests.map((r) => h('li', {},
        h('div', { class: 'admin-txt' }, h('b', {}, r.post.title),
          h('small', {}, `${r.post.author?.displayName ?? `@${r.post.githubLogin}`} · ${nomeRepo(r.post.repo)} · indicada por ${r.requestedBy.displayName}`),
          h('p', {}, `"${r.reason}"`)),
        h('div', { class: 'admin-botoes' },
          h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => acaoAdmin('decidirPin', { id: r.id, aprovar: false }, 'Indicação recusada.') }, 'Recusar'),
          h('button', { type: 'button', class: 'btn btn-p', onclick: () => acaoAdmin('decidirPin', { id: r.id, aprovar: true }, 'PIN aprovado: a entrega está no topo do Mural.') }, 'Aprovar PIN')))))
      : h('p', { class: 'post-nota' }, 'Nenhuma indicação aguardando.'));

    blocos.push(h('h3', {}, 'Reivindicações de autoria'), (a.authorClaims ?? []).length
      ? h('ul', { class: 'admin-lista' }, a.authorClaims.map((r) => h('li', {},
        h('div', { class: 'admin-txt' }, h('b', {}, r.post.title),
          h('small', {}, `${r.person.displayName} diz que construiu · ${nomeRepo(r.post.repo)} · publicado por @${r.post.githubLogin}`)),
        h('div', { class: 'admin-botoes' },
          h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => acaoAdmin('decidirAutoria', { id: r.id, aprovar: false }, 'Reivindicação recusada.') }, 'Recusar'),
          h('button', { type: 'button', class: 'btn btn-p', onclick: () => acaoAdmin('decidirAutoria', { id: r.id, aprovar: true }, `Autoria confirmada: ${r.person.displayName}.`) }, 'Confirmar autoria')))))
      : h('p', { class: 'post-nota' }, 'Nenhuma reivindicação aguardando.'));

    blocos.push(h('h3', {}, 'Pedidos de acesso'), a.accessRequests.length
      ? h('ul', { class: 'admin-lista' }, a.accessRequests.map((r) => h('li', {},
        h('div', { class: 'admin-txt' }, h('b', {}, r.person.displayName),
          h('small', {}, `quer ver ${nomeRepo(r.repo)} · libera o app ${apps.find((x) => x.id === r.app)?.nome ?? r.app}`)),
        h('div', { class: 'admin-botoes' },
          h('button', { type: 'button', class: 'btn btn-sec btn-p', onclick: () => acaoAdmin('decidirAcesso', { id: r.id, aprovar: false }, 'Pedido recusado.') }, 'Recusar'),
          h('button', { type: 'button', class: 'btn btn-p', onclick: () => acaoAdmin('decidirAcesso', { id: r.id, aprovar: true }, `Acesso concedido a ${r.person.displayName}.`) }, 'Conceder acesso')))))
      : h('p', { class: 'post-nota' }, 'Nenhum pedido aguardando.'));

    blocos.push(h('h3', {}, 'Repositórios'),
      h('p', { class: 'post-nota' }, 'Um repositório aparece aqui na primeira entrega que o GitHub enviar. Ligue-o a um app: só quem tem acesso ao app abre as entregas dele.'),
      a.repos.length ? h('ul', { class: 'admin-lista' }, a.repos.map((r) => {
        const incluir = h('input', { type: 'checkbox', 'aria-label': `Incluir ${r.repo} no Mural` });
        incluir.checked = r.included;
        const app = h('select', { 'aria-label': `App de ${r.repo}` }, h('option', { value: '' }, 'Livre (todos abrem)'),
          apps.map((x) => h('option', { value: x.id, selected: x.id === r.app }, x.nome)),
          r.app && !apps.some((x) => x.id === r.app) ? h('option', { value: r.app, selected: true }, r.app) : null);
        const salvar = () => acaoAdmin('repositorio', { repo: r.repo, app: app.value || null, incluido: incluir.checked }, `${nomeRepo(r.repo)} atualizado.`);
        incluir.addEventListener('change', salvar);
        app.addEventListener('change', salvar);
        return h('li', {}, h('label', { class: 'admin-repo' }, incluir,
          h('span', {}, h('b', { class: 'mono' }, r.repo), h('small', {}, `${r.posts} ${r.posts === 1 ? 'entrega' : 'entregas'}${r.included ? '' : ' · fora do Mural'}`))), app);
      })) : h('p', { class: 'post-nota' }, 'Nenhum repositório ainda. Configure o webhook do GitHub (docs/mural.md).'));

    // Pessoas, contas do GitHub e e-mails de commit. O autor de uma entrega é quem escreveu os commits
    // (o e-mail do Git), mesmo quando quem publica é a conta compartilhada.
    blocos.push(h('h3', {}, 'Pessoas, GitHub e e-mails de commit'),
      h('p', { class: 'post-nota' }, 'Quem constrói é identificado pelo e-mail dos commits, mesmo quando a publicação sai pela conta compartilhada. Uma pessoa pode ter várias contas e vários e-mails.'));

    const compartilhadas = a.shared ?? [];
    blocos.push(h('div', { class: 'admin-compartilhadas' },
      h('span', { class: 'post-nota' }, 'Contas compartilhadas (nunca são autoras):'),
      compartilhadas.length
        ? h('ul', { class: 'contas-github' }, compartilhadas.map((c) => h('li', { class: 'conta-github compartilhada mono' }, c.includes('@') ? c : `@${c}`,
          h('button', { type: 'button', 'aria-label': `Desmarcar ${c}`, title: 'Deixar de ser compartilhada',
            onclick: () => { if (confirm(`${c} deixa de ser compartilhada e volta a poder ser autora. Continuar?`)) acaoAdmin('compartilhada', { conta: c, compartilhada: false }, `${c} não é mais compartilhada.`); } }, '×'))))
        : h('small', { class: 'post-nota' }, 'nenhuma')));

    const seletorPessoa = (rotulo) => h('select', { 'aria-label': rotulo }, h('option', { value: '' }, 'Ligar a…'),
      a.people.map((p) => h('option', { value: String(p.id) }, p.displayName)));
    const linhaSolta = ({ titulo, detalhe, acao, args, marcar }) => {
      const pessoa = seletorPessoa(`Pessoa de ${titulo}`);
      const ligar = h('button', { type: 'button', class: 'btn btn-p', disabled: true,
        onclick: () => acaoAdmin(acao, { ...args, pessoa: pessoa.value }, `${titulo} ligado a ${pessoa.selectedOptions[0].textContent}.`) }, 'Ligar');
      pessoa.addEventListener('change', () => { ligar.disabled = !pessoa.value; });
      return h('li', { class: 'admin-solta' },
        h('div', { class: 'admin-txt' }, h('b', { class: 'mono' }, titulo), h('small', {}, detalhe)),
        h('div', { class: 'admin-botoes' }, pessoa, ligar,
          h('button', { type: 'button', class: 'btn btn-sec btn-p', title: 'Conta usada por várias pessoas: nunca é autora',
            onclick: () => acaoAdmin('compartilhada', { conta: marcar, compartilhada: true }, `${titulo} marcada como compartilhada.`) }, 'É compartilhada')));
    };
    const soltas = [
      ...(a.unlinkedEmails ?? []).map((u) => linhaSolta({ titulo: u.email, detalhe: `${u.name ? `${u.name} · ` : ''}${u.commits} ${u.commits === 1 ? 'commit' : 'commits'} sem pessoa`, acao: 'email', args: { email: u.email }, marcar: u.email })),
      ...a.unlinked.map((u) => linhaSolta({ titulo: `@${u.login}`, detalhe: `${u.posts} ${u.posts === 1 ? 'entrega' : 'entregas'} sem pessoa`, acao: 'github', args: { login: u.login }, marcar: u.login })),
    ];
    if (soltas.length) blocos.push(h('ul', { class: 'admin-lista' }, soltas));

    blocos.push(h('ul', { class: 'admin-lista' }, a.people.map((p) => {
      const logins = p.githubLogins ?? (p.githubLogin ? [p.githubLogin] : []);
      const emails = p.commitEmails ?? [];
      const campo = h('input', { class: 'mono', placeholder: 'conta do GitHub ou e-mail de commit', 'aria-label': `Adicionar conta ou e-mail de ${p.displayName}`, maxlength: '254' });
      const valor = () => campo.value.trim().replace(/^@/, '');
      const etiqueta = (texto, classe, desligar, aviso) => h('li', { class: `conta-github ${classe} mono` }, texto,
        h('button', { type: 'button', 'aria-label': `Desligar ${texto}`, title: 'Desligar',
          onclick: () => { if (confirm(aviso)) desligar(); } }, '×'));
      const etiquetas = [
        ...logins.map((l) => etiqueta(`@${l}`, '', () => acaoAdmin('desligarGithub', { login: l }, `@${l} desligado.`),
          `Desligar @${l} de ${p.displayName}? As entregas dessa conta voltam a ficar sem pessoa.`)),
        ...emails.map((e) => etiqueta(e, 'conta-email', () => acaoAdmin('desligarEmail', { email: e }, `${e} desligado.`),
          `Desligar ${e} de ${p.displayName}? Os commits com esse e-mail voltam a ficar sem pessoa.`)),
      ];
      return h('li', {},
        h('span', { class: 'admin-pessoa' }, avatar(p, 'avatar-p'), h('b', {}, p.displayName)),
        h('div', { class: 'admin-contas' },
          etiquetas.length ? h('ul', { class: 'contas-github', 'aria-label': `Contas e e-mails de ${p.displayName}` }, etiquetas) : h('small', { class: 'post-nota' }, 'Nada ligado'),
          h('form', { class: 'admin-github', onsubmit: (e) => {
            e.preventDefault();
            const v = valor();
            if (!v) return;
            if (v.includes('@')) acaoAdmin('email', { pessoa: p.id, email: v }, `${v.toLowerCase()} ligado a ${p.displayName}.`);
            else acaoAdmin('github', { pessoa: p.id, login: v }, `@${v} ligado a ${p.displayName}.`);
          } }, campo, h('button', { type: 'submit', class: 'btn btn-sec btn-p' }, 'Adicionar'))));
    })));

    return h('section', { class: 'mural-admin', 'aria-label': 'Administrar Mural' }, blocos);
  }

  // ---------------------------------------------------------------- desenho
  function desenhar() {
    raiz.replaceChildren(...[estado.view === 'perfis' ? telaPerfis() : telaMural()].flat().filter(Boolean));
  }

  return {
    async mostrar(view) {
      const mudou = estado.view !== view;
      estado.view = view;
      if (view === 'perfis' && mudou) estado.perfil = null;
      desenhar();
      if (!estado.pessoas) await carregarPessoas();
      if (view === 'mural') await carregarFeed();
      else desenhar();
    },
    /** Saiu da conta: esquece tudo o que foi carregado. */
    limpar() {
      Object.assign(estado, { feed: null, pessoas: null, perfil: null, perfilFeed: null, admin: null, adminAberto: false, erro: '', filtroRepo: '', filtroAutor: '' });
      estado.detalhes.clear();
      estado.expandidos.clear();
      estado.painel.clear();
      raiz.replaceChildren();
    },
  };
}
