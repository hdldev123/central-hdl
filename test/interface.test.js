// Conferências da interface que não precisam abrir a janela: a política de segurança, a ponte com o processo
// principal e as imagens dos apps.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (...partes) => fs.readFileSync(path.join(RAIZ, ...partes), 'utf8');
const html = ler('ui', 'index.html');
const SCRIPTS = ['app.js', 'mural.js', 'pecas.js', 'placar.js', 'ranking.js'];
const semComentarios = (js) => js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');

test('interface: todo elemento pedido pelo id existe na página, e nenhum id se repete', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'ids repetidos');
  for (const arquivo of SCRIPTS) {
    const pedidos = [...ler('ui', arquivo).matchAll(/\$\('([\w-]+)'\)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(pedidos)].filter((id) => !ids.includes(id)), [], `ids que faltam em index.html (${arquivo})`);
  }
});

test('interface: só chama o que a ponte oferece', () => {
  const oferecidos = [...ler('preload.cjs').matchAll(/^ {2}(\w+): \(/gm)].map((m) => m[1]);
  for (const arquivo of ['app.js', 'mural.js']) {
    const chamados = [...ler('ui', arquivo).matchAll(/\bapi\.(\w+)\(/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(chamados)].filter((nome) => !oferecidos.includes(nome)), [], arquivo);
  }
});

test('interface: conteúdo entra como texto e o estilo fica no styles.css', () => {
  assert.doesNotMatch(html, /\sstyle="/, 'a política de segurança bloqueia o atributo style');
  assert.doesNotMatch(html, /\son\w+="/, 'a política de segurança bloqueia script no HTML');
  for (const arquivo of SCRIPTS) {
    assert.doesNotMatch(semComentarios(ler('ui', arquivo)), /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, arquivo);
  }
});

test('interface: cada app do catálogo tem a imagem da tela no pacote da Central', () => {
  for (const a of JSON.parse(ler('catalogo.json')).apps) {
    assert.ok(a.tela?.endsWith(`/ui/telas/${a.id}.webp`), `${a.id}: tela deve apontar para ui/telas/${a.id}.webp`);
    const arquivo = path.join(RAIZ, 'ui', 'telas', `${a.id}.webp`);
    assert.ok(fs.existsSync(arquivo), `${a.id}: falta ui/telas/${a.id}.webp`);
    assert.ok(fs.statSync(arquivo).size < 300 * 1024, `${a.id}: imagem acima de 300 KB`);
  }
});
