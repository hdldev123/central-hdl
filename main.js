// Central HDL — loja de aplicativos desktop da HDL Soluções.
//
// Lê o catálogo (catalogo.json no GitHub), descobre a última versão de cada app
// no GitHub Releases, compara com o que está instalado no Windows e instala ou
// atualiza em silêncio. Fica na bandeja e atualiza os apps sozinha.

import { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, shell, net, Notification, safeStorage, clipboard } from 'electron';
import updater from 'electron-updater';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestRelease, latestPackage, download, compareVersions } from './lib/releases.js';
import { installedPrograms, findInstalled, isRunning, hasWindow, kill, runInstaller, runUninstall, registrarAumid, removerAumid } from './lib/windows.js';
import { pastaApps, lerInstalado, instalarPacote, removerInstalado, recuperarTrocas, esperarAte } from './lib/gerenciados.js';
import { validateCatalog } from './lib/catalog.js';
import { appRestrito, temAcesso } from './lib/acesso.js';
import { createLog } from './lib/log.js';
import { entrar, renovar, sair, perfil, cadastrar, rpc, mudancasDeEmail, avisarEmailMigrado, meuPerfil, salvarPerfil } from './lib/conta.js';
import { mural } from './lib/mural.js';
import { sincronizarSkills, claudeInstalado, pastaSkills, arquivoConfigClaude, pastaBackupsClaude } from './lib/skills.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ICON = path.join(HERE, 'icone.png');
const CATALOG_URL = 'https://raw.githubusercontent.com/hdldev123/central-hdl/main/catalogo.json';
const CHECK_EVERY_MS = 30 * 60 * 1000;
const CATALOG_TIMEOUT_MS = 30 * 1000;
const CATALOG_TTL_MS = 5 * 60 * 1000; // o raw.githubusercontent também guarda cache por uns 5 min
const WINDOW_WAIT_MS = 20 * 1000; // ao abrir um app, quanto esperar pela janela dele
const HIDDEN_ARG = '--oculto';
const ICON_TIMEOUT_MS = 15 * 1000;
const APPS = pastaApps(); // apps instalados pela própria Central
const SKILLS = pastaSkills(); // skills da HDL para o Claude Code (%LOCALAPPDATA%\Central HDL\skills)

app.setName('Central HDL');
app.setAppUserModelId('br.hdl.central');
// desenvolvimento apontado para outro Supabase (HDL_SUPABASE_URL): pasta de dados própria, para não
// misturar sessão e cache com a Central instalada (e poder abrir as duas juntas)
if (!app.isPackaged && process.env.HDL_SUPABASE_URL) app.setPath('userData', `${app.getPath('userData')}-dev`);
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const log = createLog(() => app.getPath('logs'));
// "Monitor" só observa: registra o erro sem mudar o que o Electron faz com ele
process.on('uncaughtExceptionMonitor', (err) => log.error(`erro não tratado: ${err?.stack ?? err}`));

let win = null;
let tray = null;
let quitting = false;
const busy = new Map();       // appId -> 'preparando' | 'baixando' | 'instalando' | 'desinstalando'
const notified = new Set();   // avisos já mostrados nesta sessão ("id@versão", "falha:id@versão")
const moverDepois = new Map(); // appId -> quando tentar de novo trazer para a Central, depois de uma falha
const MOVER_FALHA_ESPERA_MS = 6 * 60 * 60 * 1000;

// ------------------------------------------------------------ preferências
const CONFIG_FILE = () => path.join(app.getPath('userData'), 'config.json');
const DEFAULTS = { atualizarSozinho: true, iniciarComWindows: true };
function readConfig() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(CONFIG_FILE(), 'utf8')) }; } catch { return { ...DEFAULTS }; }
}
function writeConfig(next) {
  const cfg = { ...readConfig(), ...next };
  fs.writeFileSync(CONFIG_FILE(), JSON.stringify(cfg, null, 2));
  applyLoginItem(cfg);
  return cfg;
}
function applyLoginItem(cfg) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: cfg.iniciarComWindows, args: [HIDDEN_ARG] });
}

// ------------------------------------------------------------ conta HDL
// O mesmo Supabase do Prosa: quem tem conta no Prosa entra com o mesmo e-mail e senha.
// A chave publicável é pública por natureza; quem protege os dados são as regras do banco.
// Só em desenvolvimento (npm start): HDL_SUPABASE_URL e HDL_SUPABASE_ANON apontam para outro Supabase,
// como o local do Prosa. A Central instalada ignora essas variáveis.
const SUPABASE = !app.isPackaged && process.env.HDL_SUPABASE_URL && process.env.HDL_SUPABASE_ANON
  ? { url: process.env.HDL_SUPABASE_URL.replace(/\/+$/, ''), chave: process.env.HDL_SUPABASE_ANON }
  : {
    url: 'https://uydadfhfqfeapnktwsus.supabase.co',
    chave: 'sb_publishable_ed1TW-T8r7Gx5cWkY89R4w_2nWGSk7g',
  };
const CONTA_FILE = () => path.join(app.getPath('userData'), 'conta.bin');
const RENOVAR_ANTES_MS = 5 * 60 * 1000;
const TENTAR_DE_NOVO_MS = 60 * 1000;
const VER_APROVACAO_MS = 30 * 1000;

let sessao = null;          // { accessToken, refreshToken, expiraEm, email, perfil }
let semConexao = false;     // entrou com a sessão salva sem conseguir falar com o servidor
let renovando = null;       // uma renovação por vez: o Supabase derruba a sessão se o mesmo token for usado duas vezes
let timerRenovar = null;
let timerAprovacao = null;  // conta pendente: confere de tempos em tempos se já foi aprovada
let contaCarregada = null;
let contaBloqueada = false; // o servidor recusou a sessão porque a conta foi bloqueada (vale até a próxima entrada)

const estadoConta = () => (sessao ? { logado: true, semConexao, email: sessao.email, ...sessao.perfil } : { logado: false });

// gravada criptografada pelo Windows (DPAPI); sem isso, a sessão vale só até fechar a Central
function guardarSessao() {
  if (!sessao) return fs.rmSync(CONTA_FILE(), { force: true });
  if (safeStorage.isEncryptionAvailable()) fs.writeFileSync(CONTA_FILE(), safeStorage.encryptString(JSON.stringify(sessao)));
}
function lerSessao() {
  try { return JSON.parse(safeStorage.decryptString(fs.readFileSync(CONTA_FILE()))); } catch { return null; }
}

function mudarConta(nova, { offline = false } = {}) {
  sessao = nova;
  semConexao = offline;
  guardarSessao();
  agendarRenovacao();
  agendarAprovacao();
  send('conta', estadoConta());
}

function agendarAprovacao() {
  clearTimeout(timerAprovacao);
  if (sessao?.perfil?.situacao !== 'pendente') return;
  timerAprovacao = setTimeout(() => atualizarPerfil().catch(agendarAprovacao), VER_APROVACAO_MS);
}

function agendarRenovacao(ms) {
  clearTimeout(timerRenovar);
  if (!sessao) return;
  timerRenovar = setTimeout(() => renovarSessao().catch(() => {}), ms ?? Math.max(30 * 1000, sessao.expiraEm - Date.now() - RENOVAR_ANTES_MS));
}

/** Renova a sessão. Sem internet, mantém a salva e tenta de novo em 1 min; recusada, sai da conta. */
function renovarSessao() {
  renovando ??= (async () => {
    const atual = sessao;
    try {
      const nova = await renovar(net.fetch, SUPABASE, atual.refreshToken);
      const p = await perfil(net.fetch, SUPABASE, nova.accessToken).catch(() => atual.perfil);
      if (sessao === atual) mudarConta({ ...nova, email: nova.email ?? atual.email, perfil: p });
    } catch (err) {
      if (sessao !== atual) return; // saiu da conta enquanto renovava
      if (err.invalida) {
        log.warn(`conta: sessão de ${atual.perfil?.usuario ?? '?'} recusada pelo servidor (${err.message}); voltou para a tela de login`);
        mudarConta(null);
        contaBloqueada = /bloquead/i.test(err.message);
        if (contaBloqueada) atualizarSkills().catch(() => {});
      } else {
        semConexao = true;
        send('conta', estadoConta());
        agendarRenovacao(TENTAR_DE_NOVO_MS);
      }
      throw err;
    } finally {
      renovando = null;
    }
  })();
  return renovando;
}

/** Na abertura: recupera a sessão salva e confere com o servidor (sem internet, entra com ela mesmo assim). */
function carregarConta() {
  contaCarregada ??= (async () => {
    const salva = lerSessao();
    if (!salva?.refreshToken || !salva.perfil) return estadoConta();
    sessao = salva;
    await renovarSessao().catch(() => {});
    return estadoConta();
  })();
  return contaCarregada;
}

async function entrarConta(email, senha) {
  const nova = await entrar(net.fetch, SUPABASE, email, senha);
  let p;
  try {
    p = await perfil(net.fetch, SUPABASE, nova.accessToken);
  } catch (err) {
    await sair(net.fetch, SUPABASE, nova.accessToken).catch(() => {});
    throw err;
  }
  log.info(`conta: ${p.usuario} entrou (${p.situacao}${p.admin ? ', administrador' : ''})`);
  contaBloqueada = false;
  mudarConta({ ...nova, perfil: p });
  atualizarSkills().catch(() => {}); // recebe as skills logo que entra
  return estadoConta();
}

/** Cria a conta com o convite; ela nasce pendente e a Central mostra a espera pela aprovação. */
async function cadastrarConta(dados) {
  const nova = await cadastrar(net.fetch, SUPABASE, dados ?? {});
  const p = await perfil(net.fetch, SUPABASE, nova.accessToken);
  log.info(`conta: ${p.usuario} criou a conta com convite (${p.situacao})`);
  mudarConta({ ...nova, perfil: p });
  return estadoConta();
}

/** Roda fn(token) com um token válido: renova antes se estiver vencendo e tenta de novo uma vez se o servidor recusar. */
async function comToken(fn) {
  if (!sessao) throw new Error('Entre com sua conta HDL.');
  if (sessao.expiraEm - Date.now() < 60 * 1000) await renovarSessao();
  try {
    return await fn(sessao.accessToken);
  } catch (err) {
    if (err.status !== 401 || !sessao) throw err;
    await renovarSessao();
    return fn(sessao.accessToken);
  }
}

/** Relê situação e papel (ex.: a conta pendente foi aprovada). */
async function atualizarPerfil() {
  if (!sessao) return estadoConta();
  const p = await comToken((t) => perfil(net.fetch, SUPABASE, t));
  if (sessao?.perfil?.situacao && sessao.perfil.situacao !== p.situacao) log.info(`conta: ${p.usuario} passou de ${sessao.perfil.situacao} para ${p.situacao}`);
  const aprovada = sessao?.perfil?.situacao !== 'ativa' && p.situacao === 'ativa';
  const mudouSituacao = sessao?.perfil?.situacao !== p.situacao;
  if (sessao) mudarConta({ ...sessao, perfil: p });
  if (aprovada || mudouSituacao) atualizarSkills().catch(() => {});
  return estadoConta();
}

const admin = (nome, args) => comToken((t) => rpc(net.fetch, SUPABASE, t, nome, args));
/** Ação de administração que muda algo: fica no registro (só ids e papel, sem e-mails). */
async function acaoAdmin(nome, args, resumo) {
  const r = await admin(nome, args);
  log.info(`administração: ${sessao?.perfil?.usuario ?? '?'} ${resumo}`);
  return r;
}

async function sairConta() {
  const atual = sessao;
  mudarConta(null);
  if (!atual) return estadoConta();
  log.info(`conta: ${atual.perfil?.usuario ?? '?'} saiu`);
  // com o token vencido o servidor recusaria o logout: renova antes só para encerrar a sessão de vez
  let token = atual.accessToken;
  if (atual.expiraEm - Date.now() < 30 * 1000) token = (await renovar(net.fetch, SUPABASE, atual.refreshToken).catch(() => null))?.accessToken;
  if (token) await sair(net.fetch, SUPABASE, token).catch(() => {}); // sem internet: o servidor descarta quando vencer
  return estadoConta();
}

// ------------------------------------------------------------ catálogo
const CACHE_FILE = () => path.join(app.getPath('userData'), 'catalogo.json');

/** Só as entradas válidas; as inválidas vão para o registro. */
function checkCatalog(raw, origem) {
  const { apps, problemas } = validateCatalog(raw);
  for (const p of problemas) log.warn(`catálogo (${origem}): ${p}; entrada ignorada`);
  return { apps };
}

async function fetchCatalog() {
  try {
    const res = await net.fetch(CATALOG_URL, { cache: 'no-store', signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`GitHub respondeu ${res.status}`);
    const text = await res.text();
    const cat = checkCatalog(JSON.parse(text), 'GitHub');
    fs.writeFileSync(CACHE_FILE(), text);
    return cat;
  } catch (err) {
    log.warn(`catálogo do GitHub indisponível (${err.message}); usando a cópia local`);
  }
  // sem internet ou catálogo inválido: usa a última cópia, ou a que veio no instalador
  for (const f of [CACHE_FILE(), path.join(HERE, 'catalogo.json')]) {
    try { return checkCatalog(JSON.parse(fs.readFileSync(f, 'utf8')), f); } catch { /* próxima */ }
  }
  return { apps: [] };
}

// Guardado em memória por alguns minutos: instalar, abrir e desinstalar não baixam o catálogo de novo.
let catalog = { promise: null, em: 0 };
function loadCatalog({ fresh = false } = {}) {
  if (fresh || !catalog.promise || Date.now() - catalog.em > CATALOG_TTL_MS) {
    catalog = { promise: fetchCatalog(), em: Date.now() };
  }
  return catalog.promise;
}

/** Tags de acesso da conta logada (vazio sem login ou com a conta ainda não ativa). */
const minhasTags = () => (sessao?.perfil?.situacao === 'ativa' ? sessao.perfil.tags ?? [] : []);
/** Regras de acesso do banco ({ [appId]: restrito }); null sem elas (a Central usa o catálogo). */
const minhasRegras = () => sessao?.perfil?.regras ?? null;
/**
 * App livre é de todos; restrito, só de quem tem a tag com o id dele ou o godmod (que o banco só dá a
 * administradores). A Central só esconde: quem garante de verdade é o banco de cada app.
 */
const acessoAoApp = (a) => temAcesso(a, minhasTags(), minhasRegras());
/**
 * Com a Central sem conta (saiu, ou a sessão caiu), quem já tem o app continua abrindo e atualizando,
 * como quando cada app se atualizava sozinho: quem exige a conta é o banco do app.
 */
const acessoAoAppInstalado = (a, instalado) => acessoAoApp(a) || (!sessao && Boolean(instalado));

/** Instalação do app: a da Central (pasta dela) e a antiga (instalador próprio, no registro do Windows). */
const instalacoes = (a, programs) => ({ ger: lerInstalado(APPS, a.id), legado: findInstalled(programs, a.nomeWindows ?? a.nome) });

/**
 * Última versão do app. Pacote (central.yml) é o formato da Central; o instalador antigo só serve
 * para app ainda não instalado por ela, enquanto o app não publica o pacote. Nunca roda o instalador
 * NSIS sobre um app gerenciado: ele recriaria os atalhos. null: versão sendo publicada agora.
 */
async function ultimaVersao(a, gerenciado) {
  const pacote = await latestPackage(net.fetch, a.repo);
  if (pacote) return pacote;
  if (!gerenciado) return latestRelease(net.fetch, a.repo);
  // O publicar cria a release antes de gerar os arquivos e sobe o central.yml por último: sem nenhum
  // dos dois, a versão está saindo agora (alguns minutos). Só com o latest.yml é versão sem pacote.
  const instalador = await latestRelease(net.fetch, a.repo).catch(() => null);
  if (!instalador) return null;
  throw new Error('A última versão ainda não tem o pacote para a Central. Avise a equipe da HDL.');
}

/** Estado de cada app: versão instalada, última publicada, se está aberto. fresh: relê o catálogo do GitHub. */
async function collectState({ fresh = false } = {}) {
  const [catalog, programs] = await Promise.all([loadCatalog({ fresh }), installedPrograms()]);
  const apps = await Promise.all((catalog.apps ?? []).map(async (a) => {
    const { ger, legado } = instalacoes(a, programs);
    const inst = ger || legado;
    const acesso = acessoAoAppInstalado(a, inst);
    // instalação antiga "para todos os usuários": removê-la pede UAC, então só com um clique da pessoa
    const legadoDoUsuario = Boolean(legado && !legado.maquina);
    // sem acesso, só aparece se já estiver instalado (para poder desinstalar)
    if (!acesso && !inst) return null;
    let latest = null;
    let erro = null;
    try { latest = await ultimaVersao(a, ger); } catch (err) {
      erro = err.message;
      log.warn(`${a.id}: não foi possível consultar a última versão (${err.message})`);
    }
    const installed = ger ? ger.versao : (legado ? legado.version ?? '0.0.0' : null);
    return {
      id: a.id,
      nome: a.nome,
      descricao: a.descricao ?? '',
      categoria: a.categoria ?? 'Outros',
      icone: a.icone ?? null,
      tela: a.tela ?? null,
      executavel: a.executavel,
      // cor de destaque da tela de abertura; só aceita #rrggbb
      cor: /^#[0-9a-f]{6}$/i.test(a.cor ?? '') ? a.cor : null,
      instalada: installed,
      ultima: latest ? { versao: latest.version, data: latest.releaseDate, tamanho: latest.size, notas: latest.notesUrl } : null,
      // quem perdeu o acesso não recebe versões novas
      atualizacao: Boolean(acesso && installed && latest && compareVersions(latest.version, installed) > 0),
      gerenciado: Boolean(ger),
      // instalado pelo instalador antigo e já dá para trazer para a Central sozinha
      mover: Boolean(acesso && legadoDoUsuario && !ger && latest?.formato === 'pacote'),
      // só a instalação antiga "para todos os usuários": a atualização automática não mexe nela (pediria UAC)
      soMaquina: Boolean(legado?.maquina && !ger),
      // a instalação antiga sobrou ao lado da cópia da Central (remoção falhou ou o instalador rodou de novo)
      limpar: Boolean(ger && legadoDoUsuario),
      rodando: installed ? await isRunning(a.executavel) : false,
      ocupado: busy.get(a.id) ?? null,
      tag: appRestrito(a, minhasRegras()) ? a.id : null,
      semAcesso: !acesso,
      erro,
    };
  }));
  return apps.filter(Boolean);
}

async function catalogEntry(id) {
  const a = (await loadCatalog()).apps?.find((x) => x.id === id);
  if (!a) throw new Error('App não encontrado no catálogo.');
  return a;
}

const send = (channel, payload) => win?.webContents.send(channel, payload);
const setBusy = (id, status) => {
  if (status) busy.set(id, status); else busy.delete(id);
  send('ocupado', { id, status });
};
/** Marca o app como ocupado antes de qualquer await, para que dois pedidos simultâneos (rotina automática e clique) não passem juntos. */
function reserve(id, status) {
  if (busy.has(id)) throw new Error('Já existe uma operação em andamento para este app.');
  setBusy(id, status);
}

// ------------------------------------------------------------ instalar / atualizar / remover
async function install(id, { fechar = false, segundoPlano = false } = {}) {
  reserve(id, 'preparando');
  let dir = null;
  try {
    const a = await catalogEntry(id);
    const { ger, legado } = instalacoes(a, await installedPrograms());
    if (!acessoAoAppInstalado(a, ger || legado)) throw new Error(`Você não tem acesso ao ${a.nome}. Peça a um administrador da HDL.`);
    if (await isRunning(a.executavel) && !fechar) return { precisaFechar: true };
    setBusy(id, 'baixando');
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-hdl-'));
    const release = await ultimaVersao(a, ger);
    if (!release) throw new Error(`A versão nova do ${a.nome} está sendo publicada agora. Tente de novo em alguns minutos.`);
    log.info(`${id}: instalando a versão ${release.version} (${release.formato})${segundoPlano ? ' (automático)' : ''}`);
    const file = path.join(dir, path.basename(release.file));
    await download(net.fetch, release, file, (got, total) => send('progresso', { id, got, total }));
    setBusy(id, 'instalando');
    // Pode ter sido aberto durante o download (pelo nome do .exe: vale também a cópia antiga).
    // Sem permissão para fechar, fica para depois; fechado agora, é reaberto no fim.
    const aberto = await isRunning(a.executavel);
    if (aberto && !fechar) return { precisaFechar: true };
    if (aberto) await kill(a.executavel);
    let legadoRemovido = null;
    if (release.formato === 'pacote') {
      legadoRemovido = await instalarGerenciado(a, release, file, { podeElevar: !segundoPlano });
    } else {
      try {
        await runInstaller(file);
      } catch (err) {
        if (err.exitCode !== 2) throw err;
        // Abortado pelo script: costuma ser arquivo ainda preso. Fecha de novo, espera e repete;
        // se falhar outra vez e o usuário pediu, abre o instalador com telas para mostrar o motivo.
        log.warn(`${id}: instalador interrompido (código 2); tentando de novo`);
        await kill(a.executavel);
        await new Promise((r) => setTimeout(r, 2000));
        try {
          await runInstaller(file);
        } catch (again) {
          if (segundoPlano || again.exitCode !== 2) throw again;
          await runInstaller(file, { silent: false });
        }
      }
    }
    if (aberto) launch(a).catch((err) => log.warn(`${id}: não foi possível reabrir (${err.message})`));
    log.info(`${id}: versão ${release.version} instalada`);
    return { versao: release.version, legadoRemovido };
  } catch (err) {
    log.error(`${id}: falha ao instalar (${err.message})`);
    throw err;
  } finally {
    setBusy(id, null);
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Instala o pacote na pasta da Central e remove a instalação antiga (atalhos e Aplicativos instalados), se houver. */
async function instalarGerenciado(a, release, file, { podeElevar }) {
  await instalarPacote(APPS, a.id, file, { versao: release.version, appId: release.appId, executavel: a.executavel });
  const removido = await removerLegado(a, { podeElevar }).catch((err) => {
    log.warn(`${a.id}: não foi possível remover a instalação antiga (${err.message}); a verificação de 30 min tenta de novo`);
    return false;
  });
  // depois da remoção do antigo: o desinstalador antigo mexe no AppUserModelID
  await registrarNotificacoes(a, release.appId);
  return removido;
}

const LEGADO_ESPERA_MS = 90 * 1000;

/**
 * Remove a instalação feita pelo instalador próprio do app (atalhos e entrada em Aplicativos instalados).
 * Os dados e o login do app ficam em %APPDATA%\<App>; o desinstalador não mexe neles. Só com o app
 * fechado: o desinstalador antigo fecha processos pelo nome do .exe, inclusive a cópia da Central.
 * A de "todos os usuários" pede UAC: só com `podeElevar` (a pessoa clicou). true se não sobrou nada.
 */
async function removerLegado(a, { podeElevar = false } = {}) {
  const nome = a.nomeWindows ?? a.nome;
  const legado = findInstalled(await installedPrograms(), nome);
  if (!legado) return true;
  if (legado.maquina && !podeElevar) {
    log.info(`${a.id}: instalação antiga é de todos os usuários (pede UAC); fica até a pessoa atualizar ou desinstalar pela Central`);
    return false;
  }
  if (!legado.uninstall) throw new Error('O Windows não informou como desinstalar a instalação antiga.');
  await runUninstall(legado.uninstall);
  // O desinstalador NSIS se copia para a pasta temporária e o processo original termina antes de
  // acabar; a entrada em Aplicativos instalados é a última coisa que ele apaga.
  const removida = await esperarAte(async () => !findInstalled(await installedPrograms(), nome), { ms: LEGADO_ESPERA_MS, intervalo: 1000 });
  if (!removida) throw new Error('o desinstalador antigo não terminou a tempo');
  log.info(`${a.id}: instalação antiga removida (atalhos e entrada em Aplicativos instalados)`);
  return true;
}

/** Sem atalho no menu Iniciar, as notificações do app dependem do AppUserModelID registrado. */
async function registrarNotificacoes(a, appId) {
  if (!appId) return;
  try {
    await registrarAumid(appId, a.nome, await baixarIcone(a));
  } catch (err) {
    log.warn(`${a.id}: não foi possível registrar as notificações (${err.message})`);
  }
}

/** Tira a instalação antiga que sobrou ao lado da cópia da Central, sem reinstalar. Nunca com o app aberto. */
async function limparLegado(a) {
  reserve(a.id, 'preparando');
  try {
    if (await isRunning(a.executavel)) return;
    if (await removerLegado(a)) await registrarNotificacoes(a, lerInstalado(APPS, a.id)?.appId);
  } finally {
    setBusy(a.id, null);
  }
}

/** Guarda o ícone do catálogo para as notificações do app; sem conseguir baixar, usa o que já existir. */
async function baixarIcone(a) {
  const destino = path.join(APPS, a.id, 'icone.png');
  if (a.icone) {
    try {
      const res = await net.fetch(a.icone, { signal: AbortSignal.timeout(ICON_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`respondeu ${res.status}`);
      fs.writeFileSync(destino, Buffer.from(await res.arrayBuffer()));
    } catch (err) {
      log.warn(`${a.id}: não foi possível baixar o ícone (${err.message})`);
    }
  }
  return fs.existsSync(destino) ? destino : null;
}

async function installedEntry(a) {
  const inst = findInstalled(await installedPrograms(), a.nomeWindows ?? a.nome);
  if (!inst) throw new Error(`${a.nome} não está instalado.`);
  return inst;
}

/**
 * Abre o app e espera a janela dele aparecer. `etapa` recebe cada passo
 * (verificando, iniciando, aguardando) para a tela de abertura mostrar.
 * Sem janela no prazo (app que abre na bandeja ou demorou), resolve com { janela: false }.
 */
async function launch(a, etapa = () => {}) {
  etapa('verificando');
  const ger = lerInstalado(APPS, a.id);
  const pasta = ger ? ger.pasta : ((await installedEntry(a)).location ?? path.join(process.env.LOCALAPPDATA ?? '', 'Programs', a.nome));
  const exe = path.join(pasta, a.executavel);
  if (!fs.existsSync(exe)) throw new Error(`Não encontrei ${a.executavel}. Reinstale o app.`);
  etapa('iniciando');
  const err = await shell.openPath(exe);
  if (err) throw new Error(err);
  etapa('aguardando');
  const limite = Date.now() + WINDOW_WAIT_MS;
  while (Date.now() < limite) {
    if (await hasWindow(a.executavel)) return { janela: true };
    await new Promise((r) => setTimeout(r, 400));
  }
  return { janela: false };
}

async function uninstall(id) {
  reserve(id, 'desinstalando');
  try {
    const a = await catalogEntry(id);
    const { ger, legado } = instalacoes(a, await installedPrograms());
    if (!ger && !legado) throw new Error(`${a.nome} não está instalado.`);
    if (await isRunning(a.executavel)) await kill(a.executavel);
    // A antiga primeiro: se ela falhar (ou a pessoa recusar o UAC), a cópia da Central fica, senão a
    // rotina de 30 min veria só a antiga e traria o app de volta sozinha.
    if (legado) {
      try {
        await removerLegado(a, { podeElevar: true });
      } catch (err) {
        throw new Error(`Não foi possível remover a instalação antiga do ${a.nome} (${err.message}).`);
      }
    }
    if (ger) {
      if (!removerInstalado(APPS, id)) log.warn(`${id}: sobraram arquivos presos na pasta do app; saem na próxima instalação`);
      if (ger.appId) await removerAumid(ger.appId);
    }
    log.info(`${id}: desinstalado`);
  } catch (err) {
    log.error(`${id}: falha ao desinstalar (${err.message})`);
    throw err;
  } finally {
    setBusy(id, null);
  }
}

// ------------------------------------------------------------ skills da HDL no Claude Code
// Só na Central instalada (ou em desenvolvimento com HDL_SKILLS=1): não mexe no Claude Code de quem desenvolve a Central.
const SKILLS_LIGADAS = app.isPackaged || process.env.HDL_SKILLS === '1';
let estadoSkills = { estado: SKILLS_LIGADAS ? 'verificando' : 'desligado' };
let sincronizandoSkills = false;
let skillsPendente = false; // pedido que chegou no meio de um ciclo: roda de novo quando ele terminar

/**
 * Situação da conta para as skills: 'ativa', 'pendente', 'inativa' (recusada, removida ou bloqueada pela HDL)
 * ou null (deslogada ou sem internet: segue com o pacote que já está no computador).
 */
function situacaoParaSkills() {
  if (!sessao) return contaBloqueada ? 'inativa' : null;
  if (semConexao) return null;
  const s = sessao.perfil?.situacao;
  // convidado (guest) e papel desconhecido não recebem as skills: elas trazem arquitetura e procedimentos internos
  if (s === 'ativa') return ['owner', 'admin', 'member'].includes(sessao.perfil?.papel) ? 'ativa' : 'inativa';
  if (s === 'pendente') return 'pendente';
  return s === 'recusada' || s === 'removida' ? 'inativa' : null;
}

async function atualizarSkills() {
  if (!SKILLS_LIGADAS) return;
  if (sincronizandoSkills) { skillsPendente = true; return; }
  sincronizandoSkills = true;
  try {
    await carregarConta();
    const novo = await sincronizarSkills({
      fetch: net.fetch, cfg: SUPABASE, comToken, log,
      situacaoConta: situacaoParaSkills,
      base: SKILLS, arquivoConfig: arquivoConfigClaude(), pastaBackups: pastaBackupsClaude(),
      claudeInstalado: () => claudeInstalado(),
    });
    if (novo.primeiraInstalacao) notify('Skills da HDL prontas no Claude Code', 'Reinicie o Claude Code para usá-las.');
    const { primeiraInstalacao, ...estado } = novo;
    if (JSON.stringify(estado) !== JSON.stringify(estadoSkills)) {
      estadoSkills = estado;
      send('skills', estadoSkills);
    }
  } catch (err) {
    log.warn(`skills: indisponível (${err.message})`);
    estadoSkills = { estado: 'erro', motivo: err.message };
    send('skills', estadoSkills);
  } finally {
    sincronizandoSkills = false;
    if (skillsPendente) {
      skillsPendente = false;
      atualizarSkills().catch(() => {});
    }
  }
}

// ------------------------------------------------------------ rotina em segundo plano
let checking = false;
async function backgroundCheck() {
  if (checking) return;
  checking = true;
  try {
    // relê situação e tags: o que um administrador mudar chega aqui em até 30 min
    if (sessao && !semConexao) await atualizarPerfil().catch(() => {});
    // as skills nunca atrasam nem bloqueiam a atualização dos apps
    atualizarSkills().catch(() => {});
    const apps = await collectState({ fresh: true });
    send('estado', apps);
    const pending = apps.filter((a) => a.atualizacao);
    updateTray(pending.length);
    log.info(`verificação: ${apps.length} app(s), ${pending.length} com atualização${pending.length ? ` (${pending.map((a) => `${a.id} ${a.ultima.versao}`).join(', ')})` : ''}`);
    const auto = readConfig().atualizarSozinho;
    const movidos = []; // { nome, removido }: vieram do instalador antigo para a pasta da Central
    for (const a of pending) {
      // Apps abertos não são interrompidos: só avisa. A instalação antiga de todos os usuários também
      // fica: ela se atualiza sozinha e removê-la pediria UAC sem a pessoa ter clicado.
      if (auto && !a.rodando && !a.soMaquina && !busy.has(a.id)) {
        try {
          const r = await install(a.id, { segundoPlano: true });
          if (r.precisaFechar) continue; // foi aberto enquanto procurávamos
          if (a.mover) movidos.push({ nome: a.nome, removido: r.legadoRemovido });
          else notify(`${a.nome} atualizado`, `Versão ${r.versao} instalada.`);
        } catch (err) {
          // tenta de novo na próxima verificação, mas avisa só uma vez por versão
          notifyOnce(`falha:${a.id}@${a.ultima.versao}`, `Não foi possível atualizar ${a.nome}`, err.message);
        }
        continue;
      }
      notifyOnce(`${a.id}@${a.ultima.versao}`, `Atualização do ${a.nome}`, `A versão ${a.ultima.versao} está disponível. Abra a Central HDL para atualizar.`);
    }
    // Instalado pelo instalador antigo e já com pacote: traz para a Central na mesma versão (não é
    // atualização, então vale mesmo com "atualizar sozinho" desligado). Os com versão nova já migram acima.
    const mover = apps.filter((x) => x.mover && !x.atualizacao && !x.rodando && !busy.has(x.id) && !(moverDepois.get(x.id) > Date.now()));
    for (const a of mover) {
      try {
        const r = await install(a.id, { segundoPlano: true });
        if (r.precisaFechar) continue;
        moverDepois.delete(a.id);
        movidos.push({ nome: a.nome, removido: r.legadoRemovido });
      } catch (err) {
        // cada tentativa baixa o pacote inteiro: espaça as tentativas e avisa uma vez por versão
        moverDepois.set(a.id, Date.now() + MOVER_FALHA_ESPERA_MS);
        notifyOnce(`falha-mover:${a.id}@${a.ultima?.versao}`, `Não foi possível trazer o ${a.nome} para a Central`, err.message);
      }
    }
    if (movidos.length) {
      const nomes = movidos.map((m) => m.nome);
      const lista = nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes.at(-1)}` : nomes[0];
      const atalhos = movidos.every((m) => m.removido) ? ' Os atalhos antigos foram removidos.' : '';
      notify('Apps reunidos na Central HDL', `${lista} agora ${nomes.length > 1 ? 'abrem' : 'abre'} pela Central.${atalhos}`);
    }
    const sobras = apps.filter((x) => x.limpar && !x.rodando && !busy.has(x.id));
    for (const a of sobras) await limparLegado(a).catch(() => {});
    if (pending.length || movidos.length || sobras.length) send('estado', await collectState());
  } catch (err) {
    log.error(`verificação em segundo plano falhou (${err.message})`);
  } finally {
    checking = false;
  }
}

function notify(title, body) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON });
  n.on('click', show);
  n.show();
}
function notifyOnce(key, title, body) {
  if (notified.has(key)) return;
  notified.add(key);
  notify(title, body);
}

// ------------------------------------------------------------ atualização da própria Central
// estado: ocioso | verificando | baixando | pronta | em-dia | erro | indisponivel (fora do instalador)
let selfStatus = { estado: app.isPackaged ? 'ocioso' : 'indisponivel' };
function setSelfStatus(next) {
  // com a versão nova já baixada, só um reinício muda o estado
  if (selfStatus.estado === 'pronta' && next.estado !== 'pronta') return;
  selfStatus = next;
  send('central-status', selfStatus);
}
function setupSelfUpdate() {
  if (!app.isPackaged) return;
  const { autoUpdater } = updater;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => setSelfStatus({ estado: 'verificando' }));
  autoUpdater.on('update-available', ({ version }) => setSelfStatus({ estado: 'baixando', versao: version, progresso: 0 }));
  autoUpdater.on('update-not-available', () => setSelfStatus({ estado: 'em-dia', verificadoEm: Date.now() }));
  autoUpdater.on('download-progress', ({ percent }) =>
    setSelfStatus({ ...selfStatus, estado: 'baixando', progresso: Math.round(percent ?? 0) }));
  autoUpdater.on('update-downloaded', ({ version }) => {
    log.info(`Central: versão ${version} baixada, instala ao reiniciar`);
    setSelfStatus({ estado: 'pronta', versao: version });
    notify('Atualização da Central HDL', `A versão ${version} está pronta. Reinicie a Central para instalar.`);
  });
  autoUpdater.on('error', (err) => {
    log.error(`Central: falha na autoatualização (${err?.message ?? err})`);
    setSelfStatus({ estado: 'erro', erro: 'Não foi possível procurar a atualização. Verifique a internet e tente de novo.' });
  });
  checkSelfUpdate();
  setInterval(checkSelfUpdate, CHECK_EVERY_MS * 4);
}
/** Procura versão nova da Central (baixa sozinha se houver). */
async function checkSelfUpdate() {
  if (!app.isPackaged) return selfStatus;
  if (['verificando', 'baixando', 'pronta'].includes(selfStatus.estado)) return selfStatus;
  await updater.autoUpdater.checkForUpdates().catch(() => {}); // erros chegam pelo evento 'error'
  return selfStatus;
}
function restartToUpdate() {
  if (selfStatus.estado !== 'pronta') throw new Error('Ainda não há uma atualização da Central pronta para instalar.');
  quitting = true;
  updater.autoUpdater.quitAndInstall(true, true);
}

// ------------------------------------------------------------ janela e bandeja
const FUNDO = '#0c4a48'; // o verde de fundo da interface (--fundo em ui/styles.css)

function createWindow({ hidden = false } = {}) {
  win = new BrowserWindow({
    width: 1080,
    height: 720,
    minWidth: 760,
    minHeight: 520,
    show: false,
    title: 'Central HDL',
    icon: ICON,
    // sem a barra do Windows: os botões de minimizar, maximizar e fechar ficam no cabeçalho da interface
    // (52 px, a altura de .cabecalho em ui/styles.css), que também é por onde se arrasta a janela
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: FUNDO, symbolColor: '#ffffff', height: 52 },
    backgroundColor: FUNDO,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(HERE, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  if (!hidden) win.once('ready-to-show', () => win.show());
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide(); // continua na bandeja cuidando das atualizações
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(HERE, 'ui', 'index.html'));
}

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function updateTray(pending) {
  tray?.setToolTip(pending ? `Central HDL — ${pending} atualização(ões)` : 'Central HDL');
}

function buildTray() {
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
  tray.setToolTip('Central HDL');
  tray.on('click', show);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir a Central HDL', click: show },
    { label: 'Procurar atualizações', click: () => { backgroundCheck(); checkSelfUpdate(); } },
    { label: 'Atualizar a Central HDL', click: () => (selfStatus.estado === 'pronta' ? restartToUpdate() : (show(), checkSelfUpdate())) },
    { type: 'separator' },
    { label: 'Sair', click: () => { quitting = true; app.quit(); } },
  ]));
}

// ------------------------------------------------------------ IPC
const handle = (channel, fn) => ipcMain.handle(channel, async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; } catch (err) { return { ok: false, erro: err.message }; }
});
handle('estado', async (opts) => {
  // "Procurar atualizações" também relê as tags da conta
  if (opts?.atualizar && sessao && !semConexao) await atualizarPerfil().catch(() => {});
  return collectState({ fresh: Boolean(opts?.atualizar) });
});
handle('instalar', (id, opts) => install(String(id), opts ?? {}));
handle('abrir', async (id) => {
  const a = await catalogEntry(String(id));
  return launch(a, (etapa) => send('abrindo', { id: a.id, etapa }));
});
handle('desinstalar', (id) => uninstall(String(id)));
handle('config', () => readConfig());
handle('salvar-config', (cfg) => writeConfig({
  atualizarSozinho: Boolean(cfg?.atualizarSozinho),
  iniciarComWindows: Boolean(cfg?.iniciarComWindows),
}));
handle('central', () => ({ versao: app.getVersion(), status: selfStatus }));
handle('verificar-central', () => checkSelfUpdate());
handle('reiniciar-central', () => restartToUpdate());
handle('abrir-registros', async () => {
  const err = await shell.openPath(log.pasta());
  if (err) throw new Error(err);
});
handle('conta', () => carregarConta());
handle('entrar', (email, senha) => entrarConta(String(email ?? ''), String(senha ?? '')));
handle('sair-conta', () => sairConta());
handle('cadastrar', (dados) => cadastrarConta({
  email: String(dados?.email ?? ''), codigo: String(dados?.codigo ?? ''), usuario: String(dados?.usuario ?? ''),
  nome: String(dados?.nome ?? ''), sobrenome: String(dados?.sobrenome ?? ''), senha: String(dados?.senha ?? ''),
}));
handle('verificar-conta', () => atualizarPerfil());
// perfil unificado: a própria pessoa lê e edita; o nome novo vale na hora para a Central e para os apps
handle('meu-perfil', () => comToken((t) => meuPerfil(net.fetch, SUPABASE, t)));
handle('salvar-perfil', async (dados) => {
  const p = await comToken((t) => salvarPerfil(net.fetch, SUPABASE, t, {
    nome: String(dados?.nome ?? ''), sobrenome: String(dados?.sobrenome ?? ''), nascimento: String(dados?.nascimento ?? ''),
    bio: String(dados?.bio ?? ''), exibirContato: dados?.exibirContato === true,
  }));
  log.info(`conta: ${sessao?.perfil?.usuario ?? '?'} atualizou o perfil`);
  await atualizarPerfil().catch(() => {}); // nome no menu da conta e "perfil completo"
  return p;
});
// Mural HDL: a ação vem de uma lista fechada (lib/mural.js); quem libera ou nega é o banco
handle('mural', async (acao, args) => {
  const r = await comToken((t) => mural(net.fetch, SUPABASE, t, String(acao ?? ''), args));
  // ao conceder um acesso, a tag nova também libera o app no catálogo
  if (acao === 'decidirAcesso' || acao === 'pedirAcesso') atualizarPerfil().catch(() => {});
  return r;
});
// administração: o banco confere de novo (proprietário ou administrador da organização HDL)
const APP_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const PAPEIS = ['owner', 'admin', 'member', 'guest'];
const soAdmin = () => {
  if (sessao?.perfil?.situacao !== 'ativa' || !sessao.perfil.admin) throw new Error('Só administradores e proprietários da HDL podem fazer isso.');
};
/** Migrar e-mail de login é só do proprietário (o banco confere de novo). */
const soDono = () => {
  soAdmin();
  if (sessao.perfil.papel !== 'owner') throw new Error('Só proprietários da HDL podem migrar e-mails.');
};
const idDe = (v) => {
  const n = Number(v);
  if (typeof v === 'boolean' || v === null || !Number.isSafeInteger(n) || n <= 0) throw new Error('Pessoa inválida.');
  return n;
};
const appDe = (v) => {
  if (typeof v !== 'string' || !APP_RE.test(v) || v === 'godmod') throw new Error('App inválido.');
  return v;
};
const papelDe = (v, validos = PAPEIS) => {
  if (!validos.includes(v)) throw new Error('Cargo inválido.');
  return v;
};
/** Administração: recusa quem não é administrador antes de falar com o banco. */
const handleAdmin = (channel, fn) => handle(channel, (...args) => { soAdmin(); return fn(...args); });
/** Depois de mudar acessos ou cargos, a própria conta pode ter mudado (tags, papel): relê e avisa a janela. */
async function aposMudarAcessos() {
  await atualizarPerfil().catch(() => {});
  const apps = await collectState().catch(() => null); // a ação já deu certo: falha ao reler não vira erro
  if (apps) send('estado', apps);
}

handleAdmin('pessoas', async () => {
  const [pendentes, membros, convites, inativos, { apps = [] }] = await Promise.all([
    admin('list_pending_accounts'), admin('list_hdl_members'), admin('list_account_invites'),
    // banco ainda sem a migração das contas inativas: o resto da aba continua funcionando
    admin('list_inactive_accounts').catch((err) => { log.warn(`pessoas: contas inativas indisponíveis (${err.message})`); return null; }),
    loadCatalog(),
  ]);
  const regras = minhasRegras();
  return {
    pendentes: pendentes?.accounts ?? [],
    membros: membros?.members ?? [],
    convites: convites?.invites ?? [],
    inativos: inativos?.accounts ?? [],
    apps: apps.map((a) => ({ id: a.id, nome: a.nome, icone: a.icone ?? null, restrito: appRestrito(a, regras), noBanco: typeof regras?.[a.id] === 'boolean' })),
    eu: { id: sessao?.perfil?.id ?? null, papel: sessao?.perfil?.papel ?? null },
  };
});
const listaDeTags = (tags) => (Array.isArray(tags) ? tags.map(String).slice(0, 50) : []);
handleAdmin('convidar', (email, papel, tags) => acaoAdmin('create_account_invite',
  { p_email: String(email ?? ''), p_role: String(papel ?? 'member'), p_tags: listaDeTags(tags) },
  `criou um convite (${papel}${listaDeTags(tags).length ? `, tags: ${listaDeTags(tags).join(', ')}` : ''})`));
handleAdmin('definir-tags', async (id, tags) => {
  const r = await acaoAdmin('set_account_tags', { p_user: idDe(id), p_tags: listaDeTags(tags) },
    `definiu as tags da conta ${id}: ${listaDeTags(tags).join(', ') || '(nenhuma)'}`);
  await aposMudarAcessos();
  return r;
});
handleAdmin('revogar-convite', (id) => acaoAdmin('revoke_account_invite', { p_invite: idDe(id) }, `revogou o convite ${id}`));
handleAdmin('aprovar', (id) => acaoAdmin('approve_account', { p_user: idDe(id) }, `aprovou a conta ${id}`));
handleAdmin('recusar', (id) => acaoAdmin('reject_account', { p_user: idDe(id) }, `recusou a conta ${id}`));
handleAdmin('definir-cargo', async (id, papel) => {
  const r = await acaoAdmin('hdl_set_role', { p_user: idDe(id), p_role: papelDe(papel) }, `mudou o cargo da conta ${id} para ${papel}`);
  await aposMudarAcessos();
  return r;
});
handleAdmin('remover-membro', async (id) => {
  const r = await acaoAdmin('hdl_remove_member', { p_user: idDe(id) }, `removeu a conta ${id} da HDL`);
  await aposMudarAcessos();
  return r;
});
handleAdmin('reativar', async (id, papel) => {
  const r = await acaoAdmin('hdl_reactivate', { p_user: idDe(id), p_role: papelDe(papel, ['admin', 'member', 'guest']) }, `reativou a conta ${id} como ${papel}`);
  await aposMudarAcessos();
  return r;
});
handleAdmin('regra-app', async (appId, restrito) => {
  if (typeof restrito !== 'boolean') throw new Error('Diga se o app é livre ou restrito.');
  const r = await acaoAdmin('set_app_rule', { p_app: appDe(appId), p_restricted: restrito }, `deixou o app ${appId} ${restrito ? 'restrito' : 'livre para todos'}`);
  await aposMudarAcessos();
  return r;
});
handleAdmin('acesso-app', async (appId, ids) => {
  if (!Array.isArray(ids) || ids.length > 500) throw new Error('Lista de pessoas inválida.');
  const lista = [...new Set(ids.map(idDe))];
  const r = await acaoAdmin('set_app_members', { p_app: appDe(appId), p_users: lista }, `definiu quem acessa o app ${appId}: ${lista.length} pessoa(s)`);
  await aposMudarAcessos();
  return r;
});
handle('migrar-emails', async (lista) => {
  soDono();
  const mudancas = mudancasDeEmail(lista);
  let r;
  try {
    // o registro leva só os ids e a quantidade, nunca os e-mails
    r = await acaoAdmin('hdl_change_emails', { p_changes: mudancas }, `migrou o e-mail de ${mudancas.length} conta(s): ${mudancas.map((m) => m.user).join(', ')}`);
  } catch (err) {
    // só a função ausente: o banco também responde 404 em recusas próprias (ex.: conta fora da HDL)
    if (/PGRST202|could not find the function/i.test(err.message)) {
      throw new Error('O banco da HDL ainda não tem a migração de e-mails (20261208120000_migracao_email). Peça para aplicá-la no Supabase.');
    }
    throw err;
  }
  // aviso por e-mail: melhor esforço, a migração já valeu e uma falha aqui nunca vira erro
  let aviso;
  if (r?.changed > 0) {
    try {
      aviso = await comToken((t) => avisarEmailMigrado(net.fetch, SUPABASE, t));
      log.info(`aviso de e-mail migrado: ${aviso.enviados} enviado(s), ${aviso.falhas.length} falha(s)`);
    } catch (err) {
      const msg = err?.status === 404 || /not found|function.*not/i.test(err?.message ?? '')
        ? 'O aviso por e-mail ainda não está ativo no servidor da HDL.'
        : (err?.message || 'Erro desconhecido.');
      aviso = { erro: msg };
      log.warn(`aviso de e-mail migrado não enviado: ${msg}`);
    }
  }
  await aposMudarAcessos(); // o próprio dono pode ter migrado o próprio e-mail
  return { ...r, aviso };
});
handle('skills', () => estadoSkills);
handle('copiar', (texto) => clipboard.writeText(String(texto ?? '').slice(0, 4000)));

// ------------------------------------------------------------ ciclo de vida
app.on('second-instance', show);
app.whenReady().then(() => {
  log.info(`Central ${app.getVersion()} iniciada${process.argv.includes(HIDDEN_ARG) ? ' com o Windows' : ''}`);
  // antes de qualquer leitura de estado: nenhuma instalação está em andamento agora
  recuperarTrocas(SKILLS); // a pasta das skills tem de existir inteira: o Claude Code a lê a cada sessão
  const recuperados = recuperarTrocas(APPS);
  if (recuperados.length) log.warn(`troca de versão interrompida; versão em uso recuperada: ${recuperados.join(', ')}`);
  applyLoginItem(readConfig());
  buildTray();
  createWindow({ hidden: process.argv.includes(HIDDEN_ARG) });
  setupSelfUpdate();
  setTimeout(backgroundCheck, 5000);
  setInterval(backgroundCheck, CHECK_EVERY_MS);
});
app.on('window-all-closed', () => {
  if (quitting) app.quit();
});
app.on('before-quit', () => { quitting = true; });
