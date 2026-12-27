// Ranking e Conquistas do Mural: lugares, empates, textos, equipe, sequência e as doze conquistas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TIPOS_ELOGIO } from '../lib/mural.js';
import {
  apelidos, classificar, conquistadas, CONQUISTAS, daEquipe, diasDaSemana, oQueFalta, progresso, semanaPorExtenso, subiu, textoDaSequencia,
  textoDoPlacar, valorDoAndar,
} from '../ui/placar.js';

const P = (week = 0, lastWeek = 0, month = week, lastMonth = 0, total = month) => ({ week, lastWeek, month, lastMonth, total });
const pessoa = (id, displayName, commits = P(), deliveries = P(), mais = {}) => ({
  id, displayName, commits, deliveries, days: [0, 0, 0, 0, 0, 0, 0], repos: [], streak: { current: 0, best: 0 }, superDeliveries: 0, kudos: {}, monthRepos: { current: 0, best: 0 }, pairs: 0, monthsFirst: 0, ...mais,
});
const placar = (pessoas, eu, por = 'commits', periodo = 'week') => textoDoPlacar(classificar(pessoas, por, periodo), { por, periodo, eu, nomes: apelidos(pessoas, eu) });

test('ranking: empate divide o lugar, o seguinte pula, e quem está zerado fica no fim sem lugar', () => {
  const gente = [pessoa(1, 'Ana', P(5)), pessoa(2, 'Bia', P(9)), pessoa(3, 'Caio', P(5)), pessoa(4, 'Davi', P(2)), pessoa(5, 'Eva', P(0, 0, 0, 0, 7)), pessoa(6, 'Nunca')];
  assert.deepEqual(classificar(gente, 'commits', 'week').map((l) => [l.pessoa.displayName, l.lugar]), [['Bia', 1], ['Ana', 2], ['Caio', 2], ['Davi', 4], ['Eva', null]]);
});

test('ranking: no empate vem antes quem tem mais da outra medida, e depois a ordem do nome', () => {
  const gente = [pessoa(1, 'Zeca', P(5), P(3)), pessoa(2, 'Bia', P(5), P(1)), pessoa(3, 'Ana', P(5), P(1))];
  assert.deepEqual(classificar(gente, 'commits', 'week').map((l) => l.id), [1, 3, 2]);
});

test('ranking: subiu e caiu comparam com o período anterior, e não inventam quando falta um dos lados', () => {
  const gente = [pessoa(1, 'Ana', P(9, 2)), pessoa(2, 'Bia', P(5, 8)), pessoa(3, 'Caio', P(3, 0))];
  assert.equal(subiu(gente, 1, 'commits', 'week'), 1);
  assert.equal(subiu(gente, 2, 'commits', 'week'), -1);
  assert.equal(subiu(gente, 3, 'commits', 'week'), 0, 'não teve commit na semana anterior');
  assert.equal(subiu(gente, 1, 'commits', 'total'), 0, 'desde o início não tem período anterior');
});

test('ranking: duas pessoas com o mesmo primeiro nome levam a inicial do sobrenome', () => {
  const nomes = apelidos([pessoa(1, 'Marina Costa'), pessoa(2, 'Marina Souza'), pessoa(3, 'Rafael Lima'), pessoa(4, 'Rafael')], 1);
  assert.deepEqual([...nomes.values()], ['Você', 'Marina S.', 'Rafael L.', 'Rafael']);
});

test('ranking: o texto diz quem está no alto e quanto falta para passar a pessoa seguinte', () => {
  const [ana, bia, caio] = [pessoa(1, 'Ana Reis', P(18)), pessoa(2, 'Bia Melo', P(15)), pessoa(3, 'Caio Luz', P(15))];
  assert.deepEqual(placar([ana, bia], 2), { titulo: 'Ana no alto, com 18', texto: 'Commits da semana, um por andar. Você está em 2º, com 15. Com mais 4, passa Ana.' });
  assert.match(placar([ana, bia, caio], 2).texto, /Você está em 2º, junto com Caio, com 15\. Com mais 4, passa Ana\.$/);
  assert.deepEqual(placar([ana, bia, caio], 1), { titulo: 'Você no alto, com 18', texto: 'Commits da semana, um por andar. Bia e Caio vêm logo atrás, com 15.' });
  assert.equal(placar([ana, bia], 99).texto, 'Commits da semana, um por andar.', 'quem não aparece no ranking não é cobrado');
});

test('ranking: empate na ponta, período zerado e entregas têm texto próprio', () => {
  const [ana, bia, caio] = [pessoa(1, 'Ana', P(4), P(2)), pessoa(2, 'Bia', P(4), P(1)), pessoa(3, 'Caio', P(4), P(0, 0, 0, 0, 1))];
  assert.equal(placar([ana, bia], 2).titulo, 'Você e Ana no alto, com 4');
  assert.match(placar([ana, bia], 2).texto, /Mais um e a ponta é só sua\.$/);
  assert.equal(placar([ana, bia, caio], 9).titulo, '3 pessoas no alto, com 4');
  assert.match(placar([ana, bia, caio], 3, 'deliveries').texto, /^Entregas da semana, uma por andar\. Você ainda não tem entregas nesta semana\. Com 2, passa Bia\.$/);
  assert.deepEqual(placar([pessoa(1, 'Ana', P(0, 3, 0, 0, 3))], 1), { titulo: 'Nenhum commit nesta semana', texto: 'As torres sobem com o primeiro commit que chegar ao GitHub.' });
  assert.equal(placar([pessoa(1, 'Ana', P(0, 3, 0, 0, 3))], 1, 'deliveries', 'month').titulo, 'Nenhuma entrega neste mês');
});

test('ranking: nome abreviado no fim da frase não deixa dois pontos seguidos', () => {
  const texto = placar([pessoa(1, 'Marina Souza', P(9)), pessoa(2, 'Marina Costa', P(5)), pessoa(3, 'Eva', P(3))], 3).texto;
  assert.match(texto, /passa Marina C\.$/);
  assert.doesNotMatch(texto, /\.\./);
});

test('ranking: a torre mais alta nunca passa de 24 andares enquanto há valor redondo', () => {
  assert.deepEqual([1, 24, 25, 48, 49, 120, 121, 2400].map(valorDoAndar), [1, 1, 2, 2, 5, 5, 10, 100]);
});

test('ranking: a equipe é comparada com o período anterior, ou com o próximo número redondo', () => {
  const dados = (p, since = null) => ({ since, team: { commits: p } });
  assert.deepEqual(daEquipe(dados(P(80, 84)), 'commits', 'week'), { total: 80, texto: 'Com mais 5, passa a semana anterior.', parte: 80 / 84 });
  assert.deepEqual(daEquipe(dados(P(90, 84)), 'commits', 'week'), { total: 90, texto: '6 a mais que na semana anterior.', parte: 1 });
  assert.deepEqual(daEquipe(dados(P(9, 0)), 'commits', 'week'), { total: 9, texto: '', parte: null }, 'sem período anterior não há barra');
  const total = daEquipe(dados(P(0, 0, 0, 0, 249), '2026-11-23'), 'commits', 'total');
  assert.equal(total.texto, 'Falta 1 para 250. Contando desde 23 de novembro de 2026.');
  assert.equal(daEquipe(dados(P(0, 0, 0, 0, 100)), 'commits', 'total').texto, 'Faltam 150 para 250.');
});

test('ranking: o dia que não chegou fica sem número, e o fim de semana só aparece com commit', () => {
  const semana = { weekStart: '2026-12-21', today: '2026-12-24' };
  assert.deepEqual(diasDaSemana({ days: [3, 0, 2, 1, 0, 0, 0] }, semana), [{ nome: 'seg', n: 3 }, { nome: 'ter', n: 0 }, { nome: 'qua', n: 2 }, { nome: 'qui', n: 1 }, { nome: 'sex', n: null }]);
  const domingo = { weekStart: '2026-12-21', today: '2026-12-27' };
  assert.equal(diasDaSemana({ days: [0, 0, 0, 0, 0, 2, 0] }, domingo).at(-1).nome, 'sáb');
  assert.deepEqual(diasDaSemana({ days: [0, 0, 0, 0, 0, 0, 1] }, domingo).slice(-2), [{ nome: 'sáb', n: 0 }, { nome: 'dom', n: 1 }]);
});

test('ranking: sequência atual, recorde e quem nunca começou', () => {
  assert.equal(textoDaSequencia({ current: 0, best: 0 }, true), null);
  assert.deepEqual(textoDaSequencia({ current: 9, best: 9 }, true), { forte: '9 dias úteis seguidos', resto: ', seu recorde.' });
  assert.deepEqual(textoDaSequencia({ current: 1, best: 4 }, false), { forte: '1 dia útil seguido', resto: ', recorde de 4.' });
  assert.equal(textoDaSequencia({ current: 0, best: 1 }, false).resto, 'Sem sequência agora. Recorde de 1 dia útil.');
});

test('ranking: a semana por extenso atravessa o mês e o ano', () => {
  assert.equal(semanaPorExtenso('2026-12-14'), '14 a 20 de dezembro');
  assert.equal(semanaPorExtenso('2026-12-28'), '28 de dezembro a 3 de janeiro');
});

test('conquistas: são doze, sem nome repetido, com desenho ou número, e os elogios existem no Mural', () => {
  assert.equal(CONQUISTAS.length, 12);
  assert.equal(new Set(CONQUISTAS.map((c) => c.nome)).size, 12);
  for (const c of CONQUISTAS) assert.ok(c.numero ? !c.desenho : c.desenho.length, c.nome);
  const comTudo = pessoa(1, 'Ana', P(), P(), { kudos: Object.fromEntries(TIPOS_ELOGIO.map((t) => [t, 5])) });
  const deElogio = CONQUISTAS.filter((c) => c.regra.includes('elogios'));
  assert.equal(deElogio.length, 4);
  for (const c of deElogio) assert.equal(progresso(c, comTudo), 1, `${c.nome}: tipo de elogio que o Mural não tem`);
});

test('conquistas: contam pela meta, sem passar de 1, e o resumo mostra as duas mais perto', () => {
  const p = pessoa(1, 'Ana', P(0, 0, 0, 0, 250), P(0, 0, 0, 0, 1), { streak: { current: 9, best: 9 }, kudos: { 'resolveu-o-cliente': 4 } });
  const cem = CONQUISTAS.find((c) => c.nome === 'Cem commits');
  assert.equal(progresso(cem, p), 1);
  assert.equal(conquistadas(p), 2);
  assert.equal(oQueFalta(p), 'Falta 1 dia para Dez dias e 1 elogio para Voz do cliente.');
  const tudo = pessoa(2, 'Bia', P(0, 0, 0, 0, 100), P(0, 0, 0, 0, 1), { streak: { current: 0, best: 10 }, superDeliveries: 3, monthRepos: { current: 0, best: 3 }, pairs: 5, monthsFirst: 1, kudos: Object.fromEntries(TIPOS_ELOGIO.map((t) => [t, 5])) });
  assert.equal(conquistadas(tudo), 12);
  assert.equal(oQueFalta(tudo), 'Tudo conquistado.');
});

test('conquistas: recorde antigo não conta como quase lá, porque dias seguidos e repositórios no mês recomeçam', () => {
  const [dez, andarilho] = ['Dez dias', 'Andarilho'].map((nome) => CONQUISTAS.find((c) => c.nome === nome));
  const parou = pessoa(1, 'Ana', P(), P(), { streak: { current: 0, best: 9 }, monthRepos: { current: 1, best: 2 } });
  assert.deepEqual([dez.de(parou), andarilho.de(parou)], [0, 1]);
  const jaTem = pessoa(2, 'Bia', P(), P(), { streak: { current: 0, best: 12 }, monthRepos: { current: 0, best: 3 } });
  assert.deepEqual([progresso(dez, jaTem), progresso(andarilho, jaTem)], [1, 1], 'quem já conquistou não perde');
});

test('ranking: o corte de janela apertada é o mesmo no desenho das torres e no estilo', () => {
  const ler = (nome) => fs.readFileSync(new URL(`../ui/${nome}`, import.meta.url), 'utf8');
  const corte = ler('ranking.js').match(/const apertada = matchMedia\('([^']+)'\)/)?.[1];
  assert.ok(corte);
  assert.ok(ler('styles.css').includes(`@media ${corte} {`), corte);
});
