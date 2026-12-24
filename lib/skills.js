// Skills da HDL no Claude Code: a Central baixa o pacote do marketplace "hdl-solucoes" do armazenamento
// privado da Conta HDL, guarda numa pasta estável e liga o Claude Code a ela (settings.json), sem comando
// nenhum. Tudo aqui é puro ou recebe as dependências por parâmetro, para poder ser testado.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { instalarPacote, lerInstalado, removerInstalado } from './gerenciados.js';
import { download } from './releases.js';

export const MARKETPLACE = 'hdl-solucoes';
export const TAMANHO_MAX = 20 * 1024 * 1024;
export const EXECUTAVEL = '.claude-plugin/marketplace.json';
/** Cópias antigas das skills (instaladas à mão): ficam desligadas para não duplicar. */
export const COPIAS_ANTIGAS = [
  'hdl-fluxo-desenvolvimento@synced',
  'fluxo-multiagente-demandas@synced',
  'fluxo-inicial-projetos@synced',
  'desenvolvimento-api-rest@synced',
  'simulacao-usuarios-simultaneos@synced',
  'fluxo-inicial-demandas@skills-dir',
];

const COMMIT_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const NOME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const TIMEOUT_MS = 20 * 1000;
const MANIFESTO_MAX = 64 * 1024;
const CONFIG_MAX = 5 * 1024 * 1024;
const ARQUIVOS_MAX = 20000;
const BACKUPS_GUARDADOS = 5;
const SEM_ACESSO = 'As skills ainda não estão disponíveis ou a sua conta não tem acesso.';

const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const ehObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ------------------------------------------------------------ Claude Code instalado / onde configurar
/** Pasta de configuração do Claude Code: CLAUDE_CONFIG_DIR ou %USERPROFILE%\.claude. */
export function pastaConfigClaude({ env = process.env, home = os.homedir() } = {}) {
  return env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : path.join(home, '.claude');
}

/** Arquivo settings.json do Claude Code. */
export function arquivoConfigClaude(opts = {}) {
  return path.join(pastaConfigClaude(opts), 'settings.json');
}

/** Pasta da Central onde ficam as skills ("base" do instalarPacote; o pacote vai em <base>\hdl-solucoes\app). */
export function pastaSkills({ env = process.env, home = os.homedir() } = {}) {
  return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Central HDL', 'skills');
}

/** Pasta dos backups do settings.json (%APPDATA%\Central HDL\backups\claude). */
export function pastaBackupsClaude({ env = process.env, home = os.homedir() } = {}) {
  return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Central HDL', 'backups', 'claude');
}

const existeReal = (p) => fs.existsSync(p);
const listarReal = (p) => { try { return fs.readdirSync(p); } catch { return []; } };

/** Caminhos absolutos onde costuma ficar o executável do Claude Code (nunca o PATH). */
function candidatosClaude({ env, home }) {
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  return [
    path.join(home, '.local', 'bin', 'claude.exe'),
    path.join(roaming, 'npm', 'claude.cmd'),
    path.join(local, 'Microsoft', 'WinGet', 'Links', 'claude.exe'),
  ];
}

function binariosVscode({ home, existe, listar }) {
  const extensoes = path.join(home, '.vscode', 'extensions');
  return listar(extensoes)
    .filter((n) => /^anthropic\.claude-code-/i.test(n))
    .map((n) => path.join(extensoes, n, 'resources', 'native-binary', 'claude.exe'))
    .filter((p) => existe(p));
}

/** Verdadeiro se o computador tem a pasta de configuração do Claude Code ou algum binário conhecido dele. */
export function claudeInstalado({ env = process.env, home = os.homedir(), existe = existeReal, listar = listarReal } = {}) {
  if (existe(pastaConfigClaude({ env, home }))) return true;
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  if (existe(path.join(local, 'AnthropicClaude'))) return true;
  return candidatosClaude({ env, home }).some((p) => existe(p)) || binariosVscode({ home, existe, listar }).length > 0;
}

/** Executável do Claude Code (.exe ou .cmd do npm) achado pelos caminhos absolutos conhecidos; null se não houver. */
export function localizarClaude({ env = process.env, home = os.homedir(), existe = existeReal, listar = listarReal } = {}) {
  return [...candidatosClaude({ env, home }).filter((p) => existe(p)), ...binariosVscode({ home, existe, listar })][0] ?? null;
}

// ------------------------------------------------------------ manifesto
/** Confere o atual.json publicado; devolve { commit, arquivo, tamanho, sha256, publicadoEm, runNumber, ativo } ou lança. */
export function validarManifesto(json) {
  const ok = ehObjeto(json)
    && json.formato === 1
    && json.marketplace === MARKETPLACE
    && typeof json.commit === 'string' && COMMIT_RE.test(json.commit)
    && typeof json.sha256 === 'string' && SHA256_RE.test(json.sha256)
    && json.arquivo === `${MARKETPLACE}/${json.commit}.zip`
    && Number.isInteger(json.tamanho) && json.tamanho >= 1 && json.tamanho <= TAMANHO_MAX
    && Number.isInteger(json.runNumber) && json.runNumber >= 1
    && (json.ativo === undefined || typeof json.ativo === 'boolean');
  if (!ok) throw new Error('O manifesto das skills está fora do formato esperado.');
  const publicadoEm = typeof json.publicadoEm === 'string' && !Number.isNaN(Date.parse(json.publicadoEm)) ? json.publicadoEm : null;
  return { commit: json.commit, arquivo: json.arquivo, tamanho: json.tamanho, sha256: json.sha256, publicadoEm, runNumber: json.runNumber, ativo: json.ativo !== false };
}

// ------------------------------------------------------------ pacote
// Lista PERMITIDA: o pacote só traz texto de skills. Tudo que não está na lista recusa o pacote inteiro, porque
// o Claude Code executa sozinho muita coisa (hooks, servidores MCP, binários, comandos, temas, estilos de saída).
//   raiz:    .claude-plugin/marketplace.json e plugins/
//   plugin:  .claude-plugin/plugin.json, skills/<nome>/** (qualquer arquivo) e agents/*.md (só o primeiro nível)
const CAMPOS_PLUGIN = ['name', 'description', 'author', 'dependencies'];
const CAMPOS_MARKETPLACE = ['name', 'description', 'owner', 'plugins'];
const CAMPOS_ENTRADA = ['name', 'source', 'description'];
const CHAVES_SKILL = ['name', 'description'];
const CHAVES_AGENTE = ['name', 'description', 'model', 'tools'];
const CHAVE_RE = /^([a-z][a-z0-9-]*):(?:[ \t]+(.*))?$/;
const VALOR_PROIBIDO_RE = /^[!&*@%`]/;
const COMANDO_INLINE_RE = /(^|[\s(\[{>"'])!`/;
const COMANDO_BLOCO_RE = /^[\s>*+\-\d.]*(`{3,}|~{3,})\s*!/;
const TEXTO_MAX = 2 * 1024 * 1024;

const lerJson = (arquivo) => JSON.parse(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, ''));

/**
 * Frontmatter como o Claude Code delimita: `---` exatamente na linha 1 (BOM só no começo do arquivo) e fechamento
 * `---` sozinho na coluna 0. Devolve { front, corpo } (linhas) ou lança Error com o motivo.
 */
function separarFrontmatter(texto, obrigatorio) {
  const linhas = texto.replace(/^\uFEFF/, '').split('\n').map((l) => l.replace(/\r$/, ''));
  if (linhas[0] !== '---') {
    if (linhas[0].trim() === '---') throw new Error('abertura do cabeçalho com espaço ou indentação');
    if (obrigatorio) throw new Error('sem cabeçalho');
    return { front: [], corpo: linhas };
  }
  const fim = linhas.findIndex((l, i) => i > 0 && l === '---');
  if (fim === -1) throw new Error('cabeçalho sem fechamento');
  return { front: linhas.slice(1, fim), corpo: linhas.slice(fim + 1) };
}

/** Cabeçalho estrito, sem parser YAML: só `chave: valor` na coluna 0, continuações indentadas e linhas vazias. */
function conferirCabecalho(front, permitidas) {
  const vistas = new Set();
  let ultima = false; // a linha anterior (não vazia) era chave ou continuação
  for (const l of front) {
    if (l.trim() === '') continue;
    if (/^[ \t]/.test(l)) {
      if (!ultima) throw new Error('linha indentada sem chave');
      if (l.trim().startsWith('---')) throw new Error('"---" dentro do cabeçalho');
      continue;
    }
    const m = CHAVE_RE.exec(l);
    if (!m) throw new Error('linha do cabeçalho fora do formato "chave: valor"');
    if (!permitidas.includes(m[1])) throw new Error(`chave não permitida "${m[1].slice(0, 40)}"`);
    if (vistas.has(m[1])) throw new Error(`chave repetida "${m[1]}"`);
    if (VALOR_PROIBIDO_RE.test(m[2] ?? '')) throw new Error(`valor não permitido em "${m[1]}"`);
    vistas.add(m[1]);
    ultima = true;
  }
}

/** Todo .md: sem comando automático (!`...` ou bloco ```!), no arquivo inteiro. SKILL.md e agentes: cabeçalho estrito. */
function conferirMarkdown({ arquivo, rotulo, chaves }, falha) {
  if (fs.statSync(arquivo).size > TEXTO_MAX) falha(`${rotulo} grande demais`);
  const texto = fs.readFileSync(arquivo, 'utf8');
  if (/\r(?!\n)/.test(texto)) falha(`${rotulo} tem quebra de linha solta (CR)`);
  if (chaves) {
    try {
      const { front } = separarFrontmatter(texto, true);
      conferirCabecalho(front, chaves);
    } catch (err) { falha(`${rotulo}: ${err.message}`); }
  }
  if (texto.split(/\r?\n/).some((l) => COMANDO_INLINE_RE.test(l) || COMANDO_BLOCO_RE.test(l))) falha(`${rotulo} tem comando automático`);
}

/**
 * Confere a pasta extraída contra a lista permitida (acima): nenhum link simbólico, o marketplace coerente com as
 * pastas dos plugins, cabeçalhos estritos e nenhum comando automático. Devolve os nomes dos plugins ou lança.
 */
export function validarPacoteSkills(pasta) {
  const falha = (msg) => { throw new Error(`Pacote de skills inválido: ${msg}.`); };
  let arquivos = 0;
  const markdowns = []; // { arquivo, rotulo, chaves }
  const pastasPlugin = [];

  const listar = (dir) => { try { return fs.readdirSync(dir); } catch { return falha('pasta ilegível'); } };
  const item = (dir, ent) => {
    if (ent === '..' || ent === '.') falha('nome de item inválido');
    const p = path.join(dir, ent);
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) falha('o pacote contém link simbólico');
    if (++arquivos > ARQUIVOS_MAX) falha('arquivos demais');
    if (!st.isFile() && !st.isDirectory()) falha('item que não é arquivo nem pasta');
    return { p, st };
  };
  const livre = (dir, rel) => { // qualquer conteúdo (dentro de skills/<nome>/)
    for (const ent of listar(dir)) {
      const { p, st } = item(dir, ent);
      const r = [...rel, ent];
      if (st.isDirectory()) { livre(p, r); continue; }
      const baixo = ent.toLowerCase();
      if (['.mcp.json', '.lsp.json'].includes(baixo) || baixo.endsWith('.mcpb') || baixo.endsWith('.dxt')) falha(`o pacote tem o arquivo ${ent}, que executa código`);
      if (ent.toLowerCase().endsWith('.md')) markdowns.push({ arquivo: p, rotulo: `o arquivo ${r.join('/')}`, chaves: ent.toLowerCase() === 'skill.md' ? CHAVES_SKILL : null });
    }
  };

  const raiz = listar(pasta);
  for (const ent of raiz) {
    if (ent !== '.claude-plugin' && ent !== 'plugins') falha('há itens fora de .claude-plugin e plugins');
  }
  const ehPasta = (p) => { try { return fs.lstatSync(p).isDirectory(); } catch { return false; } };
  if (raiz.includes('.claude-plugin')) {
    const dir = path.join(pasta, '.claude-plugin');
    if (!ehPasta(dir)) falha('.claude-plugin não é pasta');
    for (const ent of listar(dir)) {
      const { st } = item(dir, ent);
      if (ent !== 'marketplace.json' || !st.isFile()) falha(`item não permitido: .claude-plugin/${ent}`);
    }
  }
  const dirPlugins = path.join(pasta, 'plugins');
  if (raiz.includes('plugins')) {
    if (!ehPasta(dirPlugins)) falha('plugins não é pasta');
    for (const nome of listar(dirPlugins)) {
      const { p: dp, st } = item(dirPlugins, nome);
      if (!st.isDirectory()) falha(`item não permitido: plugins/${nome}`);
      pastasPlugin.push(nome);
      for (const ent of listar(dp)) {
        const { p, st: se } = item(dp, ent);
        const rel = ['plugins', nome, ent];
        if (ent === '.claude-plugin' && se.isDirectory()) {
          for (const e2 of listar(p)) {
            const { st: s2 } = item(p, e2);
            if (e2 !== 'plugin.json' || !s2.isFile()) falha(`item não permitido: ${[...rel, e2].join('/')}`);
          }
        } else if (ent === 'skills' && se.isDirectory()) {
          for (const sk of listar(p)) {
            const { p: ps, st: ss } = item(p, sk);
            if (!ss.isDirectory()) falha(`item não permitido: ${[...rel, sk].join('/')}`);
            livre(ps, [...rel, sk]);
          }
        } else if (ent === 'agents' && se.isDirectory()) {
          for (const ag of listar(p)) {
            const { p: pa, st: sa } = item(p, ag);
            if (!sa.isFile() || !ag.toLowerCase().endsWith('.md')) falha(`item não permitido: ${[...rel, ag].join('/')}`);
            markdowns.push({ arquivo: pa, rotulo: `o arquivo ${[...rel, ag].join('/')}`, chaves: CHAVES_AGENTE });
          }
        } else {
          falha(`item não permitido: ${rel.join('/')}`);
        }
      }
    }
  }

  const semCamposExtras = (obj, permitidos, onde) => {
    const extra = Object.keys(obj).find((k) => !permitidos.includes(k));
    if (extra !== undefined) falha(`${onde} tem o campo não permitido "${extra.slice(0, 40)}"`);
  };
  let mk;
  try { mk = lerJson(path.join(pasta, EXECUTAVEL)); } catch { return falha('marketplace.json ilegível'); }
  if (!ehObjeto(mk) || mk.name !== MARKETPLACE) falha(`o marketplace não se chama ${MARKETPLACE}`);
  semCamposExtras(mk, CAMPOS_MARKETPLACE, 'o marketplace.json');
  if (!Array.isArray(mk.plugins) || !mk.plugins.length) falha('o marketplace não lista plugins');
  const nomes = [];
  const manifestos = [];
  for (const pl of mk.plugins) {
    if (!ehObjeto(pl)) falha('entrada de plugin inválida');
    const nome = pl.name;
    if (typeof nome !== 'string' || !NOME_RE.test(nome)) falha('nome de plugin inválido');
    if (pl.source !== `./plugins/${nome}`) falha(`origem inesperada do plugin ${nome}`);
    if (nomes.includes(nome)) falha(`plugin repetido: ${nome}`);
    semCamposExtras(pl, CAMPOS_ENTRADA, `a entrada do plugin ${nome} no marketplace.json`);
    let pj;
    try { pj = lerJson(path.join(pasta, 'plugins', nome, '.claude-plugin', 'plugin.json')); } catch { return falha(`o plugin ${nome} não tem plugin.json`); }
    if (!ehObjeto(pj) || pj.name !== nome) falha(`o plugin.json de ${nome} tem outro nome`);
    semCamposExtras(pj, CAMPOS_PLUGIN, `o plugin.json de ${nome}`);
    nomes.push(nome);
    manifestos.push([nome, pj]);
  }
  if (pastasPlugin.some((n) => !nomes.includes(n))) falha('há pasta de plugin que o marketplace não lista');
  for (const [nome, pj] of manifestos) {
    if (pj.dependencies === undefined) continue;
    if (!Array.isArray(pj.dependencies)) falha(`as dependências de ${nome} estão fora do formato`);
    for (const d of pj.dependencies) {
      const alvo = typeof d === 'string' ? d : (ehObjeto(d) && Object.keys(d).every((k) => ['name', 'version'].includes(k)) ? d.name : null);
      const simples = typeof alvo === 'string' ? alvo.replace(`@${MARKETPLACE}`, '') : null;
      if (!simples || !nomes.includes(simples)) falha(`${nome} depende de um plugin que não é do pacote`);
    }
  }
  for (const m of markdowns) conferirMarkdown(m, falha);
  return nomes;
}

// ------------------------------------------------------------ settings.json do Claude Code
const sufixoMarketplace = `@${MARKETPLACE}`;

/**
 * Devolve a configuração com a fonte de pasta do marketplace e os plugins ligados (e as cópias antigas
 * desligadas, e os plugins da HDL que saíram do pacote). Pura: não altera `config`. `religados`: plugins que
 * passaram a ficar ligados nesta mesclagem. Com `suspender`, desliga todos os plugins da HDL e tira o
 * marketplace da configuração (emergência ou conta que saiu da HDL), sem criar nada que não exista.
 * `mudou` compara só o que a Central controla: o Claude Code reordena as chaves do arquivo.
 */
export function mesclarConfig(config, { caminho, plugins = [], desligar = COPIAS_ANTIGAS, suspender = false }) {
  const nova = structuredClone(config ?? {});
  const religados = [];
  if (!suspender) {
    if (!ehObjeto(nova.extraKnownMarketplaces)) nova.extraKnownMarketplaces = {};
    if (!ehObjeto(nova.enabledPlugins)) nova.enabledPlugins = {};
  }
  const antes = (config ?? {}).enabledPlugins;
  const tocadas = new Set();
  const definir = (chave, valor) => { nova.enabledPlugins[chave] = valor; tocadas.add(chave); };

  if (suspender) {
    if (ehObjeto(nova.enabledPlugins)) {
      for (const chave of Object.keys(nova.enabledPlugins)) if (chave.endsWith(sufixoMarketplace)) definir(chave, false);
    }
    if (ehObjeto(nova.extraKnownMarketplaces)) delete nova.extraKnownMarketplaces[MARKETPLACE];
  } else {
    nova.extraKnownMarketplaces[MARKETPLACE] = { source: { source: 'directory', path: caminho } };
    const ligados = new Set(plugins.map((n) => `${n}${sufixoMarketplace}`));
    for (const chave of Object.keys(nova.enabledPlugins)) if (chave.endsWith(sufixoMarketplace) && !ligados.has(chave)) definir(chave, false);
    for (const chave of ligados) {
      if (nova.enabledPlugins[chave] !== true) religados.push(chave);
      definir(chave, true);
    }
    for (const chave of desligar) definir(chave, false);
  }

  const marketplaceAntes = ehObjeto((config ?? {}).extraKnownMarketplaces) ? config.extraKnownMarketplaces[MARKETPLACE] : undefined;
  const mudou = !isDeepStrictEqual(marketplaceAntes, nova.extraKnownMarketplaces?.[MARKETPLACE])
    || [...tocadas].some((chave) => (ehObjeto(antes) ? antes[chave] : undefined) !== nova.enabledPlugins[chave]);
  return { config: nova, mudou, religados };
}

const serializar = (config) => `${JSON.stringify(config, null, 2)}\n`;

function lerTexto(arquivo) {
  try { return fs.readFileSync(arquivo, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function guardarBackup(arquivo, pastaBackups, agora) {
  fs.mkdirSync(pastaBackups, { recursive: true });
  const ts = agora().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(arquivo, path.join(pastaBackups, `settings-${ts}.json`));
  const todos = fs.readdirSync(pastaBackups).filter((n) => /^settings-.*\.json$/.test(n)).sort();
  for (const velho of todos.slice(0, Math.max(0, todos.length - BACKUPS_GUARDADOS))) fs.rmSync(path.join(pastaBackups, velho), { force: true });
}

/**
 * Renomeia o temporário sobre o settings.json. Antes de cada tentativa relê o arquivo: se mudou, desiste.
 * Devolve 'ok' ou 'concorrente' (mudou, ou ficou preso por outro programa); outros erros são lançados.
 */
async function renomearComTentativas(temp, arquivo, lido, tentativas = 8) {
  for (let i = 1; ; i++) {
    if (lerTexto(arquivo) !== lido) return 'concorrente';
    try { fs.renameSync(temp, arquivo); return 'ok'; } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      if (i >= tentativas) return 'concorrente';
      await espera(150);
    }
  }
}

/**
 * Aplica a configuração desejada ao settings.json do Claude Code, sem perder nada do que já existe.
 * 'ok' gravou; 'sem-mudanca'; 'invalida' (o arquivo não é o JSON esperado: nada é escrito);
 * 'concorrente' (o arquivo mudou ou ficou preso enquanto gravávamos: tenta no próximo ciclo). Nunca registra o conteúdo.
 * `antesDeGravar` (opcional): gancho chamado com o temporário já escrito, antes da checagem de concorrência.
 */
export async function aplicarConfigClaude(arquivo, desejado, { pastaBackups, agora = () => new Date(), aoGravar, antesDeGravar } = {}) {
  const bruto = lerTexto(arquivo);
  let atual = {};
  if (bruto !== null) {
    if (bruto.length > CONFIG_MAX) return 'invalida';
    try { atual = JSON.parse(bruto.replace(/^\uFEFF/, '')); } catch { return 'invalida'; }
    if (!ehObjeto(atual)) return 'invalida';
    for (const k of ['extraKnownMarketplaces', 'enabledPlugins']) {
      if (k in atual && !ehObjeto(atual[k])) return 'invalida';
    }
  }
  if (bruto === null && desejado.suspender) return 'sem-mudanca'; // nada a desligar num arquivo que não existe
  const { config, mudou, religados } = mesclarConfig(atual, desejado);
  if (!mudou && bruto !== null) return 'sem-mudanca';

  fs.mkdirSync(path.dirname(arquivo), { recursive: true });
  const temp = `${arquivo}.central-${process.pid}.tmp`;
  fs.writeFileSync(temp, serializar(config));
  let resultado;
  try {
    antesDeGravar?.();
    if (lerTexto(arquivo) !== bruto) {
      resultado = 'concorrente';
    } else {
      // backup só depois da checagem: não guarda cópia de um arquivo que o outro programa acabou de mudar
      if (bruto !== null && pastaBackups) guardarBackup(arquivo, pastaBackups, agora);
      resultado = await renomearComTentativas(temp, arquivo, bruto);
    }
  } catch (err) {
    fs.rmSync(temp, { force: true });
    throw err;
  }
  if (resultado !== 'ok') {
    fs.rmSync(temp, { force: true });
    return resultado;
  }
  aoGravar?.({ religados });
  return 'ok';
}

// ------------------------------------------------------------ migração de quem instalou pelo GitHub
const migracoesTentadas = new Set();

const mesmaPasta = (a, b) => path.resolve(String(a)).toLowerCase() === path.resolve(String(b)).toLowerCase();

/** Executa o Claude Code sem mostrar janela e com prazo de 60 s. Injetável nos testes. */
export function executarPadrao(arquivo, args, opcoes = {}) {
  return new Promise((resolve, reject) => {
    execFile(arquivo, args, { windowsHide: true, timeout: 60 * 1000, ...opcoes }, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Quem instalou o marketplace pelo GitHub tem "hdl-solucoes" com fonte github no known_marketplaces.json do Claude
 * Code. O settings.json já aponta para a pasta, mas o registro só é corrigido na sessão seguinte; aqui a Central pede
 * ao próprio Claude Code (uma vez) que registre a pasta. Só LÊ o arquivo do Claude; nunca remove nem edita nada
 * dele. Melhor esforço: falha só gera log.
 */
async function migrarMarketplace(deps, pastaApp) {
  const { arquivoConfig, log = {}, localizarClaude: achar = localizarClaude, executar = executarPadrao } = deps;
  try {
    const conhecidos = path.join(path.dirname(arquivoConfig), 'plugins', 'known_marketplaces.json');
    let registro;
    try { registro = JSON.parse(fs.readFileSync(conhecidos, 'utf8').replace(/^\uFEFF/, ''))?.[MARKETPLACE]; } catch { return; }
    if (!ehObjeto(registro)) return;
    const fonte = registro.source;
    if (ehObjeto(fonte) && fonte.source === 'directory' && typeof fonte.path === 'string' && mesmaPasta(fonte.path, pastaApp)) return;
    const chave = `${conhecidos}|${pastaApp}`;
    if (migracoesTentadas.has(chave)) return;
    const exe = achar();
    if (!exe) return;
    if (/["%^&|<>!]/.test(pastaApp) || /["%^&|<>!]/.test(exe)) { log.warn?.('skills: migração do marketplace ignorada (caminho com caracteres especiais)'); return; }
    migracoesTentadas.add(chave);
    if (/\.cmd$/i.test(exe)) {
      const cmd = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
      await executar(cmd, ['/d', '/s', '/c', `""${exe}" plugin marketplace add "${pastaApp}""`], { windowsVerbatimArguments: true });
    } else {
      await executar(exe, ['plugin', 'marketplace', 'add', pastaApp]);
    }
    log.info?.('skills: marketplace da HDL registrado no Claude Code pela pasta da Central');
  } catch (err) {
    log.warn?.(`skills: não foi possível migrar o marketplace do GitHub (${String(err.message).split('\n')[0].slice(0, 120)}); o Claude Code corrige na próxima sessão`);
  }
}

// ------------------------------------------------------------ ciclo
class ErroSkills extends Error {
  constructor(message, status = 0) { super(message); this.status = status; }
}

async function pedir(fetch, cfg, token, caminho) {
  let res;
  try {
    res = await fetch(`${cfg.url}/storage/v1/object/authenticated/central-skills/${caminho}`, {
      headers: { apikey: cfg.chave, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ErroSkills(SEM_ACESSO);
  }
  if (!res.ok) throw new ErroSkills(SEM_ACESSO, res.status);
  return res;
}

/** Lê e confere o atual.json do armazenamento. */
export async function lerManifesto(fetch, cfg, token) {
  const res = await pedir(fetch, cfg, token, `${MARKETPLACE}/atual.json`);
  const texto = await res.text();
  if (texto.length > MANIFESTO_MAX) throw new ErroSkills(SEM_ACESSO);
  let json;
  try { json = JSON.parse(texto); } catch { throw new ErroSkills(SEM_ACESSO); }
  return validarManifesto(json);
}

/** Pacote local em uso, só se estiver íntegro; senão null (será baixado de novo). */
function pacoteLocal(base) {
  const inst = lerInstalado(base, MARKETPLACE);
  if (!inst) return null;
  if (!COMMIT_RE.test(inst.versao)) return { invalido: true }; // há cópia, mas fora do formato
  try {
    const plugins = validarPacoteSkills(inst.pasta);
    let publicadoEm = null;
    try { publicadoEm = JSON.parse(fs.readFileSync(path.join(base, MARKETPLACE, 'instalado.json'), 'utf8')).publicadoEm ?? null; } catch { /* sem data */ }
    return { commit: inst.versao, pasta: inst.pasta, plugins, publicadoEm };
  } catch {
    return { invalido: true }; // há cópia, mas não passa na conferência
  }
}

/**
 * Desliga as skills da HDL: põe false nos plugins do marketplace, tira o marketplace do settings.json e apaga a
 * cópia local. 'concorrente' no settings.json deixa tudo como está (a cópia só sai depois da configuração).
 */
async function suspender(deps, estado) {
  const { base, arquivoConfig, pastaBackups, log = {}, agora = () => new Date() } = deps;
  const resultado = await aplicarConfigClaude(arquivoConfig, { suspender: true }, { pastaBackups, agora });
  if (resultado === 'concorrente') return { estado: 'concorrente' };
  if (!removerInstalado(base, MARKETPLACE)) log.warn?.('skills: sobraram arquivos presos na cópia local; saem na próxima limpeza');
  if (resultado === 'ok') log.info?.(`skills: desligadas (${estado})`);
  if (resultado === 'invalida') {
    log.warn?.('skills: settings.json inválido; nada foi alterado nele');
    return { estado: 'config-invalida', arquivo: arquivoConfig };
  }
  return { estado };
}

/**
 * Um ciclo: baixa o pacote novo (com conta ativa e internet) e liga o Claude Code a ele. Devolve o estado:
 * { estado: 'em-dia', commit, data, aviso? } | 'sem-claude' | 'sem-conta' | 'pendente' | 'suspenso' | 'sem-acesso'
 * | { 'config-invalida', arquivo } | { 'erro', motivo } | 'concorrente'. `primeiraInstalacao: true` quando este
 * ciclo instalou o primeiro pacote.
 *
 * deps: fetch, cfg { url, chave }, comToken(fn(token)), situacaoConta() ('ativa' | 'pendente' | 'inativa' | null para
 * deslogado ou sem internet), base, arquivoConfig, pastaBackups, claudeInstalado() e opcionais: log, agora, baixar
 * (padrão: download de releases.js), tmp, localizarClaude, executar.
 */
export async function sincronizarSkills(deps) {
  const { fetch, cfg, comToken, base, arquivoConfig, pastaBackups, log = {}, agora = () => new Date() } = deps;
  if (!deps.claudeInstalado()) return { estado: 'sem-claude' };

  // cópia local adulterada ou fora da lista permitida: desliga tudo ANTES de qualquer outra coisa; só volta a ligar
  // depois de uma instalação válida
  let local = pacoteLocal(base);
  if (local?.invalido) {
    log.warn?.('skills: a cópia local não passou na conferência; as skills foram desligadas');
    const r = await suspender(deps, 'invalido');
    if (r.estado === 'concorrente') return r;
    local = null;
  }

  const situacao = deps.situacaoConta ? deps.situacaoConta() : (deps.contaAtiva?.() ? 'ativa' : null);
  // a conta saiu da HDL: as skills (arquitetura e procedimentos internos) deixam de ficar no computador
  if (situacao === 'inativa') return suspender(deps, 'sem-acesso');
  if (situacao === 'pendente') return { estado: 'pendente' };

  const primeira = !local;
  let atualizou = false;
  let motivo = null;
  let emergencia = false;
  if (situacao === 'ativa') {
    try {
      const manifesto = await comToken((t) => lerManifesto(fetch, cfg, t));
      // desligamento de emergência publicado pela HDL; volta sozinho quando sair um manifesto com ativo: true
      if (!manifesto.ativo) emergencia = true;
      else if (!local || local.commit !== manifesto.commit) {
        await instalarNovo(deps, manifesto);
        atualizou = true;
        local = pacoteLocal(base);
        if (!local || local.invalido) throw new Error('O pacote instalado não passou na conferência.');
        log.info?.(`skills: versão ${manifesto.commit.slice(0, 7)} instalada (${Math.round(manifesto.tamanho / 1024)} KB)`);
      }
    } catch (err) {
      motivo = err.message;
      log.warn?.(`skills: indisponível (${motivo})`);
    }
  }
  if (emergencia) return suspender(deps, 'suspenso');
  if (!local) return motivo ? { estado: 'erro', motivo } : { estado: 'sem-conta' };

  const resultado = await aplicarConfigClaude(arquivoConfig, { caminho: local.pasta, plugins: local.plugins, desligar: COPIAS_ANTIGAS }, {
    pastaBackups, agora,
    aoGravar: ({ religados }) => log.info?.(`skills: Claude Code configurado (religados: ${religados.join(', ') || 'nenhum'})`),
  });
  if (resultado === 'invalida') {
    log.warn?.('skills: settings.json inválido; nada foi alterado');
    return { estado: 'config-invalida', arquivo: arquivoConfig };
  }
  if (resultado === 'concorrente') return { estado: 'concorrente' };
  await migrarMarketplace(deps, local.pasta);
  const data = local.publicadoEm ?? lerData(base);
  return { estado: 'em-dia', commit: local.commit, data, ...(atualizou && primeira ? { primeiraInstalacao: true } : {}), ...(motivo ? { aviso: motivo } : {}) };
}

function lerData(base) {
  try { return JSON.parse(fs.readFileSync(path.join(base, MARKETPLACE, 'instalado.json'), 'utf8')).instaladoEm ?? null; } catch { return null; }
}

async function instalarNovo(deps, manifesto) {
  const { fetch, cfg, comToken, base, baixar = download, tmp = os.tmpdir() } = deps;
  const dir = fs.mkdtempSync(path.join(tmp, 'central-skills-'));
  try {
    const zip = path.join(dir, `${manifesto.commit}.zip`);
    const release = { url: `${cfg.url}/storage/v1/object/authenticated/central-skills/${manifesto.arquivo}`, sha256: manifesto.sha256, size: manifesto.tamanho };
    try {
      await comToken((t) => baixar(fetch, release, zip, undefined, {
        headers: { apikey: cfg.chave, authorization: `Bearer ${t}` }, algoritmo: 'sha256', formato: 'hex', limite: manifesto.tamanho,
      }).catch((err) => {
        // 401/403/404 do Storage: sem acesso ou ainda não publicado (o download só informa a mensagem)
        const m = /\((\d{3})\)/.exec(err.message);
        if (m) throw new ErroSkills(SEM_ACESSO, Number(m[1]));
        throw err;
      }));
    } catch (err) {
      if (err instanceof ErroSkills) throw err;
      throw new Error(`Não foi possível baixar as skills (${err.message})`);
    }
    if (fs.statSync(zip).size !== manifesto.tamanho) throw new Error('O arquivo baixado não tem o tamanho publicado.');
    await instalarPacote(base, MARKETPLACE, zip, {
      versao: manifesto.commit, appId: null, executavel: EXECUTAVEL, validar: validarPacoteSkills, meta: { publicadoEm: manifesto.publicadoEm },
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
