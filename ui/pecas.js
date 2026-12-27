// Peças que todas as telas da Central usam: criação de elementos, ícones, avatares, janelas em fila,
// avisos e a confirmação. Todo conteúdo entra como texto (nunca innerHTML).

export const $ = (id) => document.getElementById(id);

/**
 * Cria um elemento. "on..." vira evento e "--x" vira variável de estilo: a política de segurança da
 * janela bloqueia o atributo style, então medidas dinâmicas passam sempre por aqui ou por setProperty.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('--')) el.style.setProperty(k, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

/** Como h(), para o que vai dentro de um desenho (SVG). */
export function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v);
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** Troca os filhos sem perder o foco de quem usa o teclado: volta para o elemento de mesmo data-foco. */
export function trocarFilhos(caixa, ...filhos) {
  const foco = caixa.contains(document.activeElement) ? document.activeElement.dataset.foco ?? '' : null;
  caixa.replaceChildren(...filhos.flat(Infinity).filter(Boolean));
  if (foco === null) return;
  const alvo = (foco && caixa.querySelector(`[data-foco="${CSS.escape(foco)}"]`)) || caixa.querySelector('button:not(:disabled), a[href]');
  alvo?.focus({ preventScroll: true });
}

// ------------------------------------------------------------ ícones de traço (24 × 24)
const TRACOS = {
  busca: ['M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0', 'm20 20-4.3-4.3'],
  cadeado: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  curtir: ['M7 11v9H4v-9z', 'M7 11l4-7a2 2 0 0 1 3 2l-1 4h5a2 2 0 0 1 2 2.3l-1.2 6A2 2 0 0 1 16.8 20H7'],
  elogio: ['m12 3 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.2l5.9-.9z'],
  balao: ['M4 5h16v11H8l-4 4z'],
  pino: ['M9 3h6l-1 6 3 3H7l3-3z', 'M12 12v9'],
  lapis: ['M4 20h4L19 9l-4-4L4 16z'],
  pessoa: ['M8 8a4 4 0 1 0 8 0a4 4 0 1 0-8 0', 'M4.5 20.5a7.5 7.5 0 0 1 15 0'],
  desce: ['M12 4v11M7 10.5l5 5 5-5M5 20h14'],
  nuvem: ['M7 18.5a4.5 4.5 0 0 1-.4-9A6 6 0 0 1 18 8.2a5 5 0 0 1 2.4 8.3', 'M4 3l17 17'],
  certo: ['m5 12 5 5L20 7'],
  x: ['M18 6 6 18', 'M6 6l12 12'],
  gira: ['M21 12a9 9 0 1 1-2.64-6.36', 'M21 4v5h-5'],
};

export const icone = (nome, tamanho = 18) => svg('svg', { class: 'icone', viewBox: '0 0 24 24', width: tamanho, height: tamanho, 'aria-hidden': 'true' },
  TRACOS[nome].map((d) => svg('path', { d })));

// ------------------------------------------------------------ textos
export const mb = (n) => (n ? `${(n / 1048576).toFixed(0)} MB` : '');
export const data = (d) => (d ? new Date(d).toLocaleDateString('pt-BR') : '');
export const plural = (n, um, varios) => `${Number(n).toLocaleString('pt-BR')} ${Number(n) === 1 ? um : varios}`;
export const listar = (v) => (v.length > 1 ? `${v.slice(0, -1).join(', ')} e ${v.at(-1)}` : v[0] ?? '');
export const espera = (ms) => new Promise((r) => setTimeout(r, ms));
export const iniciais = (nome) => String(nome ?? '').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

// ------------------------------------------------------------ avatares e ícones de app
// Só a pessoa que está usando a Central aparece em amarelo; as outras ficam em verde-água.
let eu = null;
export const definirEu = (usuario) => { eu = usuario ?? null; };

export const avatar = (nome, usuario, tamanho = 30) => h('span', {
  class: `avatar${usuario && usuario === eu ? ' eu' : ''}`, '--t': `${tamanho}px`, 'aria-hidden': 'true',
}, iniciais(nome) || '?');
export const avatarHdl = (tamanho = 30) => h('span', { class: 'avatar casa', '--t': `${tamanho}px`, 'aria-hidden': 'true' }, 'HDL');
export const avatarVazio = (tamanho = 30) => h('span', { class: 'avatar vazio', '--t': `${tamanho}px`, 'aria-hidden': 'true' }, '?');

/** Ícone do app do catálogo; sem imagem (ou se ela não carregar), as iniciais. */
export function iconeApp(a, tamanho = 22) {
  const reserva = h('span', { class: 'app-icone letras', '--t': `${tamanho}px`, 'aria-hidden': 'true' }, iniciais(a.nome));
  if (!a.icone) return reserva;
  const img = h('img', { class: 'app-icone', '--t': `${tamanho}px`, src: a.icone, alt: '', draggable: 'false' });
  img.addEventListener('error', () => img.replaceWith(reserva));
  return img;
}
export const iconeHdl = (tamanho = 22) => h('span', { class: 'app-icone letras', '--t': `${tamanho}px`, 'aria-hidden': 'true' }, 'HDL');

// ------------------------------------------------------------ janelas em fila
/**
 * Arruma as janelas de `caixa` (filhas com data-k) na ordem dada: --k é a distância, 0 é a da frente.
 * Passando de `mais`, a janela some no fundo. O corpo das que ficam atrás não recebe foco nem clique.
 */
export function enfileirar(caixa, ordem, mais = 3) {
  for (const el of caixa.children) {
    const k = ordem.indexOf(el.dataset.k);
    el.style.setProperty('--k', String(k < 0 ? mais + 1 : Math.min(k, mais + 1)));
    el.classList.toggle('longe', k < 0 || k > mais);
    el.classList.toggle('frente', k === 0);
    el.classList.toggle('segunda', k === 2); // some nas janelas estreitas (ui/styles.css)
    const corpo = el.querySelector(':scope > .corpo');
    if (corpo) corpo.inert = k !== 0;
    el.querySelector(':scope > button.barra')?.setAttribute('aria-expanded', String(k === 0));
  }
}
/** Dá a volta na lista a partir do atual: ['a','b','c'] com 'b' vira ['b','c','a']. */
export const rodada = (ids, atual) => {
  const i = Math.max(0, ids.indexOf(atual));
  return [...ids.slice(i), ...ids.slice(0, i)];
};

/**
 * Folhas: as partes de uma tela (Pessoas, Apps, Convites...) são janelas em fila e, das de trás, aparece só a
 * barra de título. Clicar na barra traz a janela para a frente; setas, Home e End também trocam.
 * Devolve escolher(id, { foco }).
 */
export function montarFolhas(caixa, aoTrocar = () => {}) {
  const ids = [...caixa.children].map((x) => x.dataset.k);
  const barra = (id) => caixa.querySelector(`:scope > [data-k="${id}"] > .barra`);
  caixa.style.setProperty('--n', String(Math.min(ids.length, 4)));
  const escolher = (id, { foco = false } = {}) => {
    enfileirar(caixa, rodada(ids, id), 3);
    if (foco) barra(id).focus({ preventScroll: true });
  };
  for (const id of ids) {
    barra(id).addEventListener('click', () => { escolher(id); aoTrocar(id); });
    barra(id).addEventListener('keydown', (e) => {
      const passo = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      const direto = { Home: 0, End: ids.length - 1 }[e.key];
      if (!passo && direto === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      const novo = ids[direto ?? (ids.indexOf(id) + passo + ids.length) % ids.length];
      escolher(novo, { foco: true });
      aoTrocar(novo);
    });
  }
  return escolher;
}

// ------------------------------------------------------------ avisos e confirmação
/** Aviso embaixo da janela, por cima até dos diálogos. tipo: '' ou 'erro'. */
export function toast(msg, tipo = '', { duracao = 5000 } = {}) {
  const caixa = $('avisos');
  const el = h('div', { class: `aviso ${tipo}`.trim() }, msg);
  // cabem três; os de erro só dão lugar quando se acumulam ("Atualizar tudo" com vários apps falhando)
  if (caixa.children.length > 2) (caixa.querySelector('.aviso:not(.erro)') ?? (caixa.children.length > 5 ? caixa.firstElementChild : null))?.remove();
  caixa.append(el);
  // reabre para ficar acima do diálogo que tiver sido aberto depois do último aviso
  if (caixa.matches(':popover-open')) caixa.hidePopover();
  caixa.showPopover();
  setTimeout(() => {
    el.remove();
    if (!caixa.children.length && caixa.matches(':popover-open')) caixa.hidePopover();
  }, duracao);
}

let confirmacoes = Promise.resolve(); // uma de cada vez: "Atualizar tudo" pode perguntar com outra aberta
/** Pergunta em janela própria; resolve true só com o botão de confirmar (Esc, Cancelar e clicar fora são não). */
export function confirmar({ titulo, texto = '', ok = 'Confirmar', perigo = false }) {
  const pergunta = () => new Promise((resolve) => {
    const dlg = $('dlg-confirmar');
    $('confirmar-titulo').textContent = titulo;
    $('confirmar-texto').textContent = texto;
    $('confirmar-ok').textContent = ok;
    $('confirmar-ok').classList.toggle('perigo', perigo);
    dlg.returnValue = '';
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
    $('confirmar-cancelar').focus();
  });
  confirmacoes = confirmacoes.then(pergunta);
  return confirmacoes;
}
export function ligarDialogos() {
  $('confirmar-ok').addEventListener('click', () => $('dlg-confirmar').close('ok'));
  $('confirmar-cancelar').addEventListener('click', () => $('dlg-confirmar').close('cancelar'));
  $('dlg-confirmar').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close('cancelar'); });
  for (const b of document.querySelectorAll('dialog .fechar')) b.addEventListener('click', () => b.closest('dialog').close('cancelar'));
}
