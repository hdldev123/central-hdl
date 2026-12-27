// Mural HDL: o blog interno das entregas (PRs, releases e commits do GitHub) dentro da Central.
// A interface pede uma AÇÃO desta lista fechada; aqui os argumentos são conferidos antes de virar RPC.
// Quem decide o que cada pessoa vê ou pode fazer é o banco (funções public.mural_*).
import { rpc, ErroConta } from './conta.js';

export const TIPOS_ELOGIO = ['salvou-o-dia', 'codigo-impecavel', 'ajudou-o-time', 'resolveu-o-cliente'];
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]*\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;
const APP_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const GITHUB_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

const tamanho = (s) => [...s].length;

function id(v) {
  const n = Number(v);
  if (typeof v === 'boolean' || v === null || v === '' || !Number.isSafeInteger(n) || n <= 0) throw new ErroConta('Identificador inválido.');
  return n;
}
function repo(v) {
  const r = String(v ?? '').trim();
  if (!REPO_RE.test(r)) throw new ErroConta('Repositório inválido.');
  return r;
}
function texto(v, min, max, msg) {
  const t = String(v ?? '').trim();
  if (tamanho(t) < min || tamanho(t) > max) throw new ErroConta(msg);
  return t;
}
function data(v) {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new ErroConta('Data inválida.');
  return d.toISOString();
}

const ACOES = {
  // leitura
  feed: ['mural_feed', (a) => ({
    p_before: data(a.antes), p_repo: a.repo ? repo(a.repo) : null, p_author: a.autor == null ? null : id(a.autor), p_limit: 30,
  })],
  entrega: ['mural_post', (a) => ({ p_id: id(a.id) })],
  perfil: ['mural_profile', (a) => ({ p_user: id(a.pessoa) })],
  pessoas: ['list_profiles', () => ({})],
  ranking: ['mural_ranking', () => ({})],
  // reações
  curtir: ['mural_like', (a) => ({ p_id: id(a.id), p_on: a.ligar === true })],
  elogiar: ['mural_kudo', (a) => {
    if (!TIPOS_ELOGIO.includes(a.tipo)) throw new ErroConta('Tipo de elogio inválido.');
    return { p_id: id(a.id), p_kind: a.tipo, p_on: a.ligar === true };
  }],
  comentar: ['mural_comment', (a) => ({ p_id: id(a.id), p_body: texto(a.texto, 1, 1000, 'O comentário precisa ter de 1 a 1000 caracteres.') })],
  apagarComentario: ['mural_delete_comment', (a) => ({ p_comment: id(a.id) })],
  contexto: ['mural_update_post', (a) => ({
    p_id: id(a.id), p_note: texto(a.texto, 0, 500, 'O contexto aceita no máximo 500 caracteres.'), p_hidden: a.ocultar === true,
  })],
  indicarPin: ['mural_request_pin', (a) => ({
    p_id: id(a.id), p_reason: texto(a.motivo, 10, 500, 'Conte em 10 a 500 caracteres qual problema esta entrega resolveu.'),
  })],
  pedirAcesso: ['mural_request_access', (a) => ({ p_repo: repo(a.repo) })],
  // administração (o banco confere se é proprietário ou administrador)
  admin: ['mural_admin', () => ({})],
  fixar: ['mural_pin', (a) => ({
    p_id: id(a.id), p_on: a.ligar === true, p_reason: a.motivo ? texto(a.motivo, 0, 500, 'O motivo aceita no máximo 500 caracteres.') : null,
  })],
  decidirPin: ['mural_decide_pin', (a) => ({ p_request: id(a.id), p_approve: a.aprovar === true })],
  decidirAcesso: ['mural_decide_access', (a) => ({ p_request: id(a.id), p_approve: a.aprovar === true })],
  repositorio: ['mural_set_repo', (a) => {
    const app = a.app ? String(a.app) : null;
    if (app !== null && (!APP_RE.test(app) || app === 'godmod')) throw new ErroConta('App inválido.');
    return { p_repo: repo(a.repo), p_app: app, p_included: a.incluido === true };
  }],
  // uma pessoa pode ter várias contas: "github" liga mais uma, "desligarGithub" tira uma
  github: ['mural_link_github', (a) => {
    const login = loginGithub(a.login);
    if (!login) throw new ErroConta('Informe o usuário do GitHub.');
    return { p_user: id(a.pessoa), p_login: login };
  }],
  desligarGithub: ['mural_unlink_github', (a) => {
    const login = loginGithub(a.login);
    if (!login) throw new ErroConta('Informe o usuário do GitHub.');
    return { p_login: login };
  }],
  // autoria pelos commits: e-mails de commit, contas compartilhadas, reivindicação e autoria à mão
  email: ['mural_link_email', (a) => ({ p_user: id(a.pessoa), p_email: emailCommit(a.email) })],
  desligarEmail: ['mural_unlink_email', (a) => ({ p_email: emailCommit(a.email) })],
  compartilhada: ['mural_set_shared', (a) => {
    const v = String(a.conta ?? '').trim().replace(/^@/, '');
    if (!v || (!GITHUB_RE.test(v) && !EMAIL_RE.test(v))) throw new ErroConta('Informe um usuário do GitHub ou um e-mail.');
    return { p_ident: v, p_shared: a.compartilhada === true };
  }],
  reivindicar: ['mural_claim_author', (a) => ({ p_id: id(a.id) })],
  decidirAutoria: ['mural_decide_claim', (a) => ({ p_request: id(a.id), p_approve: a.aprovar === true })],
  definirAutores: ['mural_set_authors', (a) => {
    const pessoas = Array.isArray(a.pessoas) ? a.pessoas : [];
    if (pessoas.length > 10) throw new ErroConta('No máximo 10 autores.');
    return { p_id: id(a.id), p_users: [...new Set(pessoas.map(id))] };
  }],
};

const EMAIL_RE = /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/;
function emailCommit(v) {
  const e = String(v ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(e) || e.length > 254) throw new ErroConta('E-mail inválido.');
  return e;
}

function loginGithub(v) {
  const login = String(v ?? '').trim().replace(/^@/, '');
  if (login && !GITHUB_RE.test(login)) throw new ErroConta('Usuário do GitHub inválido.');
  return login;
}

/** { rpc, args } da ação, ou erro se a ação não existe ou os argumentos não servem. */
export function chamadaDoMural(acao, args) {
  const def = Object.hasOwn(ACOES, acao) ? ACOES[acao] : null;
  if (!def) throw new ErroConta('Ação do Mural desconhecida.');
  return { rpc: def[0], args: def[1](args && typeof args === 'object' ? args : {}) };
}

/** Executa a ação do Mural como a pessoa logada. */
export async function mural(fetch, cfg, accessToken, acao, args) {
  const c = chamadaDoMural(acao, args);
  return rpc(fetch, cfg, accessToken, c.rpc, c.args);
}
