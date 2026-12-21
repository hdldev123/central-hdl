// Notas da versão: notas/<versão>.md, obrigatórias para publicar (npm run publicar).
//
// A primeira linha "# Título" diz a novidade em poucas palavras e vira o nome da release
// ("<App> <versão> · <Título>"); o resto é o corpo, em Markdown, escrito para quem USA o app:
// o que muda, por que importa, como usar e o que ficou para depois. O mesmo texto aparece na
// página da release no GitHub e no card da release no Mural da Central HDL.
// Modelo: notas/MODELO.md. Este arquivo é igual na Central, na Mesa de Pauta e no Prosa.
import fs from 'node:fs';
import path from 'node:path';

/** Corpo mínimo: abaixo disso não dá para explicar uma novidade para quem não acompanhou o desenvolvimento. */
export const MINIMO_CARACTERES = 280;

/** Confere e separa o texto das notas em { nome, corpo } para a release. Lança Error com a explicação. */
export function notasDoTexto(texto, versao, { arquivo = 'notas', nomeApp = '' } = {}) {
  const linhas = String(texto ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    .replace(/<!--[\s\S]*?-->\n?/g, '') // instruções do modelo: o GitHub esconde, o Mural mostraria
    .replace(/\n{3,}/g, '\n\n').trim().split('\n');
  const titulo = /^#\s+(.+?)\s*$/.exec(linhas[0] ?? '')?.[1];
  if (!titulo || titulo.startsWith('#')) {
    throw new Error(`${arquivo}: a primeira linha precisa ser o título da novidade, por exemplo "# Botão Fixar volta a funcionar".`);
  }
  const corpo = linhas.slice(1).join('\n').trim();
  if (corpo.length < MINIMO_CARACTERES) {
    throw new Error(`${arquivo}: notas curtas demais (${corpo.length} caracteres; mínimo ${MINIMO_CARACTERES}). `
      + 'Conte para quem usa o app o que muda, por que importa e como usar (modelo em notas/MODELO.md).');
  }
  if (/^merge pull request #\d+/im.test(corpo)) {
    throw new Error(`${arquivo}: troque o texto do merge por uma descrição da novidade para quem usa o app.`);
  }
  return { nome: `${[nomeApp, versao].filter(Boolean).join(' ')} · ${titulo}`, corpo };
}

/** Lê notas/<versão>.md; sem o arquivo, a publicação não segue. */
export function lerNotas(versao, { pasta = 'notas', nomeApp = '' } = {}) {
  const arquivo = path.join(pasta, `${versao}.md`);
  if (!fs.existsSync(arquivo)) {
    throw new Error(`faltam as notas da versão ${versao}. Crie ${arquivo} a partir de ${path.join(pasta, 'MODELO.md')}: `
      + 'é o texto da release no GitHub e do card da release no Mural da Central.');
  }
  return notasDoTexto(fs.readFileSync(arquivo, 'utf8'), versao, { arquivo, nomeApp });
}
