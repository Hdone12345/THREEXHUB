import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  MessageCircle,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
}

interface HubAiChatbotProps {
  currentPage?: string;
  userName?: string;
  isHidden?: boolean;
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome-3xhub',
  role: 'assistant',
  text:
    'Welcome to **3XHUB**! I am your 3XHUB support assistant. Ask me anything about our services — NIN, BVN, CAC, TIN, Data, Airtime, Wallet funding, receipts, or tracking your orders.',
  timestamp: 'Now',
};

const QUICK_PROMPTS = [
  'How to fund my Wallet',
  'How do I run a NIN Verification?',
  'Data and Airtime pricing',
  'How to process BVN or CAC Registration',
];

function formatTimeNow(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function renderFormattedText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
    const trimmed = line.trim();
    if (!trimmed) {
      return <div key={`sp-${lineIdx}`} className="h-2" />;
    }

    const isBullet = /^[-*•]\s+/.test(trimmed);
    const cleanLine = isBullet ? trimmed.replace(/^[-*•]\s+/, '') : line;

    // Render **bold** spans safely without raw HTML injection
    const parts = cleanLine.split(/(\*\*[^*]+\*\*)/g);
    const renderedParts = parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        return (
          <strong key={`b-${lineIdx}-${idx}`} className="font-bold text-white">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return <React.Fragment key={`t-${lineIdx}-${idx}`}>{part}</React.Fragment>;
    });

    if (isBullet) {
      return (
        <div key={`li-${lineIdx}`} className="flex items-start gap-2 pl-1">
          <span className="text-sky-400 font-bold select-none">•</span>
          <span className="flex-1">{renderedParts}</span>
        </div>
      );
    }

    return (
      <p key={`p-${lineIdx}`} className="leading-relaxed">
        {renderedParts}
      </p>
    );
  });
}

export default function HubAiChatbot({
  currentPage,
  userName,
  isHidden = false,
}: HubAiChatbotProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [inputValue, setInputValue] = useState('');
  const [sessionId, setSessionId] = useState<string>('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, isOpen]);

  useEffect(() => {
    if (isOpen) {
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 150);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen]);

  if (isHidden) return null;

  const sendMessage = async (rawText: string) => {
    const cleanText = rawText.trim();
    if (!cleanText || sending) return;

    setErrorMsg(null);
    setLastFailedPrompt(null);

    const userMsg: ChatMessage = {
      id: `usr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: cleanText,
      timestamp: formatTimeNow(),
    };

    const historyForServer = messages
      .filter((m) => m.id !== WELCOME_MESSAGE.id)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);
    setInputValue('');
    setSending(true);

    try {
      const res = await apiFetch('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: cleanText,
          sessionId: sessionId || undefined,
          history: historyForServer,
          currentPage,
          userName,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reply?: string;
        sessionId?: string;
        error?: string;
      };

      if (!res.ok || !data.reply) {
        setErrorMsg(
          data.error ||
            'Unable to reach 3XHUB Assistant right now. Please try again or contact 07053929006.'
        );
        setLastFailedPrompt(cleanText);
        return;
      }

      if (data.sessionId) {
        setSessionId(data.sessionId);
      }

      const replyMsg: ChatMessage = {
        id: `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: data.reply,
        timestamp: formatTimeNow(),
      };

      setMessages((prev) => [...prev, replyMsg]);
    } catch {
      setErrorMsg(
        'Network issue while contacting 3XHUB Assistant. Please check your connection and retry.'
      );
      setLastFailedPrompt(cleanText);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessage(inputValue);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage(inputValue);
    }
  };

  const handleResetChat = () => {
    setMessages([WELCOME_MESSAGE]);
    setSessionId('');
    setErrorMsg(null);
    setLastFailedPrompt(null);
    setInputValue('');
  };

  const showQuickPrompts = messages.length <= 1 && !sending;

  return (
    <>
      {/* Floating Launcher Button (compact, respects mobile sticky budget) */}
      {!isOpen && (
        <button
          type="button"
          onClick={() => setIsOpen(true)}
          aria-label="Open 3XHUB Help Assistant"
          className="fixed bottom-20 right-4 sm:bottom-6 sm:right-6 z-40 flex items-center gap-2.5 h-12 px-4 rounded-2xl bg-[#0D1629] hover:bg-[#13203B] border border-sky-400/40 text-white shadow-xl shadow-slate-950/60 transition-transform duration-150 hover:scale-[1.03] active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-sky-400"
        >
          <span className="w-8 h-8 rounded-xl bg-sky-400 text-slate-950 flex items-center justify-center shrink-0">
            <MessageCircle className="w-4 h-4" />
          </span>
          <span className="text-xs font-bold tracking-tight whitespace-nowrap">
            Ask 3XHUB
          </span>
        </button>
      )}

      {/* Multi-turn Chat Drawer / Modal */}
      {isOpen && (
        <div
          role="dialog"
          aria-label="3XHUB Help Assistant"
          className="fixed inset-x-3 bottom-3 sm:inset-x-auto sm:right-6 sm:bottom-6 z-50 w-auto sm:w-[400px] max-h-[82vh] sm:max-h-[600px] flex flex-col rounded-2xl bg-[#0A1224] border border-white/15 shadow-2xl shadow-black/75 overflow-hidden"
        >
          {/* Chat Header */}
          <div className="flex items-center justify-between gap-3 px-4 py-3.5 bg-[#0D1629] border-b border-white/10 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-sky-400/15 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
                <MessageCircle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-white truncate">3XHUB Help Assistant</h2>
                <p className="text-[11px] text-slate-400 truncate">
                  24/7 Support · RC9322100
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleResetChat}
                title="Start new conversation"
                aria-label="Start new conversation"
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                title="Close chat"
                aria-label="Close chat"
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Scrollable Message Thread */}
          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5 min-h-[260px]">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] space-y-1.5 ${
                      isUser
                        ? 'bg-sky-400 text-slate-950 font-medium rounded-br-md'
                        : 'bg-[#111D35] border border-white/10 text-slate-200 rounded-bl-md'
                    }`}
                  >
                    {isUser ? (
                      <p className="leading-relaxed whitespace-pre-wrap break-words">{msg.text}</p>
                    ) : (
                      <div className="space-y-1 break-words">{renderFormattedText(msg.text)}</div>
                    )}
                  </div>
                  <span className="mt-1 px-1 text-[10px] text-slate-500 tabular-nums">
                    {isUser ? 'You' : '3XHUB'} · {msg.timestamp}
                  </span>
                </div>
              );
            })}

            {showQuickPrompts && (
              <div className="pt-1 space-y-2">
                <p className="text-[11px] font-semibold text-slate-400">
                  Quick questions
                </p>
                <div className="grid grid-cols-1 gap-1.5">
                  {QUICK_PROMPTS.map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void sendMessage(q)}
                      className="text-left px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-sky-500/15 border border-white/10 hover:border-sky-400/35 text-xs text-slate-200 transition cursor-pointer"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sending && (
              <div className="flex items-start">
                <div className="px-3.5 py-2.5 rounded-2xl rounded-bl-md bg-[#111D35] border border-white/10 text-xs text-slate-300 flex items-center gap-2">
                  <span className="inline-flex gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce [animation-delay:-0.2s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce [animation-delay:-0.1s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-bounce" />
                  </span>
                  <span>3XHUB is typing...</span>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-400/30 text-xs text-rose-200 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{errorMsg}</p>
                </div>
                {lastFailedPrompt && (
                  <button
                    type="button"
                    onClick={() => {
                      const promptToRetry = lastFailedPrompt;
                      setLastFailedPrompt(null);
                      setErrorMsg(null);
                      void sendMessage(promptToRetry);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-semibold text-[11px] cursor-pointer"
                  >
                    Retry message
                  </button>
                )}
              </div>
            )}

            <div ref={threadEndRef} />
          </div>

          {/* Input Composer */}
          <form
            onSubmit={handleSubmit}
            className="p-3 bg-[#0D1629] border-t border-white/10 space-y-2 shrink-0"
          >
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyDown}
                maxLength={2000}
                placeholder="Type your question here..."
                className="flex-1 resize-none max-h-24 px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400 text-xs sm:text-sm text-white placeholder:text-slate-500 outline-none"
              />
              <button
                type="submit"
                disabled={sending || !inputValue.trim()}
                aria-label="Send message"
                className="w-10 h-10 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-45 text-slate-950 flex items-center justify-center shrink-0 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <Send className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-between text-[10px] text-slate-500 px-1">
              <span>Support: 07053929006</span>
              <a
                href="mailto:abba3timescyberguru@gmail.com"
                className="hover:text-sky-300 transition truncate"
              >
                abba3timescyberguru@gmail.com
              </a>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
