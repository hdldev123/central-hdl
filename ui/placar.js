// Contas do Ranking e das Conquistas do Mural: lugares, empates, textos e progresso. Não mexe na tela.
// Os números vêm prontos do banco (public.mural_ranking); aqui se decide a ordem e o que dizer deles.
import { listar, plural } from './pecas.js';

export const PERIODOS = {
  week: { nome: 'Semana', de: 'da semana', neste: 'nesta semana', antes: 'lastWeek', passa: 'a semana anterior', que: 'na semana anterior' },
  month: { nome: 'Mês', de: 'do mês', neste: 'neste mês', antes: 'lastMonth', passa: 'o mês anterior', que: 'no mês anterior' },
  total: { nome: 'Desde o início', de: 'desde o início', neste: 'ainda' },
};
export const MEDIDAS = {
  commits: { nome: 'Commits', um: 'commit', varios: 'commits', mais1: 'um', nenhum: 'Nenhum', chega: 'o primeiro commit que chegar ao GitHub' },
  deliveries: { nome: 'Entregas', um: 'entrega', varios: 'entregas', mais1: 'uma', nenhum: 'Nenhuma', chega: 'a primeira entrega que chegar do GitHub' },
};
export const contar = (n, por) => plural(n, MEDIDAS[por].um, MEDIDAS[por].varios);
const numero = (n) => Number(n).toLocaleString('pt-BR');

/** "2026-12-21" como data deste computador (new Date leria como UTC e poderia cair no dia anterior). */
const dia = (iso) => { const [a, m, d] = String(iso).split('-').map(Number); return new Date(a, m - 1, d); };
const extenso = (d, opcoes) => d.toLocaleDateString('pt-BR', opcoes);

/** Como chamar cada pessoa: "Você", o primeiro nome, ou com a inicial do sobrenome quando há dois iguais. */
export function apelidos(pessoas, eu) {
  const partes = (p) => String(p.displayName ?? '?').trim().split(/\s+/);
  const vezes = new Map();
  for (const p of pessoas) vezes.set(partes(p)[0], (vezes.get(partes(p)[0]) ?? 0) + 1);
  return new Map(pessoas.map((p) => {
    const [nome, ...resto] = partes(p);
    return [p.id, p.id === eu ? 'Você' : vezes.get(nome) > 1 && resto.length ? `${nome} ${resto.at(-1)[0]}.` : nome];
  }));
}

/**
 * Quem já teve algum commit ou entrega, do maior ao menor: [{ id, pessoa, valor, lugar }].
 * Empate divide o lugar (1º, 2º, 2º, 4º); quem está zerado no período fica no fim, sem lugar.
 */
export function classificar(pessoas, por, periodo) {
  const outra = por === 'commits' ? 'deliveries' : 'commits';
  const linhas = pessoas.filter((p) => p.commits.total || p.deliveries.total)
    .map((pessoa) => ({ id: pessoa.id, pessoa, valor: pessoa[por][periodo] }))
    .sort((a, b) => b.valor - a.valor || b.pessoa[outra][periodo] - a.pessoa[outra][periodo] || a.pessoa.displayName.localeCompare(b.pessoa.displayName, 'pt-BR'));
  for (const l of linhas) l.lugar = l.valor ? 1 + linhas.filter((x) => x.valor > l.valor).length : null;
  return linhas;
}

/** Quantos lugares a pessoa subiu (ou desceu, negativo) desde o período anterior; 0 quando não dá para comparar. */
export function subiu(pessoas, id, por, periodo) {
  const antes = PERIODOS[periodo].antes;
  if (!antes) return 0;
  const lugar = (quando) => classificar(pessoas, por, quando).find((l) => l.id === id)?.lugar;
  return lugar(antes) && lugar(periodo) ? lugar(antes) - lugar(periodo) : 0;
}

/** Quanto vale um andar da torre: o menor valor redondo que deixa a mais alta com até 24 andares. */
export const valorDoAndar = (maior) => [1, 2, 5, 10, 20, 50, 100, 200, 500].find((n) => maior / n <= 24) ?? 1000;
const ANDARES = { 1: ['um', 'uma'], 2: ['dois', 'duas'], 5: ['cinco', 'cinco'], 10: ['dez', 'dez'], 20: ['vinte', 'vinte'] };

/** O título e o texto ao lado das torres. */
export function textoDoPlacar(linhas, { por, periodo, eu, nomes }) {
  const m = MEDIDAS[por], pe = PERIODOS[periodo];
  const chamar = (ls) => listar(ls.map((l) => nomes.get(l.id)));
  const topo = linhas.filter((l) => l.lugar === 1);
  if (!topo.length) return { titulo: `${m.nenhum} ${m.um} ${pe.neste}`, texto: `As torres sobem com ${m.chega}.` };

  const quem = topo.length > 2 ? `${topo.length} pessoas` : topo.some((l) => l.id === eu) && topo.length === 2 ? `Você e ${chamar(topo.filter((l) => l.id !== eu))}` : chamar(topo);
  const andar = valorDoAndar(topo[0].valor);
  const base = `${m.nome} ${pe.de}, ${ANDARES[andar]?.[por === 'commits' ? 0 : 1] ?? numero(andar)} por andar.`;
  const minha = fraseMinha().replace(/\.\.$/, '.'); // "passa Marina S." já termina em ponto
  return { titulo: `${quem} no alto, com ${numero(topo[0].valor)}`, texto: [base, minha].filter(Boolean).join(' ') };

  function fraseMinha() {
    const mim = linhas.find((l) => l.id === eu);
    if (!mim) return ''; // quem nunca teve commit nem entrega não é cobrado
    const abaixo = linhas.filter((l) => l.valor && l.valor < mim.valor);
    if (mim.lugar === 1) {
      if (topo.length > 1) return `Mais ${m.mais1} e a ponta é só sua.`;
      const segundos = abaixo.filter((l) => l.valor === abaixo[0].valor);
      return segundos.length ? `${chamar(segundos)} ${segundos.length > 1 ? 'vêm' : 'vem'} logo atrás, com ${numero(segundos[0].valor)}.` : '';
    }
    const acima = linhas.filter((l) => l.valor > mim.valor);
    const alvo = acima.filter((l) => l.valor === acima.at(-1).valor);
    const passa = `${numero(alvo[0].valor - mim.valor + 1)}, passa ${chamar(alvo)}.`;
    if (!mim.valor) return `Você ainda não tem ${m.varios}${periodo === 'total' ? '' : ` ${pe.neste}`}. Com ${passa}`;
    const juntos = linhas.filter((l) => l.lugar === mim.lugar && l.id !== eu);
    return `Você está em ${mim.lugar}º${juntos.length ? `, junto com ${chamar(juntos)}` : ''}, com ${numero(mim.valor)}. Com mais ${passa}`;
  }
}

const MARCOS = [10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];
/** O total da equipe contra o período anterior (ou o próximo número redondo): { total, texto, parte }, com parte de 0 a 1. */
export function daEquipe(dados, por, periodo) {
  const total = dados.team[por][periodo], pe = PERIODOS[periodo];
  if (!pe.antes) {
    const marco = MARCOS.find((n) => n > total) ?? total;
    const desde = dados.since ? ` Contando desde ${extenso(dia(dados.since), { day: 'numeric', month: 'long', year: 'numeric' })}.` : '';
    return { total, texto: `${marco - total === 1 ? 'Falta 1' : `Faltam ${numero(marco - total)}`} para ${numero(marco)}.${desde}`, parte: total / marco };
  }
  const antes = dados.team[por][pe.antes];
  if (!antes) return { total, texto: '', parte: null };
  if (total > antes) return { total, texto: `${numero(total - antes)} a mais que ${pe.que}.`, parte: 1 };
  return { total, texto: `Com mais ${numero(antes - total + 1)}, passa ${pe.passa}.`, parte: total / antes };
}

const DIAS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
/** Commits de cada dia desta semana: [{ nome, n }], com n nulo no dia que ainda não chegou. Fim de semana só com commit. */
export function diasDaSemana(pessoa, dados) {
  const hoje = Math.round((dia(dados.today) - dia(dados.weekStart)) / 86400000);
  const ultimo = pessoa.days[6] ? 7 : pessoa.days[5] ? 6 : 5;
  return DIAS.slice(0, ultimo).map((nome, i) => ({ nome, n: i > hoje ? null : pessoa.days[i] }));
}

/** Dias úteis seguidos com commit: { forte, resto }, ou null para quem nunca teve um. */
export function textoDaSequencia({ current, best }, ehVoce) {
  if (!best) return null;
  if (!current) return { forte: '', resto: `Sem sequência agora. Recorde de ${plural(best, 'dia útil', 'dias úteis')}.` };
  return { forte: plural(current, 'dia útil seguido', 'dias úteis seguidos'), resto: current >= best ? `, ${ehVoce ? 'seu recorde' : 'recorde pessoal'}.` : `, recorde de ${numero(best)}.` };
}

/** "14 a 20 de dezembro", ou "28 de dezembro a 3 de janeiro". */
export function semanaPorExtenso(inicio) {
  const de = dia(inicio), ate = new Date(de.getFullYear(), de.getMonth(), de.getDate() + 6);
  const comMes = { day: 'numeric', month: 'long' };
  return de.getMonth() === ate.getMonth() ? `${de.getDate()} a ${extenso(ate, comMes)}` : `${extenso(de, comMes)} a ${extenso(ate, comMes)}`;
}

// ------------------------------------------------------------ conquistas
const CIRCULO = 'M3.5 12a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0';
const elogio = (tipo) => (p) => p.kudos[tipo] ?? 0;
const ELOGIOS = ['elogio', 'elogios'];
/** Seguidos ou num mês só: quem já chegou à meta tem; para os outros vale o de agora, porque o recorde antigo não se completa. */
const deUmaVez = ({ current, best }, meta) => (best >= meta ? best : current);
/** As doze conquistas. `de` tira da pessoa o número que conta e `un` diz o que ele é; em cima da peça vai o desenho (24 × 24) ou o número. */
export const CONQUISTAS = [
  { nome: 'Primeira entrega', regra: 'Ter uma entrega no Mural', meta: 1, un: ['entrega', 'entregas'], de: (p) => p.deliveries.total, desenho: ['M12 3.5 20 8v8l-8 4.5L4 16V8z', 'M4 8l8 4.5L20 8M12 12.5v8'] },
  { nome: 'Cem commits', regra: 'Somar 100 commits', meta: 100, un: ['commit', 'commits'], de: (p) => p.commits.total, numero: '100' },
  { nome: 'Dez dias', regra: '10 dias úteis seguidos com commit', meta: 10, un: ['dia', 'dias'], de: (p) => deUmaVez(p.streak, 10), numero: '10' },
  { nome: 'Super entrega', regra: 'Ter uma entrega fixada no topo', meta: 1, un: ['entrega fixada', 'entregas fixadas'], de: (p) => p.superDeliveries, desenho: ['M9 3.5h6l-1 6.5 3.5 3.5h-11L10 10z', 'M12 13.5v7'] },
  { nome: 'Trinca', regra: 'Ter três super entregas', meta: 3, un: ['super entrega', 'super entregas'], de: (p) => p.superDeliveries, numero: '3' },
  { nome: 'Salva-vidas', regra: '5 elogios “Salvou o dia”', meta: 5, un: ELOGIOS, de: elogio('salvou-o-dia'), desenho: [CIRCULO, 'M8.4 12a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0', 'm6 6 3.4 3.4M18 6l-3.4 3.4M6 18l3.4-3.4M18 18l-3.4-3.4'] },
  { nome: 'Lapidado', regra: '5 elogios “Código impecável”', meta: 5, un: ELOGIOS, de: elogio('codigo-impecavel'), desenho: ['M7.5 4.5h9L21 10l-9 10L3 10z', 'M3 10h18M8.5 10 12 20l3.5-10L12 4.5z'] },
  { nome: 'Mão amiga', regra: '5 elogios “Ajudou o time”', meta: 5, un: ELOGIOS, de: elogio('ajudou-o-time'), desenho: ['M12 20S4 15 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3C20 15 12 20 12 20z'] },
  { nome: 'Voz do cliente', regra: '5 elogios “Resolveu pro cliente”', meta: 5, un: ELOGIOS, de: elogio('resolveu-o-cliente'), desenho: ['M4 5h16v11h-8l-4.5 4v-4H4z'] },
  { nome: 'Andarilho', regra: '3 repositórios no mesmo mês', meta: 3, un: ['repositório', 'repositórios'], de: (p) => deUmaVez(p.monthRepos, 3), desenho: [CIRCULO, 'm15.5 8.5-2 5-5 2 2-5z'] },
  { nome: 'A quatro mãos', regra: '5 entregas com outra pessoa', meta: 5, un: ['entrega em dupla', 'entregas em dupla'], de: (p) => p.pairs, desenho: ['M4 4h11v11H4z', 'M9 9h11v11H9z'] },
  { nome: 'Primeiro lugar', regra: 'Terminar um mês na frente', meta: 1, un: ['mês', 'meses'], de: (p) => p.monthsFirst, desenho: ['M6 21V3.5h12l-3 4.25 3 4.25H6'] },
];
/** De 0 a 1; em 1, conquistada. */
export const progresso = (c, pessoa) => Math.min(1, c.de(pessoa) / c.meta);
export const conquistadas = (pessoa) => CONQUISTAS.filter((c) => progresso(c, pessoa) === 1).length;

/** "Falta 1 dia para Dez dias e 1 elogio para Voz do cliente.": as duas que estão mais perto. */
export function oQueFalta(pessoa) {
  const perto = CONQUISTAS.filter((c) => progresso(c, pessoa) < 1).sort((a, b) => progresso(b, pessoa) - progresso(a, pessoa)).slice(0, 2);
  if (!perto.length) return 'Tudo conquistado.';
  const falta = (c) => c.meta - c.de(pessoa);
  return `${falta(perto[0]) === 1 ? 'Falta' : 'Faltam'} ${listar(perto.map((c) => `${plural(falta(c), ...c.un)} para ${c.nome}`))}.`;
}
