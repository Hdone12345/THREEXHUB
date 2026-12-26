import React, { useCallback, useEffect, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
  Wallet,
  Webhook,
} from 'lucide-react';
import { apiFetch } from '../services/apiClient';
import type { VtuOrderReceiptModel } from '../utils/vtuReceipts';

interface VtuBalancePayload {
  configured: boolean;
  webhookSecretConfigured: boolean;
  webhookUrl: string;
  providerStatus: string;
  balance: number | null;
  lastSyncedAt: number | null;
  lowBalanceThreshold: number;
  lowBalanceAlert: boolean;
  errorDetail?: string;
  metrics: {
    totalOrders: number;
    completedCount: number;
    pendingCount: number;
    totalVolume: number;
    totalProfit: number;
  };
}

interface ServiceMarginRule {
  serviceType: string;
  label: string;
  markupType: 'fixed' | 'percent';
  userMarkup: number;
  agentMarkup: number;
  enabled: boolean;
}

interface PlanMarginOverride {
  planKey: string;
  label: string;
  markupType: 'fixed' | 'percent';
  userMarkup: number;
  agentMarkup: number;
}

interface VtuAdminConfig {
  lowBalanceThreshold: number;
  smsUnitCost: number;
  serviceMargins: Record<string, ServiceMarginRule>;
  planOverrides: PlanMarginOverride[];
  endpoints: Record<string, string>;
}

export const AdminVtuBalanceWidget: React.FC<{ onOpenFullVtuPanel?: () => void }> = ({
  onOpenFullVtuPanel,
}) => {
  const [data, setData] = useState<VtuBalancePayload | null>(null);
  const [loading, setLoading] = useState<boolean>(false);

  const loadBalance = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch('/api/vtu/admin/balance');
      if (res.ok) {
        const json = (await res.json()) as VtuBalancePayload;
        setData(json);
      }
    } catch {
      /* ignore transient fetch */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBalance();
  }, [loadBalance]);

  return (
    <div
      className={`p-4 sm:p-5 rounded-2xl border space-y-3 ${
        data?.lowBalanceAlert
          ? 'bg-rose-950/35 border-rose-400/45'
          : 'bg-[#0D1629] border-white/10'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-300 flex items-center justify-center">
            <Wallet className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white">Partner VTU Wallet &amp; Balance Sync</h3>
            <p className="text-[11px] text-slate-400">
              Provider Status:{' '}
              <strong className={data?.configured ? 'text-emerald-300' : 'text-amber-300'}>
                {data?.providerStatus || 'Checking…'}
              </strong>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadBalance()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-bold text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-sky-400 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync Balance</span>
          </button>
          {onOpenFullVtuPanel && (
            <button
              type="button"
              onClick={onOpenFullVtuPanel}
              className="px-3 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs cursor-pointer"
            >
              Manage VTU &amp; Margins
            </button>
          )}
        </div>
      </div>

      {data?.lowBalanceAlert && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs text-rose-200 font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            LOW VTU PROVIDER BALANCE ALERT: Live balance (₦{(data.balance ?? 0).toLocaleString()}) is below
            your ₦{data.lowBalanceThreshold.toLocaleString()} alert threshold. Top up your Partner VTU wallet!
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 rounded-xl bg-[#070D1B] border border-white/[0.08]">
          <p className="text-[11px] text-slate-400">Live VTU Provider Balance</p>
          <p className="text-lg font-extrabold text-sky-300 tabular-nums mt-0.5">
            {data?.balance !== null && data?.balance !== undefined
              ? `₦${data.balance.toLocaleString()}`
              : data?.configured
                ? 'Sync Pending'
                : 'Not Configured'}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-[#070D1B] border border-white/[0.08]">
          <p className="text-[11px] text-slate-400">Low-Balance Threshold</p>
          <p className="text-lg font-extrabold text-amber-300 tabular-nums mt-0.5">
            ₦{(data?.lowBalanceThreshold ?? 20000).toLocaleString()}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-[#070D1B] border border-white/[0.08]">
          <p className="text-[11px] text-slate-400">VTU Sales Volume</p>
          <p className="text-lg font-extrabold text-white tabular-nums mt-0.5">
            ₦{(data?.metrics.totalVolume ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-[#070D1B] border border-white/[0.08]">
          <p className="text-[11px] text-slate-400">Net VTU Profit</p>
          <p className="text-lg font-extrabold text-emerald-300 tabular-nums mt-0.5">
            ₦{(data?.metrics.totalProfit ?? 0).toLocaleString()}
          </p>
        </div>
      </div>

      {data?.errorDetail && (
        <p className="text-[11px] text-amber-300">Provider note: {data.errorDetail}</p>
      )}
    </div>
  );
};

interface AdminVtuPanelProps {
  isSuperAdmin: boolean;
  onNotify: (msg: string) => void;
}

const AdminVtuPanel: React.FC<AdminVtuPanelProps> = ({ isSuperAdmin, onNotify }) => {
  const [balanceData, setBalanceData] = useState<VtuBalancePayload | null>(null);
  const [config, setConfig] = useState<VtuAdminConfig | null>(null);
  const [effectiveEndpoints, setEffectiveEndpoints] = useState<Record<string, string>>({});
  const [orders, setOrders] = useState<VtuOrderReceiptModel[]>([]);
  const [saving, setSaving] = useState<boolean>(false);
  const [reconcilingRef, setReconcilingRef] = useState<string | null>(null);
  const [showEndpoints, setShowEndpoints] = useState<boolean>(false);

  // Add per-plan override inputs
  const [newPlanKey, setNewPlanKey] = useState('');
  const [newPlanLabel, setNewPlanLabel] = useState('');
  const [newPlanType, setNewPlanType] = useState<'fixed' | 'percent'>('fixed');
  const [newPlanUserMarkup, setNewPlanUserMarkup] = useState('30');
  const [newPlanAgentMarkup, setNewPlanAgentMarkup] = useState('15');

  const loadAll = useCallback(async () => {
    try {
      const [balRes, prRes, ordRes] = await Promise.all([
        apiFetch('/api/vtu/admin/balance'),
        apiFetch('/api/vtu/admin/pricing'),
        apiFetch('/api/vtu/admin/orders'),
      ]);
      if (balRes.ok) setBalanceData((await balRes.json()) as VtuBalancePayload);
      if (prRes.ok) {
        const prJson = await prRes.json();
        setConfig(prJson.config);
        setEffectiveEndpoints(prJson.effectiveEndpoints || {});
      }
      if (ordRes.ok) {
        const ordJson = await ordRes.json();
        setOrders(ordJson.orders || []);
      }
    } catch {
      onNotify('Failed to load Admin VTU workspace.');
    }
  }, [onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveConfig = async () => {
    if (!config || !isSuperAdmin) return;
    setSaving(true);
    try {
      const res = await apiFetch('/api/vtu/admin/pricing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Could not save VTU margins.');
        return;
      }
      setConfig(data.config);
      setEffectiveEndpoints(data.effectiveEndpoints || {});
      onNotify('Saved VTU profit margins, thresholds & endpoint paths.');
      void loadAll();
    } finally {
      setSaving(false);
    }
  };

  const handleAddPlanOverride = () => {
    if (!config || !newPlanKey.trim()) return;
    const key = newPlanKey.trim();
    const override: PlanMarginOverride = {
      planKey: key,
      label: newPlanLabel.trim() || key,
      markupType: newPlanType,
      userMarkup: Number(newPlanUserMarkup) || 0,
      agentMarkup: Number(newPlanAgentMarkup) || 0,
    };
    setConfig({
      ...config,
      planOverrides: [
        override,
        ...config.planOverrides.filter((o) => o.planKey.toLowerCase() !== key.toLowerCase()),
      ],
    });
    setNewPlanKey('');
    setNewPlanLabel('');
  };

  const handleAdminReconcile = async (reference: string) => {
    setReconcilingRef(reference);
    try {
      const res = await apiFetch(`/api/vtu/admin/orders/${encodeURIComponent(reference)}/reconcile`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) {
        onNotify(data.error || 'Reconciliation failed.');
        return;
      }
      setOrders((prev) => prev.map((o) => (o.reference === reference ? data.order : o)));
      onNotify(
        data.refunded
          ? `Order #${reference} confirmed FAILED. Wallet balance updated.`
          : `Order #${reference} reconciled: ${String(data.order?.status || '').toUpperCase()}.`
      );
    } finally {
      setReconcilingRef(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Live VTU Balance Sync + Low-Balance Alert */}
      <AdminVtuBalanceWidget />

      {/* Webhook Receiver Info Card */}
      {balanceData && (
        <div className="p-4 rounded-2xl bg-[#0D1629] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Webhook className="w-4 h-4 text-emerald-400" />
              <span className="text-xs font-extrabold text-white">
                Signed VTU Webhook Receiver (Catalogue Updates &amp; Status Callbacks)
              </span>
            </div>
            <p className="text-[11px] font-mono text-sky-300 break-all">{balanceData.webhookUrl}</p>
            <p className="text-[11px] text-slate-400">
              Webhook Signature Verification:{' '}
              <strong className={balanceData.webhookSecretConfigured ? 'text-emerald-300' : 'text-amber-300'}>
                {balanceData.webhookSecretConfigured
                  ? 'Configured (HMAC-SHA256 Verified)'
                  : 'Not Configured on Server'}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              void copyTextToClipboard(balanceData.webhookUrl).then((ok) => {
                if (ok) onNotify('Copied VTU Webhook URL.');
              });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-bold text-slate-200 shrink-0 cursor-pointer"
          >
            <Copy className="w-3.5 h-3.5 text-sky-400" />
            <span>Copy Webhook URL</span>
          </button>
        </div>
      )}

      {/* Admin VTU Profit Margin & Pricing Panel */}
      {config && (
        <div className="p-4 sm:p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-sky-400" />
              <div>
                <h3 className="text-sm font-extrabold text-white">
                  VTU Profit Margin &amp; Tier Pricing (Normal Users vs Agents)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Set Fixed ₦ or Percentage (%) markup for every VTU service and individual plan.
                </p>
              </div>
            </div>
            {isSuperAdmin && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveConfig()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-extrabold text-xs cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saving ? 'Saving…' : 'Save All VTU Pricing'}</span>
              </button>
            )}
          </div>

          {/* Global Alert Threshold & SMS Cost */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-[#070D1B] border border-white/10">
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Low-Balance Alert Threshold (₦)
              </label>
              <input
                type="number"
                disabled={!isSuperAdmin}
                value={config.lowBalanceThreshold}
                onChange={(e) =>
                  setConfig({ ...config, lowBalanceThreshold: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full px-3 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-bold text-white outline-none"
              />
            </div>
            <div className="p-3 rounded-xl bg-[#070D1B] border border-white/10">
              <label className="block text-[11px] font-bold text-slate-300 mb-1">
                Bulk SMS Provider Cost per Unit (₦)
              </label>
              <input
                type="number"
                step="0.1"
                disabled={!isSuperAdmin}
                value={config.smsUnitCost}
                onChange={(e) =>
                  setConfig({ ...config, smsUnitCost: Math.max(0.5, Number(e.target.value) || 4.5) })
                }
                className="w-full px-3 py-2 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-bold text-white outline-none"
              />
            </div>
          </div>

          {/* Per-Service Margin Rules Table */}
          <div className="space-y-2">
            {Object.values(config.serviceMargins).map((rule) => (
              <div
                key={rule.serviceType}
                className="p-3 rounded-xl bg-[#070D1B] border border-white/10 grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center"
              >
                <div className="md:col-span-4">
                  <p className="text-xs font-extrabold text-white">{rule.label}</p>
                  <p className="text-[10px] font-mono text-slate-400">{rule.serviceType}</p>
                </div>

                <div className="md:col-span-2">
                  <select
                    disabled={!isSuperAdmin}
                    value={rule.markupType}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        serviceMargins: {
                          ...config.serviceMargins,
                          [rule.serviceType]: {
                            ...rule,
                            markupType: e.target.value as 'fixed' | 'percent',
                          },
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-bold text-sky-300 outline-none"
                  >
                    <option value="fixed">Fixed (₦)</option>
                    <option value="percent">Percent (%)</option>
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    Normal User ({rule.markupType === 'percent' ? '%' : '₦'})
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    disabled={!isSuperAdmin}
                    value={rule.userMarkup}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        serviceMargins: {
                          ...config.serviceMargins,
                          [rule.serviceType]: {
                            ...rule,
                            userMarkup: Number(e.target.value) || 0,
                          },
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-bold text-white outline-none"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[10px] text-slate-400 mb-0.5">
                    Agent ({rule.markupType === 'percent' ? '%' : '₦'})
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    disabled={!isSuperAdmin}
                    value={rule.agentMarkup}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        serviceMargins: {
                          ...config.serviceMargins,
                          [rule.serviceType]: {
                            ...rule,
                            agentMarkup: Number(e.target.value) || 0,
                          },
                        },
                      })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-bold text-emerald-300 outline-none"
                  />
                </div>

                <div className="md:col-span-2 flex justify-end">
                  <button
                    type="button"
                    disabled={!isSuperAdmin}
                    onClick={() =>
                      setConfig({
                        ...config,
                        serviceMargins: {
                          ...config.serviceMargins,
                          [rule.serviceType]: { ...rule, enabled: !rule.enabled },
                        },
                      })
                    }
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                      rule.enabled
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-400/30'
                    }`}
                  >
                    {rule.enabled ? 'Online' : 'Paused'}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Custom Per-Plan Margin Overrides */}
          <div className="pt-3 border-t border-white/10 space-y-3">
            <h4 className="text-xs font-extrabold text-sky-300">
              Custom Plan-Level Profit Overrides (Optional — e.g. data:mtn-sme-1gb, cable:dstv-compact)
            </h4>

            {isSuperAdmin && (
              <div className="grid sm:grid-cols-6 gap-2">
                <input
                  type="text"
                  value={newPlanKey}
                  onChange={(e) => setNewPlanKey(e.target.value)}
                  placeholder="planKey (e.g. data:mtn-sme-1gb)"
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                />
                <input
                  type="text"
                  value={newPlanLabel}
                  onChange={(e) => setNewPlanLabel(e.target.value)}
                  placeholder="Label (optional)"
                  className="px-3 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                />
                <select
                  value={newPlanType}
                  onChange={(e) => setNewPlanType(e.target.value as 'fixed' | 'percent')}
                  className="px-2 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                >
                  <option value="fixed">Fixed ₦</option>
                  <option value="percent">Percent %</option>
                </select>
                <div className="flex gap-1">
                  <input
                    type="number"
                    value={newPlanUserMarkup}
                    onChange={(e) => setNewPlanUserMarkup(e.target.value)}
                    placeholder="User"
                    title="Normal User Markup"
                    className="w-1/2 px-2 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-white outline-none"
                  />
                  <input
                    type="number"
                    value={newPlanAgentMarkup}
                    onChange={(e) => setNewPlanAgentMarkup(e.target.value)}
                    placeholder="Agent"
                    title="Agent Markup"
                    className="w-1/2 px-2 py-2 rounded-lg bg-[#070D1B] border border-white/15 text-xs text-emerald-300 outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleAddPlanOverride}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            )}

            {config.planOverrides.length > 0 && (
              <div className="space-y-1.5">
                {config.planOverrides.map((ov) => (
                  <div
                    key={ov.planKey}
                    className="px-3 py-2 rounded-lg bg-[#070D1B] border border-white/10 flex items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <span className="font-mono text-sky-300 font-bold">{ov.planKey}</span>
                      <span className="text-slate-400 ml-2">
                        User: {ov.userMarkup}
                        {ov.markupType === 'percent' ? '%' : '₦'} · Agent: {ov.agentMarkup}
                        {ov.markupType === 'percent' ? '%' : '₦'}
                      </span>
                    </div>
                    {isSuperAdmin && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfig({
                            ...config,
                            planOverrides: config.planOverrides.filter((p) => p.planKey !== ov.planKey),
                          })
                        }
                        className="p-1 text-rose-300 hover:text-rose-200 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Configurable Partner VTU Endpoint Paths */}
          <div className="pt-3 border-t border-white/10 space-y-3">
            <button
              type="button"
              onClick={() => setShowEndpoints((v) => !v)}
              className="text-xs font-extrabold text-sky-300 hover:text-sky-200 cursor-pointer"
            >
              {showEndpoints ? 'Hide' : 'Configure'} Partner VTU API Endpoint Paths ({Object.keys(effectiveEndpoints).length} Mapped)
            </button>

            {showEndpoints && (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {Object.entries(effectiveEndpoints).map(([key, pathVal]) => (
                  <div key={key} className="p-2.5 rounded-xl bg-[#070D1B] border border-white/10">
                    <label className="block text-[10px] font-mono text-slate-400 mb-1">{key}</label>
                    <input
                      type="text"
                      disabled={!isSuperAdmin}
                      value={config.endpoints[key] ?? pathVal}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          endpoints: { ...config.endpoints, [key]: e.target.value },
                        })
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0D1629] border border-white/15 text-xs font-mono text-white outline-none"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Admin VTU Orders & Reconciliation */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0D1629] border border-white/10 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-white">Recent VTU Orders &amp; Reconciliation ({orders.length})</h3>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/[0.06] text-xs font-bold text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {orders.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">No VTU orders recorded yet.</p>
        ) : (
          <div className="space-y-2">
            {orders.slice(0, 30).map((ord) => (
              <div
                key={ord.id}
                className="p-3 rounded-xl bg-[#070D1B] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold text-white">{ord.serviceLabel}</span>
                    <span className="font-mono text-sky-300 text-[11px]">#{ord.reference}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${
                        ord.status === 'success'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : ord.status === 'failed'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-amber-500/20 text-amber-200'
                      }`}
                    >
                      {ord.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300">
                    {ord.planLabel} · Target: <span className="font-mono text-white">{ord.target}</span> · ₦
                    {ord.amountCharged.toLocaleString()}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={reconcilingRef === ord.reference}
                  onClick={() => void handleAdminReconcile(ord.reference)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/35 text-amber-200 font-bold text-[11px] shrink-0 cursor-pointer"
                >
                  {ord.status === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <RefreshCw className={`w-3.5 h-3.5 ${reconcilingRef === ord.reference ? 'animate-spin' : ''}`} />
                  )}
                  <span>Check Status / Reconcile</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminVtuPanel;
