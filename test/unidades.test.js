import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseLatestYml, compareVersions, download, latestRelease, latestPackage } from '../lib/releases.js';
import { parseRegistry, findInstalled, folderOf, chaveAumid, programaDoRegistro } from '../lib/windows.js';
import { entrar, renovar, perfil, sair, cadastrar, mudancasDeEmail, avisarEmailMigrado, idade, dadosDoPerfil, perfilDe, meuPerfil, salvarPerfil } from '../lib/conta.js';
import { lerInstalado, instalarPacote, removerInstalado, recuperarTrocas, esperarAte } from '../lib/gerenciados.js';
import { validateCatalog } from '../lib/catalog.js';
import { createLog } from '../lib/log.js';
import { appRestrito, temAcesso } from '../lib/acesso.js';
import { chamadaDoMural, mural, TIPOS_ELOGIO } from '../lib/mural.js';

test('latest.yml do electron-builder', () => {
  const yml = [
    'version: 0.4.0',
    'files:',
    '  - url: Prosa-Setup-0.4.0.exe',
    '    sha512: AAAfiles==',
    '    size: 121705106',
    'path: Prosa-Setup-0.4.0.exe',
    'sha512: BBBtopo==',
    "releaseDate: '2026-10-25T12:00:00.000Z'",
    '',
  ].join('\r\n');
  assert.deepEqual(parseLatestYml(yml), {
    version: '0.4.0', file: 'Prosa-Setup-0.4.0.exe', sha512: 'BBBtopo==', size: 121705106, releaseDate: '2026-10-25T12:00:00.000Z', appId: null,
  });
  assert.throws(() => parseLatestYml('version: 1.0.0'), /incompleto/);
});

test('comparação de versões', () => {
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('1.0.0', '1.0'), 0);
  assert.equal(compareVersions('v1.2.3', '1.2.4'), -1);
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-beta.1'), 1);
});

test('registro do Windows: apps instalados', () => {
  const out = [
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\5f1c-guid',
    '    DisplayName    REG_SZ    Prosa 0.3.0',
    '    DisplayVersion    REG_SZ    0.3.0',
    '    InstallLocation    REG_SZ    C:\\Users\\x\\AppData\\Local\\Programs\\Prosa',
    '    QuietUninstallString    REG_SZ    "C:\\Users\\x\\AppData\\Local\\Programs\\Prosa\\Uninstall Prosa.exe" /currentuser /S',
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SemNome',
    '    NoModify    REG_DWORD    0x1',
    '',
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Outro',
    '    DisplayName    REG_SZ    Prosador Pro',
  ].join('\r\n');
  const entries = parseRegistry(out);
  assert.equal(entries.length, 2);
  const programs = entries.map((e) => ({ displayName: e.values.DisplayName, version: e.values.DisplayVersion }));
  assert.equal(findInstalled(programs, 'Prosa')?.version, '0.3.0');
  assert.equal(findInstalled(programs, 'Prosa Beta'), null);
  // outro programa que só começa com o mesmo nome não é confundido com o app
  const outros = [{ displayName: 'Prosa Editor 2.0', version: '2.0' }, { displayName: 'Prosa', version: '1.0.0' }];
  assert.equal(findInstalled(outros, 'Prosa')?.version, '1.0.0');
  assert.equal(findInstalled([{ displayName: 'Prosa Editor 2.0' }], 'Prosa'), null);
  assert.equal(findInstalled([{ displayName: 'Prosa 1.2.0-beta.1', version: '1.2.0-beta.1' }], 'Prosa')?.version, '1.2.0-beta.1');
  assert.match(entries[0].values.QuietUninstallString, /Uninstall Prosa\.exe" \/currentuser \/S$/);
  assert.equal(folderOf('"C:\\Users\\x\\Programs\\Prosa\\Uninstall Prosa.exe" /currentuser'), 'C:\\Users\\x\\Programs\\Prosa');
  assert.equal(folderOf(''), null);
  // do usuário (HKCU) a Central remove sozinha; de todos os usuários (HKLM) pede UAC
  assert.equal(programaDoRegistro(entries[0]).maquina, false);
  assert.equal(programaDoRegistro(entries[0]).uninstall, entries[0].values.QuietUninstallString);
  const maquina = parseRegistry([
    'HKEY_LOCAL_MACHINE\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\guid',
    '    DisplayName    REG_SZ    Fluxo 1.2.0',
    '    UninstallString    REG_SZ    "C:\\Program Files\\Fluxo\\Uninstall Fluxo.exe" /allusers',
  ].join('\r\n'))[0];
  assert.deepEqual(programaDoRegistro(maquina), {
    displayName: 'Fluxo 1.2.0', version: null, location: 'C:\\Program Files\\Fluxo',
    uninstall: '"C:\\Program Files\\Fluxo\\Uninstall Fluxo.exe" /allusers /S', maquina: true,
  });
});

test('download confere o SHA-512 e apaga arquivo adulterado', async () => {
  const body = Buffer.from('instalador de teste');
  const sha512 = crypto.createHash('sha512').update(body).digest('base64');
  const fakeFetch = async () => new Response(body, { headers: { 'content-length': String(body.length) } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  try {
    const ok = path.join(dir, 'ok.exe');
    let last = null;
    await download(fakeFetch, { url: 'x', sha512 }, ok, (got, total) => { last = [got, total]; });
    assert.deepEqual(fs.readFileSync(ok), body);
    assert.deepEqual(last, [body.length, body.length]);
    const bad = path.join(dir, 'ruim.exe');
    await assert.rejects(download(fakeFetch, { url: 'x', sha512: 'outro' }, bad), /SHA-512/);
    assert.equal(fs.existsSync(bad), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('conta HDL: entrar, renovar, perfil e mensagens de erro', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'anon' };
  const chamadas = [];
  const resposta = (status, corpo) => async (url, init) => {
    chamadas.push({ url, init });
    return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status });
  };

  const ok = { access_token: 'a1', refresh_token: 'r1', expires_at: 2000000000, user: { email: 'ana@hdl.com' } };
  const s = await entrar(resposta(200, ok), cfg, ' ana@hdl.com ', 'segredo');
  assert.deepEqual(s, { accessToken: 'a1', refreshToken: 'r1', expiraEm: 2000000000000, email: 'ana@hdl.com' });
  assert.match(chamadas[0].url, /\/auth\/v1\/token\?grant_type=password$/);
  assert.equal(chamadas[0].init.headers.apikey, 'anon');
  assert.deepEqual(JSON.parse(chamadas[0].init.body), { email: 'ana@hdl.com', password: 'segredo' });

  // os dois formatos de erro do Supabase
  await assert.rejects(entrar(resposta(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' }), cfg, 'a@b', 'x'), /E-mail ou senha incorretos/);
  await assert.rejects(entrar(resposta(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }), cfg, 'a@b', 'x'), /E-mail ou senha incorretos/);
  await assert.rejects(entrar(resposta(200, ok), cfg, '', 'x'), /Informe o e-mail/);

  // renovar: recusa do servidor invalida a sessão; falta de rede não
  const recusa = await renovar(resposta(400, { error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' }), cfg, 'r1').catch((e) => e);
  assert.equal(recusa.invalida, true);
  const offline = await renovar(async () => { throw new TypeError('fetch failed'); }, cfg, 'r1').catch((e) => e);
  assert.equal(offline.semConexao, true);
  assert.equal(offline.invalida, false);
  const fora = await renovar(resposta(503, {}), cfg, 'r1').catch((e) => e);
  assert.equal(fora.semConexao, true);

  // perfil (account_status): só os campos usados, cor validada, situação e papel em português
  const p = await perfil(resposta(200, { id: 7, username: 'ana', displayName: 'Ana Lima', avatarColor: '#2f6f5e', status: 'active', hdlRole: 'admin', isAdmin: true }), cfg, 'a1');
  assert.deepEqual(p, { id: 7, usuario: 'ana', nome: 'Ana Lima', perfilCompleto: true, cor: '#2f6f5e', situacao: 'ativa', papel: 'admin', admin: true, tags: [], regras: null });
  assert.ok(chamadas.some((c) => /\/rest\/v1\/rpc\/account_status$/.test(c.url)));
  assert.ok(chamadas.every((c) => c.init.headers.authorization === 'Bearer a1' || !/rpc/.test(c.url)));
  const pendente = await perfil(resposta(200, { id: 8, username: 'bia', avatarColor: 'red;background:url(x)', status: 'pending', hdlRole: null, isAdmin: false }), cfg, 'a1');
  assert.equal(pendente.cor, null);
  assert.equal(pendente.nome, 'bia');
  assert.equal(pendente.situacao, 'pendente');
  assert.equal(pendente.admin, false);
  await assert.rejects(perfil(resposta(200, null), cfg, 'a1'), /perfil/);

  chamadas.length = 0;
  await sair(resposta(204), cfg, 'a1');
  assert.match(chamadas[0].url, /\/auth\/v1\/logout\?scope=local$/);
});

test('aviso de e-mail migrado: chama a função e normaliza a resposta', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'anon' };
  const chamadas = [];
  const resposta = (status, corpo) => async (url, init) => {
    chamadas.push({ url, init });
    return new Response(JSON.stringify(corpo), { status });
  };
  const r = await avisarEmailMigrado(resposta(200, { enviados: 2, falhas: ['Ana'], falhasAntigo: ['Bia'] }), cfg, 'tok');
  assert.deepEqual(r, { enviados: 2, falhas: ['Ana'], falhasAntigo: ['Bia'] });
  assert.equal(chamadas[0].url, 'https://exemplo.supabase.co/functions/v1/avisar-email-migrado');
  assert.equal(chamadas[0].init.method, 'POST');
  assert.equal(chamadas[0].init.headers.authorization, 'Bearer tok');
  assert.equal(chamadas[0].init.headers.apikey, 'anon');
  assert.deepEqual(JSON.parse(chamadas[0].init.body), {});

  assert.deepEqual(await avisarEmailMigrado(resposta(200, { enviados: 1 }), cfg, 'tok'), { enviados: 1, falhas: [], falhasAntigo: [] });
  assert.deepEqual(await avisarEmailMigrado(resposta(200, { enviados: 'x', falhas: [1, 'Ana'], falhasAntigo: null }), cfg, 'tok'), { enviados: 0, falhas: ['Ana'], falhasAntigo: [] });

  const erro = await avisarEmailMigrado(resposta(502, { erro: 'x' }), cfg, 'tok').catch((e) => e);
  assert.equal(erro.name, 'Error');
  assert.equal(erro.message, 'x');
  assert.equal(erro.status, 502);
  const naoPublicada = await avisarEmailMigrado(resposta(404, { erro: 'Function not found' }), cfg, 'tok').catch((e) => e);
  assert.equal(naoPublicada.status, 404);
});

test('conta HDL: cadastro com convite', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'pub' };
  const dados = { email: ' bia@hdl.com ', codigo: 'ABCD-EFGH-JKLM', usuario: 'Bia', nome: ' Bia ', sobrenome: 'Souza', senha: '12345678' };
  // responde conforme o caminho: check_signup e depois signup
  const servidor = (checagem, signup) => {
    const chamadas = [];
    const fetch = async (url, init) => {
      chamadas.push({ url, corpo: init.body ? JSON.parse(init.body) : null, auth: init.headers.authorization });
      const [status, corpo] = url.includes('check_signup') ? checagem : signup;
      return new Response(corpo === undefined ? null : JSON.stringify(corpo), { status });
    };
    return { fetch, chamadas };
  };

  const ok = servidor([200, null], [200, { access_token: 'a', refresh_token: 'r', expires_in: 3600, user: { email: 'bia@hdl.com' } }]);
  const s = await cadastrar(ok.fetch, cfg, dados);
  assert.equal(s.refreshToken, 'r');
  assert.deepEqual(ok.chamadas[0].corpo, { p_username: 'bia', p_code: 'ABCD-EFGH-JKLM', p_email: 'bia@hdl.com' });
  assert.equal(ok.chamadas[0].auth, undefined); // conferência antes de ter conta: sem token
  assert.deepEqual(ok.chamadas[1].corpo.data, { username: 'bia', display_name: 'Bia Souza', first_name: 'Bia', last_name: 'Souza', registration_code: 'ABCD-EFGH-JKLM' });

  // o banco recusa o convite: a mensagem dele aparece e o cadastro nem é tentado
  const recusa = servidor([200, 'Convite inválido, vencido ou de outro e-mail. Peça um convite a um administrador da HDL.'], [500, {}]);
  await assert.rejects(cadastrar(recusa.fetch, cfg, dados), /Convite inválido/);
  assert.equal(recusa.chamadas.length, 1);

  // convite revogado entre a conferência e o cadastro: o gatilho do banco recusa (500)
  await assert.rejects(cadastrar(servidor([200, null], [500, { msg: 'Database error saving new user' }]).fetch, cfg, dados), /Confira o código/);
  // projeto com confirmação de e-mail ligada: conta criada sem sessão
  await assert.rejects(cadastrar(servidor([200, null], [200, { id: 'x', email: 'bia@hdl.com' }]).fetch, cfg, dados), /confirmado/);
  await assert.rejects(cadastrar(ok.fetch, cfg, { ...dados, senha: '123' }), /8 caracteres/);
  await assert.rejects(cadastrar(ok.fetch, cfg, { ...dados, codigo: ' ' }), /Preencha/);
  await assert.rejects(cadastrar(ok.fetch, cfg, { ...dados, sobrenome: ' ' }), /Preencha/);
});

/** fetch que manda um pedaço e depois trava, como uma conexão que caiu; respeita o signal como o fetch real. */
const fetchTravado = async (_url, { signal } = {}) => new Response(new ReadableStream({
  start(c) {
    c.enqueue(new Uint8Array([1, 2, 3]));
    signal?.addEventListener('abort', () => c.error(signal.reason));
  },
}));

test('download travado desiste em vez de prender a Central', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  try {
    const dest = path.join(dir, 'travado.exe');
    await assert.rejects(download(fetchTravado, { url: 'x', sha512: 'y' }, dest, null, { stallMs: 50 }), /parou de receber dados/);
    assert.equal(fs.existsSync(dest), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('erro ao gravar o download vira rejeição, sem derrubar o processo', async () => {
  const body = Buffer.from('instalador');
  const fakeFetch = async () => new Response(body);
  const dest = path.join(os.tmpdir(), 'central-pasta-que-nao-existe', 'x.exe');
  await assert.rejects(download(fakeFetch, { url: 'x', sha512: 'y' }, dest), /ENOENT/);
});

test('latest.yml sem resposta desiste no prazo', async () => {
  // como uma conexão aberta, o intervalo mantém o processo vivo (o timer do AbortSignal.timeout sozinho não mantém)
  const fetchMudo = (_url, { signal }) => new Promise((_r, reject) => {
    const aberta = setInterval(() => {}, 1000);
    signal.addEventListener('abort', () => { clearInterval(aberta); reject(signal.reason); });
  });
  await assert.rejects(latestRelease(fetchMudo, 'dono/repo', { timeoutMs: 50 }), /não respondeu a tempo/);
});

test('catálogo: entradas inválidas são descartadas sem derrubar as outras', () => {
  const ok = { id: 'prosa', nome: 'Prosa', repo: 'hdldev123/prosa-releases', executavel: 'Prosa.exe', icone: 'https://x/p.png', tela: 'https://x/tela.webp' };
  const { apps, problemas } = validateCatalog({
    apps: [
      ok,
      { ...ok, id: 'prosa' }, // id repetido
      { ...ok, id: 'fora', executavel: '..\\..\\Windows\\explorer.exe' }, // pastas no executável
      { ...ok, id: 'fora2', executavel: '../x/Prosa.exe' },
      { ...ok, id: 'sem-repo', repo: 'https://github.com/x/y' },
      { ...ok, id: 'Maiusculo' },
      { ...ok, id: 'icone', icone: 'javascript:alert(1)' },
      { ...ok, id: 'tela', tela: 'http://x/tela.webp' }, // imagem da tela sem https
      { ...ok, id: 'meu-app', nome: 'Meu App', executavel: 'Meu App (x64).exe', nomeWindows: 'Meu App' },
      null,
    ],
  });
  assert.deepEqual(apps.map((a) => a.id), ['prosa', 'meu-app']);
  assert.equal(problemas.length, 8);
  assert.match(problemas[0], /entrada 2 \(prosa\): id repetido/);
  assert.match(problemas[1], /executavel/);
  assert.match(problemas[2], /executavel/);
  assert.throws(() => validateCatalog({ aplicativos: [] }), /lista "apps"/);
});

test('catálogo: o Cofre só vem do repositório dele', () => {
  const cofre = { id: 'cofre', nome: 'Cofre', repo: 'hdldev123/cofre-releases', executavel: 'Cofre.exe', tag: 'cofre' };
  assert.equal(validateCatalog({ apps: [cofre] }).apps.length, 1);
  for (const repo of ['outra-conta/cofre-releases', 'hdldev123/prosa-releases']) {
    const { apps, problemas } = validateCatalog({ apps: [{ ...cofre, repo }] });
    assert.equal(apps.length, 0);
    assert.match(problemas[0], /cofre\): repo deve ser hdldev123\/cofre-releases/);
  }
  const doArquivo = validateCatalog(JSON.parse(fs.readFileSync(new URL('../catalogo.json', import.meta.url), 'utf8')));
  assert.deepEqual(doArquivo.problemas, []);
  assert.ok(doArquivo.apps.some((a) => a.id === 'cofre' && a.tag === 'cofre'), 'sem a tag, o Cofre nasceria livre para todos');
});

test('registro em arquivo vira .old ao passar do limite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-log-'));
  try {
    const log = createLog(dir, { maxBytes: 200 });
    for (let i = 0; i < 10; i++) log.info(`linha ${i} ${'x'.repeat(40)}`);
    log.error('último');
    const atual = fs.readFileSync(path.join(dir, 'central.log'), 'utf8');
    assert.ok(fs.existsSync(path.join(dir, 'central.old.log')));
    assert.ok(atual.length < 400);
    assert.match(atual, /ERRO  último\n$/);
    createLog(path.join(dir, 'arquivo.txt', 'sub')); // pasta impossível: não lança
    fs.writeFileSync(path.join(dir, 'arquivo.txt'), '');
    createLog(path.join(dir, 'arquivo.txt', 'sub')).error('não derruba');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tags de acesso: catálogo e perfil', async () => {
  const base = { nome: 'Fluxo', repo: 'hdldev123/fluxo-releases', executavel: 'Fluxo.exe' };
  const { apps, problemas } = validateCatalog({
    apps: [
      { ...base, id: 'fluxo', tag: 'fluxo' },
      { ...base, id: 'livre' },                 // sem tag: livre para todos
      { ...base, id: 'god', tag: 'godmod' },    // godmod não é tag de app
      { ...base, id: 'maiuscula', tag: 'Fluxo' },
      { ...base, id: 'curta', tag: 'f' },
    ],
  });
  assert.deepEqual(apps.map((a) => a.id), ['fluxo', 'livre']);
  assert.equal(problemas.length, 3);
  assert.match(problemas[0], /god.*tag/);

  const cfg = { url: 'https://exemplo.supabase.co', chave: 'pub' };
  const resposta = (corpo) => async () => new Response(JSON.stringify(corpo), { status: 200 });
  const p = await perfil(resposta({ id: 1, username: 'ana', status: 'active', hdlRole: 'admin', isAdmin: true, tags: ['fluxo', 'godmod', 'Inválida', 7] }), cfg, 't');
  assert.deepEqual(p.tags, ['fluxo', 'godmod']);
  const antigo = await perfil(resposta({ id: 2, username: 'bia', status: 'active' }), cfg, 't'); // banco sem a migração de tags
  assert.deepEqual(antigo.tags, []);
});

test('acesso aos apps: regra do banco vence o catálogo', () => {
  const livre = { id: 'prosa' };
  const comTag = { id: 'fluxo', tag: 'fluxo' };
  // sem regra no banco: o tag do catálogo é o padrão
  assert.equal(appRestrito(livre, {}), false);
  assert.equal(appRestrito(comTag, {}), true);
  assert.equal(appRestrito(comTag, null), true);
  // a regra do banco vence, nos dois sentidos
  assert.equal(appRestrito(comTag, { fluxo: false }), false);
  assert.equal(appRestrito(livre, { prosa: true }), true);
  // livre: todo mundo; restrito: a tag é o id do app, ou godmod
  assert.equal(temAcesso(livre, [], {}), true);
  assert.equal(temAcesso(comTag, [], null), false);
  assert.equal(temAcesso(comTag, ['fluxo'], null), true);
  assert.equal(temAcesso(comTag, ['financeiro'], {}), false);
  assert.equal(temAcesso(comTag, ['godmod'], {}), true);
  assert.equal(temAcesso(comTag, [], { fluxo: false }), true);
  assert.equal(temAcesso(livre, [], { prosa: true }), false);
  assert.equal(temAcesso(livre, ['prosa'], { prosa: true }), true);
  // sem tag no catálogo, o id é a tag; o tag antigo do catálogo ainda vale por compatibilidade
  assert.equal(temAcesso({ id: 'fluxo', tag: 'outro' }, ['outro'], {}), true);
  assert.equal(temAcesso({ id: 'fluxo', tag: 'outro' }, ['fluxo'], {}), true);
});

test('perfil: regras do banco, conta removida e banco sem a função', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'pub' };
  const conta = { id: 3, username: 'caio', status: 'removed' };
  const servidor = (regras) => async (url) => (url.endsWith('/app_access_rules') ? regras() : new Response(JSON.stringify(conta), { status: 200 }));
  const p = await perfil(servidor(() => new Response(JSON.stringify({ rules: [
    { appId: 'fluxo', restricted: true }, { appId: 'prosa', restricted: false }, { appId: 'x', restricted: 'sim' }, null,
  ] }), { status: 200 })), cfg, 't');
  assert.equal(p.situacao, 'removida');
  assert.deepEqual(p.regras, { fluxo: true, prosa: false });
  // função ainda não existe no banco (404 / PGRST202) ou outro erro: o login segue, com o catálogo
  const sem = await perfil(servidor(() => new Response(JSON.stringify({ code: 'PGRST202', message: 'not found' }), { status: 404 })), cfg, 't');
  assert.equal(sem.regras, null);
  const rede = await perfil(servidor(() => { throw new TypeError('fetch failed'); }), cfg, 't');
  assert.equal(rede.regras, null);
});

const CENTRAL_YML = [
  'version: 1.3.0',
  'path: Fluxo-1.3.0-win.zip',
  'sha512: ZZZpacote==',
  'size: 153974102',
  'appId: br.hdl.fluxo',
  "releaseDate: '2026-11-22T19:48:09.208Z'",
  '',
].join('\n');

test('central.yml: lê o appId e recusa valor inválido', () => {
  assert.deepEqual(parseLatestYml(CENTRAL_YML), {
    version: '1.3.0', file: 'Fluxo-1.3.0-win.zip', sha512: 'ZZZpacote==', size: 153974102,
    releaseDate: '2026-11-22T19:48:09.208Z', appId: 'br.hdl.fluxo',
  });
  assert.equal(parseLatestYml(CENTRAL_YML.replace('br.hdl.fluxo', 'a b/c')).appId, null);
});

test('latestPackage: 404 é null; 200 devolve o pacote com a URL de download', async () => {
  assert.equal(await latestPackage(async () => new Response('', { status: 404 }), 'dono/repo'), null);
  let pedido = null;
  const ok = await latestPackage(async (url) => { pedido = url; return new Response(CENTRAL_YML); }, 'dono/repo');
  assert.equal(pedido, 'https://github.com/dono/repo/releases/latest/download/central.yml');
  assert.equal(ok.formato, 'pacote');
  assert.equal(ok.appId, 'br.hdl.fluxo');
  assert.equal(ok.url, 'https://github.com/dono/repo/releases/download/v1.3.0/Fluxo-1.3.0-win.zip');
  assert.equal(ok.notesUrl, 'https://github.com/dono/repo/releases/tag/v1.3.0');
  await assert.rejects(latestPackage(async () => new Response('', { status: 500 }), 'dono/repo'), /500/);
});

test('latestRelease marca o formato instalador', async () => {
  const yml = 'version: 1.0.0\npath: Setup.exe\nsha512: abc==\n';
  assert.equal((await latestRelease(async () => new Response(yml), 'dono/repo')).formato, 'instalador');
});

const TAR = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');

/** Monta um .zip de verdade com o tar do Windows: o .exe na raiz e resources/ como no win-unpacked. */
function montarZip(dir, nome, { exe = 'App.exe', marca = 'v1' } = {}) {
  const fonte = fs.mkdtempSync(path.join(dir, 'fonte-'));
  fs.mkdirSync(path.join(fonte, 'resources'));
  if (exe) fs.writeFileSync(path.join(fonte, exe), marca);
  fs.writeFileSync(path.join(fonte, 'resources', 'app.asar'), marca);
  fs.writeFileSync(path.join(fonte, 'resources', 'app-update.yml'), 'provider: github');
  const zip = path.join(dir, nome);
  execFileSync(TAR, ['-a', '-cf', zip, '-C', fonte, '.']);
  return zip;
}

test('pacote: instala, atualiza, preserva a versão em uso se o pacote for ruim e remove', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  const base = path.join(dir, 'apps');
  const opts = { appId: 'br.hdl.fluxo', executavel: 'App.exe' };
  try {
    assert.equal(lerInstalado(base, 'fluxo'), null);

    // primeira instalação
    await instalarPacote(base, 'fluxo', montarZip(dir, 'v1.zip', { marca: 'v1' }), { ...opts, versao: '1.0.0' });
    const ger = lerInstalado(base, 'fluxo');
    assert.deepEqual(ger, { versao: '1.0.0', appId: 'br.hdl.fluxo', pasta: path.join(base, 'fluxo', 'app') });
    assert.equal(fs.readFileSync(path.join(ger.pasta, 'App.exe'), 'utf8'), 'v1');
    assert.equal(fs.existsSync(path.join(ger.pasta, 'resources', 'app-update.yml')), false);
    assert.equal(fs.existsSync(path.join(ger.pasta, 'resources', 'app.asar')), true);
    const json = JSON.parse(fs.readFileSync(path.join(base, 'fluxo', 'instalado.json'), 'utf8'));
    assert.equal(json.versao, '1.0.0');
    assert.equal(json.appId, 'br.hdl.fluxo');
    assert.deepEqual(fs.readdirSync(path.join(base, 'fluxo')).sort(), ['app', 'instalado.json']);

    // atualização: troca e apaga a versão antiga
    await instalarPacote(base, 'fluxo', montarZip(dir, 'v2.zip', { marca: 'v2' }), { ...opts, versao: '2.0.0' });
    assert.equal(lerInstalado(base, 'fluxo').versao, '2.0.0');
    assert.equal(fs.readFileSync(path.join(ger.pasta, 'App.exe'), 'utf8'), 'v2');
    assert.deepEqual(fs.readdirSync(path.join(base, 'fluxo')).sort(), ['app', 'instalado.json']);

    // pacote sem o exe: erro e a versão em uso continua
    await assert.rejects(
      instalarPacote(base, 'fluxo', montarZip(dir, 'ruim.zip', { exe: null }), { ...opts, versao: '3.0.0' }),
      /não tem o App\.exe/,
    );
    assert.equal(lerInstalado(base, 'fluxo').versao, '2.0.0');
    assert.equal(fs.readFileSync(path.join(ger.pasta, 'App.exe'), 'utf8'), 'v2');
    assert.deepEqual(fs.readdirSync(path.join(base, 'fluxo')).sort(), ['app', 'instalado.json']);

    // sem o json ou sem a pasta app, não conta como instalado
    fs.rmSync(path.join(base, 'fluxo', 'instalado.json'));
    assert.equal(lerInstalado(base, 'fluxo'), null);
    fs.writeFileSync(path.join(base, 'fluxo', 'instalado.json'), '{"versao":"2.0.0"}');
    assert.equal(lerInstalado(base, 'fluxo').versao, '2.0.0');
    fs.rmSync(path.join(base, 'fluxo', 'app'), { recursive: true });
    assert.equal(lerInstalado(base, 'fluxo'), null);

    await instalarPacote(base, 'fluxo', montarZip(dir, 'v4.zip'), { ...opts, versao: '4.0.0' });
    assert.equal(removerInstalado(base, 'fluxo'), true);
    assert.equal(fs.existsSync(path.join(base, 'fluxo')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pacote: troca interrompida (app/ já virou antigo/) é recuperada na abertura e na instalação seguinte', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  const base = path.join(dir, 'apps');
  const opts = { appId: 'br.hdl.fluxo', executavel: 'App.exe' };
  const interromper = () => fs.renameSync(path.join(base, 'fluxo', 'app'), path.join(base, 'fluxo', 'antigo'));
  try {
    await instalarPacote(base, 'fluxo', montarZip(dir, 'v1.zip', { marca: 'v1' }), { ...opts, versao: '1.0.0' });

    // abertura da Central
    interromper();
    assert.equal(lerInstalado(base, 'fluxo'), null);
    assert.deepEqual(recuperarTrocas(base), ['fluxo']);
    assert.equal(lerInstalado(base, 'fluxo').versao, '1.0.0');
    assert.deepEqual(recuperarTrocas(base), []);
    assert.deepEqual(recuperarTrocas(path.join(dir, 'nao-existe')), []);

    // a instalação seguinte não apaga a única cópia antes de recuperá-la; se o pacote for ruim, ela continua
    interromper();
    await assert.rejects(instalarPacote(base, 'fluxo', montarZip(dir, 'ruim.zip', { exe: null }), { ...opts, versao: '2.0.0' }));
    assert.equal(lerInstalado(base, 'fluxo').versao, '1.0.0');
    assert.equal(fs.readFileSync(path.join(base, 'fluxo', 'app', 'App.exe'), 'utf8'), 'v1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('esperarAte: resolve quando a condição vira verdadeira e desiste no prazo', async () => {
  let pronto = false;
  setTimeout(() => { pronto = true; }, 200);
  assert.equal(await esperarAte(async () => pronto, { ms: 5000, intervalo: 50 }), true);
  assert.equal(await esperarAte(async () => false, { ms: 150, intervalo: 50 }), false);
});

test('notificações: chave do AppUserModelID no registro do usuário', () => {
  assert.equal(chaveAumid('br.hdl.fluxo'), 'HKCU\\Software\\Classes\\AppUserModelId\\br.hdl.fluxo');
});

test('migração de e-mail: valida e normaliza o lote', () => {
  assert.deepEqual(mudancasDeEmail([{ id: '5', email: '  Ana@HDL.com.br ' }, { id: 9, email: 'b@hdl.com.br' }]),
    [{ user: 5, email: 'ana@hdl.com.br' }, { user: 9, email: 'b@hdl.com.br' }]);
  for (const id of [0, -1, 1.5, 'x', null, true, undefined]) assert.throws(() => mudancasDeEmail([{ id, email: 'a@b.co' }]), /Pessoa inválida\./);
  for (const email of ['', 'sem-arroba', 'a@b', 'a b@c.de', `${'a'.repeat(250)}@b.co`]) assert.throws(() => mudancasDeEmail([{ id: 1, email }]), /E-mail inválido/);
  assert.throws(() => mudancasDeEmail([{ id: 1, email: 'a@b.co' }, { id: '1', email: 'c@d.co' }]), /A mesma pessoa aparece mais de uma vez\./);
  assert.throws(() => mudancasDeEmail([{ id: 1, email: 'a@b.co' }, { id: 2, email: 'A@B.co' }]), /O e-mail a@b\.co aparece mais de uma vez\./);
  for (const vazio of [[], null, 'x']) assert.throws(() => mudancasDeEmail(vazio), /Nenhum e-mail para migrar\./);
  const muitos = Array.from({ length: 201 }, (_, i) => ({ id: i + 1, email: `u${i}@b.co` }));
  assert.throws(() => mudancasDeEmail(muitos), /No máximo 200 trocas por vez\./);
  assert.equal(mudancasDeEmail(muitos.slice(0, 200)).length, 200);
});

test('perfil unificado: idade e validação do formulário', () => {
  const hoje = new Date(2026, 11, 21); // 21/12/2026
  assert.equal(idade('1990-12-21', hoje), 36);
  assert.equal(idade('1990-12-22', hoje), 35); // aniversário amanhã
  assert.equal(idade('2026-02-30', hoje), null); // data que não existe
  assert.equal(idade('21/12/1990', hoje), null);

  const base = { nome: ' Ana ', sobrenome: ' de Lima ', nascimento: '1990-05-10', bio: '  Cuida   das\nreuniões  ', exibirContato: true };
  assert.deepEqual(dadosDoPerfil(base, hoje), {
    firstName: 'Ana', lastName: 'de Lima', birthDate: '1990-05-10', bio: 'Cuida das reuniões', showContact: true,
  });
  assert.equal(dadosDoPerfil({ ...base, exibirContato: 'sim' }, hoje).showContact, false); // só true liga
  assert.throws(() => dadosDoPerfil({ ...base, nome: ' ' }, hoje), /Informe o nome/);
  assert.throws(() => dadosDoPerfil({ ...base, sobrenome: '' }, hoje), /sobrenome/);
  assert.throws(() => dadosDoPerfil({ ...base, nascimento: '' }, hoje), /data de nascimento/);
  assert.throws(() => dadosDoPerfil({ ...base, nascimento: '2020-01-01' }, hoje), /entre 14 e 120/);
  assert.throws(() => dadosDoPerfil({ ...base, nascimento: '2027-01-01' }, hoje), /entre 14 e 120/);
  assert.throws(() => dadosDoPerfil({ ...base, nome: 'A'.repeat(30), sobrenome: 'B'.repeat(34) }, hoje), /63 caracteres/);
  // 100 caracteres contados como o banco (emoji = 1), e não 101
  assert.equal(dadosDoPerfil({ ...base, bio: '😀'.repeat(100) }, hoje).bio.length, 200);
  assert.throws(() => dadosDoPerfil({ ...base, bio: 'x'.repeat(101) }, hoje), /100 caracteres/);
});

test('perfil unificado: my_profile e update_my_profile', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'pub' };
  const chamadas = [];
  const resposta = { id: 7, username: 'ana', firstName: 'Ana', lastName: 'Lima', displayName: 'Ana Lima', birthDate: '1990-05-10',
    age: 36, email: 'ana@hdl.com', bio: 'Oi', showContact: false, complete: true, avatarColor: '#2f6f5e' };
  const fetch = async (url, init) => {
    chamadas.push({ url, corpo: init.body ? JSON.parse(init.body) : null, auth: init.headers.authorization });
    return new Response(JSON.stringify(resposta), { status: 200 });
  };
  const esperado = { id: 7, usuario: 'ana', nome: 'Ana', sobrenome: 'Lima', nomeExibicao: 'Ana Lima', nascimento: '1990-05-10',
    idade: 36, email: 'ana@hdl.com', bio: 'Oi', exibirContato: false, completo: true, cor: '#2f6f5e' };
  assert.deepEqual(await meuPerfil(fetch, cfg, 'tok'), esperado);
  assert.match(chamadas[0].url, /\/rest\/v1\/rpc\/my_profile$/);
  assert.equal(chamadas[0].auth, 'Bearer tok');

  await salvarPerfil(fetch, cfg, 'tok', { nome: 'Ana', sobrenome: 'Lima', nascimento: '1990-05-10', bio: 'Oi', exibirContato: false });
  assert.match(chamadas[1].url, /\/rest\/v1\/rpc\/update_my_profile$/);
  assert.deepEqual(chamadas[1].corpo, { p: { firstName: 'Ana', lastName: 'Lima', birthDate: '1990-05-10', bio: 'Oi', showContact: false } });
  // formulário inválido nem chega ao servidor
  await assert.rejects(salvarPerfil(fetch, cfg, 'tok', { nome: 'Ana' }), /sobrenome/);
  assert.equal(chamadas.length, 2);

  // conta de antes do perfil: sem nascimento, cor inválida descartada
  const antigo = perfilDe({ id: 8, username: 'bia', firstName: 'Bia', lastName: '', displayName: 'Bia', birthDate: null, avatarColor: 'red', complete: false });
  assert.equal(antigo.nascimento, '');
  assert.equal(antigo.idade, null);
  assert.equal(antigo.cor, null);
  assert.equal(antigo.completo, false);
  assert.throws(() => perfilDe(null), /inesperada/);
});

test('perfil: account_status diz se o perfil está completo; banco antigo não cobra', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'pub' };
  const resposta = (corpo) => async () => new Response(JSON.stringify(corpo), { status: 200 });
  assert.equal((await perfil(resposta({ id: 1, username: 'ana', status: 'active', profileComplete: false }), cfg, 't')).perfilCompleto, false);
  assert.equal((await perfil(resposta({ id: 1, username: 'ana', status: 'active', profileComplete: true }), cfg, 't')).perfilCompleto, true);
  assert.equal((await perfil(resposta({ id: 1, username: 'ana', status: 'active' }), cfg, 't')).perfilCompleto, true);
});

test('Mural: só ações da lista, com argumentos conferidos', () => {
  assert.deepEqual(chamadaDoMural('feed', {}), { rpc: 'mural_feed', args: { p_before: null, p_repo: null, p_author: null, p_limit: 30 } });
  assert.deepEqual(chamadaDoMural('feed', { antes: '2026-12-21T10:00:00Z', repo: 'hdldev123/central-hdl', autor: '7' }).args,
    { p_before: '2026-12-21T10:00:00.000Z', p_repo: 'hdldev123/central-hdl', p_author: 7, p_limit: 30 });
  assert.deepEqual(chamadaDoMural('curtir', { id: 3, ligar: true }), { rpc: 'mural_like', args: { p_id: 3, p_on: true } });
  assert.equal(chamadaDoMural('curtir', { id: 3, ligar: 'sim' }).args.p_on, false); // só true liga
  assert.deepEqual(chamadaDoMural('comentar', { id: 3, texto: '  Boa!  ' }).args, { p_id: 3, p_body: 'Boa!' });
  assert.deepEqual(chamadaDoMural('github', { pessoa: 2, login: '@ana-dev' }).args, { p_user: 2, p_login: 'ana-dev' });
  assert.throws(() => chamadaDoMural('github', { pessoa: 2, login: '' }), /Informe/); // ligar exige a conta
  assert.deepEqual(chamadaDoMural('desligarGithub', { login: '@conta-2' }), { rpc: 'mural_unlink_github', args: { p_login: 'conta-2' } });
  assert.throws(() => chamadaDoMural('desligarGithub', { login: 'a b' }), /GitHub inválido/);
  assert.throws(() => chamadaDoMural('desligarGithub', {}), /Informe/);
  // autoria pelos commits
  assert.deepEqual(chamadaDoMural('email', { pessoa: 3, email: ' Davy@Exemplo.com ' }), { rpc: 'mural_link_email', args: { p_user: 3, p_email: 'davy@exemplo.com' } });
  assert.throws(() => chamadaDoMural('email', { pessoa: 3, email: 'sem-arroba' }), /E-mail inválido/);
  assert.deepEqual(chamadaDoMural('desligarEmail', { email: 'davy@exemplo.com' }).args, { p_email: 'davy@exemplo.com' });
  assert.deepEqual(chamadaDoMural('compartilhada', { conta: '@hdldev123', compartilhada: true }).args, { p_ident: 'hdldev123', p_shared: true });
  assert.deepEqual(chamadaDoMural('compartilhada', { conta: 'hdl@exemplo.com' }).args, { p_ident: 'hdl@exemplo.com', p_shared: false });
  assert.throws(() => chamadaDoMural('compartilhada', { conta: 'não vale' }), /GitHub ou um e-mail/);
  assert.deepEqual(chamadaDoMural('ranking', { p_user: 1 }), { rpc: 'mural_ranking', args: {} }); // só leitura, sem argumentos
  assert.deepEqual(chamadaDoMural('reivindicar', { id: 9 }), { rpc: 'mural_claim_author', args: { p_id: 9 } });
  assert.deepEqual(chamadaDoMural('decidirAutoria', { id: 4, aprovar: true }).args, { p_request: 4, p_approve: true });
  assert.deepEqual(chamadaDoMural('definirAutores', { id: 9, pessoas: [2, '3', 2] }).args, { p_id: 9, p_users: [2, 3] });
  assert.deepEqual(chamadaDoMural('definirAutores', { id: 9, pessoas: [] }).args.p_users, []); // volta à autoria pelos commits
  assert.throws(() => chamadaDoMural('definirAutores', { id: 9, pessoas: [1, true] }), /Identificador/);
  assert.throws(() => chamadaDoMural('definirAutores', { id: 9, pessoas: Array.from({ length: 11 }, (_, i) => i + 1) }), /10 autores/);
  assert.equal(chamadaDoMural('repositorio', { repo: 'hdldev123/x', app: '', incluido: true }).args.p_app, null); // livre
  assert.equal(TIPOS_ELOGIO.length, 4);

  // ações fora da lista nunca viram RPC (nem nomes herdados de Object)
  for (const acao of ['account_status', 'mural_ingest', 'constructor', 'toString', '', undefined]) {
    assert.throws(() => chamadaDoMural(acao, {}), /desconhecida/);
  }
  assert.throws(() => chamadaDoMural('curtir', { id: true }), /Identificador/);
  assert.throws(() => chamadaDoMural('curtir', { id: -1 }), /Identificador/);
  assert.throws(() => chamadaDoMural('entrega', { id: '1 or 1=1' }), /Identificador/);
  assert.throws(() => chamadaDoMural('pedirAcesso', { repo: '../segredo' }), /Repositório/);
  assert.throws(() => chamadaDoMural('pedirAcesso', { repo: 'hdldev123/..' }), /Repositório/);
  assert.throws(() => chamadaDoMural('elogiar', { id: 1, tipo: 'qualquer', ligar: true }), /elogio/);
  assert.throws(() => chamadaDoMural('comentar', { id: 1, texto: ' ' }), /1 a 1000/);
  assert.throws(() => chamadaDoMural('comentar', { id: 1, texto: 'x'.repeat(1001) }), /1 a 1000/);
  assert.throws(() => chamadaDoMural('indicarPin', { id: 1, motivo: 'curto' }), /10 a 500/);
  assert.throws(() => chamadaDoMural('repositorio', { repo: 'hdldev123/x', app: 'godmod' }), /App inválido/);
  assert.throws(() => chamadaDoMural('github', { pessoa: 1, login: 'nome com espaço' }), /GitHub inválido/);
  assert.throws(() => chamadaDoMural('feed', { antes: 'ontem' }), /Data inválida/);
});

test('Mural: chama a RPC certa com o token da pessoa', async () => {
  const cfg = { url: 'https://exemplo.supabase.co', chave: 'pub' };
  const chamadas = [];
  const fetch = async (url, init) => {
    chamadas.push({ url, corpo: JSON.parse(init.body), auth: init.headers.authorization });
    return new Response(JSON.stringify({ posts: [] }), { status: 200 });
  };
  assert.deepEqual(await mural(fetch, cfg, 'tok', 'indicarPin', { id: 9, motivo: 'Resolveu o fechamento do mês.' }), { posts: [] });
  assert.match(chamadas[0].url, /\/rest\/v1\/rpc\/mural_request_pin$/);
  assert.deepEqual(chamadas[0].corpo, { p_id: 9, p_reason: 'Resolveu o fechamento do mês.' });
  assert.equal(chamadas[0].auth, 'Bearer tok');
  await assert.rejects(mural(fetch, cfg, 'tok', 'mural_ingest', {}), /desconhecida/);
  assert.equal(chamadas.length, 1);
  // Central publicada antes da migração: a função ainda não existe no banco
  const semFuncao = async () => new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function public.mural_ranking without parameters in the schema cache' }), { status: 404 });
  await assert.rejects(mural(semFuncao, cfg, 'tok', 'ranking', {}), /ainda não foi ligada no servidor da HDL/);
});

test('download aceita headers, SHA-256 em hex e confere o hash', async () => {
  const body = Buffer.from('pacote de skills');
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  let init;
  const fakeFetch = async (_url, i) => { init = i; return new Response(body); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  try {
    const ok = path.join(dir, 'ok.zip');
    await download(fakeFetch, { url: 'x', sha256 }, ok, null, { headers: { authorization: 'Bearer t' }, algoritmo: 'sha256', formato: 'hex' });
    assert.deepEqual(fs.readFileSync(ok), body);
    assert.equal(init.headers.authorization, 'Bearer t');
    assert.ok(init.signal);
    const bad = path.join(dir, 'ruim.zip');
    await assert.rejects(download(fakeFetch, { url: 'x', sha256: 'f'.repeat(64) }, bad, null, { algoritmo: 'sha256', formato: 'hex' }), /SHA-256/);
    assert.equal(fs.existsSync(bad), false);
    // sem headers a chamada continua igual à de antes
    await download(async (_u, i) => { init = i; return new Response(body); }, { url: 'x', sha256 }, ok, null, { algoritmo: 'sha256', formato: 'hex' });
    assert.equal('headers' in init, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('download aborta e apaga o arquivo quando passa do limite de bytes', async () => {
  const body = Buffer.alloc(1000, 1);
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  try {
    const dest = path.join(dir, 'grande.zip');
    const opts = { algoritmo: 'sha256', formato: 'hex' };
    await assert.rejects(download(async () => new Response(body), { url: 'x', sha256 }, dest, null, { ...opts, limite: 999 }), /maior do que o publicado/);
    // exatamente no limite passa
    await download(async () => new Response(body), { url: 'x', sha256 }, dest, null, { ...opts, limite: 1000 });
    assert.equal(fs.statSync(dest).size, 1000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('download apaga o arquivo parcial ao estourar o limite (aguarda o stream terminar)', async () => {
  const body = Buffer.alloc(1000, 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'));
  try {
    const dest = path.join(dir, 'grande.zip');
    await assert.rejects(download(async () => new Response(body), { url: 'x', sha256: '0' }, dest, null, { algoritmo: 'sha256', formato: 'hex', limite: 999 }), /maior do que o publicado/);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(fs.existsSync(dest), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
