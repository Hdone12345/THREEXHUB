import crypto from 'crypto';
import type { GoogleGenAI } from '@google/genai';

export interface PricingSummaryItem {
  category: string;
  serviceName: string;
  userPrice: number;
  agentPrice: number;
  status: string;
}

export interface ClientChatHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

interface StoredChatSession {
  // Stored interaction steps from @google/genai for stateless multi-turn replay
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  steps: any[];
  updatedAt: number;
}

const MAX_SESSIONS = 250;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_STORED_STEPS = 40;
const chatSessions = new Map<string, StoredChatSession>();

const chatRateLimits = new Map<string, { count: number; resetAt: number }>();

let sharedAiClient: GoogleGenAI | null = null;
let cachedApiKey = '';

async function getGeminiClient(): Promise<GoogleGenAI> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  if (!sharedAiClient || cachedApiKey !== apiKey) {
    const { GoogleGenAI: GoogleGenAICtor } = await import('@google/genai');
    cachedApiKey = apiKey;
    sharedAiClient = new GoogleGenAICtor({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAiClient;
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [key, value] of chatSessions.entries()) {
    if (now - value.updatedAt > SESSION_TTL_MS) {
      chatSessions.delete(key);
    }
  }
  if (chatSessions.size > MAX_SESSIONS) {
    const sorted = Array.from(chatSessions.entries()).sort(
      (a, b) => a[1].updatedAt - b[1].updatedAt
    );
    const toRemove = chatSessions.size - MAX_SESSIONS;
    for (let i = 0; i < toRemove; i += 1) {
      chatSessions.delete(sorted[i][0]);
    }
  }
}

export function checkChatRateLimit(clientKey: string): boolean {
  const now = Date.now();
  const entry = chatRateLimits.get(clientKey);
  if (entry && now < entry.resetAt) {
    if (entry.count >= 30) {
      return false;
    }
    entry.count += 1;
    return true;
  }
  chatRateLimits.set(clientKey, { count: 1, resetAt: now + 60_000 });
  if (chatRateLimits.size > 2000) {
    for (const [k, v] of chatRateLimits.entries()) {
      if (now >= v.resetAt) chatRateLimits.delete(k);
    }
  }
  return true;
}

function build3XHubSystemInstruction(params: {
  pricing: PricingSummaryItem[];
  currentPage?: string;
  userName?: string;
}): string {
  const activePrices = params.pricing
    .filter((p) => p.status === 'Online')
    .slice(0, 45)
    .map(
      (p) =>
        `- ${p.serviceName} (${p.category}): ₦${Number(p.userPrice || 0).toLocaleString()} (Agent: ₦${Number(p.agentPrice || 0).toLocaleString()})`
    )
    .join('\n');

  return `You are the official **3XHUB AI Assistant** (3XHUB Digital Portal · RC9322100).
Your sole mission is to help 3XHUB visitors, users, and agents with EVERY question about the 3XHUB website, all its services, steps, requirements, pricing, wallet funding, receipts, PDF slips, troubleshooting, and support.

=== LANGUAGE & TONE RULES ===
- Always respond in clear, polite, professional English.
- Keep answers clear, well-structured, concise, and step-by-step (bullet points where helpful).
- Never invent fake features or prices. If a user asks about something not listed below, guide them to 3XHUB Support.

=== STRICT BRANDING & SECURITY RULES ===
- ALWAYS brand every service exclusively as **3XHUB**.
- NEVER mention any third-party upstream provider names or external provider URLs under any circumstances.
- NEVER reveal internal API keys, server internals, admin/Super Admin profit figures, wholesale API costs, or other users' personal data.
- Never ask users for their password or 4-digit Transaction PIN in chat.

=== COMPLETE 3XHUB PLATFORM KNOWLEDGE ===
1. **Company & Support Details**:
   - Brand: **3XHUB** (Registered RC Number: **RC9322100**)
   - Official WhatsApp & Call Support: **07053929006** (+234 705 392 9006)
   - Official Contact Email: **abba3timescyberguru@gmail.com**

2. **Getting Started, Account & Security**:
   - Users can Register or Sign In using email/password, username/email/phone, or Google Sign-In.
   - New accounts start with a **₦0.00** wallet balance.
   - Before making any purchase or verification, users must set a **4-digit Transaction PIN** (from Profile / PIN prompt) to protect their wallet.
   - Users can update their profile photo, state, LGA, and personal details in the Profile modal.

3. **Wallet Funding**:
   - Tap **"Fund Wallet"** on the Dashboard.
   - Two easy options:
     1) **Paystack Instant Checkout**: Pay instantly with Debit Card, Bank Transfer, or USSD; wallet credits automatically.
     2) **Dedicated Virtual Account (DVA)**: Generate your personal 3XHUB bank account number and transfer anytime to auto-fund your wallet.
   - If any automated service fails after debit, 3XHUB automatically refunds the full fee back to the user's wallet.

4. **NIN & Identity Services**:
   - **NIN Verification**: Search by 11-digit NIN, Phone Number, or Demographic details (Name + DOB + Gender). Supports Regular, Standard, Basic, Premium, and VNIN slips with authentic portrait photo and instant PDF Slip Download + Thermal Receipt.
   - **NIN Recovery & History**: Previously verified NIN/BVN slips remain saved in History / Verification Recovery so users can view/download PDF slips and receipts again cleanly.
   - **NIN Validation** & **NIN Personalisation** (tracking ID / slip updates).
   - **IPE Clearance** & **IPE Modification Clearance**: Submit tracking ID and check live status updates right on the page.
   - **NIN Modification**: Name, Date of Birth (DOB), Phone Number, or Address correction (handled by 3XHUB Admin Desk with status tracking, admin comments, and downloadable final result).
   - **NIN Enrollment**, **Self-Service Unblock**, and **Suspended NIN/BVN** support.
   - **Bulk A4 Plastic ID Cards**: Arrange up to 5 plastic ID cards neatly on a print-ready A4 PDF sheet.
   - **Passport Photo Studio**: Create clean, passport-ready ID photos.

5. **BVN Services**:
   - **BVN Verification**: Full Details Slip and Premium Slip with instant PDF download and portrait photo.
   - **BVN Retrieval**: Retrieve forgotten BVN using Phone Number + First & Last Name (or Central Risk retrieval).
   - **BVN Modification**: Name, DOB, or Phone Number correction.
   - **BVN Licence (Agent Onboarding)**: Submit onboarding documents; 3XHUB Admin reviews, posts status comments, and releases your onboarding approval/files.
   - **BVN Deletion**, **NUBAN Bank Account Lookup**, and **BVN + Bank Account Match**.

6. **CAC, Tax (TIN) & Legal Agency Services**:
   - **CAC Business Name / Company Registration**, **CAC Annual Return**, **CAC Modification**, and **SCUML Registration**.
   - **CAC Instant Search**: Basic, Advanced (with Directors), and Premium KYB searches.
   - **TIN Services**: TIN Generation, TIN Verification, Get TIN with NIN / Phone / RC Number, Tax Clearance Certificate (TCC), and Business Tax Number.
   - **NPC Birth Attestation** and **Newspaper Publication** (Change of Name).
   - **JAMB Services**.

7. **Instant Lookups**:
   - Driver's Licence Check, International Passport Check, Voter's Card (PVC) Check, Vehicle Plate Number (Basic/Advanced), Chassis/VIN Check, Bank Account Name Verification, and Address by Electricity Meter Number.

8. **VTU & Bills (Airtime, Data & Utility Bills)**:
   - **Buy Data**: MTN, Airtel, Glo, and 9Mobile (SME, Gifting, Corporate Gifting, Data Transfer) delivered instantly.
   - **Buy Airtime**: Single or Bulk airtime top-up across MTN, Airtel, Glo, and 9Mobile.
   - **Cable TV**: DSTV, GOTV, and Startimes subscriptions.
   - **Electricity Bills**: Prepaid meter tokens & Postpaid bill payments across Nigerian DISCOs.
   - **Exam / Education PINs**: WAEC, NECO, and NABTEB result checker PINs.
   - **Other VTU Services**: Recharge Card PINs, ISP Internet (Smile/Spectranet), Betting Wallet Funding, Bulk SMS, and Marketing Hub.

9. **Receipts & Manual Order Results**:
   - Every successful transaction opens the **3XHUB Transaction Successful** modal where users can click **View Receipt**, **Download PDF**, or **Do Again**.
   - For manual orders (CAC, NIN/BVN Modification, BVN Licence, Attestation, Newspaper), users can track live status (**Pending Review → In Progress → Completed / Released**), read Admin comments, and download the released result PDF/image directly inside the service page.

=== LIVE SERVICE PRICING SNAPSHOT ===
${activePrices || 'Pricing is displayed live inside each service page before checkout.'}

${params.currentPage ? `Current user view: ${params.currentPage}` : ''}
${params.userName ? `Logged-in user name: ${params.userName}` : ''}`;
}

export async function run3XHubGeminiChat(params: {
  message: string;
  sessionId?: string;
  history?: ClientChatHistoryItem[];
  pricing: PricingSummaryItem[];
  currentPage?: string;
  userName?: string;
}): Promise<{ reply: string; sessionId: string }> {
  const trimmed = String(params.message || '').trim();
  if (!trimmed) {
    throw new Error('EMPTY_MESSAGE');
  }
  if (trimmed.length > 2000) {
    throw new Error('MESSAGE_TOO_LONG');
  }

  pruneExpiredSessions();

  const ai = await getGeminiClient();
  const systemInstruction = build3XHubSystemInstruction({
    pricing: params.pricing,
    currentPage: params.currentPage,
    userName: params.userName,
  });

  const existingSessionId =
    typeof params.sessionId === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(params.sessionId.trim())
      ? params.sessionId.trim()
      : '';
  const sessionId = existingSessionId || `chat_${crypto.randomBytes(12).toString('hex')}`;
  const storedSession = existingSessionId ? chatSessions.get(existingSessionId) : undefined;

  // Build stateless multi-turn input array using @google/genai Interactions API
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let inputPayload: any;

  if (storedSession && storedSession.steps.length > 0) {
    inputPayload = [
      ...storedSession.steps,
      { type: 'user_input', content: [{ type: 'text', text: trimmed }] },
    ];
  } else if (Array.isArray(params.history) && params.history.length > 0) {
    const recent = params.history
      .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0)
      .slice(-12);
    const transcript = recent
      .map((h) => `${h.role === 'user' ? 'User' : '3XHUB Assistant'}: ${h.text.trim().slice(0, 800)}`)
      .join('\n');
    inputPayload = `Previous conversation context:\n${transcript}\n\nUser's new message:\n${trimmed}`;
  } else {
    inputPayload = trimmed;
  }

  const runWithRetry = async () => {
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await ai.interactions.create({
          model: 'gemini-helium',
          input: inputPayload,
          system_instruction: systemInstruction,
          generation_config: {
            thinking_level: 'low',
          },
          store: false,
        });
      } catch (err) {
        lastError = err;
        const status = Number((err as { status?: number })?.status || 0);
        if (attempt === 0 && (status === 429 || status >= 500 || status === 0)) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        throw err;
      }
    }
    throw lastError;
  };

  const interaction = await runWithRetry();
  const replyText = (interaction.output_text || '').trim();

  if (!replyText) {
    throw new Error('EMPTY_MODEL_REPLY');
  }

  // Persist stateless step history in bounded server memory for smooth next turn
  const priorSteps = storedSession?.steps ? [...storedSession.steps] : [];
  const nextSteps = [
    ...priorSteps,
    { type: 'user_input', content: [{ type: 'text', text: trimmed }] },
    ...(interaction.steps ?? []),
  ];
  // Trim oldest steps if conversation gets very long while keeping complete pairs
  const trimmedSteps =
    nextSteps.length > MAX_STORED_STEPS
      ? nextSteps.slice(nextSteps.length - MAX_STORED_STEPS)
      : nextSteps;

  chatSessions.set(sessionId, {
    steps: trimmedSteps,
    updatedAt: Date.now(),
  });

  return {
    reply: replyText,
    sessionId,
  };
}
