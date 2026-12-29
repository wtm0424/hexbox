import { clipboard } from 'electron';
import { formatClipboardBroadcast } from '../../src/engine/horseEngine';
import type { ChatSendRequest, ChatSendResponse, GamePhase } from '../../src/types/game';
import type { LcuService } from './lcuService';

const LCU_CHAT_COOLDOWN_MS = 5000;

/**
 * Zero-injection, zero-SendInput chat broadcast service:
 * - In ChampSelect (when LCU is connected): uses Riot's official local LCU chat room API with rate pacing & cooldown.
 * - Clipboard copy formats concise summaries as a single line (no `\n`) for ChampSelect/Lobby/group chats;
 *   note that League of Legends' in-game executable (`League of Legends.exe`) natively blocks external Windows Ctrl+V paste.
 */
export class ChatSendService {
  private lcu: LcuService;
  private sending = false;
  private lastLcuSendAt = 0;

  constructor(lcu: LcuService) {
    this.lcu = lcu;
  }

  private writeCleanClipboard(lines: string[]): { text: string; isSingleLine: boolean } {
    const text = formatClipboardBroadcast(lines);
    clipboard.writeText(text);
    return { text, isSingleLine: !text.includes('\n') };
  }

  private buildClipboardMessage(
    lineCount: number,
    activePhase: GamePhase,
    isSingleLine: boolean,
    prefix?: string
  ): string {
    const head = prefix ? `${prefix}：` : '';
    const fmt = isSingleLine ? '单行文案' : `${lineCount} 行文案`;
    if (activePhase === 'InProgress') {
      return `${head}已复制${fmt}到剪贴板（提示：LOL 局内客户端原生禁用外部 Ctrl+V 粘贴，可贴至开黑群/语音，或直接看悬浮窗）`;
    }
    if (activePhase === 'ChampSelect') {
      return `${head}已复制${fmt}到剪贴板（选人聊天框可直接 Ctrl+V，或点击「直发选人聊天室」）`;
    }
    return `${head}已复制${fmt}到剪贴板（可粘贴至选人框 / 房间聊天 / 开黑群）`;
  }

  async sendMessages(
    req: ChatSendRequest,
    activePhase: GamePhase,
    strictReadOnly = false
  ): Promise<ChatSendResponse> {
    const cleanLines = (req.lines || [])
      .map((l) => String(l || '').trim())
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

    if (strictReadOnly) {
      const { isSingleLine } = this.writeCleanClipboard(cleanLines);
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: this.buildClipboardMessage(
          cleanLines.length,
          activePhase,
          isSingleLine,
          '纯只读安全模式（不发起 LCU 写请求）'
        ),
      };
    }

    const wantChampSelect =
      req.mode === 'champ-select' ||
      (req.mode === 'auto' && activePhase === 'ChampSelect' && this.lcu.isConnected());

    if (!wantChampSelect) {
      const { isSingleLine } = this.writeCleanClipboard(cleanLines);
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: this.buildClipboardMessage(cleanLines.length, activePhase, isSingleLine),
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

    const elapsed = Date.now() - this.lastLcuSendAt;
    if (elapsed < LCU_CHAT_COOLDOWN_MS) {
      const waitSec = Math.ceil((LCU_CHAT_COOLDOWN_MS - elapsed) / 1000);
      return {
        ok: false,
        channel: 'none',
        sentCount: 0,
        message: `为防聊天室限流，请 ${waitSec} 秒后再直发（也可直接点击复制文案）`,
        error: `冷却中（${waitSec}s）`,
      };
    }

    this.sending = true;
    try {
      const res = await this.lcu.sendChampSelectChat(cleanLines);
      if (res.ok) {
        this.lastLcuSendAt = Date.now();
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

      // In 'auto' mode, cleanly fall back to zero-risk clipboard copy
      const { isSingleLine } = this.writeCleanClipboard(cleanLines);
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: this.buildClipboardMessage(
          cleanLines.length,
          activePhase,
          isSingleLine,
          '当前不在选人聊天室'
        ),
      };
    } finally {
      this.sending = false;
    }
  }
}
