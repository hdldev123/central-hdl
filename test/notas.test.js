import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lerNotas, notasDoTexto, MINIMO_CARACTERES } from '../scripts/notas.mjs';

const corpo = '**Em uma frase:** o botão Fixar do Mural voltou a funcionar.\n\n## O que muda para você\n\n'
  + '- Administradores fixam uma super entrega direto do card, escrevendo o problema que ela resolveu.\n'
  + '- Desafixar pede confirmação antes de tirar a entrega do topo do Mural e da vitrine do autor.\n\n'
  + '## Por que isso importa\n\nAs super entregas são o reconhecimento do time; sem o botão, só dava para fixar pela fila de indicações.';

test('notas da versão: título vira o nome da release e o resto é o corpo', () => {
  const n = notasDoTexto(`\uFEFF# Botão Fixar volta a funcionar\r\n\r\n<!-- instruções do modelo -->\n${corpo}\n`, '1.11.1', { nomeApp: 'Central HDL' });
  assert.equal(n.nome, 'Central HDL 1.11.1 · Botão Fixar volta a funcionar');
  assert.equal(n.corpo, corpo);
  assert.ok(!n.corpo.includes('<!--'));
});

test('notas da versão: recusa sem título, curtas demais ou só com o texto do merge', () => {
  assert.throws(() => notasDoTexto(corpo, '1.0.0'), /primeira linha precisa ser o título/);
  assert.throws(() => notasDoTexto(`## Subtítulo\n${corpo}`, '1.0.0'), /primeira linha/);
  assert.throws(() => notasDoTexto('# Novidade\n\nCorrige coisas.', '1.0.0'), new RegExp(`mínimo ${MINIMO_CARACTERES}`));
  assert.throws(() => notasDoTexto(`# Novidade\n\nMerge pull request #34 from hdldev123/staging\n\n${corpo}`, '1.0.0'), /texto do merge/);
});

test('notas da versão: lê notas/<versão>.md e explica quando falta', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'notas-'));
  try {
    assert.throws(() => lerNotas('9.9.9', { pasta }), /faltam as notas da versão 9\.9\.9/);
    fs.writeFileSync(path.join(pasta, '9.9.9.md'), `# Algo novo\n\n${corpo}`);
    assert.equal(lerNotas('9.9.9', { pasta, nomeApp: 'Mesa de Pauta' }).nome, 'Mesa de Pauta 9.9.9 · Algo novo');
  } finally {
    fs.rmSync(pasta, { recursive: true, force: true });
  }
});
