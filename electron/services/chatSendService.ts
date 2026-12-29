import { app, clipboard } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ChatSendRequest, ChatSendResponse, GamePhase } from '../../src/types/game';
import type { LcuService } from './lcuService';

const execFileAsync = promisify(execFile);

async function resolveChatScriptPath(): Promise<string> {
  const candidates = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'electron', 'scripts', 'send-game-chat.ps1'),
    path.join(app.getAppPath().replace(/app\.asar$/i, 'app.asar.unpacked'), 'electron', 'scripts', 'send-game-chat.ps1'),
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

export class ChatSendService {
  private lcu: LcuService;
  private sending = false;

  constructor(lcu: LcuService) {
    this.lcu = lcu;
  }

  async sendMessages(req: ChatSendRequest, activePhase: GamePhase): Promise<ChatSendResponse> {
    const cleanLines = (req.lines || [])
      .map((l) => String(l || '').trim())
      .filter(Boolean)
      .slice(0, 6);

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
      clipboard.writeText(cleanLines.join('\n'));
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: `已复制 ${cleanLines.length} 行战力播报到剪贴板，在游戏里按 Enter → Ctrl+V 即可发送`,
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

    this.sending = true;
    try {
      const wantChampSelect =
        req.mode === 'champ-select' ||
        (req.mode === 'auto' && activePhase === 'ChampSelect' && this.lcu.isConnected());

      if (wantChampSelect) {
        const res = await this.lcu.sendChampSelectChat(cleanLines);
        if (res.ok) {
          return {
            ok: true,
            channel: 'lcu-champ-select',
            sentCount: res.sentCount,
            message: `已直发 ${res.sentCount} 行战力播报到选人聊天室`,
          };
        }
        if (req.mode === 'champ-select') {
          return {
            ok: false,
            channel: 'none',
            sentCount: 0,
            message: res.error || '选人聊天室直发失败',
            error: res.error,
          };
        }
        // In 'auto' mode, if LCU conversation was absent, fall through to in-game paste
      }

      if (process.platform !== 'win32') {
        clipboard.writeText(cleanLines.join('\n'));
        return {
          ok: true,
          channel: 'clipboard',
          sentCount: cleanLines.length,
          message: `当前非 Windows 环境，已复制 ${cleanLines.length} 行播报到剪贴板`,
        };
      }

      return await this.sendViaWindowsGameInput(cleanLines, {
        allChat: Boolean(req.allChat),
        delayMs: Math.max(0, Math.min(5000, Number(req.delayMs ?? 0))),
      });
    } finally {
      this.sending = false;
    }
  }

  private async sendViaWindowsGameInput(
    lines: string[],
    opts: { allChat: boolean; delayMs: number }
  ): Promise<ChatSendResponse> {
    const tmpDir = path.join(os.tmpdir(), 'hexpilot-chat');
    await fs.mkdir(tmpDir, { recursive: true });
    const nonce = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const linesFile = path.join(tmpDir, `lines-${nonce}.txt`);
    const outFile = path.join(tmpDir, `out-${nonce}.json`);

    try {
      await fs.writeFile(linesFile, lines.join('\n'), 'utf8');
      const scriptPath = await resolveChatScriptPath();
      const timeoutMs = opts.delayMs + lines.length * 1400 + 8000;

      await execFileAsync(
        'powershell.exe',
        [
          '-STA',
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
          opts.allChat ? '1' : '0',
          '-DelayMs',
          String(opts.delayMs),
          '-LineIntervalMs',
          '540',
          '-FocusGame',
          '1',
        ],
        { timeout: timeoutMs, windowsHide: true }
      );

      const raw = await fs.readFile(outFile, 'utf8');
      const parsed = JSON.parse(raw) as {
        ok?: boolean;
        sentCount?: number;
        focusedGame?: boolean;
        error?: string;
      };
      if (!parsed.ok) {
        clipboard.writeText(lines.join('\n'));
        return {
          ok: false,
          channel: 'clipboard',
          sentCount: 0,
          message: `游戏内输入失败，已自动复制到剪贴板：${parsed.error || '未知错误'}`,
          error: parsed.error || '游戏内输入失败',
        };
      }

      const channelLabel = opts.allChat ? '所有人聊天框' : '队伍聊天框';
      return {
        ok: true,
        channel: 'ingame-paste',
        sentCount: parsed.sentCount ?? lines.length,
        message: parsed.focusedGame
          ? `已自动切回游戏并向${channelLabel}输入 ${parsed.sentCount ?? lines.length} 行战力播报`
          : `已向当前焦点窗口聊天框输入 ${parsed.sentCount ?? lines.length} 行（若未在游戏中，请进对局后按快捷键发送）`,
      };
    } catch (err) {
      clipboard.writeText(lines.join('\n'));
      const msg = err instanceof Error ? err.message : '游戏内输入脚本执行异常';
      return {
        ok: false,
        channel: 'clipboard',
        sentCount: 0,
        message: `已保底复制到剪贴板（输入异常：${msg}）`,
        error: msg,
      };
    } finally {
      await fs.unlink(linesFile).catch(() => {});
      await fs.unlink(outFile).catch(() => {});
    }
  }
}
