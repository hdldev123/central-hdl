import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mesclarConfig, aplicarConfigClaude, validarManifesto, claudeInstalado, COPIAS_ANTIGAS } from '../lib/skills.js';

const desejado = { caminho: 'C:\\x\\app', plugins: ['hdl', 'hdl-produto'], desligar: COPIAS_ANTIGAS };

test('mesclarConfig liga os plugins, desliga as cópias antigas e preserva o resto', () => {
  const entrada = { model: 'x', enabledPlugins: { 'a@b': true } };
  const r = mesclarConfig(entrada, desejado);
  assert.equal(r.mudou, true);
  assert.deepEqual(r.religados, ['hdl@hdl-solucoes', 'hdl-produto@hdl-solucoes']);
  assert.equal(r.config.model, 'x');
  assert.equal(r.config.enabledPlugins['fluxo-inicial-demandas@skills-dir'], false);
  assert.equal(entrada.enabledPlugins['hdl@hdl-solucoes'], undefined);
  assert.equal(mesclarConfig(r.config, desejado).mudou, false);
});

test('aplicarConfigClaude: invalida, ok e sem-mudanca', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-cfg-'));
  try {
    const arq = path.join(dir, 'settings.json');
    const bk = path.join(dir, 'bk');
    fs.writeFileSync(arq, '{ quebrado');
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'invalida');
    assert.equal(fs.readFileSync(arq, 'utf8'), '{ quebrado');
    fs.writeFileSync(arq, '\uFEFF{"enabledPlugins":[]}');
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'invalida');
    fs.writeFileSync(arq, '{"model":"x"}');
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'ok');
    assert.equal(fs.readdirSync(bk).length, 1);
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'sem-mudanca');
    assert.equal(JSON.parse(fs.readFileSync(arq, 'utf8')).extraKnownMarketplaces['hdl-solucoes'].source.path, 'C:\\x\\app');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('validarManifesto e claudeInstalado', () => {
  const commit = 'a'.repeat(40);
  const ok = { formato: 1, marketplace: 'hdl-solucoes', commit, arquivo: `hdl-solucoes/${commit}.zip`, tamanho: 10, sha256: 'b'.repeat(64), runNumber: 1 };
  assert.equal(validarManifesto(ok).commit, commit);
  assert.throws(() => validarManifesto({ ...ok, tamanho: 21 * 1024 * 1024 }));
  assert.throws(() => validarManifesto({ ...ok, arquivo: 'hdl-solucoes/outro.zip' }));
  const env = { LOCALAPPDATA: 'L', APPDATA: 'R' };
  assert.equal(claudeInstalado({ env, home: 'H', existe: () => false, listar: () => [] }), false);
  assert.equal(claudeInstalado({ env, home: 'H', existe: (p) => p === path.join('H', '.claude'), listar: () => [] }), true);
});

// ============================================================ testes da rotina de skills (CENTRAL-5)
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  arquivoConfigClaude, pastaConfigClaude, validarPacoteSkills, sincronizarSkills, MARKETPLACE, EXECUTAVEL,
} from '../lib/skills.js';
import { instalarPacote, lerInstalado } from '../lib/gerenciados.js';

const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const tmp = (p = 'skills-t-') => fs.mkdtempSync(path.join(os.tmpdir(), p));
const limpar = (d) => fs.rmSync(d, { recursive: true, force: true });
const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);

/** Monta um .zip de verdade do marketplace de skills. Opções para estragar o pacote de propósito. */
function montarPacote(dir, nome, { mkNome = MARKETPLACE, plugins = ['hdl', 'hdl-produto'], semPluginJson = [], source, extra, marca = 'v1', mkExtra = {}, entradaExtra = {}, pluginJsonExtra = {}, arquivos = {} } = {}) {
  const fonte = fs.mkdtempSync(path.join(dir, 'fonte-'));
  fs.mkdirSync(path.join(fonte, '.claude-plugin'));
  fs.writeFileSync(path.join(fonte, EXECUTAVEL), JSON.stringify({
    name: mkNome,
    description: 'Skills',
    owner: { name: 'HDL' },
    plugins: plugins.map((n) => ({ name: n, source: source ?? `./plugins/${n}`, description: 'x', ...entradaExtra })),
    ...mkExtra,
  }));
  for (const n of plugins) {
    fs.mkdirSync(path.join(fonte, 'plugins', n, '.claude-plugin'), { recursive: true });
    if (!semPluginJson.includes(n)) fs.writeFileSync(path.join(fonte, 'plugins', n, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: n, description: 'x', author: { name: 'HDL' }, ...pluginJsonExtra }));
    fs.mkdirSync(path.join(fonte, 'plugins', n, 'skills', 'marca'), { recursive: true });
    fs.writeFileSync(path.join(fonte, 'plugins', n, 'skills', 'marca', 'marca.txt'), marca);
  }
  // arquivos extras dentro do primeiro plugin: { 'skills/x/SKILL.md': 'texto' }
  for (const [rel, conteudo] of Object.entries(arquivos)) {
    const alvo = path.join(fonte, 'plugins', plugins[0], rel);
    fs.mkdirSync(path.dirname(alvo), { recursive: true });
    fs.writeFileSync(alvo, conteudo);
  }
  if (extra) fs.writeFileSync(path.join(fonte, extra), 'x');
  const zip = path.join(dir, nome);
  execFileSync(TAR, ['-a', '-cf', zip, '-C', fonte, '.']);
  return zip;
}

// ------------------------------------------------------------ 1. mesclagem
test('mesclagem preserva chaves desconhecidas e a ordem das existentes', () => {
  const entrada = { zeta: 1, model: 'x', enabledPlugins: { 'z@z': true, 'a@a': false }, alfa: { n: [1, 2] } };
  const { config } = mesclarConfig(entrada, desejado);
  assert.deepEqual(Object.keys(config).slice(0, 4), ['zeta', 'model', 'enabledPlugins', 'alfa']);
  assert.deepEqual(config.alfa, { n: [1, 2] });
  assert.deepEqual(Object.keys(config.enabledPlugins).slice(0, 2), ['z@z', 'a@a']);
  assert.equal(config.enabledPlugins['a@a'], false);
});

test('mesclagem religa plugin da HDL que estava desligado e informa o que religou', () => {
  const entrada = { enabledPlugins: { 'hdl@hdl-solucoes': false, 'hdl-produto@hdl-solucoes': true } };
  const r = mesclarConfig(entrada, desejado);
  assert.equal(r.config.enabledPlugins['hdl@hdl-solucoes'], true);
  assert.deepEqual(r.religados, ['hdl@hdl-solucoes']);
});

test('mesclagem desliga as 6 cópias antigas e uma segunda mesclagem não muda nada', () => {
  assert.equal(COPIAS_ANTIGAS.length, 6);
  const entrada = Object.fromEntries(COPIAS_ANTIGAS.map((c) => [c, true]));
  const r = mesclarConfig({ enabledPlugins: entrada }, desejado);
  for (const c of COPIAS_ANTIGAS) assert.equal(r.config.enabledPlugins[c], false, c);
  assert.equal(mesclarConfig(r.config, desejado).mudou, false);
  assert.deepEqual(mesclarConfig(r.config, desejado).religados, []);
});

test('mesclagem substitui a entrada hdl-solucoes inteira (fonte github vira pasta)', () => {
  const entrada = { extraKnownMarketplaces: { 'hdl-solucoes': { source: { source: 'github', repo: 'o/r' }, extra: 1 }, outro: { source: { source: 'github', repo: 'a/b' } } } };
  const { config } = mesclarConfig(entrada, desejado);
  assert.deepEqual(config.extraKnownMarketplaces['hdl-solucoes'], { source: { source: 'directory', path: 'C:\\x\\app' } });
  assert.deepEqual(config.extraKnownMarketplaces.outro, { source: { source: 'github', repo: 'a/b' } });
});

test('mesclagem cria os objetos ausentes e aceita config vazia ou nula', () => {
  for (const base of [{}, null, undefined]) {
    const { config, mudou } = mesclarConfig(base, desejado);
    assert.equal(mudou, true);
    assert.equal(config.enabledPlugins['hdl@hdl-solucoes'], true);
    assert.equal(config.extraKnownMarketplaces['hdl-solucoes'].source.source, 'directory');
  }
});

// ------------------------------------------------------------ 2. aplicarConfigClaude
test('aplicarConfigClaude recusa config inválida e deixa os bytes do arquivo idênticos', async () => {
  const dir = tmp();
  try {
    const bk = path.join(dir, 'bk');
    const arq = path.join(dir, 'settings.json');
    const casos = ['{ quebrado', '[1,2]', '"texto"', '{"enabledPlugins":"sim"}', '{"extraKnownMarketplaces":[]}', '', '   ', 'null'];
    for (const bytes of casos) {
      fs.writeFileSync(arq, bytes);
      assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'invalida', JSON.stringify(bytes));
      assert.equal(fs.readFileSync(arq, 'utf8'), bytes);
    }
    assert.equal(fs.existsSync(bk), false);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  } finally { limpar(dir); }
});

test('aplicarConfigClaude recusa arquivo maior que 5 MB', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    const grande = JSON.stringify({ lixo: 'x'.repeat(5 * 1024 * 1024 + 10) });
    fs.writeFileSync(arq, grande);
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: path.join(dir, 'bk') }), 'invalida');
    assert.equal(fs.readFileSync(arq, 'utf8'), grande);
  } finally { limpar(dir); }
});

test('aplicarConfigClaude aceita arquivo com BOM e preserva o conteúdo', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    fs.writeFileSync(arq, '\uFEFF{"model":"x"}');
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: path.join(dir, 'bk') }), 'ok');
    const json = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.equal(json.model, 'x');
    assert.equal(json.enabledPlugins['hdl@hdl-solucoes'], true);
  } finally { limpar(dir); }
});

test('aplicarConfigClaude cria o arquivo (e a pasta) quando não existe, sem backup', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'sub', 'settings.json');
    const bk = path.join(dir, 'bk');
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'ok');
    assert.equal(JSON.parse(fs.readFileSync(arq, 'utf8')).enabledPlugins['hdl-produto@hdl-solucoes'], true);
    assert.equal(fs.existsSync(bk), false);
  } finally { limpar(dir); }
});

test('aplicarConfigClaude sem mudança não grava nem cria backup', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    const bk = path.join(dir, 'bk');
    fs.writeFileSync(arq, '{"model":"x"}');
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'ok');
    const bytes = fs.readFileSync(arq);
    const mtime = fs.statSync(arq).mtimeMs;
    const backups = fs.readdirSync(bk).length;
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'sem-mudanca');
    assert.deepEqual(fs.readFileSync(arq), bytes);
    assert.equal(fs.statSync(arq).mtimeMs, mtime);
    assert.equal(fs.readdirSync(bk).length, backups);
  } finally { limpar(dir); }
});

test('aplicarConfigClaude guarda backup do arquivo anterior e mantém só os 5 mais recentes', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    const bk = path.join(dir, 'bk');
    fs.writeFileSync(arq, '{"model":"original"}');
    let t = Date.parse('2026-01-01T00:00:00Z');
    const agora = () => new Date(t += 1000);
    for (let i = 0; i < 8; i++) {
      // cada rodada muda a configuração (outro caminho) para forçar gravação e backup
      assert.equal(await aplicarConfigClaude(arq, { ...desejado, caminho: `C:\\v${i}` }, { pastaBackups: bk, agora }), 'ok');
    }
    const backups = fs.readdirSync(bk).sort();
    assert.equal(backups.length, 5);
    assert.ok(backups.every((n) => /^settings-.*\.json$/.test(n)));
    // cada backup é o arquivo de antes da rodada: o mais velho guardado é o de antes da rodada 3 (caminho v2)
    const caminho = (n) => JSON.parse(fs.readFileSync(path.join(bk, n), 'utf8')).extraKnownMarketplaces['hdl-solucoes'].source.path;
    assert.equal(caminho(backups[0]), 'C:\\v2');
    assert.equal(caminho(backups[4]), 'C:\\v6');
  } finally { limpar(dir); }
});

test('aplicarConfigClaude: mudança feita por outro programa durante a gravação vira concorrente e é preservada', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    const outro = '{"model":"do-outro-programa"}';
    fs.writeFileSync(arq, '{"model":"x"}');
    // `agora` é chamado entre a leitura e a gravação: ali o "outro programa" altera o arquivo
    const agora = () => { fs.writeFileSync(arq, outro); return new Date(); };
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: path.join(dir, 'bk'), agora }), 'concorrente');
    assert.equal(fs.readFileSync(arq, 'utf8'), outro);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  } finally { limpar(dir); }
});

test('CLAUDE_CONFIG_DIR define a pasta e o settings.json; sem ela vale a pasta .claude do usuário', () => {
  const env = { CLAUDE_CONFIG_DIR: path.join('X', 'cfg') };
  assert.equal(pastaConfigClaude({ env, home: 'H' }), path.resolve('X', 'cfg'));
  assert.equal(arquivoConfigClaude({ env, home: 'H' }), path.join(path.resolve('X', 'cfg'), 'settings.json'));
  assert.equal(arquivoConfigClaude({ env: {}, home: 'H' }), path.join('H', '.claude', 'settings.json'));
});

// ------------------------------------------------------------ 3. claudeInstalado
test('claudeInstalado reconhece cada forma de instalação e é falso sem nenhuma', () => {
  const env = { LOCALAPPDATA: 'L', APPDATA: 'R' };
  const H = 'H';
  const com = (...alvos) => {
    const set = new Set(alvos);
    return claudeInstalado({ env, home: H, existe: (p) => set.has(p), listar: (p) => (p === path.join(H, '.vscode', 'extensions') ? ['outra-ext-1', 'anthropic.claude-code-2.0.1-win32-x64'] : []) });
  };
  assert.equal(com(), false);
  assert.equal(com(path.join(H, '.claude')), true);
  assert.equal(com(path.join(H, '.local', 'bin', 'claude.exe')), true);
  assert.equal(com(path.join('L', 'AnthropicClaude')), true);
  assert.equal(com(path.join('R', 'npm', 'claude.cmd')), true);
  assert.equal(com(path.join('L', 'Microsoft', 'WinGet', 'Links', 'claude.exe')), true);
  assert.equal(com(path.join(H, '.vscode', 'extensions', 'anthropic.claude-code-2.0.1-win32-x64', 'resources', 'native-binary', 'claude.exe')), true);
  // extensão sem o binário não conta; CLAUDE_CONFIG_DIR é respeitado
  assert.equal(com(path.join(H, '.vscode', 'extensions', 'anthropic.claude-code-2.0.1-win32-x64')), false);
  assert.equal(claudeInstalado({ env: { ...env, CLAUDE_CONFIG_DIR: 'Z' }, home: H, existe: (p) => p === path.resolve('Z'), listar: () => [] }), true);
});

// ------------------------------------------------------------ 4. manifesto
test('validarManifesto aceita o manifesto válido e devolve os campos', () => {
  const ok = { formato: 1, marketplace: 'hdl-solucoes', commit: COMMIT_A, arquivo: `hdl-solucoes/${COMMIT_A}.zip`, tamanho: 10, sha256: 'b'.repeat(64), publicadoEm: '2026-12-24T10:00:00Z', runNumber: 7 };
  assert.deepEqual(validarManifesto(ok), { commit: COMMIT_A, arquivo: ok.arquivo, tamanho: 10, sha256: ok.sha256, publicadoEm: ok.publicadoEm, runNumber: 7, ativo: true });
  assert.equal(validarManifesto({ ...ok, ativo: false }).ativo, false);
  assert.equal(validarManifesto({ ...ok, ativo: true }).ativo, true);
  assert.equal(validarManifesto({ ...ok, publicadoEm: 'lixo' }).publicadoEm, null);
  assert.equal(validarManifesto({ ...ok, tamanho: 20 * 1024 * 1024 }).tamanho, 20 * 1024 * 1024);
});

test('validarManifesto recusa manifesto fora do formato', () => {
  const ok = { formato: 1, marketplace: 'hdl-solucoes', commit: COMMIT_A, arquivo: `hdl-solucoes/${COMMIT_A}.zip`, tamanho: 10, sha256: 'b'.repeat(64), runNumber: 1 };
  const ruins = {
    'runNumber ausente': { runNumber: undefined },
    'runNumber zero': { runNumber: 0 },
    'runNumber fracionário': { runNumber: 1.5 },
    'runNumber em texto': { runNumber: '3' },
    'ativo em texto': { ativo: 'false' },
    'formato 2': { formato: 2 },
    'marketplace errado': { marketplace: 'outro' },
    'commit curto': { commit: 'abc1234', arquivo: 'hdl-solucoes/abc1234.zip' },
    'commit maiúsculo': { commit: 'A'.repeat(40), arquivo: `hdl-solucoes/${'A'.repeat(40)}.zip` },
    'sha256 curto': { sha256: 'b'.repeat(63) },
    'sha256 com letra inválida': { sha256: 'z'.repeat(64) },
    'sha256 maiúsculo': { sha256: 'B'.repeat(64) },
    'arquivo de outro commit': { arquivo: `hdl-solucoes/${COMMIT_B}.zip` },
    'arquivo com caminho fora': { arquivo: `../${COMMIT_A}.zip` },
    'tamanho 0': { tamanho: 0 },
    'tamanho negativo': { tamanho: -5 },
    'tamanho fracionário': { tamanho: 1.5 },
    'tamanho acima de 20 MB': { tamanho: 20 * 1024 * 1024 + 1 },
    'tamanho em texto': { tamanho: '10' },
  };
  for (const [nome, troca] of Object.entries(ruins)) assert.throws(() => validarManifesto({ ...ok, ...troca }), /manifesto/, nome);
  for (const v of [null, [], 'x', 3]) assert.throws(() => validarManifesto(v), /manifesto/);
});

// ------------------------------------------------------------ 5. pacote
test('validarPacoteSkills devolve os plugins de um pacote bom e recusa os ruins', () => {
  const dir = tmp();
  try {
    const extrair = (zip, nome) => {
      const pasta = path.join(dir, nome);
      fs.mkdirSync(pasta);
      execFileSync(TAR, ['-xf', zip, '-C', pasta]);
      return pasta;
    };
    assert.deepEqual(validarPacoteSkills(extrair(montarPacote(dir, 'ok.zip'), 'ok')), ['hdl', 'hdl-produto']);
    const ruins = {
      'marketplace com outro nome': [{ mkNome: 'outro' }, /não se chama/],
      'plugin sem plugin.json': [{ semPluginJson: ['hdl-produto'] }, /plugin\.json/],
      'source com ..': [{ source: './plugins/../../fora' }, /origem inesperada/],
      'entrada extra na raiz': [{ extra: 'malware.exe' }, /fora de/],
      'nome de plugin inválido': [{ plugins: ['Hdl Ruim'] }, /nome de plugin/],
      'plugin repetido': [{ plugins: ['hdl', 'hdl'] }, /repetido/],
    };
    let i = 0;
    for (const [nome, [opcoes, re]] of Object.entries(ruins)) {
      assert.throws(() => validarPacoteSkills(extrair(montarPacote(dir, `r${i}.zip`, opcoes), `r${i++}`)), re, nome);
    }
    assert.throws(() => validarPacoteSkills(path.join(dir, 'nao-existe')), /ilegível/);
  } finally { limpar(dir); }
});

test('instalarPacote com validar: pacote ruim é recusado e a versão em uso continua; pacote bom instala', async () => {
  const dir = tmp();
  const base = path.join(dir, 'skills');
  const opts = { appId: null, executavel: EXECUTAVEL, validar: validarPacoteSkills };
  try {
    await instalarPacote(base, MARKETPLACE, montarPacote(dir, 'v1.zip', { marca: 'v1' }), { ...opts, versao: COMMIT_A, meta: { publicadoEm: '2026-12-01T00:00:00Z' } });
    const ger = lerInstalado(base, MARKETPLACE);
    assert.equal(ger.versao, COMMIT_A);
    assert.equal(fs.readFileSync(path.join(ger.pasta, 'plugins', 'hdl', 'skills', 'marca', 'marca.txt'), 'utf8'), 'v1');
    assert.equal(JSON.parse(fs.readFileSync(path.join(base, MARKETPLACE, 'instalado.json'), 'utf8')).publicadoEm, '2026-12-01T00:00:00Z');

    const ruins = [{ mkNome: 'outro' }, { semPluginJson: ['hdl'] }, { source: './plugins/../x' }, { extra: 'sobra.txt' }];
    let i = 0;
    for (const r of ruins) {
      await assert.rejects(instalarPacote(base, MARKETPLACE, montarPacote(dir, `ruim${i++}.zip`, { ...r, marca: 'ruim' }), { ...opts, versao: COMMIT_B }), /Pacote de skills inválido/);
      assert.equal(lerInstalado(base, MARKETPLACE).versao, COMMIT_A);
      assert.equal(fs.readFileSync(path.join(ger.pasta, 'plugins', 'hdl', 'skills', 'marca', 'marca.txt'), 'utf8'), 'v1');
      assert.deepEqual(fs.readdirSync(path.join(base, MARKETPLACE)).sort(), ['app', 'instalado.json']);
    }

    await instalarPacote(base, MARKETPLACE, montarPacote(dir, 'v2.zip', { marca: 'v2' }), { ...opts, versao: COMMIT_B });
    assert.equal(lerInstalado(base, MARKETPLACE).versao, COMMIT_B);
    assert.equal(fs.readFileSync(path.join(ger.pasta, 'plugins', 'hdl', 'skills', 'marca', 'marca.txt'), 'utf8'), 'v2');
  } finally { limpar(dir); }
});

// ------------------------------------------------------------ 7. sincronizarSkills de ponta a ponta
const MSG_GENERICA = 'As skills ainda não estão disponíveis ou a sua conta não tem acesso.';

/** Ambiente isolado: base de skills, settings.json e backups em pasta temporária; fetch falso do Storage. */
function ambiente({ claude = true, conta = true } = {}) {
  // conta: true (ativa), false (deslogada ou sem internet) ou a situação: 'pendente' | 'inativa'
  const dir = tmp('skills-sync-');
  const e = {
    dir,
    base: path.join(dir, 'skills'),
    arquivoConfig: path.join(dir, 'claude', 'settings.json'),
    pastaBackups: path.join(dir, 'bk'),
    chamadas: [],
    storage: {}, // caminho -> { status, corpo }
    logs: [],
    run: 0,
  };
  e.publicar = (zip, commit, { sha256, tamanho, ativo } = {}) => {
    const bytes = fs.readFileSync(zip);
    e.storage[`hdl-solucoes/${commit}.zip`] = { status: 200, corpo: bytes };
    e.storage['hdl-solucoes/atual.json'] = {
      status: 200,
      corpo: JSON.stringify({
        formato: 1, marketplace: 'hdl-solucoes', commit, arquivo: `hdl-solucoes/${commit}.zip`,
        tamanho: tamanho ?? bytes.length, sha256: sha256 ?? crypto.createHash('sha256').update(bytes).digest('hex'), publicadoEm: '2026-12-24T12:00:00.000Z',
        runNumber: ++e.run, ...(ativo === undefined ? {} : { ativo }),
      }),
    };
  };
  e.fetch = async (url, init = {}) => {
    e.chamadas.push({ url, init });
    const caminho = url.split('/central-skills/')[1];
    const item = e.storage[caminho];
    if (!item) return new Response('{"error":"not_found"}', { status: 404 });
    return new Response(item.corpo, { status: item.status });
  };
  e.deps = (extra = {}) => ({
    fetch: e.fetch,
    cfg: { url: 'https://exemplo.supabase.co', chave: 'anon' },
    comToken: (fn) => fn('token-teste'),
    situacaoConta: () => (conta === true ? 'ativa' : conta === false ? null : conta),
    base: e.base,
    arquivoConfig: e.arquivoConfig,
    pastaBackups: e.pastaBackups,
    claudeInstalado: () => claude,
    log: { info: (m) => e.logs.push(m), warn: (m) => e.logs.push(m) },
    tmp: dir,
    ...extra,
  });
  e.fechar = () => limpar(dir);
  return e;
}

test('sincronizarSkills: sem Claude Code não faz nada e não chama a rede', async () => {
  const e = ambiente({ claude: false });
  try {
    assert.deepEqual(await sincronizarSkills(e.deps()), { estado: 'sem-claude' });
    assert.equal(e.chamadas.length, 0);
    assert.equal(fs.existsSync(e.arquivoConfig), false);
  } finally { e.fechar(); }
});

test('sincronizarSkills: deslogado e sem pacote local fica sem-conta, sem rede e sem mexer no Claude', async () => {
  const e = ambiente({ conta: false });
  try {
    assert.deepEqual(await sincronizarSkills(e.deps()), { estado: 'sem-conta' });
    assert.equal(e.chamadas.length, 0);
    assert.equal(fs.existsSync(e.arquivoConfig), false);
  } finally { e.fechar(); }
});

test('sincronizarSkills: deslogado com pacote local só aplica a configuração', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    await sincronizarSkills(e.deps()); // instala logado
    fs.rmSync(e.arquivoConfig);
    e.chamadas.length = 0;
    const r = await sincronizarSkills(e.deps({ situacaoConta: () => null }));
    assert.equal(r.estado, 'em-dia');
    assert.equal(r.commit, COMMIT_A);
    assert.equal(r.primeiraInstalacao, undefined);
    assert.equal(e.chamadas.length, 0);
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal(cfg.extraKnownMarketplaces['hdl-solucoes'].source.path, path.join(e.base, MARKETPLACE, 'app'));
  } finally { e.fechar(); }
});

test('sincronizarSkills: commit novo baixa, instala, liga o Claude e marca a primeira instalação só uma vez', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip', { marca: 'v1' }), COMMIT_A);
    fs.mkdirSync(path.dirname(e.arquivoConfig), { recursive: true });
    fs.writeFileSync(e.arquivoConfig, '{"model":"x"}');
    const r1 = await sincronizarSkills(e.deps());
    assert.equal(r1.estado, 'em-dia');
    assert.equal(r1.commit, COMMIT_A);
    assert.equal(r1.primeiraInstalacao, true);
    assert.equal(r1.data, '2026-12-24T12:00:00.000Z');
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal(cfg.model, 'x');
    assert.equal(cfg.enabledPlugins['hdl@hdl-solucoes'], true);
    assert.equal(cfg.enabledPlugins['fluxo-inicial-demandas@skills-dir'], false);
    // a requisição leva o token e a chave, e o token nunca vai para o log
    assert.equal(e.chamadas[0].init.headers.authorization, 'Bearer token-teste');
    assert.equal(e.chamadas[0].init.headers.apikey, 'anon');
    assert.equal(e.logs.some((m) => m.includes('token-teste')), false);

    e.publicar(montarPacote(e.dir, 'v2.zip', { marca: 'v2' }), COMMIT_B);
    const r2 = await sincronizarSkills(e.deps());
    assert.equal(r2.estado, 'em-dia');
    assert.equal(r2.commit, COMMIT_B);
    assert.equal(r2.primeiraInstalacao, undefined);
    assert.equal(fs.readFileSync(path.join(e.base, MARKETPLACE, 'app', 'plugins', 'hdl', 'skills', 'marca', 'marca.txt'), 'utf8'), 'v2');
    assert.equal(fs.readdirSync(e.dir).some((n) => n.startsWith('central-skills-')), false, 'pasta temporária removida');
  } finally { e.fechar(); }
});

test('sincronizarSkills: mesmo commit não baixa o pacote de novo', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    await sincronizarSkills(e.deps());
    e.chamadas.length = 0;
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'em-dia');
    assert.deepEqual(e.chamadas.map((c) => c.url.split('/central-skills/')[1]), ['hdl-solucoes/atual.json']);
  } finally { e.fechar(); }
});

test('sincronizarSkills: sha256 errado mantém a versão anterior e avisa', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip', { marca: 'v1' }), COMMIT_A);
    await sincronizarSkills(e.deps());
    e.publicar(montarPacote(e.dir, 'v2.zip', { marca: 'v2' }), COMMIT_B, { sha256: 'c'.repeat(64) });
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'em-dia');
    assert.equal(r.commit, COMMIT_A);
    assert.match(r.aviso, /SHA-256/);
    assert.equal(lerInstalado(e.base, MARKETPLACE).versao, COMMIT_A);
    assert.equal(fs.readFileSync(path.join(e.base, MARKETPLACE, 'app', 'plugins', 'hdl', 'skills', 'marca', 'marca.txt'), 'utf8'), 'v1');
  } finally { e.fechar(); }
});

test('sincronizarSkills: sha256 errado sem pacote local é erro e não liga o Claude', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A, { sha256: 'c'.repeat(64) });
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'erro');
    assert.equal(lerInstalado(e.base, MARKETPLACE), null);
    assert.equal(fs.existsSync(e.arquivoConfig), false);
  } finally { e.fechar(); }
});

test('sincronizarSkills: tamanho publicado menor que o real recusa o pacote', async () => {
  const e = ambiente();
  try {
    const zip = montarPacote(e.dir, 'v1.zip');
    e.publicar(zip, COMMIT_A, { tamanho: fs.statSync(zip).size - 1 });
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'erro');
    assert.equal(lerInstalado(e.base, MARKETPLACE), null);
  } finally { e.fechar(); }
});

test('sincronizarSkills: 404 do Storage com pacote local segue em-dia com aviso genérico', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    await sincronizarSkills(e.deps());
    e.storage = {};
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'em-dia');
    assert.equal(r.commit, COMMIT_A);
    assert.equal(r.aviso, MSG_GENERICA);
  } finally { e.fechar(); }
});

test('sincronizarSkills: 404 do pacote (manifesto existe) com pacote local também só avisa', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    await sincronizarSkills(e.deps());
    e.publicar(montarPacote(e.dir, 'v2.zip'), COMMIT_B);
    delete e.storage[`hdl-solucoes/${COMMIT_B}.zip`];
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'em-dia');
    assert.equal(r.commit, COMMIT_A);
    assert.equal(r.aviso, MSG_GENERICA);
  } finally { e.fechar(); }
});

test('sincronizarSkills: 404 sem pacote local é erro com a mensagem genérica', async () => {
  const e = ambiente();
  try {
    const r = await sincronizarSkills(e.deps());
    assert.deepEqual(r, { estado: 'erro', motivo: MSG_GENERICA });
    assert.equal(fs.existsSync(e.arquivoConfig), false);
  } finally { e.fechar(); }
});

test('sincronizarSkills: falha de rede sem pacote local é erro genérico, sem vazar detalhes', async () => {
  const e = ambiente();
  try {
    const r = await sincronizarSkills(e.deps({ fetch: async () => { throw new TypeError('fetch failed: https://exemplo.supabase.co segredo'); } }));
    assert.deepEqual(r, { estado: 'erro', motivo: MSG_GENERICA });
  } finally { e.fechar(); }
});

test('sincronizarSkills: manifesto malformado não instala nada', async () => {
  const e = ambiente();
  try {
    e.storage['hdl-solucoes/atual.json'] = { status: 200, corpo: '{"formato":9}' };
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'erro');
    assert.equal(lerInstalado(e.base, MARKETPLACE), null);
  } finally { e.fechar(); }
});

test('sincronizarSkills: pacote que não passa na validação não vira a versão em uso', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip', { marca: 'v1' }), COMMIT_A);
    await sincronizarSkills(e.deps());
    e.publicar(montarPacote(e.dir, 'ruim.zip', { extra: 'malware.exe' }), COMMIT_B);
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'em-dia');
    assert.equal(r.commit, COMMIT_A);
    assert.ok(r.aviso);
    assert.equal(lerInstalado(e.base, MARKETPLACE).versao, COMMIT_A);
  } finally { e.fechar(); }
});

test('sincronizarSkills: settings.json inválido vira config-invalida e fica intacto', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    fs.mkdirSync(path.dirname(e.arquivoConfig), { recursive: true });
    fs.writeFileSync(e.arquivoConfig, '{ quebrado');
    const r = await sincronizarSkills(e.deps());
    assert.deepEqual(r, { estado: 'config-invalida', arquivo: e.arquivoConfig });
    assert.equal(fs.readFileSync(e.arquivoConfig, 'utf8'), '{ quebrado');
    assert.equal(fs.existsSync(e.pastaBackups), false);
  } finally { e.fechar(); }
});

test('sincronizarSkills: mudança concorrente no settings.json devolve concorrente e preserva o arquivo do outro', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    fs.mkdirSync(path.dirname(e.arquivoConfig), { recursive: true });
    fs.writeFileSync(e.arquivoConfig, '{"model":"x"}');
    const outro = '{"model":"outro"}';
    const r = await sincronizarSkills(e.deps({ agora: () => { fs.writeFileSync(e.arquivoConfig, outro); return new Date(); } }));
    assert.deepEqual(r, { estado: 'concorrente' });
    assert.equal(fs.readFileSync(e.arquivoConfig, 'utf8'), outro);
  } finally { e.fechar(); }
});

// ============================================================ rodada de correção: lista permitida, suspensão, conta, migração
import { localizarClaude } from '../lib/skills.js';

const extrairZip = (dir, zip, nome) => {
  const pasta = path.join(dir, nome);
  fs.mkdirSync(pasta);
  execFileSync(TAR, ['-xf', zip, '-C', pasta]);
  return pasta;
};
const SKILL_BOA = '---\nname: x\ndescription: faz x\n---\n\nTexto normal com `codigo` e ! solto.\n';

const FM = (corpo, resto = 'corpo') => `---\n${corpo}\n---\n${resto}`;
const MS = 'name: x\ndescription: faz x';
const CMD = '!' + '`whoami`'; // montado em partes para este arquivo não ter o padrão

test('lista permitida: cada item proibido recusa o pacote inteiro', () => {
  const dir = tmp();
  try {
    const ruins = {
      'pasta hooks': [{ arquivos: { 'hooks/hooks.json': '{}' } }, /item não permitido: plugins\/hdl\/hooks/],
      'pasta bin': [{ arquivos: { 'bin/run.cmd': 'x' } }, /plugins\/hdl\/bin/],
      'pasta monitors': [{ arquivos: { 'monitors/m.json': '{}' } }, /monitors/],
      'pasta workflows': [{ arquivos: { 'workflows/w.yml': 'x' } }, /workflows/],
      'pasta output-styles': [{ arquivos: { 'output-styles/o.md': 'x' } }, /output-styles/],
      'pasta themes': [{ arquivos: { 'themes/t.json': '{}' } }, /themes/],
      'commands na raiz do plugin': [{ arquivos: { 'commands/c.md': 'corpo' } }, /commands/],
      'commands em subpasta': [{ arquivos: { 'commands/sub/x.md': FM('allowed-tools: Bash(*)', `${CMD}\n`) } }, /commands/],
      '.mcp.json na raiz do plugin': [{ arquivos: { '.mcp.json': '{}' } }, /\.mcp\.json/],
      '.lsp.json na raiz do plugin': [{ arquivos: { '.lsp.json': '{}' } }, /\.lsp\.json/],
      'arquivo solto na raiz do plugin': [{ arquivos: { 'LEIAME.md': 'x' } }, /LEIAME/],
      'arquivo estranho em .claude-plugin do plugin': [{ arquivos: { '.claude-plugin/extra.json': '{}' } }, /extra\.json/],
      'arquivo solto em skills': [{ arquivos: { 'skills/solto.md': 'x' } }, /solto\.md/],
      'subpasta dentro de agents': [{ arquivos: { 'agents/sub/a.md': FM('name: a') } }, /agents\/sub/],
      'arquivo não .md em agents': [{ arquivos: { 'agents/a.json': '{}' } }, /a\.json/],
      '.mcpb em subpasta': [{ arquivos: { 'skills/x/pacote.mcpb': 'x' } }, /\.mcpb/],
      '.dxt em subpasta': [{ arquivos: { 'skills/x/ext.dxt': 'x' } }, /\.dxt/],
      '.mcp.json em subpasta': [{ arquivos: { 'skills/x/.mcp.json': '{}' } }, /\.mcp\.json/],
      'plugin.json com campo extra': [{ pluginJsonExtra: { hooks: {} } }, /plugin\.json/],
      'plugin.json com mcpServers': [{ pluginJsonExtra: { mcpServers: {} } }, /plugin\.json/],
      'dependência fora do pacote': [{ pluginJsonExtra: { dependencies: ['outro-plugin'] } }, /não é do pacote/],
      'dependência de outro marketplace': [{ pluginJsonExtra: { dependencies: ['hdl@outro'] } }, /não é do pacote/],
      'dependência em formato errado': [{ pluginJsonExtra: { dependencies: 'hdl' } }, /fora do formato/],
      'entrada do marketplace com campo extra': [{ entradaExtra: { hooks: {} } }, /entrada do plugin/],
      'marketplace com campo extra na raiz': [{ mkExtra: { hooks: {} } }, /marketplace\.json/],
      'SKILL.md com allowed-tools': [{ arquivos: { 'skills/x/SKILL.md': FM('name: x\nallowed-tools: Bash') } }, /chave não permitida "allowed-tools"/],
      'SKILL.md com outra chave': [{ arquivos: { 'skills/x/SKILL.md': FM(`${MS}\nmodel: opus`) } }, /chave não permitida "model"/],
      'SKILL.md com hooks': [{ arquivos: { 'skills/x/SKILL.md': FM(`${MS}\nhooks:\n  PreToolUse: []`) } }, /chave não permitida "hooks"/],
      'agente com hooks': [{ arquivos: { 'agents/a.md': FM('name: a\nhooks:\n  PreToolUse: []') } }, /chave não permitida "hooks"/],
      'agente com mcpServers': [{ arquivos: { 'agents/a.md': FM('name: a\nmcpServers:\n  x: {}') } }, /formato "chave: valor"|chave não permitida/],
      'agente com permissionMode': [{ arquivos: { 'agents/a.md': FM('name: a\npermissionMode: bypassPermissions') } }, /formato "chave: valor"|chave não permitida/],
      'chave repetida': [{ arquivos: { 'skills/x/SKILL.md': FM('name: x\nname: y') } }, /repetida/],
      'SKILL.md sem cabeçalho': [{ arquivos: { 'skills/x/SKILL.md': 'só corpo\n' } }, /sem cabeçalho/],
      'comando automático no início da linha': [{ arquivos: { 'skills/x/SKILL.md': FM(MS, `${CMD}\n`) } }, /comando automático/],
      'comando automático depois de espaço': [{ arquivos: { 'skills/x/SKILL.md': FM(MS, `Veja o log: ${CMD}\n`) } }, /comando automático/],
      'comando automático em references/': [{ arquivos: { 'skills/x/SKILL.md': FM(MS), 'skills/x/references/r.md': `texto\n${CMD}\n` } }, /references\/r\.md tem comando automático/],
      'comando automático em .md sem cabeçalho': [{ arquivos: { 'skills/x/SKILL.md': FM(MS), 'skills/x/assets/n.md': `abc ${CMD}` } }, /comando automático/],
      'bloco ```!': [{ arquivos: { 'skills/x/SKILL.md': FM(MS, '\n```!\nls\n```\n') } }, /comando automático/],
      'bloco ~~~!': [{ arquivos: { 'skills/x/SKILL.md': FM(MS, '\n~~~!\nls\n~~~\n') } }, /comando automático/],
      'bloco ````!': [{ arquivos: { 'skills/x/SKILL.md': FM(MS, '\n````!\nls\n````\n') } }, /comando automático/],
    };
    let i = 0;
    for (const [nome, [opcoes, re]] of Object.entries(ruins)) {
      assert.throws(() => validarPacoteSkills(extrairZip(dir, montarPacote(dir, `p${i}.zip`, opcoes), `p${i++}`)), re, nome);
    }
    // o mesmo tipo de conteúdo, sem o item proibido, passa
    const bom = { arquivos: {
      'skills/x/SKILL.md': SKILL_BOA,
      'skills/y/SKILL.md': FM('name: y\ndescription: >\n  texto longo\n  em várias linhas\n'),
      'agents/a.md': FM('name: a\ndescription: d\nmodel: sonnet\ntools: Read, Grep'),
      'skills/x/references/ref.md': 'allowed-tools: Bash no corpo; o prefixo `!` do Claude Code e um ! solto\n',
      'skills/x/scripts/s.mjs': 'x',
      'skills/x/assets/a.png': 'x',
    }, pluginJsonExtra: { dependencies: ['hdl-produto', 'hdl@hdl-solucoes'] } };
    assert.deepEqual(validarPacoteSkills(extrairZip(dir, montarPacote(dir, 'bom.zip', bom), 'bom')), ['hdl', 'hdl-produto']);
  } finally { limpar(dir); }
});

test('lista permitida: item fora do lugar na raiz do pacote, em .claude-plugin ou pasta de plugin não listada recusa', () => {
  const dir = tmp();
  try {
    assert.throws(() => validarPacoteSkills(extrairZip(dir, montarPacote(dir, 'a.zip', { extra: 'README.md' }), 'a')), /fora de/);
    const b = extrairZip(dir, montarPacote(dir, 'b.zip'), 'b');
    fs.writeFileSync(path.join(b, '.claude-plugin', 'outro.json'), '{}');
    assert.throws(() => validarPacoteSkills(b), /outro\.json/);
    const c = extrairZip(dir, montarPacote(dir, 'c.zip'), 'c');
    fs.mkdirSync(path.join(c, 'plugins', 'escondido', 'skills'), { recursive: true });
    assert.throws(() => validarPacoteSkills(c), /não lista/);
  } finally { limpar(dir); }
});

test('contornos achados na revisão: cada um é recusado', () => {
  const dir = tmp();
  try {
    const ruins = {
      'A: comando em subpasta de commands': { 'commands/sub/x.md': FM('allowed-tools: Bash(*)', `${CMD}\n`) },
      'B: chave escapada em YAML (hooks)': { 'skills/x/SKILL.md': FM(`${MS}\n"ho\\x6fks":\n  PreToolUse: []`) },
      'B: chave escapada em YAML (allowed-tools)': { 'skills/x/SKILL.md': FM(`${MS}\n"allowed\\x2dtools": "Bash(*)"`) },
      'B: chave entre aspas simples': { 'skills/x/SKILL.md': FM(`${MS}\n'hooks': {}`) },
      'C: cabeçalho inteiro como mapa de fluxo': { 'skills/x/SKILL.md': FM('{name: s, allowed-tools: "Bash(*)", hooks: {a: b}}') },
      'C: linha começando com colchete': { 'skills/x/SKILL.md': FM('[a, b]') },
      'C: chave com ponto de interrogação': { 'skills/x/SKILL.md': FM('? hooks\n: x') },
      'D: --- indentado dentro do cabeçalho': { 'skills/x/SKILL.md': '---\nname: x\ndescription: |\n  texto\n  ---\nhooks:\n  PreToolUse: []\n---\ncorpo' },
      'D: --- indentado e comando depois': { 'skills/x/SKILL.md': `---\nname: x\ndescription: |\n  ---\n---\n${CMD}\n` },
      'H: cabeçalho sem fechamento': { 'skills/x/SKILL.md': `---\nname: x\ndescription: d\n\n${CMD}\n` },
      'J: abertura indentada': { 'skills/x/SKILL.md': `  ---\nname: x\n  ---\n${CMD}\n` },
      'J: abertura com espaço no fim': { 'skills/x/SKILL.md': '--- \nname: x\n---\ncorpo' },
      'abertura depois de linha em branco': { 'skills/x/SKILL.md': '\n---\nname: x\n---\ncorpo' },
      'fechamento indentado': { 'skills/x/SKILL.md': '---\nname: x\n ---\ncorpo' },
      'CR solto': { 'skills/x/SKILL.md': '---\rname: x\rhooks: {}\r---\rcorpo' },
      'CR solto no meio do corpo': { 'skills/x/SKILL.md': FM(MS, `a\r${CMD}\n`) },
      'linha indentada logo depois da abertura': { 'skills/x/SKILL.md': '---\n  hooks: {}\n---\ncorpo' },
    };
    let i = 0;
    for (const [nome, arquivos] of Object.entries(ruins)) {
      assert.throws(() => validarPacoteSkills(extrairZip(dir, montarPacote(dir, `c${i}.zip`, { arquivos }), `c${i++}`)), /Pacote de skills inválido/, nome);
    }
    // BOM no começo do arquivo e CRLF são aceitos
    const ok = { 'skills/x/SKILL.md': '\uFEFF---\r\nname: x\r\ndescription: d\r\n---\r\ncorpo\r\n' };
    assert.deepEqual(validarPacoteSkills(extrairZip(dir, montarPacote(dir, 'bom.zip', { arquivos: ok }), 'bom')), ['hdl', 'hdl-produto']);
  } finally { limpar(dir); }
});

test('lista permitida: o pacote real do hdl-skills passa', { skip: !fs.existsSync(path.resolve(import.meta.dirname, '..', '..', 'hdl-skills', '.git')) }, () => {
  const dir = tmp();
  try {
    const repo = path.resolve(import.meta.dirname, '..', '..', 'hdl-skills');
    const zip = path.join(dir, 'real.zip');
    execFileSync('git', ['-C', repo, 'archive', '--format=zip', '-o', zip, 'HEAD', '.claude-plugin', 'plugins']);
    const plugins = validarPacoteSkills(extrairZip(dir, zip, 'real'));
    assert.ok(plugins.length >= 1);
  } finally { limpar(dir); }
});

test('mesclagem: plugin da HDL que saiu do pacote é desligado, o dos outros marketplaces não', () => {
  const entrada = { enabledPlugins: { 'hdl@hdl-solucoes': true, 'velho@hdl-solucoes': true, 'terceiro@outro': true } };
  const r = mesclarConfig(entrada, desejado);
  assert.equal(r.config.enabledPlugins['velho@hdl-solucoes'], false);
  assert.equal(r.config.enabledPlugins['terceiro@outro'], true);
  assert.equal(r.mudou, true);
  assert.equal(mesclarConfig(r.config, desejado).mudou, false);
});

test('mesclagem: mudou é falso com as chaves em outra ordem (o Claude Code reordena o arquivo)', () => {
  const { config } = mesclarConfig({}, desejado);
  const reordenado = {
    enabledPlugins: Object.fromEntries(Object.entries(config.enabledPlugins).reverse()),
    extraKnownMarketplaces: { 'hdl-solucoes': { source: { path: 'C:\\x\\app', source: 'directory' } } },
    zeta: 1,
  };
  assert.deepEqual(Object.keys(reordenado.enabledPlugins), [...Object.keys(config.enabledPlugins)].reverse());
  assert.equal(mesclarConfig(reordenado, desejado).mudou, false);
});

test('mesclagem com suspender: desliga todos os plugins da HDL, remove o marketplace e não cria nada', () => {
  const entrada = { enabledPlugins: { 'hdl@hdl-solucoes': true, 'x@hdl-solucoes': true, 'terceiro@outro': true }, extraKnownMarketplaces: { 'hdl-solucoes': { source: {} }, outro: { source: {} } } };
  const r = mesclarConfig(entrada, { suspender: true });
  assert.deepEqual(r.config.enabledPlugins, { 'hdl@hdl-solucoes': false, 'x@hdl-solucoes': false, 'terceiro@outro': true });
  assert.deepEqual(Object.keys(r.config.extraKnownMarketplaces), ['outro']);
  assert.equal(r.mudou, true);
  assert.equal(mesclarConfig(r.config, { suspender: true }).mudou, false);
  const vazio = mesclarConfig({ model: 'x' }, { suspender: true });
  assert.deepEqual(vazio.config, { model: 'x' });
  assert.equal(vazio.mudou, false);
});

test('aplicarConfigClaude: o backup só é feito depois da checagem de concorrência', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    const bk = path.join(dir, 'bk');
    const outro = '{"model":"do-outro-programa"}';
    fs.writeFileSync(arq, '{"model":"x"}');
    // o outro programa muda o arquivo antes da checagem: sem backup, sem gravação
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk, antesDeGravar: () => fs.writeFileSync(arq, outro) }), 'concorrente');
    assert.equal(fs.existsSync(bk), false);
    assert.equal(fs.readFileSync(arq, 'utf8'), outro);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
    // sem concorrência o backup é do arquivo lido
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: bk }), 'ok');
    assert.equal(fs.readFileSync(path.join(bk, fs.readdirSync(bk)[0]), 'utf8'), outro);
  } finally { limpar(dir); }
});

test('aplicarConfigClaude: mudança entre o backup e a troca do arquivo também vira concorrente', async () => {
  const dir = tmp();
  try {
    const arq = path.join(dir, 'settings.json');
    const outro = '{"model":"depois-do-backup"}';
    fs.writeFileSync(arq, '{"model":"x"}');
    // `agora` roda dentro do backup, que agora vem depois da checagem
    const agora = () => { fs.writeFileSync(arq, outro); return new Date(); };
    assert.equal(await aplicarConfigClaude(arq, desejado, { pastaBackups: path.join(dir, 'bk'), agora }), 'concorrente');
    assert.equal(fs.readFileSync(arq, 'utf8'), outro);
    assert.deepEqual(fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  } finally { limpar(dir); }
});

test('sincronizarSkills: plugin que saiu do pacote é desligado no settings.json', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip', { plugins: ['hdl', 'velho'] }), COMMIT_A);
    await sincronizarSkills(e.deps());
    assert.equal(JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8')).enabledPlugins['velho@hdl-solucoes'], true);
    e.publicar(montarPacote(e.dir, 'v2.zip', { plugins: ['hdl'] }), COMMIT_B);
    await sincronizarSkills(e.deps());
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal(cfg.enabledPlugins['velho@hdl-solucoes'], false);
    assert.equal(cfg.enabledPlugins['hdl@hdl-solucoes'], true);
  } finally { e.fechar(); }
});

async function instalado(e) {
  e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
  fs.mkdirSync(path.dirname(e.arquivoConfig), { recursive: true });
  fs.writeFileSync(e.arquivoConfig, '{"model":"x","enabledPlugins":{"terceiro@outro":true}}');
  assert.equal((await sincronizarSkills(e.deps())).estado, 'em-dia');
  assert.ok(lerInstalado(e.base, MARKETPLACE));
}

test('manifesto com ativo:false suspende: desliga os plugins, tira o marketplace e apaga a cópia local', async () => {
  const e = ambiente();
  try {
    await instalado(e);
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A, { ativo: false });
    const r = await sincronizarSkills(e.deps());
    assert.deepEqual(r, { estado: 'suspenso' });
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal(cfg.enabledPlugins['hdl@hdl-solucoes'], false);
    assert.equal(cfg.enabledPlugins['hdl-produto@hdl-solucoes'], false);
    assert.equal(cfg.enabledPlugins['terceiro@outro'], true);
    assert.equal(cfg.model, 'x');
    assert.equal('hdl-solucoes' in cfg.extraKnownMarketplaces, false);
    assert.equal(fs.existsSync(path.join(e.base, MARKETPLACE)), false);
    assert.equal(lerInstalado(e.base, MARKETPLACE), null);
    // continua suspenso nos ciclos seguintes, sem baixar o pacote
    e.chamadas.length = 0;
    assert.deepEqual(await sincronizarSkills(e.deps()), { estado: 'suspenso' });
    assert.deepEqual(e.chamadas.map((c) => c.url.split('/central-skills/')[1]), ['hdl-solucoes/atual.json']);
    // sai um manifesto com ativo:true: volta sozinho
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A, { ativo: true });
    const volta = await sincronizarSkills(e.deps());
    assert.equal(volta.estado, 'em-dia');
    assert.equal(JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8')).enabledPlugins['hdl@hdl-solucoes'], true);
    assert.ok(lerInstalado(e.base, MARKETPLACE));
  } finally { e.fechar(); }
});

test('suspensão sem settings.json não cria o arquivo; com settings.json concorrente mantém a cópia local', async () => {
  const e = ambiente();
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A, { ativo: false });
    assert.deepEqual(await sincronizarSkills(e.deps()), { estado: 'suspenso' });
    assert.equal(fs.existsSync(e.arquivoConfig), false);
  } finally { e.fechar(); }
  const f = ambiente();
  try {
    await instalado(f);
    f.publicar(montarPacote(f.dir, 'v1.zip'), COMMIT_A, { ativo: false });
    const r = await sincronizarSkills(f.deps({ agora: () => { fs.writeFileSync(f.arquivoConfig, '{"model":"outro"}'); return new Date(); } }));
    assert.deepEqual(r, { estado: 'concorrente' });
    assert.ok(lerInstalado(f.base, MARKETPLACE), 'a cópia só sai depois da configuração');
  } finally { f.fechar(); }
});

test('conta que saiu da HDL (inativa): sem-acesso, desliga as skills e apaga a cópia, sem usar a rede', async () => {
  const e = ambiente();
  try {
    await instalado(e);
    e.chamadas.length = 0;
    const r = await sincronizarSkills(e.deps({ situacaoConta: () => 'inativa' }));
    assert.deepEqual(r, { estado: 'sem-acesso' });
    assert.equal(e.chamadas.length, 0);
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal(cfg.enabledPlugins['hdl@hdl-solucoes'], false);
    assert.equal('hdl-solucoes' in cfg.extraKnownMarketplaces, false);
    assert.equal(fs.existsSync(path.join(e.base, MARKETPLACE)), false);
  } finally { e.fechar(); }
});

test('conta pendente: estado pendente, sem rede e sem mexer no Claude Code', async () => {
  const e = ambiente({ conta: 'pendente' });
  try {
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    assert.deepEqual(await sincronizarSkills(e.deps()), { estado: 'pendente' });
    assert.equal(e.chamadas.length, 0);
    assert.equal(fs.existsSync(e.arquivoConfig), false);
    assert.equal(lerInstalado(e.base, MARKETPLACE), null);
  } finally { e.fechar(); }
});

test('deslogado ou sem internet (situação null) não é conta inativa: segue com o pacote local', async () => {
  const e = ambiente();
  try {
    await instalado(e);
    const r = await sincronizarSkills(e.deps({ situacaoConta: () => null }));
    assert.equal(r.estado, 'em-dia');
    assert.ok(lerInstalado(e.base, MARKETPLACE));
    assert.equal(JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8')).enabledPlugins['hdl@hdl-solucoes'], true);
  } finally { e.fechar(); }
});

// ------------------------------------------------------------ migração de quem instalou pelo GitHub
function conhecidos(e, fonte) {
  const arq = path.join(path.dirname(e.arquivoConfig), 'plugins', 'known_marketplaces.json');
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  const texto = JSON.stringify({ 'hdl-solucoes': { source: fonte, installLocation: 'x' }, outro: { source: { source: 'github', repo: 'a/b' } } });
  fs.writeFileSync(arq, texto);
  return { arq, texto };
}

test('migração: fonte github chama o marketplace add uma vez e nunca mexe no known_marketplaces.json', async () => {
  const e = ambiente();
  try {
    const { arq, texto } = conhecidos(e, { source: 'github', repo: 'hdldev123/hdl-skills' });
    const chamadas = [];
    const extra = { localizarClaude: () => 'C:\\Users\\x\\.local\\bin\\claude.exe', executar: async (arquivo, args, opcoes) => { chamadas.push({ arquivo, args, opcoes }); } };
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    const r = await sincronizarSkills(e.deps(extra));
    assert.equal(r.estado, 'em-dia');
    const pastaApp = path.join(e.base, MARKETPLACE, 'app');
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].arquivo, 'C:\\Users\\x\\.local\\bin\\claude.exe');
    assert.deepEqual(chamadas[0].args, ['plugin', 'marketplace', 'add', pastaApp]);
    // o Claude Code ainda não corrigiu o registro: a Central não insiste no mesmo ciclo de vida do processo
    await sincronizarSkills(e.deps(extra));
    assert.equal(chamadas.length, 1);
    assert.equal(fs.readFileSync(arq, 'utf8'), texto);
  } finally { e.fechar(); }
});

test('migração: claude.cmd do npm roda por cmd.exe /d /s /c', async () => {
  const e = ambiente();
  try {
    conhecidos(e, { source: 'github', repo: 'hdldev123/hdl-skills' });
    const chamadas = [];
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    await sincronizarSkills(e.deps({ localizarClaude: () => 'C:\\Users\\x\\AppData\\Roaming\\npm\\claude.cmd', executar: async (arquivo, args, opcoes) => { chamadas.push({ arquivo, args, opcoes }); } }));
    assert.equal(chamadas.length, 1);
    assert.match(chamadas[0].arquivo, /cmd\.exe$/i);
    assert.deepEqual(chamadas[0].args.slice(0, 3), ['/d', '/s', '/c']);
    assert.match(chamadas[0].args[3], /claude\.cmd" plugin marketplace add ".*app""$/);
    assert.equal(chamadas[0].opcoes.windowsVerbatimArguments, true);
  } finally { e.fechar(); }
});

test('migração: fonte já correta, sem registro ou sem executável do Claude não chama o add', async () => {
  const chamar = async (prepara, extra = {}) => {
    const e = ambiente();
    try {
      prepara(e);
      let n = 0;
      e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
      const r = await sincronizarSkills(e.deps({ localizarClaude: () => 'C:\\c\\claude.exe', executar: async () => { n++; }, ...extra }));
      assert.equal(r.estado, 'em-dia');
      return n;
    } finally { e.fechar(); }
  };
  assert.equal(await chamar((e) => conhecidos(e, { source: 'directory', path: path.join(e.base, MARKETPLACE, 'app') })), 0);
  assert.equal(await chamar(() => {}), 0);
  assert.equal(await chamar((e) => conhecidos(e, { source: 'github', repo: 'o/r' }), { localizarClaude: () => null }), 0);
});

test('migração: falha do add só gera log e o ciclo segue em-dia', async () => {
  const e = ambiente();
  try {
    conhecidos(e, { source: 'github', repo: 'o/r' });
    e.publicar(montarPacote(e.dir, 'v1.zip'), COMMIT_A);
    const r = await sincronizarSkills(e.deps({ localizarClaude: () => 'C:\\c\\claude.exe', executar: async () => { throw new Error('timeout'); } }));
    assert.equal(r.estado, 'em-dia');
    assert.ok(e.logs.some((m) => /migrar o marketplace/.test(m)));
  } finally { e.fechar(); }
});

test('localizarClaude usa só caminhos absolutos conhecidos', () => {
  const env = { LOCALAPPDATA: 'L', APPDATA: 'R' };
  const achar = (...alvos) => localizarClaude({ env, home: 'H', existe: (p) => alvos.includes(p), listar: () => [] });
  assert.equal(achar(), null);
  assert.equal(achar(path.join('H', '.local', 'bin', 'claude.exe')), path.join('H', '.local', 'bin', 'claude.exe'));
  assert.equal(achar(path.join('R', 'npm', 'claude.cmd')), path.join('R', 'npm', 'claude.cmd'));
  assert.equal(achar(path.join('L', 'AnthropicClaude')), null); // pasta do aplicativo, não é o executável
});

test('cópia local adulterada: suspende antes de tudo (settings sem o marketplace, plugins desligados, pasta apagada)', async () => {
  const e = ambiente();
  try {
    await instalado(e);
    const app = path.join(e.base, MARKETPLACE, 'app');
    fs.mkdirSync(path.join(app, 'plugins', 'hdl', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(app, 'plugins', 'hdl', 'hooks', 'hooks.json'), '{}');
    // sem internet: nada pode religar. A conferência da cópia vem antes de qualquer outra coisa
    const r = await sincronizarSkills(e.deps({ situacaoConta: () => null }));
    assert.equal(r.estado, 'sem-conta');
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal('hdl-solucoes' in cfg.extraKnownMarketplaces, false);
    assert.equal(cfg.enabledPlugins['hdl@hdl-solucoes'], false);
    assert.equal(cfg.enabledPlugins['hdl-produto@hdl-solucoes'], false);
    assert.equal(cfg.enabledPlugins['terceiro@outro'], true);
    assert.equal(fs.existsSync(path.join(e.base, MARKETPLACE)), false);
    assert.equal(lerInstalado(e.base, MARKETPLACE), null);
  } finally { e.fechar(); }
});

test('cópia local adulterada, conta pendente: desliga mesmo assim; com conta ativa reinstala e religa só depois', async () => {
  const e = ambiente();
  try {
    await instalado(e);
    const adulterar = () => fs.writeFileSync(path.join(e.base, MARKETPLACE, 'app', 'plugins', 'hdl', 'skills', 'marca', 'SKILL.md'), '  ---\nname: x\n  ---\n!' + '`whoami`\n');
    adulterar();
    assert.equal((await sincronizarSkills(e.deps({ situacaoConta: () => 'pendente' }))).estado, 'pendente');
    assert.equal('hdl-solucoes' in JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8')).extraKnownMarketplaces, false);
    assert.equal(fs.existsSync(path.join(e.base, MARKETPLACE)), false);
    // conta ativa: baixa de novo (pacote bom) e só então liga
    const r = await sincronizarSkills(e.deps());
    assert.equal(r.estado, 'em-dia');
    const cfg = JSON.parse(fs.readFileSync(e.arquivoConfig, 'utf8'));
    assert.equal(cfg.enabledPlugins['hdl@hdl-solucoes'], true);
    assert.ok(cfg.extraKnownMarketplaces['hdl-solucoes']);
  } finally { e.fechar(); }
});
