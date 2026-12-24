// Versões publicadas no GitHub Releases (formato do electron-builder: latest.yml).

import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';

export const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const RESPONSE_TIMEOUT_MS = 30 * 1000; // GitHub sem responder ao latest.yml
const STALL_TIMEOUT_MS = 60 * 1000;    // download sem receber nenhum dado

export const APP_ID_RE = /^[\w.-]{1,128}$/; // AppUserModelID do app (build.appId do electron-builder)

/** Lê os campos que importam do latest.yml / central.yml (version, path, sha512, size, releaseDate, appId). */
export function parseLatestYml(text) {
  const top = (key) => text.match(new RegExp(`^${key}:\\s*['"]?([^'"\\r\\n]+)['"]?\\s*$`, 'm'))?.[1]?.trim() ?? null;
  const version = top('version');
  const file = top('path');
  const sha512 = top('sha512');
  if (!version || !file || !sha512) throw new Error('latest.yml incompleto');
  // no latest.yml o tamanho fica na lista "files" (indentado); no central.yml é uma chave de topo
  const size = Number(text.match(/^[ \t]*size:[ \t]*(\d+)/m)?.[1]) || null;
  const appId = top('appId');
  return { version, file, sha512, size, releaseDate: top('releaseDate'), appId: appId && APP_ID_RE.test(appId) ? appId : null };
}

/** Compara versões "1.2.10" x "1.2.9" (pré-lançamentos "-beta" ficam antes da versão final). */
export function compareVersions(a, b) {
  const split = (v) => {
    const [main, pre = ''] = String(v).replace(/^v/, '').split('-', 2);
    return { nums: main.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** Lê o yml publicado na última versão do repositório. 404 devolve null; `vazio` é a mensagem de quem exige o arquivo. */
async function lerYml(fetch, repo, nomeYml, timeoutMs, vazio) {
  if (!REPO_RE.test(repo ?? '')) throw new Error(`Repositório inválido no catálogo: ${repo}`);
  const signal = AbortSignal.timeout(timeoutMs);
  let info;
  try {
    // /releases/latest/download/... não conta no limite de requisições da API do GitHub
    const res = await fetch(`https://github.com/${repo}/releases/latest/download/${nomeYml}`, { cache: 'no-store', signal });
    if (res.status === 404) {
      if (vazio) throw new Error(vazio);
      return null;
    }
    if (!res.ok) throw new Error(`GitHub respondeu ${res.status}.`);
    info = parseLatestYml(await res.text());
  } catch (err) {
    if (signal.aborted) throw new Error('O GitHub não respondeu a tempo. Verifique a internet e tente de novo.');
    throw err;
  }
  const tag = `v${info.version}`;
  return {
    ...info,
    url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(info.file)}`,
    notesUrl: `https://github.com/${repo}/releases/tag/${tag}`,
  };
}

/** Última versão publicada de um app do catálogo (instalador NSIS, latest.yml). */
export async function latestRelease(fetch, repo, { timeoutMs = RESPONSE_TIMEOUT_MS } = {}) {
  const info = await lerYml(fetch, repo, 'latest.yml', timeoutMs, 'Nenhuma versão publicada ainda.');
  return { ...info, formato: 'instalador' };
}

/** Última versão em pacote .zip (central.yml); null se o app ainda não publicou o pacote. */
export async function latestPackage(fetch, repo, { timeoutMs = RESPONSE_TIMEOUT_MS } = {}) {
  const info = await lerYml(fetch, repo, 'central.yml', timeoutMs, null);
  return info && { ...info, formato: 'pacote' };
}

/**
 * Baixa o instalador conferindo o hash publicado (SHA-512 em base64; `algoritmo`, `formato` e `headers` opcionais; `limite` aborta se passar de tantos bytes). onProgress(recebidos, total).
 * Desiste se passar `stallMs` sem receber dados, para que uma conexão travada não prenda a Central.
 */
export async function download(fetch, release, dest, onProgress, { stallMs = STALL_TIMEOUT_MS, headers, algoritmo = 'sha512', formato = 'base64', limite } = {}) {
  const ctrl = new AbortController();
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => ctrl.abort(), stallMs); };
  const hash = crypto.createHash(algoritmo);
  let got = 0;
  let total = 0;
  let last = 0;
  let saida;
  try {
    arm();
    const res = await fetch(release.url, headers ? { signal: ctrl.signal, headers } : { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error(`Falha no download (${res.status}).`);
    total = Number(res.headers.get('content-length')) || release.size || 0;
    // o pipeline cuida da contrapressão e dos erros de escrita (ex.: disco cheio)
    await pipeline(async function* () {
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          arm();
          hash.update(value);
          got += value.length;
          if (limite && got > limite) throw new Error('O arquivo baixado é maior do que o publicado.');
          if (Date.now() - last > 150) { last = Date.now(); onProgress?.(got, total); }
          yield value;
        }
      } finally {
        reader.cancel().catch(() => {});
      }
    }, saida = fs.createWriteStream(dest));
  } catch (err) {
    // o arquivo pode ainda estar abrindo: só apaga depois de o stream fechar, senão ele reaparece vazio
    if (saida && !saida.closed) await new Promise((r) => { saida.once('close', r); saida.destroy(); });
    fs.rmSync(dest, { force: true });
    if (ctrl.signal.aborted) throw new Error('O download parou de receber dados. Verifique a internet e tente de novo.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
  onProgress?.(got, total);
  if (hash.digest(formato) !== release[algoritmo]) {
    fs.rmSync(dest, { force: true });
    throw new Error(`O arquivo baixado não confere com a versão publicada (${algoritmo.toUpperCase().replace(/^SHA(\d)/, 'SHA-$1')}). Tente de novo.`);
  }
}
