import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO_OWNER = 'wtm0424';
const REPO_NAME = 'hexbox';
const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return {
    size: data.byteLength,
    sha256: hash.digest('hex').toLowerCase(),
  };
}

function loadReleaseNotes(rootDir, version) {
  const notesPath = path.join(rootDir, 'release-notes.json');
  if (fs.existsSync(notesPath)) {
    try {
      const all = JSON.parse(fs.readFileSync(notesPath, 'utf8'));
      const entry = all[version];
      if (Array.isArray(entry) && entry.length > 0) {
        return entry.map((s) => String(s).trim()).filter(Boolean);
      }
    } catch {
      // fall through to git log fallback
    }
  }
  try {
    const raw = execSync('git log -n 5 --pretty=format:%s', {
      cwd: rootDir,
      encoding: 'utf8',
    });
    const lines = raw
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (lines.length > 0) return lines;
  } catch {
    // ignore
  }
  return [`HexPilot v${version} 例行维护与体验优化`];
}

export function generateReleaseManifest({ rootDir = process.cwd(), releaseDir } = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) throw new Error('package.json missing version');

  const tag = `v${version}`;
  const outDir = releaseDir || path.join(rootDir, 'release');
  const installerFileName = `HexPilot-${version}-win-x64-Setup.exe`;
  const portableFileName = `HexPilot-${version}-win-x64-Portable.exe`;
  const installerPath = path.join(outDir, installerFileName);
  const portablePath = path.join(outDir, portableFileName);

  const manifest = {
    version,
    tag,
    publishedAt: new Date().toISOString(),
    releaseUrl: `${REPO_URL}/releases/tag/${tag}`,
    notes: loadReleaseNotes(rootDir, version),
  };

  if (fs.existsSync(installerPath)) {
    const { size, sha256 } = sha256File(installerPath);
    manifest.installer = {
      fileName: installerFileName,
      size,
      sha256,
      url: `${REPO_URL}/releases/download/${tag}/${installerFileName}`,
    };
  }

  if (fs.existsSync(portablePath)) {
    const { size, sha256 } = sha256File(portablePath);
    manifest.portable = {
      fileName: portableFileName,
      size,
      sha256,
      url: `${REPO_URL}/releases/download/${tag}/${portableFileName}`,
    };
  }

  if (!manifest.installer && !manifest.portable) {
    throw new Error(`No release executables found in ${outDir}`);
  }

  const latestJsonPath = path.join(outDir, 'latest.json');
  fs.writeFileSync(latestJsonPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const mdLines = [
    `## HexPilot ${tag}`,
    '',
    '### 更新内容',
    ...manifest.notes.map((line) => `- ${line}`),
    '',
    '### 文件与 SHA-256 校验值',
  ];
  if (manifest.installer) {
    mdLines.push(
      `- **安装版（推荐）**：\`${manifest.installer.fileName}\`（${(manifest.installer.size / 1024 / 1024).toFixed(1)} MB）`,
      `  - SHA-256: \`${manifest.installer.sha256}\``
    );
  }
  if (manifest.portable) {
    mdLines.push(
      `- **绿色便携版**：\`${manifest.portable.fileName}\`（${(manifest.portable.size / 1024 / 1024).toFixed(1)} MB）`,
      `  - SHA-256: \`${manifest.portable.sha256}\``
    );
  }
  mdLines.push(
    '',
    '> 提示：安装 `v1.8.0` 及以上版本后，后续更新可直接在软件内「检查更新 → 一键下载并校验安装」，内置国内加速镜像，无需手动下载。'
  );

  const notesMdPath = path.join(outDir, 'release-notes.md');
  fs.writeFileSync(notesMdPath, `${mdLines.join('\n')}\n`, 'utf8');

  return { manifest, latestJsonPath, notesMdPath };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { manifest, latestJsonPath } = generateReleaseManifest();
  console.log(`Generated ${latestJsonPath} for ${manifest.tag}`);
  if (manifest.installer) {
    console.log(`  installer: ${manifest.installer.fileName} (${manifest.installer.size} B, sha256=${manifest.installer.sha256})`);
  }
  if (manifest.portable) {
    console.log(`  portable:  ${manifest.portable.fileName} (${manifest.portable.size} B, sha256=${manifest.portable.sha256})`);
  }
}
