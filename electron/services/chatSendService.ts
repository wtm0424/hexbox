import { app, BrowserWindow, clipboard } from 'electron';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { formatClipboardBroadcast } from '../../src/engine/horseEngine';
import type { ChatSendRequest, ChatSendResponse, GamePhase } from '../../src/types/game';
import type { LcuService } from './lcuService';

const execFileAsync = promisify(execFile);
const SEND_COOLDOWN_MS = 4500;

async function resolveChatScriptPath(): Promise<string> {
  const candidates = [
    path.join(
      process.resourcesPath || '',
      'app.asar.unpacked',
      'electron',
      'scripts',
      'send-game-chat.ps1'
    ),
    path.join(
      app.getAppPath().replace(/app\.asar$/i, 'app.asar.unpacked'),
      'electron',
      'scripts',
      'send-game-chat.ps1'
    ),
    path.join(app.getAppPath(), 'electron', 'scripts', 'send-game-chat.ps1'),
    path.resolve(__dirname, '../electron/scripts/send-game-chat.ps1'),
  ];
  for (const p of candidates) {
    try {
      await fs.access(p);
      return p;
    } catch {
      // try next candidate
    }
  }
  return candidates[0];
}

interface PsChatResult {
  ok: boolean;
  sentCount: number;
  focusedGame: boolean;
  inputSize: number;
  errorCode?: string;
  error?: string;
}

/**
 * Multi-channel chat broadcast service (zero DLL injection, zero memory access):
 * - ChampSelect: Riot's official local LCU `/lol-chat/v1/conversations` API with rate pacing & cooldown.
 * - InProgress (button click or explicit in-game send): Windows Win32 `SendInput(KEYEVENTF_UNICODE)`
 *   via unpacked `send-game-chat.ps1`, bypassing LoL's native external Ctrl+V clipboard block, with
 *   foreground-window verification and UIPI elevation detection.
 * - Clipboard: optional single-line copy for QQ/WeChat/KOOK or ChampSelect paste.
 */
export class ChatSendService {
  private lcu: LcuService;
  private sending = false;
  private lastSendAt = 0;

  constructor(lcu: LcuService) {
    this.lcu = lcu;
  }

  private writeCleanClipboard(lines: string[]): { text: string; isSingleLine: boolean } {
    const text = formatClipboardBroadcast(lines);
    clipboard.writeText(text);
    return { text, isSingleLine: !text.includes('\n') };
  }

  private async sendViaInGameUnicode(
    lines: string[],
    options: { allChat: boolean; focusGame: boolean }
  ): Promise<ChatSendResponse> {
    if (process.platform !== 'win32') {
      this.writeCleanClipboard(lines);
      return {
        ok: false,
        channel: 'clipboard',
        sentCount: 0,
        message: '当前非 Windows 环境，无法向游戏窗口直发，已暂存到剪贴板',
        error: '仅 Windows 客户端支持局内一键发送',
      };
    }

    const scriptPath = await resolveChatScriptPath();
    try {
      await fs.access(scriptPath);
    } catch {
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message: '未找到局内发送脚本 send-game-chat.ps1，请重新安装完整版客户端',
        error: `Missing script: ${scriptPath}`,
      };
    }

    const token = crypto.randomBytes(6).toString('hex');
    const tmpDir = path.join(os.tmpdir(), 'hexpilot-chat');
    const linesFile = path.join(tmpDir, `lines-${token}.txt`);
    const outFile = path.join(tmpDir, `out-${token}.json`);

    await fs.mkdir(tmpDir, { recursive: true });
    await fs.writeFile(linesFile, lines.join('\n'), 'utf8');

    // Gently blur HexPilot window before transferring focus back to League of Legends.exe
    if (options.focusGame) {
      try {
        BrowserWindow.getFocusedWindow()?.blur();
      } catch {
        // ignore
      }
    }

    try {
      await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
          '-LinesFile',
          linesFile,
          '-OutputJsonPath',
          outFile,
          '-AllChat',
          options.allChat ? '1' : '0',
          '-FocusGame',
          options.focusGame ? '1' : '0',
          '-LineIntervalMs',
          '480',
        ],
        {
          timeout: 15000,
          windowsHide: true,
        }
      );

      const raw = await fs.readFile(outFile, 'utf8');
      const parsed = JSON.parse(raw.replace(/^\uFEFF/, '').trim()) as PsChatResult;

      if (parsed.ok) {
        this.lastSendAt = Date.now();
        const channelLabel = options.allChat ? '全体聊天 (/all)' : '队内聊天';
        return {
          ok: true,
          channel: 'in-game-unicode',
          sentCount: parsed.sentCount || lines.length,
          message: `已一键发送 ${parsed.sentCount || lines.length} 行战力播报到游戏内${channelLabel}`,
        };
      }

      if (parsed.errorCode === 'GAME_WINDOW_NOT_FOUND') {
        return {
          ok: false,
          channel: 'none',
          sentCount: 0,
          message: '未检测到运行中的《英雄联盟》对局窗口（请确认已进入对局画面）',
          error: parsed.error || 'Game window not found',
        };
      }

      if (parsed.errorCode === 'GAME_NOT_FOREGROUND') {
        return {
          ok: false,
          channel: 'none',
          sentCount: 0,
          message: options.focusGame
            ? '未能自动切回游戏窗口，请先切回《英雄联盟》无边框画面后重试'
            : '当前前台不是《英雄联盟》对局窗口（已跳过发送，防止误发到其他软件）',
          error: parsed.error || 'Game window not foreground',
        };
      }

      if (parsed.errorCode === 'UIPI_BLOCKED') {
        return {
          ok: false,
          channel: 'none',
          sentCount: parsed.sentCount || 0,
          uipiBlocked: true,
          message:
            '发送被 Windows 权限隔离拦截：国服 WeGame 游戏进程以管理员权限运行，请右键「以管理员身份运行」HexPilot 后再点击一键发送',
          error: parsed.error || 'UIPI blocked SendInput',
        };
      }

      if (parsed.errorCode === 'FOCUS_LOST') {
        return {
          ok: false,
          channel: 'in-game-unicode',
          sentCount: parsed.sentCount || 0,
          message: `发送中途离开游戏窗口，已安全中止（已发出 ${parsed.sentCount || 0} 行）`,
          error: parsed.error,
        };
      }

      return {
        ok: false,
        channel: 'none',
        sentCount: parsed.sentCount || 0,
        message: parsed.error ? `局内发送失败：${parsed.error}` : '局内发送失败',
        error: parsed.error,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message: `局内发送异常：${msg}`,
        error: msg,
      };
    } finally {
      await fs.rm(linesFile, { force: true }).catch(() => {});
      await fs.rm(outFile, { force: true }).catch(() => {});
    }
  }

  async sendMessages(
    req: ChatSendRequest,
    activePhase: GamePhase,
    strictReadOnly = false
  ): Promise<ChatSendResponse> {
    const cleanLines = (req.lines || [])
      .map((l) => String(l || '').replace(/\r?\n/g, ' ').trim())
      .filter(Boolean)
      .slice(0, 4);

    if (cleanLines.length === 0) {
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message: '播报内容为空',
        error: '没有可发送的播报文案',
      };
    }

    if (req.mode === 'clipboard') {
      const { isSingleLine } = this.writeCleanClipboard(cleanLines);
      const fmt = isSingleLine ? '单行文案' : `${cleanLines.length} 行文案`;
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: `已复制${fmt}到剪贴板（可粘贴至选人框 / QQ / 微信 / KOOK 开黑群）`,
      };
    }

    if (strictReadOnly) {
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message:
          '当前已开启「纯只读安全模式」，已锁定自动发送；请到「设置中心 → 常规与安全」关闭后再点一键发送',
        error: '纯只读安全模式已开启',
      };
    }

    if (this.sending) {
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message: '正在发送上一条消息，请稍候',
        error: '正在发送上一条聊天消息，请稍候片刻',
      };
    }

    const elapsed = Date.now() - this.lastSendAt;
    if (elapsed < SEND_COOLDOWN_MS) {
      const waitSec = Math.ceil((SEND_COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message: `为防刷屏限流，请 ${waitSec} 秒后再发送`,
        error: `冷却中（${waitSec}s）`,
      };
    }

    const resolvedMode: 'champ-select' | 'in-game' =
      req.mode === 'champ-select'
        ? 'champ-select'
        : req.mode === 'in-game'
          ? 'in-game'
          : activePhase === 'ChampSelect' && this.lcu.isConnected()
            ? 'champ-select'
            : 'in-game';

    this.sending = true;
    try {
      if (resolvedMode === 'champ-select') {
        const res = await this.lcu.sendChampSelectChat(cleanLines);
        if (res.ok) {
          this.lastSendAt = Date.now();
          return {
            ok: true,
            channel: 'lcu-champ-select',
            sentCount: res.sentCount,
            message: `已直发 ${res.sentCount} 行战力播报到选人聊天室`,
          };
        }
        return {
          ok: false,
          channel: 'none',
          sentCount: 0,
          message: res.error || '选人聊天室直发失败',
          error: res.error,
        };
      }

      return await this.sendViaInGameUnicode(cleanLines, {
        allChat: Boolean(req.allChat),
        focusGame: req.focusGame !== false,
      });
    } finally {
      this.sending = false;
    }
  }
}
