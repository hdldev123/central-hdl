// Conta HDL: login no Supabase Auth (o mesmo do Prosa) pela API HTTP, sem biblioteca.
// Roda só no processo principal; a interface nunca vê os tokens.

const TIMEOUT_MS = 20 * 1000;
const COR_RE = /^#[0-9a-f]{6}$/i;

const MENSAGENS = [
  [/invalid login credentials|invalid_credentials/i, 'E-mail ou senha incorretos.'],
  [/email not confirmed|email_not_confirmed/i, 'Este e-mail ainda não foi confirmado. Fale com um administrador da HDL.'],
  [/rate limit|too many|over_request_rate_limit/i, 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.'],
  [/user_banned|banned/i, 'Esta conta está bloqueada. Fale com um administrador da HDL.'],
  [/refresh.?token|session_not_found|session_expired/i, 'Sua sessão expirou. Entre de novo.'],
  [/user_already_exists|already registered|already been registered/i, 'Este e-mail já tem conta. Use "Entrar".'],
  // a Central saiu antes da migração do banco
  [/could not find the function/i, 'Esta parte ainda não foi ligada no servidor da HDL. Fale com um administrador.'],
  [/weak_password|password should be/i, 'Senha fraca: use pelo menos 8 caracteres, misturando letras e números.'],
];
const SITUACAO = { pending: 'pendente', active: 'ativa', rejected: 'recusada', removed: 'removida' };

/** Erro da conta. semConexao: falha de rede (vale tentar de novo); invalida: a sessão não serve mais. */
export class ErroConta extends Error {
  constructor(message, { semConexao = false, invalida = false, status = 0 } = {}) {
    super(message);
    this.semConexao = semConexao;
    this.invalida = invalida;
    this.status = status;
  }
}

async function chamar(fetch, cfg, caminho, { metodo = 'POST', corpo, token, timeoutMs = TIMEOUT_MS } = {}) {
  const headers = { apikey: cfg.chave, 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(`${cfg.url}${caminho}`, {
      method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo), signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ErroConta('Sem conexão com o servidor da HDL. Verifique a internet e tente de novo.', { semConexao: true });
  }
  const texto = await res.text().catch(() => '');
  let json = null;
  try { json = texto ? JSON.parse(texto) : null; } catch { /* resposta sem JSON */ }
  if (res.ok) return json;
  if (res.status === 429 || res.status >= 500) {
    // as Edge Functions da HDL explicam o motivo em { erro }
    if (res.status >= 500 && typeof json?.erro === 'string' && json.erro) throw new ErroConta(json.erro, { semConexao: true, status: res.status });
    throw new ErroConta(res.status === 429 ? MENSAGENS[2][1] : `O servidor da HDL respondeu ${res.status}. Tente de novo em instantes.`, { semConexao: res.status >= 500, status: res.status });
  }
  // o Supabase responde em dois formatos: { error, error_description } ou { error_code, msg }
  const bruta = [json?.error_code, json?.erro, json?.error, json?.error_description, json?.msg, json?.message].filter(Boolean).join(' ');
  const traduzida = MENSAGENS.find(([re]) => re.test(bruta))?.[1];
  throw new ErroConta(traduzida ?? (json?.msg || json?.message || json?.erro || json?.error_description || `Erro ${res.status}.`), { invalida: true, status: res.status });
}

function sessaoDe(r) {
  if (!r?.access_token || !r?.refresh_token) throw new ErroConta('Resposta inesperada do servidor da HDL.');
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    // expires_at vem em segundos; sem ele, conta a partir de agora
    expiraEm: r.expires_at ? r.expires_at * 1000 : Date.now() + (r.expires_in ?? 3600) * 1000,
    email: r.user?.email ?? null,
  };
}

/** Entra com e-mail e senha. */
export async function entrar(fetch, cfg, email, senha) {
  if (!String(email ?? '').trim() || !senha) throw new ErroConta('Informe o e-mail e a senha.');
  return sessaoDe(await chamar(fetch, cfg, '/auth/v1/token?grant_type=password', { corpo: { email: String(email).trim(), password: senha } }));
}

/** Troca o refresh token por uma sessão nova (o Supabase invalida o anterior). */
export async function renovar(fetch, cfg, refreshToken) {
  return sessaoDe(await chamar(fetch, cfg, '/auth/v1/token?grant_type=refresh_token', { corpo: { refresh_token: refreshToken } }));
}

/**
 * Encerra a sessão no servidor. "local" encerra só a da Central; "global" encerra também a dos apps
 * (usado quando os apps passarem a entrar pela Central).
 */
export async function sair(fetch, cfg, accessToken, { escopo = 'local' } = {}) {
  await chamar(fetch, cfg, `/auth/v1/logout?scope=${escopo}`, { token: accessToken });
}

/** Chama uma função do banco (RPC) como a pessoa logada; sem token, como visitante (anon). */
export function rpc(fetch, cfg, accessToken, nome, args = {}) {
  return chamar(fetch, cfg, `/rest/v1/rpc/${nome}`, { corpo: args, token: accessToken });
}

/** Chama uma Edge Function da HDL (/functions/v1/<nome>) com o token da pessoa; elas respondem { erro } quando falham. */
export function funcao(fetch, cfg, accessToken, nome, corpo = {}, { timeoutMs } = {}) {
  return chamar(fetch, cfg, `/functions/v1/${nome}`, { corpo, token: accessToken, timeoutMs });
}

/** Pede ao servidor o aviso por e-mail das trocas recentes (no endereço novo e no antigo). Devolve só números e nomes. */
export async function avisarEmailMigrado(fetch, cfg, accessToken) {
  const r = await funcao(fetch, cfg, accessToken, 'avisar-email-migrado', {}, { timeoutMs: 90 * 1000 });
  const nomes = (v) => (Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []);
  return { enviados: Number.isFinite(r?.enviados) ? r.enviados : 0, falhas: nomes(r?.falhas), falhasAntigo: nomes(r?.falhasAntigo) };
}

/**
 * Nome, usuário, cor do avatar, situação (pendente, ativa, recusada, removida) e papel na organização HDL.
 * Usa account_status, que responde também para contas que ainda aguardam aprovação.
 */
export async function perfil(fetch, cfg, accessToken) {
  // as regras dos apps vêm junto, em paralelo; se o banco ainda não tem a função (ou falhar), a Central usa o catálogo
  const [u, regras] = await Promise.all([
    rpc(fetch, cfg, accessToken, 'account_status'),
    rpc(fetch, cfg, accessToken, 'app_access_rules').then(regrasDe, () => null),
  ]);
  if (!u?.username) throw new ErroConta('Não encontrei o seu perfil na HDL.', { invalida: true });
  return {
    id: u.id,
    usuario: u.username,
    nome: u.displayName || u.username,
    // banco sem a migração do perfil unificado: não cobra o perfil
    perfilCompleto: u.profileComplete !== false,
    cor: COR_RE.test(u.avatarColor ?? '') ? u.avatarColor : null,
    situacao: SITUACAO[u.status] ?? 'pendente',
    papel: u.hdlRole ?? null,
    admin: u.isAdmin === true,
    // tags de acesso aos apps que valem para a conta (o banco já descarta godmod de quem não é admin)
    tags: Array.isArray(u.tags) ? u.tags.filter((t) => typeof t === 'string' && /^[a-z0-9][a-z0-9-]{1,31}$/.test(t)) : [],
    regras,
  };
}

/** { [appId]: restrito } a partir de app_access_rules(); null se a resposta não tiver o formato esperado. */
export function regrasDe(r) {
  if (!Array.isArray(r?.rules)) return null;
  const regras = {};
  for (const x of r.rules) if (typeof x?.appId === 'string' && typeof x.restricted === 'boolean') regras[x.appId] = x.restricted;
  return regras;
}

/**
 * Cria a conta com o convite (e-mail + código). O banco confere o convite antes e de novo ao criar;
 * a conta nasce pendente, aguardando um administrador.
 */
export async function cadastrar(fetch, cfg, { email, codigo, usuario, nome, sobrenome, senha }) {
  email = String(email ?? '').trim();
  usuario = String(usuario ?? '').trim().toLowerCase();
  nome = String(nome ?? '').trim();
  sobrenome = String(sobrenome ?? '').trim();
  if (!email || !String(codigo ?? '').trim() || !usuario || !nome || !sobrenome) throw new ErroConta('Preencha todos os campos.');
  if (tamanho(nome) > NOME_MAX || tamanho(sobrenome) > SOBRENOME_MAX || tamanho(nome) + 1 + tamanho(sobrenome) > 64) {
    throw new ErroConta('Nome e sobrenome muito longos: juntos aceitam no máximo 63 caracteres.');
  }
  if (String(senha ?? '').length < 8) throw new ErroConta('Use pelo menos 8 caracteres na senha.');
  const problema = await rpc(fetch, cfg, null, 'check_signup', { p_username: usuario, p_code: codigo, p_email: email });
  if (problema) throw new ErroConta(problema);
  let r;
  try {
    r = await chamar(fetch, cfg, '/auth/v1/signup', {
      corpo: {
        email, password: senha,
        data: { username: usuario, display_name: `${nome} ${sobrenome}`, first_name: nome, last_name: sobrenome, registration_code: codigo },
      },
    });
  } catch (err) {
    // 500 aqui é o banco recusando a conta (ex.: convite revogado entre a conferência e o cadastro)
    if (err.status === 500) throw new ErroConta('Não foi possível criar a conta com este convite. Confira o código e tente de novo.');
    throw err;
  }
  if (!r?.access_token) throw new ErroConta('Conta criada, mas o e-mail precisa ser confirmado antes de entrar. Fale com um administrador da HDL.');
  return sessaoDe(r);
}

// ------------------------------------------------------------ perfil unificado
// O perfil da Conta HDL vale para a Central e para todos os apps; só a Central o edita.
const NOME_MAX = 40;
const SOBRENOME_MAX = 60;
export const BIO_MAX = 100;
const DATA_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Tamanho em caracteres (como o char_length do banco), não em unidades UTF-16. */
const tamanho = (s) => [...s].length;

/** Idade completa em anos a partir de AAAA-MM-DD; null se a data for inválida. */
export function idade(dataIso, hoje = new Date()) {
  const m = DATA_RE.exec(String(dataIso ?? ''));
  if (!m) return null;
  const [a, me, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const data = new Date(Date.UTC(a, me - 1, d));
  if (data.getUTCFullYear() !== a || data.getUTCMonth() !== me - 1 || data.getUTCDate() !== d) return null;
  let anos = hoje.getFullYear() - a;
  if (hoje.getMonth() + 1 < me || (hoje.getMonth() + 1 === me && hoje.getDate() < d)) anos -= 1;
  return anos;
}

/** Confere e normaliza o formulário do perfil para o formato de update_my_profile. */
export function dadosDoPerfil(d, hoje = new Date()) {
  const firstName = String(d?.nome ?? '').trim();
  const lastName = String(d?.sobrenome ?? '').trim();
  const birthDate = String(d?.nascimento ?? '').trim();
  const bio = String(d?.bio ?? '').replace(/\s+/g, ' ').trim();
  if (!firstName) throw new ErroConta('Informe o nome.');
  if (!lastName) throw new ErroConta('Informe o sobrenome.');
  if (tamanho(firstName) > NOME_MAX) throw new ErroConta(`O nome aceita no máximo ${NOME_MAX} caracteres.`);
  if (tamanho(lastName) > SOBRENOME_MAX) throw new ErroConta(`O sobrenome aceita no máximo ${SOBRENOME_MAX} caracteres.`);
  if (tamanho(firstName) + 1 + tamanho(lastName) > 64) throw new ErroConta('Nome e sobrenome juntos aceitam no máximo 63 caracteres.');
  if (!birthDate) throw new ErroConta('Informe a data de nascimento.');
  const anos = idade(birthDate, hoje);
  if (anos === null) throw new ErroConta('Data de nascimento inválida.');
  if (anos < 14 || anos > 120) throw new ErroConta('Confira a data de nascimento: a idade precisa ficar entre 14 e 120 anos.');
  if (tamanho(bio) > BIO_MAX) throw new ErroConta(`A bio aceita no máximo ${BIO_MAX} caracteres.`);
  return { firstName, lastName, birthDate, bio, showContact: d?.exibirContato === true };
}

/** Resposta de my_profile / update_my_profile no formato da interface. */
export function perfilDe(r) {
  if (!r || typeof r.id !== 'number') throw new ErroConta('Resposta inesperada do servidor da HDL.');
  const texto = (v) => (typeof v === 'string' ? v : '');
  return {
    id: r.id,
    usuario: texto(r.username),
    nome: texto(r.firstName),
    sobrenome: texto(r.lastName),
    nomeExibicao: texto(r.displayName),
    nascimento: typeof r.birthDate === 'string' && DATA_RE.test(r.birthDate) ? r.birthDate : '',
    idade: Number.isInteger(r.age) ? r.age : null,
    email: texto(r.email),
    bio: texto(r.bio),
    exibirContato: r.showContact === true,
    completo: r.complete === true,
    cor: COR_RE.test(r.avatarColor ?? '') ? r.avatarColor : null,
  };
}

/** O próprio perfil, completo (inclui e-mail, nascimento e a opção de exibir contato). */
export async function meuPerfil(fetch, cfg, accessToken) {
  return perfilDe(await rpc(fetch, cfg, accessToken, 'my_profile'));
}

/** Salva o próprio perfil; devolve o perfil como ficou no banco. */
export async function salvarPerfil(fetch, cfg, accessToken, dados) {
  return perfilDe(await rpc(fetch, cfg, accessToken, 'update_my_profile', { p: dadosDoPerfil(dados) }));
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Confere e normaliza o lote de migração de e-mails ([{ id, email }] da interface) para o formato da RPC ([{ user, email }]). */
export function mudancasDeEmail(lista) {
  if (!Array.isArray(lista) || !lista.length) throw new ErroConta('Nenhum e-mail para migrar.');
  if (lista.length > 200) throw new ErroConta('No máximo 200 trocas por vez.');
  const pessoas = new Set();
  const emails = new Set();
  return lista.map((item) => {
    const user = Number(item?.id);
    if (typeof item?.id === 'boolean' || item?.id === null || !Number.isSafeInteger(user) || user <= 0) throw new ErroConta('Pessoa inválida.');
    const email = String(item?.email ?? '').trim().toLowerCase();
    if (email.length > 254 || !EMAIL_RE.test(email)) throw new ErroConta(`E-mail inválido: ${email}`);
    if (pessoas.has(user)) throw new ErroConta('A mesma pessoa aparece mais de uma vez.');
    if (emails.has(email)) throw new ErroConta(`O e-mail ${email} aparece mais de uma vez.`);
    pessoas.add(user);
    emails.add(email);
    return { user, email };
  });
}
