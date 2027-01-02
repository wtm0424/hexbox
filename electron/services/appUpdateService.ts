import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  AppUpdateAsset,
  AppUpdateManifest,
  AppUpdateState,
} from '../../src/types/game';

export const GITHUB_REPO_OWNER = 'wtm0424';
export const GITHUB_REPO_NAME = 'hexbox';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}`;
const ALLOWED_DOWNLOAD_PREFIX = `${GITHUB_REPO_URL}/releases/download/`;
const LATEST_MANIFEST_CANONICAL_URL = `${GITHUB_REPO_URL}/releases/latest/download/latest.json`;
const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
const SAFE_ASSET_FILENAME_RE = /^HexPilot-\d+\.\d+\.\d+-win-x64-(Setup|Portable)\.exe$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export interface UpdateMirrorEndpoint {
  name: string;
  buildUrl: (canonicalGithubUrl: string) => string;
  timeoutMs: number;
}

/**
 * China-friendly mirrors for large binary downloads (.exe).
 * Ordered fast mainland proxy -> direct GitHub fallback.
 * Adding a private Cloudflare R2 / OSS CDN later only requires inserting an entry at index 0.
 */
export const BINARY_DOWNLOAD_MIRRORS: UpdateMirrorEndpoint[] = [
  {
    name: 'GHFast 国内加速',
    buildUrl: (u) => `https://ghfast.top/${u}`,
    timeoutMs: 25_000,
  },
  {
    name: 'GH-Proxy 国内加速',
    buildUrl: (u) => `https://gh-proxy.com/${u}`,
    timeoutMs: 25_000,
  },
  {
    name: 'GHProxy.net 国内加速',
    buildUrl: (u) => `https://ghproxy.net/${u}`,
    timeoutMs: 25_000,
  },
  {
    name: 'GitHub Releases 直连',
    buildUrl: (u) => u,
    timeoutMs: 25_000,
  },
];

/**
 * Manifest (latest.json) check endpoints.
 * Tries authoritative GitHub Releases first with a short timeout, then seamlessly fails over
 * to mainland-accessible mirrors so China users never stall on check-for-updates.
 */
export const MANIFEST_CHECK_MIRRORS: UpdateMirrorEndpoint[] = [
  {
    name: 'GitHub Releases 直连',
    buildUrl: (u) => u,
    timeoutMs: 5_500,
  },
  {
    name: 'GHFast 国内加速',
    buildUrl: (u) => `https://ghfast.top/${u}`,
    timeoutMs: 8_500,
  },
  {
    name: 'GH-Proxy 国内加速',
    buildUrl: (u) => `https://gh-proxy.com/${u}`,
    timeoutMs: 8_500,
  },
  {
    name: 'GHProxy.net 国内加速',
    buildUrl: (u) => `https://ghproxy.net/${u}`,
    timeoutMs: 8_500,
  },
];

/**
 * Compares semver strings (e.g. "v1.10.0" > "1.8.2" > "1.8.2-beta.1").
 * Returns 1 if a > b, -1 if a < b, 0 if equal.
 */
export function compareSemver(a?: string, b?: string): number {
  const parse = (raw?: string) => {
    const clean = String(raw || '').trim().replace(/^v/i, '');
    const [corePart, prePart] = clean.split('-', 2);
    const nums = corePart
      .split('.')
      .map((s) => Number.parseInt(s, 10))
      .map((n) => (Number.isFinite(n) ? n : 0));
    return {
      major: nums[0] ?? 0,
      minor: nums[1] ?? 0,
      patch: nums[2] ?? 0,
      prerelease: prePart || '',
    };
  };

  const va = parse(a);
  const vb = parse(b);
  if (va.major !== vb.major) return va.major > vb.major ? 1 : -1;
  if (va.minor !== vb.minor) return va.minor > vb.minor ? 1 : -1;
  if (va.patch !== vb.patch) return va.patch > vb.patch ? 1 : -1;

  // Release version > prerelease version when major.minor.patch match
  if (!va.prerelease && vb.prerelease) return 1;
  if (va.prerelease && !vb.prerelease) return -1;
  if (va.prerelease === vb.prerelease) return 0;
  return va.prerelease > vb.prerelease ? 1 : -1;
}

export function isAllowedExternalReleaseUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  return (
    trimmed === GITHUB_REPO_URL ||
    trimmed.startsWith(`${GITHUB_REPO_URL}/releases`) ||
    trimmed.startsWith(`${GITHUB_REPO_URL}/actions`)
  );
}

function validateAsset(raw: unknown): AppUpdateAsset | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const fileName = path.basename(String(obj.fileName || '').trim());
  const url = String(obj.url || '').trim();
  const sha256 = String(obj.sha256 || '').trim().toLowerCase();
  const size = Number(obj.size || 0);

  if (!SAFE_ASSET_FILENAME_RE.test(fileName)) return undefined;
  if (!url.startsWith(ALLOWED_DOWNLOAD_PREFIX) || !url.endsWith(`/${fileName}`)) return undefined;
  if (!SHA256_HEX_RE.test(sha256)) return undefined;
  if (!Number.isFinite(size) || size < 1_000_000) return undefined;

  return { fileName, size: Math.round(size), sha256, url };
}

/**
 * Strictly validates an update manifest so a compromised third-party proxy cannot
 * redirect downloads to an external host, inject path traversal filenames, or strip SHA-256.
 */
export function validateUpdateManifest(raw: unknown): AppUpdateManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const version = String(obj.version || '').trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) return null;

  const tag = String(obj.tag || `v${version}`).trim();
  const publishedAt = String(obj.publishedAt || '').trim();
  const rawReleaseUrl = String(obj.releaseUrl || `${GITHUB_REPO_URL}/releases/tag/${tag}`).trim();
  const releaseUrl = isAllowedExternalReleaseUrl(rawReleaseUrl)
    ? rawReleaseUrl
    : `${GITHUB_REPO_URL}/releases/tag/${tag}`;

  const notes = Array.isArray(obj.notes)
    ? obj.notes.map((n) => String(n || '').trim()).filter(Boolean).slice(0, 12)
    : [];

  const installer = validateAsset(obj.installer);
  const portable = validateAsset(obj.portable);
  if (!installer && !portable) return null;

  return {
    version,
    tag,
    publishedAt,
    releaseUrl,
    notes,
    installer,
    portable,
  };
}

export function buildMirrorDownloadUrls(
  canonicalUrl: string
): Array<{ name: string; url: string; timeoutMs: number }> {
  return BINARY_DOWNLOAD_MIRRORS.map((m) => ({
    name: m.name,
    url: m.buildUrl(canonicalUrl),
    timeoutMs: m.timeoutMs,
  }));
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

async function fetchJsonWithTimeout<T = unknown>(url: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
        'User-Agent': 'HexPilot-Updater',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const text = (await res.text()).replace(/^\uFEFF/, '');
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function detectAppDistribution(): 'installer' | 'portable' {
  if (process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR) {
    return 'portable';
  }
  return 'installer';
}

export function resolveUpdateDownloadDir(
  distribution: 'installer' | 'portable',
  fallbackDownloadsDir?: string
): string {
  // For Portable builds, save next to the running portable .exe if writable so the user
  // gets the new .exe right where they keep HexPilot.
  if (distribution === 'portable' && process.env.PORTABLE_EXECUTABLE_DIR) {
    const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
    try {
      fs.accessSync(portableDir, fs.constants.W_OK);
      return portableDir;
    } catch {
      // Fall through to Downloads / temp if directory is read-only
    }
  }
  if (distribution === 'portable' && fallbackDownloadsDir) {
    try {
      fs.mkdirSync(fallbackDownloadsDir, { recursive: true });
      fs.accessSync(fallbackDownloadsDir, fs.constants.W_OK);
      return fallbackDownloadsDir;
    } catch {
      // Fall through to temp
    }
  }
  const updateTempDir = path.join(os.tmpdir(), 'hexpilot-updates');
  fs.mkdirSync(updateTempDir, { recursive: true });
  return updateTempDir;
}

export class AppUpdateService {
  private currentVersion: string;
  private distribution: 'installer' | 'portable';
  private fallbackDownloadsDir?: string;
  private onStateChange: (state: AppUpdateState) => void;
  private state: AppUpdateState;
  private latestManifest: AppUpdateManifest | null = null;
  private activeAbortController: AbortController | null = null;
  private checkInFlight: Promise<AppUpdateState> | null = null;

  constructor(opts: {
    currentVersion: string;
    fallbackDownloadsDir?: string;
    onStateChange: (state: AppUpdateState) => void;
  }) {
    this.currentVersion = String(opts.currentVersion || '0.0.0').replace(/^v/i, '');
    this.distribution = detectAppDistribution();
    this.fallbackDownloadsDir = opts.fallbackDownloadsDir;
    this.onStateChange = opts.onStateChange;
    this.state = {
      status: 'idle',
      currentVersion: this.currentVersion,
      distribution: this.distribution,
      notes: [],
      downloadedBytes: 0,
      totalBytes: 0,
      progressPercent: 0,
      speedBytesPerSec: 0,
    };
  }

  getState(): AppUpdateState {
    return { ...this.state, notes: [...this.state.notes] };
  }

  private updateState(patch: Partial<AppUpdateState>): AppUpdateState {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    this.onStateChange(snap);
    return snap;
  }

  private pickTargetAsset(manifest: AppUpdateManifest): AppUpdateAsset | undefined {
    if (this.distribution === 'portable') {
      return manifest.portable || manifest.installer;
    }
    return manifest.installer || manifest.portable;
  }

  async checkForUpdates(opts?: { silent?: boolean }): Promise<AppUpdateState> {
    if (this.state.status === 'downloading' || this.state.status === 'verifying') {
      return this.getState();
    }
    if (this.checkInFlight) return this.checkInFlight;

    this.checkInFlight = this.doCheckForUpdates(Boolean(opts?.silent)).finally(() => {
      this.checkInFlight = null;
    });
    return this.checkInFlight;
  }

  private async doCheckForUpdates(silent: boolean): Promise<AppUpdateState> {
    if (!silent) {
      this.updateState({
        status: 'checking',
        message: '正在检查 GitHub Releases 最新版本...',
        error: undefined,
      });
    }

    const errors: string[] = [];
    let manifest: AppUpdateManifest | null = null;
    let matchedMirror = '';

    for (const mirror of MANIFEST_CHECK_MIRRORS) {
      try {
        const url = mirror.buildUrl(LATEST_MANIFEST_CANONICAL_URL);
        const raw = await fetchJsonWithTimeout<unknown>(url, mirror.timeoutMs);
        const validated = validateUpdateManifest(raw);
        if (!validated) {
          throw new Error('latest.json 格式或校验和字段无效');
        }
        manifest = validated;
        matchedMirror = mirror.name;
        break;
      } catch (err) {
        errors.push(`${mirror.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Fallback: query GitHub Releases API in case latest.json is missing on a manual release
    if (!manifest) {
      try {
        const rel = await fetchJsonWithTimeout<Record<string, unknown>>(
          GITHUB_LATEST_RELEASE_API,
          6_000
        );
        const tagName = String(rel?.tag_name || '').trim();
        const ver = tagName.replace(/^v/i, '');
        if (/^\d+\.\d+\.\d+/.test(ver)) {
          const checkedAt = new Date().toISOString();
          const hasNewer = compareSemver(ver, this.currentVersion) > 0;
          if (!hasNewer) {
            return this.updateState({
              status: 'up-to-date',
              latestVersion: ver,
              releaseUrl: `${GITHUB_REPO_URL}/releases/tag/${tagName}`,
              lastCheckedAt: checkedAt,
              message: `当前已是最新版本 v${this.currentVersion}`,
              error: undefined,
            });
          }
          // Release exists without latest.json SHA-256 manifest: direct user to official Release page safely
          return this.updateState({
            status: 'error',
            latestVersion: ver,
            releaseUrl: `${GITHUB_REPO_URL}/releases/tag/${tagName}`,
            lastCheckedAt: checkedAt,
            message: `发现新版本 v${ver}，但该版本缺少校验清单，请前往 GitHub Releases 页面手动下载`,
            error: '缺少 latest.json 校验文件',
          });
        }
      } catch {
        // Ignore API fallback failure
      }
    }

    const checkedAt = new Date().toISOString();
    if (!manifest) {
      if (silent) {
        // Keep silent startup non-intrusive on offline machines
        return this.updateState({
          lastCheckedAt: checkedAt,
        });
      }
      return this.updateState({
        status: 'error',
        lastCheckedAt: checkedAt,
        message: '检查更新失败：所有更新节点均暂不可达，请稍后重试或前往 GitHub Releases',
        error: errors.slice(0, 2).join(' | '),
      });
    }

    this.latestManifest = manifest;
    const asset = this.pickTargetAsset(manifest);
    const cmp = compareSemver(manifest.version, this.currentVersion);

    if (cmp <= 0 || !asset) {
      return this.updateState({
        status: 'up-to-date',
        latestVersion: manifest.version,
        publishedAt: manifest.publishedAt,
        releaseUrl: manifest.releaseUrl,
        notes: manifest.notes,
        activeMirror: matchedMirror,
        lastCheckedAt: checkedAt,
        message: `当前已是最新版本 v${this.currentVersion}（检查通道：${matchedMirror}）`,
        error: undefined,
      });
    }

    // Check if the exact SHA-256-verified installer/portable was already downloaded earlier
    const targetDir = resolveUpdateDownloadDir(this.distribution, this.fallbackDownloadsDir);
    const cachedFilePath = path.join(targetDir, asset.fileName);
    try {
      if (fs.existsSync(cachedFilePath)) {
        const stat = fs.statSync(cachedFilePath);
        if (stat.size === asset.size) {
          const existingHash = await computeFileSha256(cachedFilePath);
          if (existingHash === asset.sha256) {
            return this.updateState({
              status: 'downloaded',
              latestVersion: manifest.version,
              publishedAt: manifest.publishedAt,
              releaseUrl: manifest.releaseUrl,
              notes: manifest.notes,
              assetFileName: asset.fileName,
              assetSize: asset.size,
              assetSha256: asset.sha256,
              downloadedBytes: asset.size,
              totalBytes: asset.size,
              progressPercent: 100,
              speedBytesPerSec: 0,
              activeMirror: matchedMirror,
              downloadedFilePath: cachedFilePath,
              lastCheckedAt: checkedAt,
              message: `新版 v${manifest.version} 已在本地就绪并通过 SHA-256 校验，可直接安装`,
              error: undefined,
            });
          }
        }
      }
    } catch {
      // Ignore cache read error and proceed with normal 'available' state
    }

    return this.updateState({
      status: 'available',
      latestVersion: manifest.version,
      publishedAt: manifest.publishedAt,
      releaseUrl: manifest.releaseUrl,
      notes: manifest.notes,
      assetFileName: asset.fileName,
      assetSize: asset.size,
      assetSha256: asset.sha256,
      downloadedBytes: 0,
      totalBytes: asset.size,
      progressPercent: 0,
      speedBytesPerSec: 0,
      activeMirror: matchedMirror,
      downloadedFilePath: undefined,
      lastCheckedAt: checkedAt,
      message: `发现新版本 v${manifest.version}（${(asset.size / 1024 / 1024).toFixed(1)} MB · ${this.distribution === 'portable' ? '便携版' : '安装版'}）`,
      error: undefined,
    });
  }

  async downloadUpdate(): Promise<AppUpdateState> {
    if (this.state.status === 'downloading' || this.state.status === 'verifying') {
      return this.getState();
    }

    if (!this.latestManifest) {
      const checked = await this.checkForUpdates({ silent: false });
      if (checked.status !== 'available' && checked.status !== 'downloaded') {
        return checked;
      }
      if (checked.status === 'downloaded') return checked;
    }

    const manifest = this.latestManifest;
    const asset = manifest ? this.pickTargetAsset(manifest) : undefined;
    if (!manifest || !asset) {
      return this.updateState({
        status: 'error',
        message: '未找到匹配的 Windows 更新包',
        error: '缺少更新资产信息',
      });
    }

    const targetDir = resolveUpdateDownloadDir(this.distribution, this.fallbackDownloadsDir);
    const finalPath = path.join(targetDir, asset.fileName);
    const partPath = `${finalPath}.part`;

    // Re-check local verified file first
    try {
      if (fs.existsSync(finalPath) && fs.statSync(finalPath).size === asset.size) {
        const hash = await computeFileSha256(finalPath);
        if (hash === asset.sha256) {
          return this.updateState({
            status: 'downloaded',
            downloadedBytes: asset.size,
            totalBytes: asset.size,
            progressPercent: 100,
            speedBytesPerSec: 0,
            downloadedFilePath: finalPath,
            message: `新版 v${manifest.version} 已通过 SHA-256 校验，可立即安装`,
            error: undefined,
          });
        }
      }
    } catch {
      // Proceed to fresh download
    }

    const mirrorCandidates = buildMirrorDownloadUrls(asset.url);
    const errors: string[] = [];
    const controller = new AbortController();
    this.activeAbortController = controller;

    try {
      for (const candidate of mirrorCandidates) {
        if (controller.signal.aborted) break;

        this.updateState({
          status: 'downloading',
          activeMirror: candidate.name,
          downloadedBytes: 0,
          totalBytes: asset.size,
          progressPercent: 0,
          speedBytesPerSec: 0,
          message: `正在通过「${candidate.name}」下载 v${manifest.version}...`,
          error: undefined,
        });

        try {
          await this.streamDownloadAndVerify({
            url: candidate.url,
            mirrorName: candidate.name,
            connectTimeoutMs: candidate.timeoutMs,
            expectedSize: asset.size,
            expectedSha256: asset.sha256,
            partPath,
            finalPath,
            signal: controller.signal,
            version: manifest.version,
          });

          return this.updateState({
            status: 'downloaded',
            activeMirror: candidate.name,
            downloadedBytes: asset.size,
            totalBytes: asset.size,
            progressPercent: 100,
            speedBytesPerSec: 0,
            downloadedFilePath: finalPath,
            message: `v${manifest.version} 下载完成且 SHA-256 校验通过（节点：${candidate.name}）`,
            error: undefined,
          });
        } catch (err) {
          try {
            if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
          } catch {
            // ignore cleanup error
          }

          if (controller.signal.aborted) {
            return this.updateState({
              status: 'available',
              downloadedBytes: 0,
              progressPercent: 0,
              speedBytesPerSec: 0,
              message: '已取消下载，随时可重新点击一键更新',
              error: undefined,
            });
          }

          errors.push(`${candidate.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      if (controller.signal.aborted) {
        return this.updateState({
          status: 'available',
          downloadedBytes: 0,
          progressPercent: 0,
          speedBytesPerSec: 0,
          message: '已取消下载',
          error: undefined,
        });
      }

      return this.updateState({
        status: 'error',
        downloadedBytes: 0,
        progressPercent: 0,
        speedBytesPerSec: 0,
        message: '所有下载节点均失败或校验未通过，请重试或点击前往 GitHub Releases 手动下载',
        error: errors.slice(0, 3).join(' | '),
      });
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }

  cancelDownload(): AppUpdateState {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
    return this.getState();
  }

  private async streamDownloadAndVerify(params: {
    url: string;
    mirrorName: string;
    connectTimeoutMs: number;
    expectedSize: number;
    expectedSha256: string;
    partPath: string;
    finalPath: string;
    signal: AbortSignal;
    version: string;
  }): Promise<void> {
    const {
      url,
      mirrorName,
      connectTimeoutMs,
      expectedSize,
      expectedSha256,
      partPath,
      finalPath,
      signal,
      version,
    } = params;

    const connectController = new AbortController();
    const onParentAbort = () => connectController.abort();
    signal.addEventListener('abort', onParentAbort, { once: true });
    let stallTimer: NodeJS.Timeout | null = setTimeout(
      () => connectController.abort(),
      connectTimeoutMs
    );

    const resetStallTimer = (ms = 30_000) => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => connectController.abort(), ms);
    };

    try {
      const res = await fetch(url, {
        signal: connectController.signal,
        redirect: 'follow',
        headers: {
          'User-Agent': 'HexPilot-Updater',
          Accept: 'application/octet-stream, */*',
        },
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('镜像返回了 HTML 异常页而非安装包');
      }
      if (!res.body) {
        throw new Error('响应流为空');
      }

      const contentLengthHeader = Number(res.headers.get('content-length') || 0);
      const totalBytes =
        Number.isFinite(contentLengthHeader) && contentLengthHeader > 0
          ? contentLengthHeader
          : expectedSize;

      const hash = crypto.createHash('sha256');
      const writeStream = fs.createWriteStream(partPath);
      const reader = res.body.getReader();

      let downloadedBytes = 0;
      const peHeaderBytes: number[] = [];
      let checkedPeHeader = false;
      const startTime = Date.now();
      let lastEmitAt = 0;
      let streamError: Error | null = null;
      writeStream.on('error', (err) => {
        streamError = err;
      });

      const writeChunk = (buf: Uint8Array) =>
        new Promise<void>((resolve, reject) => {
          if (streamError) {
            reject(streamError);
            return;
          }
          if (writeStream.write(buf)) {
            resolve();
            return;
          }
          const onDrain = () => {
            writeStream.off('error', onErr);
            resolve();
          };
          const onErr = (err: Error) => {
            writeStream.off('drain', onDrain);
            reject(err);
          };
          writeStream.once('drain', onDrain);
          writeStream.once('error', onErr);
        });

      let loopFailed = false;
      try {
        while (true) {
          resetStallTimer(30_000);
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          if (!checkedPeHeader) {
            for (let i = 0; i < value.byteLength && peHeaderBytes.length < 2; i++) {
              peHeaderBytes.push(value[i]);
            }
            if (peHeaderBytes.length >= 2) {
              // Windows PE executables ALWAYS start with "MZ" (0x4D 0x5A)
              if (peHeaderBytes[0] !== 0x4d || peHeaderBytes[1] !== 0x5a) {
                throw new Error('下载内容非有效 Windows 可执行文件 (缺少 MZ 文件头)');
              }
              checkedPeHeader = true;
            }
          }

          hash.update(value);
          await writeChunk(value);
          downloadedBytes += value.byteLength;

          const now = Date.now();
          if (now - lastEmitAt >= 180) {
            lastEmitAt = now;
            const elapsedSec = Math.max(0.2, (now - startTime) / 1000);
            const speed = Math.round(downloadedBytes / elapsedSec);
            const pct = Math.min(99, Math.round((downloadedBytes / Math.max(1, totalBytes)) * 100));
            this.updateState({
              status: 'downloading',
              activeMirror: mirrorName,
              downloadedBytes,
              totalBytes,
              progressPercent: pct,
              speedBytesPerSec: speed,
              message: `正在通过「${mirrorName}」下载 v${version} (${pct}%)...`,
            });
          }
        }
        if (streamError) throw streamError;
        if (!checkedPeHeader) {
          throw new Error('下载文件不完整 (缺少 MZ 文件头)');
        }
      } catch (err) {
        loopFailed = true;
        throw err;
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
        // Always wait for the OS file handle to close cleanly before unlink/rename (critical on Windows)
        await new Promise<void>((resolve) => {
          if (writeStream.closed) {
            resolve();
            return;
          }
          writeStream.once('close', () => resolve());
          if (loopFailed || streamError) {
            writeStream.destroy();
          } else {
            writeStream.end();
          }
        });
      }

      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }

      this.updateState({
        status: 'verifying',
        downloadedBytes,
        totalBytes: expectedSize,
        progressPercent: 100,
        speedBytesPerSec: 0,
        message: '下载完成，正在执行 SHA-256 完整性校验...',
      });

      if (expectedSize > 0 && downloadedBytes !== expectedSize) {
        throw new Error(`文件大小不一致（实际 ${downloadedBytes} B，预期 ${expectedSize} B）`);
      }

      const actualSha256 = hash.digest('hex').toLowerCase();
      if (actualSha256 !== expectedSha256) {
        throw new Error('SHA-256 安全校验不匹配，已自动丢弃并切换备用节点');
      }

      // Atomic replace into final verified filename
      if (fs.existsSync(finalPath)) {
        try {
          fs.unlinkSync(finalPath);
        } catch {
          // Windows rename over existing file can fail if locked
        }
      }
      fs.renameSync(partPath, finalPath);
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}
