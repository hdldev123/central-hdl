// Ranking e Conquistas do Mural: as torres do time, o cartão de quem está escolhido e as doze peças de cada pessoa.
// Os números vêm do banco e as contas ficam em ui/placar.js; aqui é só o desenho. Quem busca os dados é ui/mural.js.
import { avatar, h, iniciais, listar, plural, svg, trocarFilhos } from './pecas.js';
import {
  apelidos, classificar, conquistadas, CONQUISTAS, contar, daEquipe, diasDaSemana, MEDIDAS, oQueFalta, PERIODOS, progresso, semanaPorExtenso, subiu,
  textoDaSequencia, textoDoPlacar, valorDoAndar,
} from './placar.js';

const MAX_TORRES = 10;
const numero = (n) => Number(n).toLocaleString('pt-BR');
const f = (n) => n.toFixed(1);

// ------------------------------------------------------------ peça de uma conquista
/** O bloco sobe na medida do que já foi feito; a linha pontilhada mostra a altura completa. */
export function peca(c, pessoa, ehVoce) {
  const feito = progresso(c, pessoa), w = 46, d = 23, alto = 30, H = alto * feito, x = 4, y = 62, T = y - H, g = 1.38;
  return svg('svg', { class: `bloco${feito === 1 ? ' pronto' : ''}${ehVoce ? ' eu' : ''}`, viewBox: '0 0 100 92', 'aria-hidden': 'true' },
    feito === 1 ? null : svg('path', { class: 'molde', d: `M${x} ${y - alto}l${w} ${-d} ${w} ${d}v${alto}l${-w} ${d} ${-w} ${-d}Z` }),
    svg('path', { class: 'esq', d: `M${x} ${f(T)}l${w} ${d}v${f(H)}l${-w} ${-d}Z` }),
    svg('path', { class: 'dir', d: `M${x + 2 * w} ${f(T)}l${-w} ${d}v${f(H)}l${w} ${-d}Z` }),
    svg('path', { class: 'topo', d: `M${x} ${f(T)}l${w} ${-d} ${w} ${d} ${-w} ${d}Z` }),
    svg('g', { class: 'marca', transform: `matrix(${g} ${-g / 2} ${g} ${g / 2} ${x + w} ${f(T)})` }, c.numero
      ? svg('text', { y: c.numero.length > 2 ? 4.6 : 6, 'text-anchor': 'middle', 'font-size': c.numero.length > 2 ? 13 : 17 }, c.numero)
      : c.desenho.map((traco) => svg('path', { d: traco, transform: 'translate(-12 -12)' }))));
}
/** As doze peças em miniatura, para o perfil. */
export const estante = (pessoa, ehVoce) => CONQUISTAS.map((c) => h('span', { title: `${c.nome}: ${c.regra.toLowerCase()}` }, peca(c, pessoa, ehVoce)));

/**
 * deps: { abrirPerfil(id), abrirAdministrar(), nomeRepo(repo), tentarDeNovo() }
 * Devolve as partes das duas telas e como desenhá-las: { ranking, conquistas, desenharRanking(e), desenharConquistas(e) }, em que
 * e = { dados, erro, admin, periodo, por, torre, conquistasDe } e as escolhas da pessoa são gravadas nele.
 */
export function montarRanking(deps) {
  const opcao = (texto, ligado, fn, foco) => h('button', { type: 'button', 'data-foco': foco, 'aria-pressed': String(ligado), onclick: fn }, texto);
  const estadoVazio = (e) => (e.erro
    ? [h('p', { class: 'erro', role: 'alert' }, e.erro), h('button', { type: 'button', class: 'btn', onclick: (ev) => { ev.currentTarget.textContent = 'Tentando…'; deps.tentarDeNovo(); } }, 'Tentar de novo')]
    : h('p', {}, 'Carregando os números do time…'));
  const nomesDe = (e) => apelidos(e.dados.people, e.dados.me.id);

  // ---------------------------------------------------------- torres
  const sombras = svg('g', { class: 'sombras' });
  const torresEl = svg('svg', { class: 'torres', role: 'group', 'aria-label': 'Torres do ranking' }, sombras);
  const placar = h('div', { class: 'placar' });
  const quem = h('aside', { class: 'janela quem', 'aria-label': 'Pessoa escolhida' });
  const paradas = matchMedia('(prefers-reduced-motion: reduce)');
  const apertada = matchMedia('(max-width: 900px), (max-height: 660px)'); // a mesma conta de ui/styles.css: o cartão fica menor
  const torres = new Map(); // id -> { grupo, sombra, partes }
  let naTela = new Map();   // id -> [x, y, valor, altura] do que está desenhado agora
  let animacao = 0;
  let atual = null;         // o último estado desenhado (para redesenhar quando a janela muda de tamanho)

  function novaTorre(id) {
    const p = (classe) => svg('path', { class: classe });
    const t = (classe, attrs = {}) => svg('text', { class: classe, 'text-anchor': 'middle', ...attrs });
    const partes = { base: p('base'), esq: p('esq'), dir: p('dir'), andares: p('andares'), topo: p('topo'), sigla: t('sigla', { y: 4.6, 'font-size': 13 }), mastro: p('mastro'), bandeira: p('bandeira'), valor: t('valor'), nome: t('nome') };
    const escolher = () => { atual.torre = id; desenharRanking(atual); };
    const grupo = svg('g', { class: 'torre', role: 'button', tabindex: '0' }, Object.values(partes));
    grupo.addEventListener('click', escolher);
    grupo.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); escolher(); return; }
      // as setas andam pelas torres como elas aparecem: para a direita fica quem está mais alto
      const passo = { ArrowRight: 'previousElementSibling', ArrowUp: 'previousElementSibling', ArrowLeft: 'nextElementSibling', ArrowDown: 'nextElementSibling' }[ev.key];
      const vizinha = passo && grupo[passo];
      if (!vizinha?.classList.contains('torre')) return;
      ev.preventDefault();
      vizinha.focus();
    });
    return { grupo, sombra: svg('path'), partes };
  }

  /** As torres que cabem: as mais altas, sem deixar de fora quem usa nem a escolhida. */
  function escaladas(linhas, e) {
    const dentro = linhas.slice(0, MAX_TORRES);
    for (const id of new Set([e.dados.me.id, e.torre])) {
      const l = linhas.find((x) => x.id === id);
      if (!l || dentro.includes(l)) continue;
      dentro.splice(dentro.findLastIndex((x) => x.id !== e.dados.me.id && x.id !== e.torre), 1);
      dentro.push(l);
    }
    return linhas.filter((l) => dentro.includes(l)); // sempre da mais alta para a mais baixa
  }

  /** Onde cada torre pisa e quanto sobe cada andar, para nada cobrir o texto da esquerda nem ficar embaixo do cartão. */
  function medidas(linhas, andar) {
    const W = torresEl.clientWidth, H = torresEl.clientHeight, vagas = Math.max(linhas.length, 5) - 1;
    const largura = W * 0.775, w = Math.min((largura / (vagas + 1.08)) * 0.54, W * 0.068, H * 0.115), d = w / 2;
    const px = (largura - 2 * w) / vagas, direita = W * 0.89 - 2 * w, fundo = H - d - 26;
    const grande = w > 44, etiqueta = grande ? 52 : 43, bandeira = w * 0.8;
    // o cartão fica embaixo, à direita: o pé das torres que passam por cima dele sobe, e a descida até a última acompanha
    const [larg, altura] = apertada.matches ? [W > 900 ? 296 : 280, 156] : [W >= 1400 ? 378 : 340, 274];
    const cartao = { x: W - larg, y: H - altura };
    let chao = fundo - H * 0.406, py = 0;
    for (let vez = 0; vez < 4; vez++) {
      py = Math.min(px * 0.5, (fundo - chao) / vagas);
      chao = fundo - H * 0.406;
      for (let i = 0; i < linhas.length && direita - i * px + 2 * w > cartao.x; i++) {
        const antes = cartao.x - (direita - i * px + w); // quanto da metade direita da torre fica fora do cartão
        chao = Math.min(chao, cartao.y - i * py - (antes > 0 ? d * (1 - antes / w) : d));
      }
    }
    const onde = new Map(linhas.map((l, i) => [l.id, [direita - i * px, chao + i * py]]));
    const maior = linhas[0].valor / andar || 1;
    const acima = (l) => (l.lugar === 1 ? bandeira : d) + etiqueta; // o que passa do alto da torre: bandeira ou topo, nome e número
    let alt = Math.min(H * 0.045, (H * 0.36) / maior, (chao - bandeira - etiqueta - 6) / maior);
    // cada linha de texto da esquerda é um limite para as torres que passam por baixo dela
    // (a tela entra com uma animação de escala: a conta volta à posição final, para valer mesmo medida no meio dela)
    const coluna = placar.closest('.coluna'), c = coluna.getBoundingClientRect(), escala = c.width / coluna.offsetWidth || 1;
    const topo = parseFloat(getComputedStyle(torresEl).top) - coluna.offsetTop, texto = document.createRange();
    const linhasDeTexto = [...placar.querySelectorAll('h1, p, span')].flatMap((el) => { texto.selectNodeContents(el); return [...texto.getClientRects()]; });
    for (const r of [...linhasDeTexto, ...[...placar.querySelectorAll('button, .progresso')].map((el) => el.getBoundingClientRect())]) {
      const fim = (r.bottom - c.top) / escala - topo + 6, borda = (r.right - c.left) / escala + coluna.offsetLeft + 6;
      for (const l of linhas) {
        const [x, y] = onde.get(l.id);
        if (l.valor && r.width && x < borda) alt = Math.min(alt, (y - fim - acima(l)) / (l.valor / andar));
      }
    }
    return { w, d, alt: Math.max(34 / maior, alt), grande, onde, bandeira };
  }

  function pintar(linhas, e, m, nomes) {
    const { w, d, alt, grande, bandeira } = m;
    for (const l of linhas) {
      const { grupo, sombra, partes } = torres.get(l.id), [x, y, valor, altura] = naTela.get(l.id), eu = l.id === e.dados.me.id, primeira = l.lugar === 1;
      const alto = Math.max(2, altura), T = y - alto, meio = x + w, longe = alto * 0.62;
      const por = (el, attrs) => { for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); };
      por(sombra, { d: `M${f(meio)} ${f(y + d)}l${f(longe)} ${f(longe / 2)} ${f(w)} ${f(-d)} ${f(-longe)} ${f(-longe / 2)}Z` });
      por(grupo, { class: `torre${eu ? ' eu' : ''}`, 'data-torre': l.id, 'data-foco': `t${l.id}`, 'aria-pressed': String(e.torre === l.id),
        'aria-label': `${l.lugar ? `${l.lugar}º lugar` : 'Sem lugar no período'}, ${l.pessoa.displayName}, ${contar(l.valor, e.por)}` });
      por(partes.base, { d: `M${f(x - 9)} ${f(y)}l${f(w + 9)} ${f(-d - 4.5)} ${f(w + 9)} ${f(d + 4.5)} ${f(-w - 9)} ${f(d + 4.5)}Z` });
      por(partes.esq, { d: `M${f(x)} ${f(T)}l${f(w)} ${f(d)}v${f(alto)}l${f(-w)} ${f(-d)}Z` });
      por(partes.dir, { d: `M${f(x + 2 * w)} ${f(T)}l${f(-w)} ${f(d)}v${f(alto)}l${f(w)} ${f(-d)}Z` });
      let riscos = '';
      if (alt > 3) for (let k = 1; k < altura / alt - 0.02; k++) riscos += `M${f(x)} ${f(y - k * alt)}l${f(w)} ${f(d)} ${f(w)} ${f(-d)}`;
      por(partes.andares, { d: riscos });
      por(partes.topo, { d: `M${f(x)} ${f(T)}l${f(w)} ${f(-d)} ${f(w)} ${f(d)} ${f(-w)} ${f(d)}Z` });
      const g = w / 24;
      por(partes.sigla, { transform: `matrix(${f(g)} ${f(-g / 2)} ${f(g)} ${f(g / 2)} ${f(meio)} ${f(T)})` });
      partes.sigla.textContent = primeira ? '' : iniciais(l.pessoa.displayName);
      por(partes.mastro, { d: primeira ? `M${f(meio)} ${f(T)}v${f(-bandeira)}` : '' });
      por(partes.bandeira, { d: primeira ? `M${f(meio)} ${f(T - bandeira)}h${f(w * 0.72)}l${f(-w * 0.2)} ${f(w * 0.2)} ${f(w * 0.2)} ${f(w * 0.2)}h${f(-w * 0.72)}Z` : '' });
      const sobe = primeira ? bandeira + 9 : d + 12;
      por(partes.valor, { x: f(meio), y: f(T - sobe - 18), 'font-size': grande ? 30 : 23 });
      partes.valor.textContent = numero(Math.round(valor));
      por(partes.nome, { x: f(meio), y: f(T - sobe), 'font-size': grande ? 15 : 13 });
      const nome = nomes.get(l.id);
      partes.nome.textContent = nome.length > 12 ? `${nome.slice(0, 11)}…` : nome;
    }
  }

  function desenharTorres(e, { mudou }) {
    if (!torresEl.clientWidth) return; // escondida: o observador de tamanho chama de novo quando ela aparecer
    const linhas = escaladas(classificar(e.dados.people, e.por, e.periodo), e);
    for (const [id, t] of torres) if (!linhas.some((l) => l.id === id)) { t.grupo.remove(); t.sombra.remove(); torres.delete(id); naTela.delete(id); }
    cancelAnimationFrame(animacao);
    if (!linhas.length) return;
    const andar = valorDoAndar(linhas[0].valor), nomes = nomesDe(e), m = medidas(linhas, andar);
    // a mais alta fica no fundo; quem está mais perto cobre a de trás
    const comFoco = torresEl.contains(document.activeElement) ? document.activeElement : null;
    for (const l of linhas) if (!torres.has(l.id)) torres.set(l.id, novaTorre(l.id));
    sombras.replaceChildren(...linhas.map((l) => torres.get(l.id).sombra));
    torresEl.replaceChildren(sombras, ...linhas.map((l) => torres.get(l.id).grupo));
    if (comFoco?.isConnected) comFoco.focus({ preventScroll: true });

    const alvo = new Map(linhas.map((l) => [l.id, [...m.onde.get(l.id), l.valor, (l.valor / andar) * m.alt]]));
    const de = new Map(linhas.map((l) => [l.id, naTela.get(l.id) ?? alvo.get(l.id)]));
    const dura = mudou && !paradas.matches ? 620 : 0, comeco = performance.now();
    const quadro = (agora) => {
      const parte = dura ? Math.min(1, Math.max(0, (agora - comeco) / dura)) : 1, suave = 1 - (1 - parte) ** 3;
      naTela = new Map(linhas.map((l) => [l.id, alvo.get(l.id).map((v, i) => de.get(l.id)[i] + (v - de.get(l.id)[i]) * suave)]));
      pintar(linhas, e, m, nomes);
      if (parte < 1) animacao = requestAnimationFrame(quadro);
    };
    quadro(comeco);
  }

  // ---------------------------------------------------------- texto ao lado e cartão
  function desenharPlacar(e) {
    if (!e.dados) { trocarFilhos(placar, h('h1', {}, 'Ranking'), estadoVazio(e)); return; }
    const { dados, por, periodo } = e;
    const linhas = classificar(dados.people, por, periodo), t = textoDoPlacar(linhas, { por, periodo, eu: dados.me.id, nomes: nomesDe(e) });
    const equipe = daEquipe(dados, por, periodo), soltos = por === 'commits' ? dados.team.unassigned[periodo] : 0;
    const escolher = (campo, valor) => () => { e[campo] = valor; desenharRanking(e); };
    trocarFilhos(placar,
      h('h1', {}, t.titulo),
      h('p', {}, t.texto),
      h('div', { class: 'opcoes' },
        h('div', { class: 'abas', role: 'group', 'aria-label': 'Período' }, Object.entries(PERIODOS).map(([k, p]) => opcao(p.nome, periodo === k, escolher('periodo', k), k))),
        h('div', { class: 'abas', role: 'group', 'aria-label': 'Contar por' }, Object.entries(MEDIDAS).map(([k, p]) => opcao(p.nome, por === k, escolher('por', k), k)))),
      h('div', { class: 'da-equipe' },
        h('span', {}, h('b', {}, `Equipe: ${contar(equipe.total, por)}.`), equipe.texto ? ` ${equipe.texto}` : ''),
        equipe.parte === null ? null : h('div', { class: 'progresso' }, h('i', { '--p': String(equipe.parte) })),
        soltos ? h('span', { class: 'soltos' }, `${contar(soltos, 'commits')} sem autoria. `, e.admin ? h('button', { type: 'button', class: 'link', onclick: deps.abrirAdministrar }, 'Dizer de quem') : null) : null,
        linhas.length > MAX_TORRES ? h('span', { class: 'soltos quantas' }, `As torres mostram ${MAX_TORRES} de ${linhas.length} pessoas.`) : null));
  }

  function desenharQuem(e) {
    const { dados, por, periodo } = e, l = dados && classificar(dados.people, por, periodo).find((x) => x.id === e.torre);
    quem.hidden = !l;
    if (!l) return;
    const p = l.pessoa, ehVoce = p.id === dados.me.id, mudou = subiu(dados.people, p.id, por, periodo), daSemana = periodo === 'week' && por === 'commits';
    const dias = daSemana ? diasDaSemana(p, dados) : [], maior = Math.max(1, ...dados.people.flatMap((x) => x.days));
    const seq = textoDaSequencia(p.streak, ehVoce), onde = p.repos.slice(0, 3).map((r) => h('span', { class: 'inteiro' }, `${deps.nomeRepo(r.repo)} ${numero(r.commits)}`));
    const total = (valor, um, varios) => h('div', { class: 'total' }, h('b', {}, numero(valor)), h('small', {}, valor === 1 ? um : varios));
    trocarFilhos(quem,
      h('div', { class: 'barra' }, avatar(p.displayName, p.username, 28), h('b', {}, p.displayName),
        h('em', {}, l.lugar ? `${l.lugar}º lugar` : 'sem lugar', mudou ? h('span', {}, `, ${mudou > 0 ? 'subiu' : 'caiu'} ${Math.abs(mudou)}`) : null)),
      h('div', { class: 'corpo' },
        h('div', { class: 'dias' }, daSemana
          ? dias.map((d) => h('div', { class: d.n === null ? 'depois' : null }, h('i', { '--p': String((d.n ?? 0) / maior) }), h('b', {}, d.n ?? '–'), h('small', {}, d.nome)))
          : [total(p.commits[periodo], 'commit', 'commits'), total(p.deliveries[periodo], 'entrega', 'entregas'), total(conquistadas(p), 'conquista', 'conquistas')]),
        h('p', {}, seq ? [seq.forte ? h('b', {}, seq.forte) : null, seq.resto] : 'Ainda sem dias seguidos com commit.',
          daSemana && onde.length ? [' ', onde.map((x, i) => [i ? (i === onde.length - 1 ? ' e ' : ', ') : '', x]), p.repos.length > 3 ? ', entre outros.' : '.'] : null),
        h('button', { type: 'button', class: 'link', 'data-foco': 'perfil', onclick: () => deps.abrirPerfil(p.id) }, 'Ver perfil')));
  }

  let desenhado = '';
  function desenharRanking(e) {
    atual = e;
    if (e.dados) {
      const linhas = classificar(e.dados.people, e.por, e.periodo);
      // começa em quem usa; quem não está no ranking vê o primeiro
      if (!linhas.some((l) => l.id === e.torre)) e.torre = (linhas.find((l) => l.id === e.dados.me.id) ?? linhas[0])?.id ?? null;
    }
    desenharPlacar(e);
    desenharQuem(e);
    torresEl.classList.toggle('vazia', !e.dados);
    if (!e.dados) return;
    const agora = `${e.por} ${e.periodo}`;
    desenharTorres(e, { mudou: desenhado !== '' && desenhado !== agora });
    desenhado = agora;
  }
  new ResizeObserver(() => { if (atual?.dados) desenharTorres(atual, { mudou: false }); }).observe(torresEl);

  // ---------------------------------------------------------- conquistas
  const resumo = h('div', { class: 'resumo' });
  const grade = h('ul', { class: 'pecas', 'aria-label': 'Conquistas' });

  let conquistasNaTela = '';
  function desenharConquistas(e) {
    // a releitura que não muda nada não refaz a tela: o seletor pode estar aberto
    const chave = () => JSON.stringify([e.dados, e.erro, e.conquistasDe]);
    if (e.dados && chave() === conquistasNaTela) return;
    if (!e.dados) { trocarFilhos(resumo, h('h1', {}, 'Conquistas'), estadoVazio(e)); grade.replaceChildren(); return; }
    const { people, me, weeks, weekStart } = e.dados;
    if (!people.some((p) => p.id === e.conquistasDe)) e.conquistasDe = (people.find((p) => p.id === me.id) ?? people[0])?.id ?? null;
    const p = people.find((x) => x.id === e.conquistasDe), ehVoce = p?.id === me.id;
    if (!p) { trocarFilhos(resumo, h('h1', {}, 'Conquistas'), h('p', {}, 'Ninguém da HDL por aqui ainda.')); grade.replaceChildren(); return; }
    const feitas = conquistadas(p), porNome = [...people].sort((a, b) => a.displayName.localeCompare(b.displayName, 'pt-BR'));
    trocarFilhos(resumo,
      h('h1', {}, `${feitas}\u00a0de\u00a0${plural(CONQUISTAS.length, 'conquista', 'conquistas')}`),
      h('p', {}, oQueFalta(p)),
      h('label', { class: 'campo' }, 'Conquistas de', h('select', { 'data-foco': 'conquistas-de', onchange: (ev) => { e.conquistasDe = Number(ev.target.value); desenharConquistas(e); } },
        porNome.map((x) => h('option', { value: String(x.id), selected: x.id === p.id }, x.id === me.id ? `${x.displayName}, você` : x.displayName)))),
      weeks.length ? h('h2', {}, 'Quem fechou a semana na frente') : null,
      weeks.length ? h('ol', { class: 'semanas' }, weeks.slice(0, 5).map((s) => {
        const na = s.people.map((id) => people.find((x) => x.id === id)).filter(Boolean);
        return h('li', {}, h('span', { class: 'avatares', 'aria-hidden': 'true' }, na.slice(0, 2).map((x) => avatar(x.displayName, x.username, na.length > 1 ? 20 : 30))),
          h('span', {}, h('b', {}, na.length === 1 ? na[0].displayName : na.length > 3 ? `${na.length} pessoas` : listar(na.map((x) => nomesDe(e).get(x.id)))),
            h('small', {}, s.start === weekStart ? 'Esta semana, até agora' : semanaPorExtenso(s.start))),
          h('em', { 'aria-label': contar(s.commits, 'commits') }, numero(s.commits)));
      })) : null);
    grade.replaceChildren(...CONQUISTAS.map((c) => {
      const feito = progresso(c, p) === 1;
      return h('li', { class: feito ? 'tem' : null }, peca(c, p, ehVoce),
        h('b', {}, c.nome), h('small', {}, c.regra), h('small', { class: feito ? 'so-leitor' : null }, feito ? 'Conquistada' : `${numero(c.de(p))} de ${numero(c.meta)}`));
    }));
    conquistasNaTela = chave();
  }

  return { ranking: [torresEl, placar, quem], conquistas: [resumo, grade], desenharRanking, desenharConquistas };
}
