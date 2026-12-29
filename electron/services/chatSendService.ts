import { clipboard } from 'electron';
import type { ChatSendRequest, ChatSendResponse, GamePhase } from '../../src/types/game';
import type { LcuService } from './lcuService';

const LCU_CHAT_COOLDOWN_MS = 5000;

/**
 * Zero-injection, zero-SendInput chat broadcast service:
 * - In ChampSelect (when LCU is connected): uses Riot's official local LCU chat room API with rate pacing & cooldown.
 * - During InProgress / all other phases: writes cleanly to the OS clipboard so the user pastes manually (Enter -> Ctrl+V),
 *   avoiding any synthetic SendInput keystrokes into League of Legends.exe or teamfight focus interference.
 */
export class ChatSendService {
  private lcu: LcuService;
  private sending = false;
  private lastLcuSendAt = 0;

  constructor(lcu: LcuService) {
    this.lcu = lcu;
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
      clipboard.writeText(cleanLines.join('\n'));
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: `纯只读安全模式：已安全复制 ${cleanLines.length} 行到剪贴板（不发起任何 LCU 写请求）`,
      };
    }

    const wantChampSelect =
      req.mode === 'champ-select' ||
      (req.mode === 'auto' && activePhase === 'ChampSelect' && this.lcu.isConnected());

    if (!wantChampSelect) {
      clipboard.writeText(cleanLines.join('\n'));
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: `已安全复制 ${cleanLines.length} 行播报到剪贴板，游戏内按 Enter → Ctrl+V 发送（零模拟按键）`,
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
      clipboard.writeText(cleanLines.join('\n'));
      return {
        ok: true,
        channel: 'clipboard',
        sentCount: cleanLines.length,
        message: `当前不在选人聊天室，已安全复制 ${cleanLines.length} 行到剪贴板（按 Enter → Ctrl+V 发送）`,
      };
    } finally {
      this.sending = false;
    }
  }
}
