// Interface da Central HDL. Todo conteúdo do catálogo entra como texto (nunca innerHTML).
import { montarEquipe } from './mural.js';
import {
  $, avatar, avatarVazio, confirmar, data, definirEu, enfileirar, espera, h, icone, iconeApp, iconeHdl, ligarDialogos, listar, mb,
  montarFolhas, plural, rodada, toast, trocarFilhos,
} from './pecas.js';

const api = window.central;
const TELAS = ['apps', 'mural', 'perfis', 'pessoas', 'config'];
const VIEWS_EQUIPE = ['mural', 'perfis']; // montadas por ui/mural.js
let apps = [];
let tela = 'apps';
let filtro = 'todos';
let appAtual = null; // id do app na janela da frente
let catalogoFalhou = false;
let versaoCentral = '';
const progresso = new Map(); // id -> { got, total }

ligarDialogos();
for (const b of document.querySelectorAll('dialog .fechar')) b.append(icone('x', 16));
$('busca-icone').append(icone('busca'));
document.querySelector('#verificar .so-icone').append(icone('gira', 17));
document.querySelector('#tudo-em-dia .so-icone').append(icone('certo', 17));

// Equipe: Mural (entregas do GitHub) e Perfis. Ver ui/mural.js.
const equipe = montarEquipe({
  api,
  raizes: { mural: $('tela-mural'), perfis: $('tela-perfis') },
  appsDoCatalogo: () => apps,
  usuario: () => conta.usuario,
  ehAdmin: () => ehAdmin(conta),
  abrirMeuPerfil: () => abrirPerfil(),
  aoPendencias: (n) => selo('n-mural', n),
  irPara: (view) => irPara(view, { carregar: false }),
});

function selo(id, n, rotulo = 'aguardando você') {
  $(id).hidden = !n;
  $(id).textContent = String(n);
  $(id).setAttribute('aria-label', `${n} ${rotulo}`);
}

// ------------------------------------------------------------ troca de tela
/** carregar: false quando quem pediu a troca (o Mural) já está buscando o próprio conteúdo. */
function irPara(nova, { carregar = true, folha = 'config' } = {}) {
  if (tela === 'config' && nova !== 'config') sairDoPerfil();
  tela = nova;
  fecharMenuDaConta();
  for (const t of TELAS) $(`tela-${t}`).hidden = t !== tela;
  for (const b of document.querySelectorAll('[data-ir]')) {
    if (b.dataset.ir === tela) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  if (tela === 'apps') renderApps();
  if (tela === 'pessoas') { renderPessoas(); atualizarPessoas(); }
  if (tela === 'config') { mostrarFolhaConfig(folha); carregarConfig(); }
  if (carregar && VIEWS_EQUIPE.includes(tela)) equipe.mostrar(tela);
}
for (const b of document.querySelectorAll('[data-ir]')) b.addEventListener('click', () => irPara(b.dataset.ir));

// ------------------------------------------------------------ biblioteca de apps
/** Porcentagem baixada, ou null quando não há como medir (barra indeterminada). */
function porcentagem(a) {
  const p = progresso.get(a.id);
  return a.ocupado === 'baixando' && p?.total ? Math.min(100, Math.round((p.got / p.total) * 100)) : null;
}
const ANDAMENTO = { preparando: 'Preparando', baixando: 'Baixando', instalando: 'Instalando', desinstalando: 'Desinstalando' };

/** sem: perdeu o acesso; fora: não instalado; nova: tem versão nova; ok: instalado e em dia. */
const situacaoDe = (a) => (a.ocupado ? 'ocupado' : a.semAcesso ? 'sem' : !a.instalada ? 'fora' : a.atualizacao ? 'nova' : 'ok');

/** Situação em poucas palavras, na barra de título da janela do app. */
function resumoDe(a) {
  switch (situacaoDe(a)) {
    case 'ocupado': { const pct = porcentagem(a); return [pct === null ? ANDAMENTO[a.ocupado] ?? '' : `${pct}%`]; }
    case 'sem': return [icone('cadeado', 15), 'Sem acesso'];
    case 'fora': return [a.ultima ? 'Não instalado' : 'Indisponível'];
    case 'nova': return [h('mark', {}, `${a.ultima.versao} pronta`)];
    default: return a.rodando ? [h('i', { class: 'ponto' }), 'Aberto agora'] : [`Instalado, ${a.instalada}`];
  }
}

/**
 * Imagem da tela do app. A cópia que vem com a Central aparece na hora (e sem internet); a do catálogo,
 * que pode ser mais nova ou de um app que ainda não existia, entra quando chegar. Sem nenhuma, fica o ícone.
 */
function imagemDaTela(a) {
  const img = h('img', { class: 'imagem', alt: '', draggable: 'false', hidden: true });
  quandoCarregar(`telas/${a.id}.webp`, (src) => { if (!img.src) { img.src = src; img.hidden = false; } });
  buscarTela(img, a);
  return img;
}
function buscarTela(img, a) {
  if (a.tela) quandoCarregar(a.tela, (src) => { img.src = src; img.hidden = false; img.dataset.doCatalogo = ''; });
}
function quandoCarregar(src, fn) {
  const teste = new Image();
  teste.addEventListener('load', () => fn(src));
  teste.src = src;
}

const quadros = new Map(); // id -> janela do app na fila (fica viva entre um desenho e outro, para poder se mover)
let leitura = 0;           // quantas vezes a lista de apps chegou do processo principal
function quadroDe(a) {
  let q = quadros.get(a.id);
  if (!q) {
    // detail > 1: o segundo clique de um clique duplo não abre o app que o primeiro acabou de trazer
    q = h('button', { type: 'button', 'data-k': a.id, onclick: (e) => { if (e.detail < 2) usarQuadro(a.id); } },
      h('span', { class: 'barra' }, h('b'), h('em')), h('span', { class: 'corpo' }, icone('cadeado', 46)));
    quadros.set(a.id, q);
  }
  vestirQuadro(q, a);
  const s = situacaoDe(a);
  for (const c of ['ocupado', 'sem', 'fora', 'nova', 'ok']) q.classList.toggle(c, c === s);
  q.classList.add('quadro');
  q.style.setProperty('--p', String((porcentagem(a) ?? (s === 'ocupado' ? 0 : 100)) / 100));
  q.querySelector('.barra b').textContent = a.nome;
  q.querySelector('.barra em').replaceChildren(...resumoDe(a));
  q.setAttribute('aria-label', `${a.nome}: ${q.querySelector('.barra em').textContent}`);
  return q;
}
/**
 * Ícone e imagem da janela: refeitos quando o endereço muda no catálogo. O que não carregou (a Central pode
 * abrir antes da rede) é tentado de novo a cada lista que chega, sem trocar o que está à vista até carregar.
 */
function vestirQuadro(q, a) {
  const origem = JSON.stringify([a.icone, a.tela]);
  const [barra, corpo] = q.children;
  const porIcones = () => {
    for (const el of q.querySelectorAll('.app-icone')) el.remove();
    barra.prepend(iconeApp(a));
    corpo.prepend(iconeApp(a, 100));
  };
  if (q.dataset.origem !== origem) {
    q.dataset.origem = origem;
    q.querySelector('.imagem')?.remove();
    corpo.prepend(imagemDaTela(a));
    porIcones();
  } else if (q.dataset.leitura !== String(leitura)) {
    if (a.icone && q.querySelector('.app-icone.letras')) quandoCarregar(a.icone, () => { if (q.dataset.origem === origem) porIcones(); });
    const img = q.querySelector('.imagem');
    if (img.dataset.doCatalogo === undefined) buscarTela(img, a);
  }
  q.dataset.leitura = String(leitura);
}
const quadroEmBreve = h('div', { class: 'quadro fora em-breve', 'data-k': 'em-breve' },
  h('span', { class: 'barra' }, h('b', {}, 'Em breve')), h('span', { class: 'corpo' }, h('span', {}, 'Novos softwares HDL aparecem aqui')));
const quadroVazio = h('div', { class: 'quadro fora oco', 'data-k': 'vazio' }, h('span', { class: 'barra' }), h('span', { class: 'corpo' }));

/** Clicar numa janela de trás a traz para a frente; na da frente, abre o app. Instalar é só pelo botão. */
function usarQuadro(id) {
  const a = apps.find((x) => x.id === id);
  if (!a) return;
  if (appAtual !== id) return escolherApp(id);
  const s = situacaoDe(a);
  if (s === 'ok' || s === 'nova') abrir(a);
  else if (s === 'fora') $('ficha').querySelector('.btn.forte')?.focus({ preventScroll: true });
}
function escolherApp(id) {
  appAtual = id;
  renderApps();
}
/** Passa para o app seguinte ou anterior da fila, sem perder o foco de quem está nos nomes ou nas janelas. */
function passarApp(passo) {
  const lista = appsVisiveis();
  if (lista.length < 2) return;
  const foco = document.activeElement;
  const nosNomes = $('nomes').contains(foco);
  const naFila = $('giro').contains(foco);
  const i = lista.findIndex((a) => a.id === appAtual);
  escolherApp(lista[(i + passo + lista.length) % lista.length].id);
  if (nosNomes) $('nomes').querySelector('[aria-current]')?.focus({ preventScroll: true });
  if (naFila) quadros.get(appAtual)?.focus({ preventScroll: true });
}

const termoBuscado = () => $('busca').value.trim();
const semAcento = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function appsVisiveis() {
  const termo = semAcento(termoBuscado());
  return apps
    .filter((a) => filtro === 'todos' || (filtro === 'instalados' ? a.instalada : a.atualizacao))
    .filter((a) => !termo || [a.nome, a.descricao, a.categoria].some((x) => semAcento(x).includes(termo)))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

function situacaoPorExtenso(a) {
  const linha = (...partes) => h('p', { class: 'situacao' }, partes);
  switch (situacaoDe(a)) {
    case 'ocupado': return null;
    case 'sem': return linha(icone('cadeado', 16), h('span', {}, 'Este app exige uma tag de acesso que a sua conta não tem. Peça a um administrador da HDL.'));
    case 'fora': return a.ultima
      ? linha(a.ultima.tamanho ? `Não instalado, ${mb(a.ultima.tamanho)}` : 'Não instalado')
      : linha(h('i', { class: 'ponto falha' }), h('span', {}, a.erro ?? 'Indisponível'));
    case 'nova': return linha(h('i', { class: 'ponto novo' }), h('span', {}, `Versão ${a.ultima.versao} pronta. Você tem a ${a.instalada}${a.rodando ? ', aberta agora' : ''}.`));
    default: return a.rodando ? linha(h('i', { class: 'ponto' }), h('span', {}, `Aberto agora, versão ${a.instalada}`)) : linha(`Instalado, versão ${a.instalada}`);
  }
}

function botoesDe(a) {
  const botao = (foco, classe, texto, fn) => h('button', { type: 'button', class: `btn ${classe}`.trim(), 'data-foco': foco, onclick: fn }, texto);
  const lista = [];
  // sem acesso (perdeu a tag): só dá para desinstalar
  if (!a.semAcesso) {
    if (!a.instalada && a.ultima) lista.push(botao('instalar', 'forte', 'Instalar', () => instalar(a)));
    if (a.atualizacao) lista.push(botao('instalar', 'forte', 'Atualizar', () => instalar(a)));
    if (a.instalada) lista.push(botao('abrir', a.atualizacao ? '' : 'forte', 'Abrir', () => abrir(a)));
  }
  if (a.instalada) lista.push(botao('desinstalar', a.semAcesso ? '' : 'leve', 'Desinstalar', () => desinstalar(a)));
  return lista.length ? h('div', { class: 'acoes' }, lista) : null;
}

/** Andamento do download ou da instalação, na ficha do app. */
function andamentoDe(a) {
  const el = h('div', { class: 'andamento', 'data-andamento': a.id, 'aria-live': 'off' }, h('span'), h('b'),
    h('div', { class: 'progresso', role: 'progressbar', 'aria-label': `Progresso de ${a.nome}`, 'aria-valuemin': '0', 'aria-valuemax': '100' }, h('i')));
  pintarAndamento(el, a);
  return el;
}
/** Ajusta a barra e os textos já desenhados, sem recriar a ficha. */
function pintarAndamento(el, a) {
  const pct = porcentagem(a);
  const versao = a.ocupado !== 'desinstalando' && a.ultima?.versao ? ` ${a.ultima.versao}` : '';
  el.querySelector('span').textContent = `${ANDAMENTO[a.ocupado] ?? 'Aguarde'}${versao}`;
  el.querySelector('b').textContent = pct === null ? '' : `${pct}%`;
  const barra = el.querySelector('.progresso');
  if (pct === null) barra.removeAttribute('aria-valuenow'); else barra.setAttribute('aria-valuenow', String(pct));
  barra.firstElementChild.classList.toggle('indeterminada', pct === null);
  barra.firstElementChild.style.setProperty('--p', String((pct ?? 0) / 100));
}

function fichaDe(a) {
  if (!a) {
    const termo = termoBuscado();
    const [titulo, texto] = catalogoFalhou && !apps.length
      ? ['Sem o catálogo', 'Não foi possível carregar o catálogo. Verifique a internet e use “Procurar atualizações”.']
      : termo ? ['Nada encontrado', `Nenhum aplicativo corresponde a “${termo}”.`]
        : filtro === 'atualizacoes' ? ['Tudo em dia', 'Seus aplicativos HDL estão na versão mais recente.']
          : filtro === 'instalados' ? ['Nenhum app instalado', 'Instale um aplicativo HDL em Todos.']
            : ['Nenhum aplicativo', 'Sua conta ainda não tem aplicativos liberados. Fale com um administrador da HDL.'];
    return [h('h1', {}, titulo), h('p', {}, texto)];
  }
  const novidades = a.ultima?.notas
    ? h('a', { class: 'link', href: a.ultima.notas, target: '_blank', rel: 'noopener' }, a.ultima.data ? `Novidades de ${data(a.ultima.data)}` : 'Novidades')
    : null;
  return [
    h('h1', {}, a.nome),
    a.descricao ? h('p', { class: 'descricao' }, a.descricao) : null,
    situacaoPorExtenso(a),
    a.instalada && a.erro ? h('p', { class: 'situacao' }, h('i', { class: 'ponto falha' }), h('span', {}, `Não foi possível consultar a última versão. ${a.erro}`)) : null,
    a.ocupado ? andamentoDe(a) : botoesDe(a),
    h('p', { class: 'info' }, [a.categoria, a.instalada && mb(a.ultima?.tamanho)].filter(Boolean).join(', '), novidades ? ['. ', novidades] : null),
  ];
}

let desenhado = {}; // o que já está na tela: sem mudança, ficha e nomes não são recriados (não perdem foco nem clique)
function renderApps() {
  const pendentes = apps.filter((a) => a.atualizacao);
  const instalados = apps.filter((a) => a.instalada);
  $('n-todos').textContent = apps.length ? String(apps.length) : '';
  $('n-instalados').textContent = instalados.length ? String(instalados.length) : '';
  $('n-atualizacoes').textContent = pendentes.length ? String(pendentes.length) : '';
  selo('n-apps', pendentes.length, 'com versão nova');
  $('atualizar-tudo').hidden = !pendentes.length;
  $('atualizar-tudo').textContent = `Atualizar tudo (${pendentes.length})`;
  $('tudo-em-dia').hidden = Boolean(pendentes.length) || !instalados.length;
  for (const b of document.querySelectorAll('[data-filtro]')) b.setAttribute('aria-pressed', String(b.dataset.filtro === filtro));

  const lista = appsVisiveis();
  // começa por quem tem versão nova
  if (!lista.some((a) => a.id === appAtual)) appAtual = (lista.find((a) => a.atualizacao) ?? lista[0])?.id ?? appAtual;
  const atual = lista.find((a) => a.id === appAtual) ?? null;

  // janelas: as que existem se movem, as novas entram, as que saíram do catálogo somem
  const giro = $('giro');
  const naTela = [...apps.map(quadroDe), quadroEmBreve, quadroVazio];
  for (const el of [...giro.children]) if (!naTela.includes(el)) { quadros.delete(el.dataset.k); el.remove(); }
  for (const el of naTela) if (el.parentNode !== giro) giro.append(el);
  if (!lista.length) {
    quadroVazio.lastElementChild.replaceChildren(icone(catalogoFalhou && !apps.length ? 'nuvem' : termoBuscado() ? 'busca' : filtro === 'instalados' ? 'desce' : 'certo', 92));
  }
  const ordem = rodada(lista.map((a) => a.id), appAtual);
  enfileirar(giro, lista.length ? [...ordem, ...(filtro === 'todos' && !termoBuscado() ? ['em-breve'] : [])] : ['vazio'], 5);
  // no teclado, quem escolhe o app são os nomes embaixo; das janelas, só a da frente recebe foco
  for (const [id, q] of quadros) q.tabIndex = id === appAtual ? 0 : -1;

  const ficha = JSON.stringify([atual, filtro, termoBuscado(), catalogoFalhou, apps.length]);
  if (desenhado.ficha !== ficha) trocarFilhos($('ficha'), fichaDe(atual));
  const nomes = JSON.stringify([appAtual, lista.map((a) => [a.id, a.nome])]);
  if (desenhado.nomes !== nomes) {
    trocarFilhos($('nomes'), lista.map((a) => h('button', { type: 'button', 'data-foco': a.id, 'aria-current': a.id === appAtual ? 'true' : null, onclick: () => escolherApp(a.id) }, a.nome)));
    const marcado = $('nomes').querySelector('[aria-current]');
    if (marcado) $('nomes').scrollLeft = marcado.offsetLeft - $('nomes').offsetLeft - 60;
  }
  desenhado = { ficha, nomes };
}

/** A lista de apps chegou. Se um ganhou versão nova com a Central em segundo plano, é ele que a pessoa encontra na frente. */
function receberApps(lista) {
  if (!document.hasFocus()) {
    const tinha = new Set(apps.filter((a) => a.atualizacao).map((a) => a.id));
    appAtual = lista.find((a) => a.atualizacao && !tinha.has(a.id))?.id ?? appAtual;
  }
  apps = lista;
  catalogoFalhou = false;
  leitura += 1;
  renderApps();
}

/** atualizar: relê o catálogo do GitHub (botão "Procurar atualizações"). recomecar: outra conta entrou, a escolha era da anterior. */
async function atualizarEstado({ atualizar = false, recomecar = false } = {}) {
  $('verificar').disabled = true;
  if (atualizar) $('verificar-txt').textContent = 'Procurando…';
  try {
    const lista = await api.estado({ atualizar });
    if (recomecar) appAtual = null;
    receberApps(lista);
  } catch (err) {
    toast(err.message, 'erro');
  } finally {
    $('verificar').disabled = false;
    $('verificar-txt').textContent = 'Procurar atualizações';
  }
}

async function executar(fn) {
  try { await fn(); } catch (err) { toast(err.message, 'erro'); }
}

async function instalar(a, { silencioso = false } = {}) {
  try {
    let r = await api.instalar(a.id);
    if (r.precisaFechar) {
      if (!await confirmar({ titulo: `${a.nome} está aberto`, texto: 'Ele será fechado para atualizar e reaberto em seguida.', ok: 'Atualizar' })) return;
      r = await api.instalar(a.id, { fechar: true });
    }
    if (!silencioso) toast(`${a.nome} ${a.instalada ? 'atualizado' : 'instalado'} (versão ${r.versao}).`);
  } catch (err) {
    toast(`${a.nome}: ${err.message}`, 'erro');
  } finally {
    progresso.delete(a.id);
    await atualizarEstado();
  }
}

async function desinstalar(a) {
  if (!await confirmar({ titulo: `Desinstalar ${a.nome}?`, texto: `${a.nome} sai deste computador. Você pode instalar de novo quando quiser.`, ok: 'Desinstalar', perigo: true })) return;
  await executar(async () => { await api.desinstalar(a.id); toast(`${a.nome} foi desinstalado.`); });
  await atualizarEstado();
}

for (const b of document.querySelectorAll('[data-filtro]')) b.addEventListener('click', () => { filtro = b.dataset.filtro; renderApps(); });
$('busca').addEventListener('input', renderApps);
$('verificar').addEventListener('click', () => { atualizarEstado({ atualizar: true }); verificarCentral({ avisar: false }); });
$('atualizar-tudo').addEventListener('click', async () => {
  for (const a of apps.filter((x) => x.atualizacao)) {
    if (appsVisiveis().some((x) => x.id === a.id)) escolherApp(a.id);
    await instalar(a, { silencioso: true });
  }
  toast('Atualizações concluídas.');
});

// ---- teclado, roda do mouse e o leve giro da fila que acompanha o ponteiro
const livre = () => !$('palco').inert && !document.querySelector('dialog[open]');
document.addEventListener('keydown', (e) => {
  if (!livre()) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (tela !== 'apps') irPara('apps');
    $('busca').focus({ preventScroll: true });
    $('busca').select();
    return;
  }
  if (e.key === 'Escape') {
    if (!$('conta-menu').hidden) { fecharMenuDaConta(); $('conta-botao').focus(); }
    else if (e.target === $('busca') && $('busca').value) { $('busca').value = ''; renderApps(); }
    return;
  }
  if (tela !== 'apps' || e.ctrlKey || e.metaKey || e.altKey) return;
  const passo = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  const naBusca = e.target === $('busca');
  // na busca, as setas para os lados continuam movendo o cursor do texto
  if (passo && (!naBusca || e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); passarApp(passo); }
  if (e.key === 'Enter' && naBusca) $('ficha').querySelector('.btn.forte')?.click();
});
let ultimaRoda = 0;
$('tela-apps').addEventListener('wheel', (e) => {
  if (!livre() || $('nomes').contains(e.target)) return;
  const agora = performance.now();
  if (agora - ultimaRoda < 260 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 6) return;
  ultimaRoda = agora;
  passarApp((e.deltaY || e.deltaX) > 0 ? 1 : -1);
}, { passive: true });
const semMovimento = matchMedia('(prefers-reduced-motion: reduce)');
$('tela-apps').addEventListener('pointermove', (e) => {
  if (semMovimento.matches) return;
  $('giro').style.setProperty('--mx', (e.clientX / innerWidth - 0.5).toFixed(3));
  $('giro').style.setProperty('--my', (e.clientY / innerHeight - 0.5).toFixed(3));
});

// ------------------------------------------------------------ eventos do processo principal
api.on('estado', receberApps);
api.on('progresso', ({ id, got, total }) => {
  progresso.set(id, { got, total });
  const a = apps.find((x) => x.id === id);
  if (!a) return;
  if (a.ocupado !== 'baixando') { a.ocupado = 'baixando'; renderApps(); return; }
  // chega a cada 150 ms: só a barra e a porcentagem mudam
  quadroDe(a);
  for (const el of document.querySelectorAll(`[data-andamento="${CSS.escape(id)}"]`)) pintarAndamento(el, a);
});
api.on('ocupado', ({ id, status }) => {
  const a = apps.find((x) => x.id === id);
  if (a) { a.ocupado = status; renderApps(); }
});
api.on('abrindo', ({ id, etapa }) => telasAbertura.get(id)?.etapa(etapa));
api.on('central-status', mostrarStatusCentral);
api.on('conta', mostrarConta);
api.on('skills', mostrarSkills);

// ------------------------------------------------------------ conta HDL
let conta = { logado: false };
let bootTerminou = false;
let painelEntrada = 'entrar'; // sem sessão: 'entrar' ou 'cadastro'
let timerPessoas = null;
let perfilCobrado = false; // já pediu para completar o perfil nesta abertura

const ehAdmin = (c) => Boolean(c.logado && c.situacao === 'ativa' && c.admin);

function fecharMenuDaConta() {
  $('conta-menu').hidden = true;
  $('conta-botao').setAttribute('aria-expanded', 'false');
}
$('conta-botao').addEventListener('click', () => {
  $('conta-menu').hidden = !$('conta-menu').hidden;
  $('conta-botao').setAttribute('aria-expanded', String(!$('conta-menu').hidden));
});
document.addEventListener('pointerdown', (e) => { if (!$('conta').contains(e.target)) fecharMenuDaConta(); });

/** A Central só recebe foco e clique com o carregamento terminado, a conta ativa e nenhum app abrindo. */
function atualizarPalco() {
  $('palco').inert = !bootTerminou || !$('entrada').hidden || telasAbertura.size > 0;
}

/** Saiu (ou a sessão caiu): nada do que era da conta anterior fica aberto nem guardado. */
function esquecerConta() {
  fecharMenuDaConta();
  for (const d of document.querySelectorAll('dialog[open]')) d.close('cancelar');
  largarPerfil();
  pessoas = pessoasVazias();
  pedidoPessoas += 1;
  rascunhoApps.clear();
  selo('n-pendentes', 0);
}

function mostrarConta(c) {
  const eraAdmin = ehAdmin(conta);
  const entrou = !conta.logado && c.logado;
  // as tags decidem quais apps aparecem: mudou (login, saída ou um administrador mexeu), recarrega a lista
  const tagsMudaram = (conta.tags ?? []).join() !== (c.tags ?? []).join() || conta.logado !== c.logado
    || JSON.stringify(conta.regras ?? null) !== JSON.stringify(c.regras ?? null);
  conta = c;
  definirEu(c.logado ? c.usuario : null);
  if (tagsMudaram && bootTerminou) atualizarEstado({ recomecar: entrou });
  if (!c.logado) esquecerConta();
  $('conta').hidden = !c.logado;
  if (c.logado) {
    $('conta-nome').textContent = c.nome;
    $('conta-usuario').textContent = c.semConexao ? 'Sem conexão. A sessão salva continua valendo.' : `@${c.usuario}`;
    $('conta-usuario').title = c.semConexao ? 'Sem conexão com o servidor da HDL. Você continua com a sessão salva; ela é renovada quando a internet voltar.' : (c.email ?? '');
    $('conta-botao').replaceChildren(avatar(c.nome, c.usuario, 32));
    $('conta-botao').classList.toggle('sem-conexao', Boolean(c.semConexao));
    $('conta-botao').setAttribute('aria-label', `Minha conta: ${c.nome}${c.semConexao ? ', sem conexão' : ''}`);
    $('conta-avatar').replaceChildren(avatar(c.nome, c.usuario, 40));
  }
  // Equipe (Mural e Perfis): toda conta ativa da HDL, convidados inclusive
  const ativa = Boolean(c.logado && c.situacao === 'ativa');
  for (const v of VIEWS_EQUIPE) document.querySelector(`[data-ir="${v}"]`).hidden = !ativa;
  if (!ativa) {
    equipe.limpar();
    selo('n-mural', 0);
    if (VIEWS_EQUIPE.includes(tela)) irPara('apps');
  }
  const admin = ehAdmin(c);
  document.querySelector('[data-ir="pessoas"]').hidden = !admin;
  if (admin && !eraAdmin) {
    atualizarPessoas();
    timerPessoas = setInterval(() => atualizarPessoas({ adiarSeEditando: true }), 2 * 60 * 1000);
  } else if (!admin) {
    clearInterval(timerPessoas);
    if (tela === 'pessoas') irPara('apps');
  }
  if (!c.logado && bootTerminou && tela !== 'apps') irPara('apps');
  atualizarEntrada();
  // perfil incompleto (contas de antes do perfil unificado): pede uma vez por abertura da Central
  if (!c.logado) perfilCobrado = false;
  else if (bootTerminou && c.situacao === 'ativa' && c.perfilCompleto === false && !c.semConexao && !perfilCobrado) {
    perfilCobrado = true;
    abrirPerfil({ completar: true });
  }
}

/** Mostra a tela certa por cima da Central: entrar, criar conta, ou a conta aguardando aprovação. */
function atualizarEntrada() {
  if (!bootTerminou) return; // durante a tela de carregamento quem decide é o fim do carregar()
  const cobertura = $('entrada');
  const situacao = conta.logado ? conta.situacao ?? 'ativa' : null;
  const mostrar = !conta.logado || situacao !== 'ativa';
  const antes = cobertura.hidden ? null : cobertura.dataset.painel;
  cobertura.hidden = !mostrar;
  atualizarPalco();
  if (!mostrar) return;
  const painel = conta.logado ? 'situacao' : painelEntrada;
  cobertura.dataset.painel = painel;
  for (const el of cobertura.querySelectorAll('[data-painel]')) el.hidden = el.dataset.painel !== painel;
  $('entrada-janela').textContent = painel === 'cadastro' ? 'Convite' : 'Conta HDL';
  $('situacao-marca').hidden = painel !== 'situacao';
  if (painel === 'situacao') preencherSituacao(situacao);
  if (antes === painel) return; // mesma tela: não apaga o que a pessoa digitou nem tira o foco
  if (painel === 'entrar') {
    $('entrada-senha').value = '';
    erroEntrada('');
    $('entrada-email').focus();
  } else if (painel === 'cadastro') {
    erroCampo('cad-erro', '');
    $('cad-email').focus();
  } else {
    $(situacao === 'pendente' ? 'situacao-verificar' : 'situacao-sair').focus();
  }
}

function preencherSituacao(situacao) {
  const pendente = situacao === 'pendente';
  const removida = situacao === 'removida';
  $('situacao-marca').textContent = pendente ? 'Aguardando aprovação' : removida ? 'Encerrada' : 'Não aprovada';
  $('situacao-marca').className = pendente ? '' : 'nao';
  $('situacao-titulo').textContent = pendente ? `Quase\u00a0lá, ${conta.nome.split(/\s+/)[0]}` : removida ? 'Acesso encerrado' : 'Acesso não aprovado';
  $('situacao-texto').textContent = pendente
    ? 'Sua conta foi criada. Um administrador da HDL precisa aprovar o acesso; a Central confere sozinha a cada 30 segundos e libera tudo assim que for aprovado.'
    : removida
      ? 'Seu acesso à HDL foi encerrado. Fale com um administrador da HDL se acha que isso é um engano.'
      : 'Um administrador da HDL não aprovou esta conta. Se achar que é um engano, fale com ele.';
  $('situacao-verificar').hidden = !pendente;
  $('situacao-sair').classList.toggle('forte', !pendente);
  $('situacao-sair').classList.toggle('leve', pendente);
  $('painel-situacao').replaceChildren(
    h('div', { class: 'miolo' }, avatar(conta.nome, conta.usuario, 84), h('b', {}, conta.nome), h('small', {}, [`@${conta.usuario}`, conta.email].filter(Boolean).join(', '))),
    ...(pendente ? [h('p', { class: 'nota' }, 'Os aplicativos aparecem aqui atrás assim que a conta for aprovada.')] : []));
}

function erroCampo(id, msg) {
  $(id).hidden = !msg;
  $(id).textContent = msg;
}
const erroEntrada = (msg) => erroCampo('entrada-erro', msg);

/** Botão de envio ocupado enquanto fn roda; o erro aparece na caixa indicada. */
async function enviando(botao, rotulo, erroId, fn) {
  const original = botao.textContent;
  erroCampo(erroId, '');
  botao.disabled = true;
  botao.textContent = rotulo;
  try {
    await fn();
  } catch (err) {
    erroCampo(erroId, err.message);
  } finally {
    botao.disabled = false;
    botao.textContent = original;
  }
}

$('form-entrar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const botao = $('entrada-botao');
  erroEntrada('');
  botao.disabled = true;
  botao.textContent = 'Entrando…';
  try {
    mostrarConta(await api.entrar($('entrada-email').value, $('entrada-senha').value));
    $('entrada-senha').value = '';
    toast(`Olá, ${conta.nome}!`);
  } catch (err) {
    erroEntrada(err.message);
    $('entrada-senha').select();
  } finally {
    botao.disabled = false;
    botao.textContent = 'Entrar';
  }
});
$('esqueci').addEventListener('click', () => {
  const txt = $('esqueci-txt');
  txt.hidden = !txt.hidden;
  $('esqueci').setAttribute('aria-expanded', String(!txt.hidden));
});
$('ir-cadastro').addEventListener('click', () => { painelEntrada = 'cadastro'; atualizarEntrada(); });
$('ir-entrar').addEventListener('click', () => { painelEntrada = 'entrar'; atualizarEntrada(); });
$('form-cadastro').addEventListener('submit', (e) => {
  e.preventDefault();
  enviando($('cad-botao'), 'Criando conta…', 'cad-erro', async () => {
    mostrarConta(await api.cadastrar({
      email: $('cad-email').value, codigo: $('cad-codigo').value, nome: $('cad-nome').value, sobrenome: $('cad-sobrenome').value,
      usuario: $('cad-usuario').value, senha: $('cad-senha').value,
    }));
    $('cad-senha').value = '';
    $('cad-codigo').value = '';
  });
});
$('situacao-verificar').addEventListener('click', () => executar(async () => {
  $('situacao-verificar').disabled = true;
  try {
    mostrarConta(await api.verificarConta());
    if (conta.situacao === 'pendente') toast('Ainda aguardando a aprovação de um administrador.');
    else if (conta.situacao === 'ativa') toast(`Acesso aprovado. Bem-vindo, ${conta.nome}!`);
  } finally {
    $('situacao-verificar').disabled = false;
  }
}));
const sairDaConta = () => executar(async () => {
  painelEntrada = 'entrar';
  mostrarConta(await api.sair());
});
$('sair').addEventListener('click', sairDaConta);
$('situacao-sair').addEventListener('click', sairDaConta);

// ------------------------------------------------------------ configurações e meu perfil: duas folhas da mesma tela
let folhaConfig = 'config';
const escolherFolhaConfig = montarFolhas($('folhas-config'), mostrarFolhaConfig);
function mostrarFolhaConfig(folha) {
  folhaConfig = folha;
  escolherFolhaConfig(folha);
  $('lado-config').hidden = folha !== 'config';
  $('lado-perfil').hidden = folha !== 'perfil';
  if (folha === 'perfil' && !perfilSujo) carregarPerfil();
}

async function carregarConfig() {
  api.skills().then(mostrarSkills, () => {});
  await executar(async () => {
    const cfg = await api.config();
    $('cfg-auto').checked = cfg.atualizarSozinho;
    $('cfg-login').checked = cfg.iniciarComWindows;
  });
}
$('abrir-registros').addEventListener('click', () => executar(() => api.abrirRegistros()));
for (const id of ['cfg-auto', 'cfg-login']) {
  $(id).addEventListener('change', () => executar(() => api.salvarConfig({ atualizarSozinho: $('cfg-auto').checked, iniciarComWindows: $('cfg-login').checked })));
}

// ---- meu perfil (Conta HDL, vale para todos os apps)
const BIO_MAX = 100;

/** Idade completa a partir de AAAA-MM-DD (o banco confere de novo). */
function idadeDe(data) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data ?? '');
  if (!m) return null;
  const hoje = new Date();
  let anos = hoje.getFullYear() - Number(m[1]);
  const mes = hoje.getMonth() + 1;
  if (mes < Number(m[2]) || (mes === Number(m[2]) && hoje.getDate() < Number(m[3]))) anos -= 1;
  return anos;
}

function mostrarIdade() {
  const anos = idadeDe($('perfil-nascimento').value);
  $('perfil-idade').textContent = anos === null || anos < 0 ? '' : `(${anos} ${anos === 1 ? 'ano' : 'anos'})`;
}

function contarBio() {
  const n = [...$('perfil-bio').value].length;
  $('perfil-bio-conta').textContent = `${n}/${BIO_MAX}`;
}

function cabecalhoPerfil() {
  const nome = [$('perfil-nome').value.trim(), $('perfil-sobrenome').value.trim()].filter(Boolean).join(' ') || conta.nome || '';
  $('perfil-exibicao').textContent = nome;
  $('perfil-avatar').replaceChildren(avatar(nome, conta.usuario, 104));
}

let perfilSujo = false;     // tem mudança ainda não salva: trocar de folha ou de tela não relê do servidor
let perfilCompletando = false;
let pedidoPerfil = 0;       // só a última busca vale: uma resposta atrasada não apaga o que a pessoa digitou
let telaAntesDoPerfil = null; // Salvar e Cancelar voltam para onde a pessoa estava

function abrirPerfil({ completar = false } = {}) {
  perfilCompletando = completar;
  if (tela !== 'config') telaAntesDoPerfil = tela;
  if (tela === 'config') { fecharMenuDaConta(); mostrarFolhaConfig('perfil'); } else irPara('config', { folha: 'perfil' });
}
function marcarPerfil(sujo) {
  perfilSujo = sujo;
  $('perfil-rascunho').hidden = !sujo;
}
/** Foi para outra tela: o que estava digitado continua lá, marcado como não salvo. */
function sairDoPerfil() {
  telaAntesDoPerfil = null;
  if (!perfilSujo) perfilCompletando = false;
}
/** Cancelou, salvou ou saiu da conta: esquece o que foi digitado. */
function largarPerfil() {
  marcarPerfil(false);
  perfilCompletando = false;
  telaAntesDoPerfil = null;
  pedidoPerfil += 1;
}
function fecharPerfil() {
  const volta = telaAntesDoPerfil;
  largarPerfil();
  if (volta) irPara(volta); else mostrarFolhaConfig('config');
}

async function carregarPerfil() {
  const pedido = ++pedidoPerfil;
  const naFrente = () => tela === 'config' && folhaConfig === 'perfil';
  erroCampo('perfil-erro', '');
  $('perfil-texto').textContent = `${perfilCompletando ? 'Complete seu perfil da Conta HDL. Ele é o mesmo' : 'É o mesmo perfil'} em todos os aplicativos da HDL: é assim que as pessoas encontram você ao escolher participantes e responsáveis.`;
  $('perfil-cancelar').textContent = perfilCompletando ? 'Depois' : 'Cancelar';
  $('perfil-usuario').textContent = `@${conta.usuario ?? ''}`;
  for (const id of ['perfil-nome', 'perfil-sobrenome', 'perfil-nascimento', 'perfil-email', 'perfil-bio']) $(id).value = '';
  $('perfil-contato').checked = false;
  $('perfil-nascimento').max = new Date().toISOString().slice(0, 10);
  $('form-perfil').inert = true; // até o perfil chegar do servidor
  cabecalhoPerfil();
  mostrarIdade();
  contarBio();
  try {
    const p = await api.meuPerfil();
    if (pedido !== pedidoPerfil) return;
    $('perfil-nome').value = p.nome;
    $('perfil-sobrenome').value = p.sobrenome;
    $('perfil-nascimento').value = p.nascimento;
    $('perfil-email').value = p.email;
    $('perfil-bio').value = p.bio;
    $('perfil-contato').checked = p.exibirContato;
    cabecalhoPerfil();
    mostrarIdade();
    contarBio();
    $('form-perfil').inert = false;
    if (naFrente()) $(p.nome && p.sobrenome && !p.nascimento ? 'perfil-nascimento' : 'perfil-nome').focus({ preventScroll: true });
  } catch (err) {
    if (pedido !== pedidoPerfil) return;
    $('form-perfil').inert = false;
    erroCampo('perfil-erro', err.message);
  }
}

$('abrir-perfil').addEventListener('click', () => abrirPerfil());
$('perfil-cancelar').addEventListener('click', fecharPerfil);
$('perfil-nome').addEventListener('input', cabecalhoPerfil);
$('perfil-sobrenome').addEventListener('input', cabecalhoPerfil);
$('perfil-nascimento').addEventListener('input', mostrarIdade);
$('perfil-bio').addEventListener('input', contarBio);
$('form-perfil').addEventListener('input', () => marcarPerfil(true));
$('form-perfil').addEventListener('submit', (e) => {
  e.preventDefault();
  enviando($('perfil-salvar'), 'Salvando…', 'perfil-erro', async () => {
    const p = await api.salvarPerfil({
      nome: $('perfil-nome').value, sobrenome: $('perfil-sobrenome').value, nascimento: $('perfil-nascimento').value,
      bio: $('perfil-bio').value, exibirContato: $('perfil-contato').checked,
    });
    fecharPerfil();
    toast(`Perfil salvo. Os apps da HDL já mostram você como ${p.nomeExibicao}.`);
  });
});

// ------------------------------------------------------------ pessoas (administração)
const PAPEIS = { owner: 'Proprietário', admin: 'Administrador', member: 'Membro', guest: 'Convidado' };
const ESTADOS_CONVITE = { open: 'Em aberto', accepted: 'Aceito', expired: 'Vencido', revoked: 'Revogado' };
const SITUACOES_INATIVAS = { removed: 'Removida', rejected: 'Recusada' };
const ABAS_PESSOAS = ['pessoas', 'apps', 'convites', 'inativas'];
const pessoasVazias = () => ({ pendentes: [], membros: [], convites: [], inativos: [], apps: [], eu: { id: null, papel: null }, erro: null, carregado: false });
let pessoas = pessoasVazias();
let pedidoPessoas = 0; // muda na saída da conta: a resposta pedida por quem saiu não vale mais
let abaPessoas = 'pessoas';
try { const salva = localStorage.getItem('pessoas-aba'); if (ABAS_PESSOAS.includes(salva)) abaPessoas = salva; } catch { /* sem armazenamento: começa em Pessoas */ }
const rascunhoApps = new Map(); // appId -> Set de ids marcados e ainda não salvos (sobrevive à releitura da lista)

const souDono = () => pessoas.eu?.papel === 'owner';
const nomeDoApp = (id) => pessoas.apps.find((a) => a.id === id)?.nome ?? id;
const listaTags = (tags) => (tags?.length ? `, acessos: ${tags.map(nomeDoApp).join(', ')}` : '');
/** Administrador só mexe em convidado e membro; proprietário, em todos; ninguém, em si mesmo (o banco confere de novo). */
const podeMexer = (m) => m.id !== pessoas.eu?.id && (souDono() || m.role === 'guest' || m.role === 'member');

// ---- acesso aos apps: a tag de um app é o id dele; godmod libera todos (só administradores)
const chip = (texto) => h('span', { class: 'chip' }, texto);
/** Chips dos apps restritos que a pessoa acessa, pelo nome do app. */
function chipsDeApps(m) {
  if (m.tags?.includes('godmod')) return [chip('Todos os apps')];
  const meus = pessoas.apps.filter((a) => a.restrito && m.tags?.includes(a.id)).map((a) => chip(a.nome));
  return meus.length ? meus : [h('small', {}, 'só apps livres')];
}

/** Caixas de marcar com os apps restritos (e as tags já dadas de apps livres ou fora do catálogo), mais o godmod. */
function caixasDeTags(container, { marcadas = [], podeGodmod = false } = {}) {
  const vistas = new Set();
  const itens = [];
  for (const a of pessoas.apps) {
    if (!a.restrito && !marcadas.includes(a.id)) continue;
    vistas.add(a.id);
    itens.push({ tag: a.id, nome: a.nome, icone: a.icone });
  }
  for (const t of marcadas) if (t !== 'godmod' && !vistas.has(t)) itens.push({ tag: t, nome: t });
  const caixas = itens.map((o) => h('label', {},
    h('input', { type: 'checkbox', value: o.tag, checked: marcadas.includes(o.tag) }), iconeApp(o), h('span', {}, o.nome)));
  const god = h('label', { class: podeGodmod ? null : 'travada', title: podeGodmod ? 'Libera todos os apps (godmod)' : 'Só para proprietários e administradores da HDL' },
    h('input', { type: 'checkbox', value: 'godmod', checked: podeGodmod && marcadas.includes('godmod'), disabled: !podeGodmod }), iconeHdl(), h('span', {}, 'Todos os apps'));
  container.replaceChildren(...(caixas.length ? caixas : [h('p', { class: 'nota' }, 'Nenhum app é restrito ainda: todos são livres.')]), god);
}
const tagsMarcadas = (container) => [...container.querySelectorAll('input:checked')].map((i) => i.value);

async function atualizarPessoas({ adiarSeEditando = false } = {}) {
  if (!ehAdmin(conta)) return;
  const pedido = pedidoPessoas;
  try {
    const lidas = await api.pessoas();
    if (pedido !== pedidoPessoas) return;
    pessoas = { ...lidas, erro: null, carregado: true };
  } catch (err) {
    if (pedido !== pedidoPessoas) return;
    pessoas = { ...pessoas, erro: err.message, carregado: true };
  }
  selo('n-pendentes', pessoas.pendentes.length);
  if (tela !== 'pessoas') return;
  // releitura automática: não recria a tela debaixo de quem está escolhendo um cargo ou marcando caixas
  const foco = document.activeElement;
  if (adiarSeEditando && foco?.closest?.('#tela-pessoas') && foco.matches('select, input')) return;
  renderPessoas();
}

// ---- avisos: o erro aparece perto da ação; o que deu certo, no aviso embaixo da janela
const erroDaAcao = () => h('p', { class: 'erro acao-erro', role: 'alert', hidden: true });

/** Roda fn com o cartão travado; o erro aparece no próprio cartão, sem sair da aba. */
async function naAcao(cartao, fn) {
  const erro = cartao.querySelector('.acao-erro');
  erro.hidden = true;
  erro.textContent = '';
  cartao.inert = true;
  try {
    await fn();
    return true;
  } catch (err) {
    erro.textContent = err.message;
    erro.hidden = false;
    return false;
  } finally {
    cartao.inert = false;
  }
}

// ---- folhas (a última aberta fica lembrada)
const escolherFolhaPessoas = montarFolhas($('folhas-pessoas'), lembrarAba);
function lembrarAba(aba) {
  abaPessoas = aba;
  try { localStorage.setItem('pessoas-aba', aba); } catch { /* sem armazenamento: só não lembra */ }
}

// ---- desenho das listas
const vazioPessoas = (texto) => h('p', { class: 'nota' }, !pessoas.carregado ? 'Carregando…' : pessoas.erro ? 'Não foi possível carregar.' : texto);
const listaDe = (itens, desenhar, vazio, classe = '') => (itens?.length ? h('ul', { class: `lista ${classe}`.trim() }, itens.map(desenhar)) : vazioPessoas(vazio));
const botao = (texto, fn, attrs = {}) => h('button', { type: 'button', ...attrs, class: `btn ${attrs.class ?? ''}`.trim(), onclick: fn }, texto);
/** Avatar, nome e linhas de detalhe de uma conta. */
const quemE = (p, ...detalhes) => [avatar(p.displayName, p.username, 36),
  h('div', {}, h('b', {}, p.displayName), h('small', {}, `@${p.username}, ${p.email ?? 'sem e-mail'}`), detalhes.map((d) => h('small', {}, d)))];

function cartaoPendente(p) {
  const cartao = h('li', { class: 'pessoa', 'data-pendente': p.id },
    quemE(p, `Convite${p.invitedBy ? ` de ${p.invitedBy}` : ''} como ${PAPEIS[p.invitedRole] ?? 'Membro'}${listaTags(p.invitedTags)}. Conta criada em ${data(p.createdAt)}`),
    h('span', { class: 'botoes' },
      botao('Recusar', () => recusar(p, cartao), { class: 'recusar' }),
      botao('Aprovar', () => aprovar(p, cartao), { class: 'forte aprovar' })),
    erroDaAcao());
  return cartao;
}

function cartaoMembro(m) {
  const mexe = podeMexer(m);
  // administrador (não proprietário) só troca entre Convidado e Membro; o cargo atual sempre aparece
  const cargos = souDono() ? ['guest', 'member', 'admin', 'owner'] : ['guest', 'member', ...(m.role === 'admin' || m.role === 'owner' ? [m.role] : [])];
  const cartao = h('li', { class: 'pessoa', 'data-membro': m.id },
    quemE(m),
    h('select', {
      class: 'cargo', 'aria-label': `Cargo de ${m.displayName}`, disabled: !mexe,
      title: m.id === pessoas.eu?.id ? 'Você não pode mudar o próprio cargo.' : (mexe ? '' : 'Só o proprietário muda o cargo de administradores e proprietários.'),
      onchange: (e) => mudarCargo(m, e.target, cartao),
    }, cargos.map((c) => h('option', { value: c, selected: c === m.role }, PAPEIS[c]))),
    h('div', { class: 'chips' }, chipsDeApps(m)),
    h('span', { class: 'botoes' },
      // só o proprietário migra e-mail: para os outros o botão nem existe
      souDono() ? botao('E-mail', () => migrarEmails([m]), { class: 'email' }) : null,
      botao('Acessos', () => editarAcessos(m), { class: 'acessos' }),
      botao('Remover', () => removerMembro(m, cartao), {
        class: 'perigo remover', disabled: !mexe,
        title: mexe ? '' : (m.id === pessoas.eu?.id ? 'Você não pode remover a si mesmo.' : 'Só o proprietário remove administradores e proprietários.'),
      })),
    erroDaAcao());
  return cartao;
}

function cartaoConvite(i) {
  const aberto = i.state === 'open';
  const cartao = h('li', { 'data-convite': i.id },
    h('div', {}, h('b', {}, i.email),
      h('small', {}, `${PAPEIS[i.role] ?? i.role}${listaTags(i.tags)}. Criado por ${i.createdBy ?? 'alguém que saiu da HDL'} em ${data(i.createdAt)}${aberto ? `, vale até ${data(i.expiresAt)}` : ''}`)),
    h('span', { class: `estado-convite${aberto ? ' aberto' : ''}` }, ESTADOS_CONVITE[i.state] ?? i.state),
    aberto ? botao('Revogar', () => revogar(i, cartao), { class: 'revogar' }) : null,
    erroDaAcao());
  return cartao;
}

function cartaoInativa(c) {
  const select = h('select', { class: 'cargo', 'aria-label': `Cargo de ${c.displayName} ao reativar` },
    ['guest', 'member', ...(souDono() ? ['admin'] : [])].map((r) => h('option', { value: r, selected: r === 'member' }, PAPEIS[r])));
  const cartao = h('li', { class: 'pessoa', 'data-inativa': c.id },
    quemE(c, `${SITUACOES_INATIVAS[c.status] ?? c.status}${c.reviewedBy ? ` por ${c.reviewedBy}` : ''}${c.reviewedAt ? ` em ${data(c.reviewedAt)}` : ''}`),
    select,
    botao('Reativar', () => reativar(c, select.value, cartao), { class: 'forte reativar' }),
    erroDaAcao());
  return cartao;
}

function cartaoApp(a) {
  const marcadosNoBanco = new Set((pessoas.membros ?? []).filter((m) => m.tags?.includes(a.id)).map((m) => m.id));
  const marcados = rascunhoApps.get(a.id) ?? marcadosNoBanco;
  const interruptor = h('input', { type: 'checkbox', role: 'switch', class: 'chave restrito', checked: a.restrito, 'aria-label': `Restringir ${a.nome}` });
  const cartao = h('li', { class: 'app-acesso', 'data-app-acesso': a.id });
  interruptor.addEventListener('change', () => mudarRegra(a, interruptor, cartao));

  const corpo = [];
  if (!a.noBanco) corpo.push(h('p', { class: 'nota' }, 'Regra padrão do catálogo: salve para valer pelo banco.'));
  if (a.restrito) {
    const caixas = (pessoas.membros ?? []).map((m) => {
      const total = m.tags?.includes('godmod');
      return h('label', { class: total ? 'travada' : null, title: `@${m.username}` },
        h('input', {
          type: 'checkbox', 'data-pessoa': m.id, checked: total || marcados.has(m.id), disabled: total,
          onchange: (e) => {
            const atual = new Set(rascunhoApps.get(a.id) ?? marcadosNoBanco);
            if (e.target.checked) atual.add(m.id); else atual.delete(m.id);
            rascunhoApps.set(a.id, atual);
          },
        }),
        avatar(m.displayName, m.username, 24), h('span', {}, m.displayName), total ? h('small', {}, 'acesso total') : null);
    });
    corpo.push(h('div', { class: 'caixas' }, caixas.length ? caixas : [h('p', { class: 'nota' }, 'Nenhum membro ativo.')]),
      botao('Salvar acessos', () => salvarAcessosApp(a, cartao), { class: 'forte salvar-acessos' }));
  }

  cartao.append(
    h('div', { class: 'app-acesso-topo' }, iconeApp(a, 36),
      h('div', {}, h('b', {}, a.nome), h('small', {}, a.restrito ? 'Restrito a quem está marcado' : 'Livre para todos')),
      h('label', {}, 'Restrito', interruptor)),
    ...(corpo.length ? [h('div', { class: 'app-acesso-corpo' }, corpo)] : []),
    erroDaAcao());
  return cartao;
}

function renderPessoas() {
  for (const el of document.querySelectorAll('.pessoas-erro')) { el.hidden = !pessoas.erro; el.textContent = pessoas.erro ?? ''; }
  escolherFolhaPessoas(abaPessoas);
  selo('n-pendentes-aba', pessoas.pendentes.length);
  $('btn-migrar-emails').hidden = !souDono() || !pessoas.membros?.length;
  $('lista-pendentes').replaceChildren(listaDe(pessoas.pendentes, cartaoPendente, 'Ninguém aguardando aprovação.'));
  $('lista-membros').replaceChildren(listaDe(pessoas.membros, cartaoMembro, 'Nenhum membro ativo.'));
  $('lista-apps').replaceChildren(listaDe(pessoas.apps, cartaoApp, 'O catálogo não tem apps.'));
  $('lista-convites').replaceChildren(listaDe(pessoas.convites, cartaoConvite, 'Nenhum convite nos últimos 30 dias.'));
  $('lista-inativas').replaceChildren(listaDe(pessoas.inativos, cartaoInativa, 'Nenhuma conta removida ou recusada.'));
}

// ---- ações
const aprovar = (p, cartao) => naAcao(cartao, async () => {
  await api.aprovar(p.id);
  toast(`A conta de ${p.displayName} foi aprovada e entrou na HDL.`);
  await atualizarPessoas();
});
const recusar = async (p, cartao) => {
  if (!await confirmar({ titulo: `Recusar ${p.displayName}?`, texto: `O acesso de ${p.displayName} (${p.email}) será recusado. Dá para reativar depois em Inativas.`, ok: 'Recusar', perigo: true })) return;
  await naAcao(cartao, async () => {
    await api.recusar(p.id);
    toast(`O acesso de ${p.displayName} foi recusado.`);
    await atualizarPessoas();
  });
};
const revogar = async (i, cartao) => {
  if (!await confirmar({ titulo: 'Revogar convite?', texto: `O convite de ${i.email} deixa de valer na hora.`, ok: 'Revogar', perigo: true })) return;
  await naAcao(cartao, async () => {
    await api.revogarConvite(i.id);
    toast('Convite revogado.');
    await atualizarPessoas();
  });
};

async function mudarCargo(m, select, cartao) {
  const novo = select.value;
  const graduado = (r) => r === 'admin' || r === 'owner';
  if (graduado(novo) || graduado(m.role)) {
    const ok = await confirmar({
      titulo: `Mudar o cargo de ${m.displayName}?`,
      texto: `${m.displayName} passa de ${PAPEIS[m.role]} para ${PAPEIS[novo]}.${graduado(novo) ? ' Administradores e proprietários gerenciam pessoas, convites e acessos aos apps.' : ''}`,
      ok: 'Mudar cargo',
    });
    if (!ok) { select.value = m.role; return; }
  }
  const deu = await naAcao(cartao, async () => {
    await api.definirCargo(m.id, novo);
    toast(`${m.displayName} agora é ${PAPEIS[novo]}.`);
    await atualizarPessoas();
  });
  if (!deu) select.value = m.role;
}

const removerMembro = async (m, cartao) => {
  const ok = await confirmar({
    titulo: `Remover ${m.displayName}?`,
    texto: `A conta é desativada e perde o acesso a todos os apps. Dá para reativar depois em Inativas.`,
    ok: 'Remover', perigo: true,
  });
  if (!ok) return;
  await naAcao(cartao, async () => {
    await api.removerMembro(m.id);
    toast(`${m.displayName} saiu da HDL e a conta foi desativada.`);
    await atualizarPessoas();
  });
};

const reativar = (c, papel, cartao) => naAcao(cartao, async () => {
  await api.reativar(c.id, papel);
  toast(`A conta de ${c.displayName} voltou à HDL como ${PAPEIS[papel]}.`);
  await atualizarPessoas();
});

async function mudarRegra(a, interruptor, cartao) {
  const restrito = interruptor.checked;
  const deu = await naAcao(cartao, async () => {
    await api.regraApp(a.id, restrito);
    rascunhoApps.delete(a.id);
    toast(`${a.nome} agora é ${restrito ? 'restrito' : 'livre para todos'}.`);
    await atualizarPessoas();
  });
  if (!deu) interruptor.checked = !restrito;
}

const salvarAcessosApp = (a, cartao) => naAcao(cartao, async () => {
  const ids = [...cartao.querySelectorAll('input[type=checkbox][data-pessoa]:checked')].map((i) => Number(i.dataset.pessoa));
  await api.acessoApp(a.id, ids);
  rascunhoApps.delete(a.id);
  toast(`Acessos do ${a.nome} salvos: ${plural(ids.length, 'pessoa', 'pessoas')}.`);
  await atualizarPessoas();
});

// ---- diálogo de acessos de uma pessoa (todos os apps restritos de uma vez)
let membroEditado = null;
function editarAcessos(m) {
  membroEditado = m;
  const admin = m.role === 'owner' || m.role === 'admin';
  $('acessos-titulo').textContent = `Acessos de ${m.displayName}`;
  $('acessos-texto').textContent = `@${m.username}, ${PAPEIS[m.role] ?? m.role}. Marque os apps restritos que ${m.displayName.split(/\s+/)[0]} pode usar; apps livres são de todos.${admin ? '' : ' Todos os apps é só para administradores.'}`;
  caixasDeTags($('acessos-tags'), { marcadas: m.tags ?? [], podeGodmod: admin });
  erroCampo('acessos-erro', '');
  $('dlg-acessos').showModal();
}
$('acessos-cancelar').addEventListener('click', () => $('dlg-acessos').close());
$('form-acessos').addEventListener('submit', (e) => {
  e.preventDefault();
  const m = membroEditado;
  enviando($('acessos-salvar'), 'Salvando…', 'acessos-erro', async () => {
    const { tags } = await api.definirTags(m.id, tagsMarcadas($('acessos-tags')));
    $('dlg-acessos').close();
    toast(tags.length ? `${m.displayName}: ${tags.map(nomeDoApp).join(', ')}.` : `${m.displayName} ficou só com os apps livres.`);
    rascunhoApps.clear();
    await atualizarPessoas();
  });
});

// ---- convite
let mensagemConvite = '';
const tagsDoConvite = () => caixasDeTags($('convite-tags'), { marcadas: tagsMarcadas($('convite-tags')), podeGodmod: $('convite-papel').value === 'admin' });
$('btn-convidar').addEventListener('click', () => {
  $('form-convite').hidden = false;
  $('convite-pronto').hidden = true;
  $('convite-barra').textContent = 'Convite';
  $('convite-email').value = '';
  $('convite-papel').value = 'member';
  // só o proprietário pode convidar administradores (o banco também confere)
  const opAdmin = $('convite-papel').querySelector('[value="admin"]');
  opAdmin.hidden = opAdmin.disabled = conta.papel !== 'owner';
  caixasDeTags($('convite-tags'));
  erroCampo('convite-erro', '');
  $('dlg-convite').showModal();
  $('convite-email').focus();
});
$('convite-papel').addEventListener('change', tagsDoConvite);
$('convite-cancelar').addEventListener('click', () => $('dlg-convite').close());
$('form-convite').addEventListener('submit', (e) => {
  e.preventDefault();
  enviando($('convite-gerar'), 'Gerando…', 'convite-erro', async () => {
    const { invite, code } = await api.convidar($('convite-email').value, $('convite-papel').value, tagsMarcadas($('convite-tags')));
    const validade = data(invite.expiresAt);
    $('convite-para').textContent = `Para ${invite.email}, como ${PAPEIS[invite.role] ?? invite.role}${listaTags(invite.tags)}. Vale até ${validade} e só pode ser usado uma vez.`;
    $('convite-codigo').textContent = code;
    mensagemConvite = [
      'Você foi convidado para a Central HDL, a plataforma de aplicativos da HDL.',
      '',
      '1. Baixe e instale a Central: https://github.com/hdldev123/central-hdl/releases/latest',
      '2. Abra a Central e clique em "Criar minha conta".',
      `3. Use o e-mail ${invite.email} e o código ${code}.`,
      '',
      `O convite vale até ${validade}. Depois de criar a conta, aguarde a aprovação de um administrador.`,
    ].join('\n');
    $('form-convite').hidden = true;
    $('convite-pronto').hidden = false;
    $('convite-barra').textContent = 'Convite criado';
    $('convite-copiar').focus();
    atualizarPessoas();
  });
});
$('convite-copiar').addEventListener('click', () => executar(async () => {
  await api.copiar(mensagemConvite);
  toast('Mensagem copiada. Cole no WhatsApp ou no e-mail.');
}));
$('convite-ok').addEventListener('click', () => $('dlg-convite').close());

// ---- migração de e-mails (só proprietário; o diálogo fica fora de #tela-pessoas e não é recriado na releitura)
const EMAIL_VALIDO = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
let mudancasEmail = [];
const etapaEmails = (revisao) => {
  $('form-emails').hidden = revisao;
  $('emails-revisao').hidden = !revisao;
};
function migrarEmails(lista) {
  if (!souDono() || !lista?.length) return;
  $('emails-lista').replaceChildren(...lista.map((m) => h('label', {},
    avatar(m.displayName, m.username, 30),
    h('span', {}, h('b', {}, m.displayName), h('small', {}, m.email ?? 'sem e-mail')),
    h('input', {
      type: 'email', value: m.email ?? '', autocomplete: 'off', spellcheck: 'false',
      'aria-label': `Novo e-mail de ${m.displayName}`, 'data-pessoa': m.id, 'data-atual': m.email ?? '',
    }))));
  etapaEmails(false);
  erroCampo('emails-erro', '');
  erroCampo('emails-erro-revisao', '');
  $('dlg-emails').showModal();
  $('emails-lista').querySelector('input')?.focus();
}
$('btn-migrar-emails').addEventListener('click', () => migrarEmails(pessoas.membros));
$('emails-cancelar').addEventListener('click', () => $('dlg-emails').close());
$('emails-voltar').addEventListener('click', () => {
  etapaEmails(false);
  erroCampo('emails-erro-revisao', '');
  $('emails-lista').querySelector('input')?.focus();
});
$('form-emails').addEventListener('submit', (e) => {
  e.preventDefault();
  const membros = pessoas.membros ?? [];
  const trocas = [...$('emails-lista').querySelectorAll('input')]
    .map((i) => ({ id: Number(i.dataset.pessoa), atual: i.dataset.atual, email: i.value.trim().toLowerCase() }))
    .filter((t) => t.email !== t.atual.toLowerCase())
    .map((t) => ({ ...t, nome: membros.find((m) => m.id === t.id)?.displayName ?? 'Pessoa' }));
  const falha = (msg) => erroCampo('emails-erro', msg);
  if (!trocas.length) return falha('Nenhum e-mail foi alterado.');
  const vistos = new Set();
  for (const t of trocas) {
    if (t.email.length > 254 || !EMAIL_VALIDO.test(t.email)) return falha(`E-mail inválido: ${t.email}`);
    if (vistos.has(t.email)) return falha(`O e-mail ${t.email} aparece mais de uma vez.`);
    vistos.add(t.email);
    const outro = membros.find((m) => m.id !== t.id && (m.email ?? '').toLowerCase() === t.email);
    if (outro) return falha(`O e-mail ${t.email} já é de ${outro.displayName}.`);
  }
  falha('');
  mudancasEmail = trocas;
  $('emails-resumo').replaceChildren(...trocas.map((t) => h('li', {}, h('b', {}, t.nome), h('small', {}, t.atual || 'sem e-mail'), h('span', {}, t.email))));
  etapaEmails(true);
  $('emails-confirmar').focus();
});
$('emails-confirmar').addEventListener('click', () => {
  const mudancas = mudancasEmail;
  enviando($('emails-confirmar'), 'Migrando…', 'emails-erro-revisao', async () => {
    const r = await api.migrarEmails(mudancas.map(({ id, email }) => ({ id, email })));
    $('dlg-emails').close();
    let msg = mudancas.length === 1
      ? `${mudancas[0].nome} agora entra com ${mudancas[0].email}. A senha continua a mesma.`
      : `${plural(r?.changed ?? mudancas.length, 'e-mail migrado', 'e-mails migrados')}. As senhas continuam as mesmas.`;
    const aviso = r?.aviso;
    let falhou = false;
    if (aviso?.erro) {
      msg += ` O aviso por e-mail não foi enviado: ${aviso.erro}`;
      falhou = true;
    } else if (aviso) {
      const falhas = aviso.falhas ?? [];
      const antigo = aviso.falhasAntigo ?? [];
      if (falhas.length) msg += ` Não foi possível avisar por e-mail: ${falhas.join(', ')}.`;
      else if (aviso.enviados === r.changed) msg += r.changed === 1 ? ' A pessoa foi avisada por e-mail.' : ' As pessoas foram avisadas por e-mail.';
      if (antigo.length) msg += ` O aviso para o e-mail antigo não saiu para: ${antigo.join(', ')}.`;
      falhou = falhas.length > 0 || antigo.length > 0;
    }
    toast(msg, '', { duracao: falhou ? 15000 : 6000 });
    await atualizarPessoas();
  });
});

// ------------------------------------------------------------ atualização da própria Central
const reiniciarCentral = () => executar(() => api.reiniciar());
let centralPronta = false; // versão nova baixada: o botão reinicia em vez de procurar

function mostrarStatusCentral(st) {
  const btn = $('central-atualizar');
  centralPronta = st.estado === 'pronta';
  btn.hidden = st.estado === 'indisponivel';
  btn.disabled = st.estado === 'verificando' || st.estado === 'baixando';
  btn.classList.toggle('forte', centralPronta);
  btn.textContent = {
    verificando: 'Verificando…',
    baixando: `Baixando ${st.progresso ?? 0}%…`,
    pronta: 'Reiniciar e atualizar',
  }[st.estado] ?? 'Procurar atualização da Central';
  $('central-status').textContent = {
    'em-dia': 'Você está na versão mais recente.',
    verificando: 'Procurando uma versão nova…',
    baixando: `Baixando a versão ${st.versao}.`,
    pronta: `A versão ${st.versao} está pronta para instalar.`,
    erro: 'Não foi possível verificar.',
    indisponivel: 'Atualização só na versão instalada.',
  }[st.estado] ?? '';
  $('central-status').title = st.erro ?? '';
  $('central-ponto').hidden = !['pronta', 'baixando', 'erro'].includes(st.estado);
  $('central-ponto').className = `ponto ${st.estado === 'erro' ? 'falha' : 'novo'}`;
  $('central-versao').textContent = versaoCentral ? `Instalada, versão ${versaoCentral}` : '';
  for (const el of document.querySelectorAll('.versao-central')) el.textContent = versaoCentral ? `Central ${versaoCentral}` : '';

  const faixa = $('faixa-central');
  faixa.hidden = !centralPronta;
  $('palco').classList.toggle('com-faixa', centralPronta);
  if (centralPronta) {
    faixa.replaceChildren(h('span', {}, `Uma nova versão da Central HDL (${st.versao}) está pronta.`),
      h('button', { type: 'button', class: 'btn', onclick: reiniciarCentral }, 'Reiniciar e atualizar'));
  }
}

async function verificarCentral({ avisar = true } = {}) {
  try {
    const st = await api.verificarCentral();
    mostrarStatusCentral(st);
    if (!avisar) return;
    if (st.estado === 'em-dia') toast('A Central HDL já está na versão mais recente.');
    else if (st.estado === 'erro') toast(st.erro, 'erro');
  } catch (err) {
    toast(err.message, 'erro');
  }
}
$('central-atualizar').addEventListener('click', () => (centralPronta ? reiniciarCentral() : verificarCentral()));

/** Bloco só de leitura "Skills do Claude Code" das Configurações. */
function mostrarSkills(st) {
  const dois = (n) => String(n).padStart(2, '0');
  const quando = (iso) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : `, de ${dois(d.getDate())}/${dois(d.getMonth() + 1)} às ${dois(d.getHours())}:${dois(d.getMinutes())}`;
  };
  let texto = 'Verificando…';
  let dica = '';
  let marca = ['', '']; // [texto, classe]
  switch (st?.estado) {
    case 'em-dia':
      texto = `Em dia com a versão ${String(st.commit ?? '').slice(0, 7)}${st.data ? quando(st.data) : ''}${st.aviso ? `. A última verificação falhou: ${st.aviso}` : ''}`;
      dica = 'Sessões já abertas do Claude Code usam a versão nova depois de reiniciar.';
      marca = ['Em dia', 'sim'];
      break;
    case 'sem-claude': texto = 'Claude Code não encontrado neste computador'; marca = ['Indisponível', 'sim']; break;
    case 'pendente': texto = 'Sua conta HDL ainda está em aprovação'; dica = 'As skills chegam assim que a conta for aprovada.'; marca = ['Aguardando', '']; break;
    case 'suspenso': texto = 'Skills da HDL suspensas pela HDL'; dica = 'Voltam sozinhas quando a HDL liberar de novo.'; marca = ['Suspensas', '']; break;
    case 'sem-acesso': texto = 'Sua conta não tem mais acesso às skills da HDL'; marca = ['Sem acesso', 'nao']; break;
    case 'sem-conta': texto = 'Entre com a sua conta HDL para receber as skills'; break;
    case 'config-invalida':
      texto = 'O arquivo de configuração do Claude Code não pôde ser lido e nada foi alterado.';
      dica = `Corrija o arquivo: ${st.arquivo ?? ''}`;
      marca = ['Com erro', 'nao'];
      break;
    case 'erro':
      texto = st.motivo || 'Não foi possível atualizar as skills.';
      dica = 'A Central tenta de novo em até 30 min.';
      marca = ['Com erro', 'nao'];
      break;
    case 'concorrente': texto = 'O arquivo do Claude Code estava em uso.'; dica = 'A Central tenta de novo em até 30 min.'; marca = ['Aguardando', '']; break;
    case 'desligado': texto = 'Disponível só na Central instalada.'; break;
    default: break;
  }
  $('cfg-skills-estado').textContent = texto;
  $('cfg-skills-dica').textContent = dica;
  $('cfg-skills-dica').hidden = !dica;
  $('cfg-skills-marca').hidden = !marca[0];
  [$('cfg-skills-marca').textContent, $('cfg-skills-marca').className] = marca;
}

// ------------------------------------------------------------ barra de progresso que avança sozinha
/**
 * Corre até `alvo` e, sem alvo novo, rasteja até `teto` (`ritmo` em ms dita a lentidão).
 * Quem a usa só move alvo e teto conforme as etapas reais.
 */
function medidor(barra, aoMudar = () => {}) {
  const m = { pct: 0, alvo: 0, teto: 0, ritmo: 900 };
  let antes = performance.now();
  // avança pelo tempo decorrido (e não por quadro), para não depender da taxa de quadros
  const relogio = setInterval(() => {
    const agora = performance.now();
    const dt = Math.min(200, agora - antes);
    antes = agora;
    if (m.pct < m.alvo) m.pct = Math.min(m.alvo, m.pct + Math.max(dt * 0.12, (m.alvo - m.pct) * (1 - Math.exp(-dt / 90))));
    else if (m.pct < m.teto) m.pct = Math.min(m.teto, m.pct + (m.teto - m.pct) * (1 - Math.exp(-dt / m.ritmo)));
    const n = Math.round(m.pct);
    barra.setAttribute('aria-valuenow', String(n));
    barra.firstElementChild.style.setProperty('--p', String(m.pct / 100));
    aoMudar(n);
  }, 30);
  m.parar = () => clearInterval(relogio);
  return m;
}
const novaBarra = (nome) => h('div', { class: 'progresso', role: 'progressbar', 'aria-label': nome, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, h('i'));

// ------------------------------------------------------------ abertura de app
// Modelo único para todos os apps do catálogo: a janela da frente cresce até ocupar a Central. Nome, ícone,
// versão, executável, imagem e a cor opcional da barra (`cor` no catalogo.json) vêm da entrada do app. As etapas
// são reais e chegam do processo principal pelo evento "abrindo".
const ETAPAS_ABERTURA = {
  verificando: { texto: () => 'Verificando a instalação', ate: 20 },
  iniciando: { texto: (a) => `Iniciando ${a.executavel ?? a.nome}`, ate: 45 },
  aguardando: { texto: (a) => `Aguardando a janela do ${a.nome}`, ate: 100, ritmo: 4000 },
};
const telasAbertura = new Map(); // id -> tela aberta

/** Recorte (clip-path) que faz a abertura nascer da janela do app na fila. */
function recorteDe(id) {
  const r = quadros.get(id)?.getBoundingClientRect();
  if (!r?.width) return 'inset(40% round 10px)';
  return `inset(${r.top}px ${innerWidth - r.right}px ${innerHeight - r.bottom}px ${r.left}px round 10px)`;
}

function telaAbertura(a) {
  const tituloId = `abertura-${a.id}`;
  const titulo = h('h1', { id: tituloId }, `Abrindo ${a.nome}`);
  const barra = novaBarra(`Abrindo ${a.nome}`);
  const passos = new Map(Object.entries(ETAPAS_ABERTURA).map(([nome, def]) => [nome, h('li', {}, h('i'), h('span', {}, def.texto(a)))]));
  const fim = h('div', { class: 'abertura-fim' });
  const raiz = h('div', { class: 'abertura', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': tituloId, tabindex: '-1', '--corte': recorteDe(a.id) },
    imagemDaTela(a),
    h('div', { class: 'abertura-topo' }),
    h('div', { class: 'abertura-txt' }, iconeApp(a, 56), titulo,
      h('small', {}, [a.categoria, a.executavel, a.instalada && `versão ${a.instalada}`].filter(Boolean).join(', ')),
      h('ol', { class: 'passos', role: 'status' }, ...passos.values()),
      barra, fim));
  if (a.cor) raiz.style.setProperty('--acento', `color-mix(in oklab, ${a.cor} 72%, white)`); // mais clara: a barra fica sobre fundo escuro
  const focoAntes = document.activeElement;
  document.body.append(raiz);
  raiz.getBoundingClientRect(); // fixa o recorte inicial antes de crescer
  raiz.classList.add('aberta');
  raiz.focus({ preventScroll: true });
  const m = medidor(barra);

  let atual = null; // etapa em andamento: { li, ate }
  const fecharEtapa = (estado) => {
    if (!atual) return;
    atual.li.className = estado;
    atual.li.firstElementChild.replaceWith(icone(estado === 'ruim' ? 'x' : 'certo', 16));
    if (estado === 'fundo') atual.li.lastElementChild.textContent += ': segundo plano';
    if (estado !== 'ruim') m.alvo = atual.ate;
    atual = null;
  };
  // com o app já aberto as etapas chegam quase juntas: a fila segura cada uma por um
  // instante para a tela não piscar
  let fila = Promise.resolve();
  const passo = (fn) => (fila = fila.then(fn));
  const esc = (e) => { if (e.key === 'Escape') fechar(); };

  function fechar() {
    m.parar();
    document.removeEventListener('keydown', esc);
    telasAbertura.delete(a.id);
    atualizarPalco();
    raiz.style.setProperty('--corte', recorteDe(a.id)); // a Central pode ter mudado de tamanho
    raiz.classList.remove('aberta');
    setTimeout(() => raiz.remove(), semMovimento.matches ? 0 : 500);
    const volta = focoAntes?.isConnected && focoAntes !== document.body ? focoAntes : $('ficha').querySelector('.btn');
    volta?.focus({ preventScroll: true });
  }

  return {
    etapa: (nome) => passo(async () => {
      const def = ETAPAS_ABERTURA[nome];
      if (!def) return;
      fecharEtapa('ok');
      const li = passos.get(nome);
      li.className = 'agora';
      atual = { li, ate: def.ate };
      m.teto = def.ate - 4;
      m.ritmo = def.ritmo ?? 900;
      await espera(ETAPA_MIN_MS);
    }),
    /** `janela` false: o app iniciou, mas não mostrou janela no prazo (bandeja ou lentidão). */
    concluir: (janela) => passo(async () => {
      fecharEtapa(janela ? 'ok' : 'fundo');
      m.alvo = 100;
      while (m.pct < 100 && !document.hidden) await espera(30);
      titulo.textContent = janela ? `${a.nome} aberto` : `${a.nome} iniciado`;
      if (!janela) fim.replaceChildren(h('p', { class: 'bom' }, 'Aberto em segundo plano'));
      await espera(janela ? 600 : 1400);
      fechar();
    }),
    falhar: (msg) => passo(async () => {
      fecharEtapa('ruim');
      m.teto = m.pct;
      titulo.textContent = `Não foi possível abrir o ${a.nome}`;
      const ok = h('button', { type: 'button', class: 'btn forte', onclick: fechar }, 'Fechar');
      fim.replaceChildren(h('p', { role: 'alert' }, msg), ok);
      document.addEventListener('keydown', esc);
      ok.focus({ preventScroll: true });
    }),
  };
}

async function abrir(a) {
  if (telasAbertura.has(a.id)) return;
  const telaDoApp = telaAbertura(a);
  telasAbertura.set(a.id, telaDoApp);
  atualizarPalco();
  try {
    const r = await api.abrir(a.id);
    await telaDoApp.concluir(r?.janela !== false);
    const atual = apps.find((x) => x.id === a.id);
    if (atual && !atual.rodando) { atual.rodando = true; renderApps(); }
  } catch (err) {
    await telaDoApp.falhar(err.message);
  }
}

// ------------------------------------------------------------ tela de carregamento
// Cada etapa é uma chamada real e uma janela que chega para a frente da fila; ao terminar, ela mostra o que
// encontrou e o resultado fica na barra de título. A porcentagem avança devagar enquanto a etapa roda e salta
// para o fim da faixa quando ela termina.
const ETAPA_MIN_MS = 380; // evita que a tela pisque quando tudo responde rápido

async function carregar() {
  const m = medidor($('boot-barra'), (n) => { $('boot-pct').textContent = String(n); });
  const caixa = $('boot-etapas');
  const miolo = (figura, texto, detalhe) => h('span', { class: 'miolo' }, figura, texto ? h('b', {}, texto) : null, detalhe ? h('small', {}, detalhe) : null);
  const gigante = () => h('b', { class: 'gigante' }, 'HDL');

  const etapas = [];
  /** fn devolve { texto, ruim, mostrar }: o resultado na barra da janela e o que aparece dentro dela. */
  async function etapa(titulo, frase, ate, inicial, fn) {
    const q = h('div', { class: 'quadro etapa chegando', 'data-k': String(etapas.length), '--k': '-1' },
      h('span', { class: 'barra' }, h('b', {}, titulo), h('em')), h('span', { class: 'corpo' }, inicial));
    caixa.append(q);
    q.getBoundingClientRect(); // fixa a posição de partida antes de chegar
    q.classList.remove('chegando');
    etapas.push(q);
    etapas.forEach((el, i) => el.style.setProperty('--k', String(etapas.length - 1 - i)));
    $('boot-frase').textContent = frase;
    m.teto = ate - 2;
    const t0 = performance.now();
    let saida;
    try {
      saida = await fn();
    } catch {
      saida = { texto: 'Falhou', ruim: true, mostrar: miolo(icone('nuvem', 60)) };
    }
    if (saida.mostrar) q.lastElementChild.replaceChildren(saida.mostrar);
    q.classList.toggle('ruim', Boolean(saida.ruim));
    q.querySelector('em').textContent = saida.texto;
    m.alvo = ate;
    const resto = ETAPA_MIN_MS - (performance.now() - t0);
    if (resto > 0) await espera(resto);
    return saida;
  }

  await etapa('Inicializando núcleo da Central', 'Inicializando o ambiente', 12, gigante(), async () => {
    const info = await api.info();
    versaoCentral = info.versao;
    mostrarStatusCentral(info.status);
    return { texto: 'Pronto' };
  });
  await etapa('Verificando sua conta HDL', 'Verificando sua conta HDL', 24, miolo(avatarVazio(96)), async () => {
    mostrarConta(await api.conta());
    if (!conta.logado) return { texto: 'Entrar', mostrar: miolo(avatarVazio(96), 'Entre com sua conta HDL') };
    const quem = (detalhe) => miolo(avatar(conta.nome, conta.usuario, 96), conta.nome, detalhe);
    if (conta.situacao === 'pendente') return { texto: 'Aguardando aprovação', mostrar: quem() };
    if (conta.situacao === 'recusada') return { texto: 'Não aprovada', ruim: true, mostrar: quem() };
    if (conta.situacao === 'removida') return { texto: 'Acesso encerrado', ruim: true, mostrar: quem() };
    return conta.semConexao ? { texto: 'Sem conexão', mostrar: quem('A sessão salva continua valendo.') } : { texto: 'Conectado', mostrar: quem() };
  });
  await etapa('Sincronizando catálogo do repositório HDL', 'Sincronizando o catálogo', 78, miolo(icone('gira', 60)), async () => {
    try {
      apps = await api.estado();
    } catch {
      catalogoFalhou = true;
      return { texto: 'Falhou', ruim: true, mostrar: miolo(icone('nuvem', 60), 'O catálogo não respondeu') };
    }
    return { texto: plural(apps.length, 'app', 'apps'), mostrar: h('span', { class: 'icones' }, apps.slice(0, 12).map((a) => iconeApp(a, 72))) };
  });
  await etapa('Procurando atualizações', 'Procurando atualizações', 92, miolo(icone('gira', 60)), async () => {
    if (catalogoFalhou) return { texto: 'Ignorado', mostrar: miolo(icone('nuvem', 60), 'Sem o catálogo') };
    const novas = apps.filter((a) => a.atualizacao);
    if (!novas.length) return { texto: 'Em dia', mostrar: miolo(icone('certo', 60), 'Tudo em dia') };
    return {
      texto: plural(novas.length, 'encontrada', 'encontradas'),
      mostrar: miolo(h('span', { class: 'icones' }, novas.slice(0, 5).map((a) => iconeApp(a, 96))), listar(novas.map((a) => `${a.nome} ${a.ultima.versao}`))),
    };
  });
  const abertura = !conta.logado ? 'Entre com sua conta HDL'
    : conta.situacao === 'pendente' ? 'Conta aguardando aprovação'
      : catalogoFalhou ? 'Abrindo a Central sem o catálogo' : 'Abrindo a Central';
  await etapa('Preparando interface', abertura, 100, gigante(), async () => {
    irPara('apps');
    const primeiro = apps.find((a) => a.id === appAtual);
    return { texto: 'Pronto', mostrar: conta.logado && primeiro ? imagemDaTela(primeiro) : null };
  });

  // janela aberta oculta (na bandeja): os temporizadores ficam lentos, então fecha direto
  while (m.pct < 100 && !document.hidden) await espera(30);
  await espera(450);
  m.parar();
  // a tela de entrada fica por baixo da de carregamento, que some por cima dela
  bootTerminou = true;
  atualizarPalco();
  mostrarConta(conta); // tela de entrada e, se for o caso, o pedido para completar o perfil
  const boot = $('boot');
  boot.classList.add('saindo');
  setTimeout(() => boot.remove(), 600);
  // com a biblioteca à vista, a ficha já diz isso
  if (catalogoFalhou && !$('entrada').hidden) toast('Não foi possível carregar o catálogo. Verifique a internet.', 'erro');
}

carregar();
