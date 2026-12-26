import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Camera,
  CheckCircle2,
  Loader2,
  LogOut,
  MapPin,
  Save,
  Settings,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { NIGERIA_STATES, NIGERIA_STATES_LGAS } from '../data/nigeriaStatesLgas';
import { apiFetch } from '../services/apiClient';
import { uploadUserPassportPhoto } from '../services/cloudStorage';

export interface ActiveProfileUser {
  id?: string;
  name: string;
  username?: string;
  email: string;
  phone?: string;
  role?: 'user' | 'super_admin' | 'admin_1';
  isVerified: boolean;
  gender?: '' | 'Male' | 'Female';
  dateOfBirth?: string;
  state?: string;
  lga?: string;
  passportUrl?: string;
  passportStoragePath?: string;
}

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: ActiveProfileUser | null;
  brandLogoUrl: string;
  authSessionToken: string | null;
  onLogout: () => void;
  onProfileSaved: (updated: {
    name: string;
    gender: '' | 'Male' | 'Female';
    dateOfBirth: string;
    state: string;
    lga: string;
    passportUrl: string;
    passportStoragePath: string;
  }) => void;
}

export default function UserProfileModal({
  isOpen,
  onClose,
  user,
  brandLogoUrl,
  authSessionToken,
  onLogout,
  onProfileSaved,
}: UserProfileModalProps) {
  const [view, setView] = useState<'overview' | 'settings'>('overview');
  const [fullName, setFullName] = useState('');
  const [gender, setGender] = useState<'' | 'Male' | 'Female'>('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [stateName, setStateName] = useState('');
  const [lga, setLga] = useState('');
  const [passportUrl, setPassportUrl] = useState('');
  const [passportStoragePath, setPassportStoragePath] = useState('');

  const [uploadingPassport, setUploadingPassport] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setView('overview');
      setErrorMsg(null);
      setSuccessMsg(null);
      return;
    }
    setFullName(user?.name || '');
    setGender(user?.gender === 'Male' || user?.gender === 'Female' ? user.gender : '');
    setDateOfBirth(user?.dateOfBirth || '');
    setStateName(user?.state || '');
    setLga(user?.lga || '');
    setPassportUrl(user?.passportUrl || '');
    setPassportStoragePath(user?.passportStoragePath || '');
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [isOpen, user]);

  if (!isOpen) return null;

  const displayName = user?.name || '3X Hub Agent';
  const displayUsername = user?.username || '';
  const displayEmail = user?.email || '';
  const activePassport = passportUrl || user?.passportUrl || '';
  const availableLgas = stateName ? NIGERIA_STATES_LGAS[stateName] || [] : [];

  const handleStateChange = (nextState: string) => {
    setStateName(nextState);
    const nextLgas = nextState ? NIGERIA_STATES_LGAS[nextState] || [] : [];
    if (!nextLgas.includes(lga)) {
      setLga('');
    }
  };

  const handlePassportFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setSuccessMsg(null);
    setUploadingPassport(true);
    setUploadProgress(5);

    const uid = user?.id || user?.username || user?.email || 'agent';
    const result = await uploadUserPassportPhoto({
      userId: uid,
      file,
      previousStoragePath: passportStoragePath || undefined,
      onProgress: (pct) => setUploadProgress(pct),
    });

    setUploadingPassport(false);
    setUploadProgress(0);

    if (!result.ok || !result.downloadURL || !result.storagePath) {
      setErrorMsg(result.error || 'Could not upload passport photo. Please try again.');
      return;
    }

    setPassportUrl(result.downloadURL);
    setPassportStoragePath(result.storagePath);
    setSuccessMsg('Passport uploaded! Tap "Save Profile Settings" to confirm.');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setErrorMsg('Please enter your full name (at least 2 characters).');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch('/api/portal/profile', {
        method: 'PUT',
        tokenOverride: authSessionToken ?? undefined,
        body: JSON.stringify({
          fullName: trimmedName,
          gender,
          dateOfBirth,
          state: stateName,
          lga,
          passportUrl,
          passportStoragePath,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        profile?: {
          fullName: string;
          gender: '' | 'Male' | 'Female';
          dateOfBirth: string;
          state: string;
          lga: string;
          passportUrl: string;
          passportStoragePath: string;
        };
      };

      if (!res.ok || !data.ok || !data.profile) {
        setErrorMsg(data.error || 'Could not save profile settings. Please try again.');
        return;
      }

      onProfileSaved({
        name: data.profile.fullName,
        gender: data.profile.gender,
        dateOfBirth: data.profile.dateOfBirth,
        state: data.profile.state,
        lga: data.profile.lga,
        passportUrl: data.profile.passportUrl,
        passportStoragePath: data.profile.passportStoragePath,
      });
      setSuccessMsg('Profile settings saved successfully!');
    } catch {
      setErrorMsg('Network error while saving profile settings. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3 sm:p-4">
      <div
        className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-md max-h-[92vh] overflow-y-auto bg-[#0D1629] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 text-slate-100">
        {view === 'overview' ? (
          <>
            {/* Overview Header */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative w-12 h-12 rounded-full flex items-center justify-center shrink-0">
                  <span
                    className="absolute inset-0 rounded-full border-2 border-sky-400/25 border-t-sky-400 border-r-emerald-400 animate-spin"
                    style={{ animationDuration: '3.2s' }}
                  />
                  <img
                    src={activePassport || brandLogoUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-full object-cover border border-sky-400/45 shadow-md"
                  />
                </div>
                <div className="min-w-0">
                  <h3 className="font-extrabold uppercase tracking-wide text-slate-50 truncate">
                    {displayName}
                  </h3>
                  {displayUsername && (
                    <p className="text-xs font-semibold text-sky-300 truncate">{displayUsername}</p>
                  )}
                  <p className="text-xs text-slate-400 truncate">{displayEmail}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close profile"
                className="w-9 h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] flex items-center justify-center text-slate-300 cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Compact Saved Bio Summary (only shown if any profile detail is set) */}
            {(user?.gender || user?.dateOfBirth || user?.state || user?.lga) && (
              <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl bg-[#070D1B] border border-white/[0.08] text-[11px]">
                {user?.gender && (
                  <div className="flex items-center gap-1.5 text-slate-300 truncate">
                    <UserIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span className="truncate">{user.gender}</span>
                  </div>
                )}
                {user?.dateOfBirth && (
                  <div className="flex items-center gap-1.5 text-slate-300 truncate">
                    <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="truncate">{user.dateOfBirth}</span>
                  </div>
                )}
                {(user?.state || user?.lga) && (
                  <div className="col-span-2 flex items-center gap-1.5 text-slate-300 truncate">
                    <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span className="truncate">
                      {[user?.lga, user?.state].filter(Boolean).join(', ')}
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Profile Settings Button */}
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setSuccessMsg(null);
                setView('settings');
              }}
              className="w-full py-3 rounded-xl bg-sky-500/12 hover:bg-sky-500/20 border border-sky-400/30 text-sky-200 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <Settings className="w-4 h-4 text-sky-400" />
              <span>Profile Settings</span>
            </button>

            {/* Logout Button */}
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="w-full py-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
            >
              <LogOut className="w-4 h-4" />
              <span>Logout</span>
            </button>
          </>
        ) : (
          /* Profile Settings Form */
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setSuccessMsg(null);
                  setView('overview');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] text-xs font-bold text-slate-200 cursor-pointer transition"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <h3 className="text-sm font-extrabold tracking-wide text-white">Profile Settings</h3>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close profile settings"
                className="w-9 h-9 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] flex items-center justify-center text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Passport Photo Upload Section */}
            <div className="p-3.5 rounded-2xl bg-[#070D1B] border border-white/[0.08] flex items-center gap-3.5">
              <div className="relative w-18 h-22 rounded-xl overflow-hidden bg-[#0D1629] border border-white/15 flex items-center justify-center shrink-0">
                {activePassport ? (
                  <img
                    src={activePassport}
                    alt="Passport"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center text-slate-500 gap-1 p-1">
                    <UserIcon className="w-7 h-7" />
                    <span className="text-[9px] font-semibold uppercase tracking-wide">
                      Passport
                    </span>
                  </div>
                )}
                {uploadingPassport && (
                  <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-1 text-[10px] font-bold text-sky-300">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{uploadProgress}%</span>
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div>
                  <p className="text-xs font-bold text-slate-100">Passport Photograph</p>
                  <p className="text-[11px] text-slate-400">
                    PNG, JPG or WEBP (max 5 MB). Saved in Firebase Storage.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handlePassportFileSelect}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingPassport}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/18 hover:bg-sky-500/28 border border-sky-400/35 text-sky-200 text-xs font-bold cursor-pointer transition disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>{activePassport ? 'Change Passport' : 'Upload Passport'}</span>
                  </button>
                  {activePassport && !uploadingPassport && (
                    <button
                      type="button"
                      onClick={() => {
                        setPassportUrl('');
                        setPassportStoragePath('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/25 text-rose-300 text-xs font-semibold cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Full Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="profile-full-name"
                className="block text-xs font-bold text-slate-300"
              >
                Full Name
              </label>
              <input
                id="profile-full-name"
                type="text"
                required
                maxLength={120}
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. HARUNA ISHAQ"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400 text-sm text-white outline-none transition"
              />
            </div>

            {/* Gender & Date of Birth Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="block text-xs font-bold text-slate-300">Gender</span>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#070D1B] border border-white/15">
                  {(['Male', 'Female'] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setGender(opt)}
                      className={`py-2 rounded-lg text-xs font-bold cursor-pointer transition ${
                        gender === opt
                          ? 'bg-sky-400 text-slate-950 shadow-sm'
                          : 'text-slate-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-dob"
                  className="block text-xs font-bold text-slate-300"
                >
                  Date of Birth
                </label>
                <input
                  id="profile-dob"
                  type="date"
                  max={todayIso}
                  value={dateOfBirth}
                  onChange={(e) => setDateOfBirth(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400 text-sm text-white outline-none transition scheme-dark"
                />
              </div>
            </div>

            {/* State & Local Government Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-state"
                  className="block text-xs font-bold text-slate-300"
                >
                  State
                </label>
                <select
                  id="profile-state"
                  value={stateName}
                  onChange={(e) => handleStateChange(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400 text-sm text-white outline-none transition"
                >
                  <option value="">Select State</option>
                  {NIGERIA_STATES.map((st) => (
                    <option key={st} value={st} className="bg-[#0D1629] text-white">
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-lga"
                  className="block text-xs font-bold text-slate-300"
                >
                  Local Government (LGA)
                </label>
                <select
                  id="profile-lga"
                  value={lga}
                  disabled={!stateName}
                  onChange={(e) => setLga(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl bg-[#070D1B] border border-white/15 focus:border-sky-400 text-sm text-white outline-none transition disabled:opacity-50"
                >
                  <option value="">
                    {stateName ? 'Select Local Government' : 'Select State First'}
                  </option>
                  {availableLgas.map((item) => (
                    <option key={item} value={item} className="bg-[#0D1629] text-white">
                      {item}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Inline Status Feedback */}
            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/30 text-rose-200 text-xs font-medium flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{errorMsg}</span>
              </div>
            )}
            {successMsg && (
              <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-200 text-xs font-medium flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Save & Logout Footer */}
            <div className="space-y-2.5 pt-1">
              <button
                type="submit"
                disabled={saving || uploadingPassport}
                className="w-full py-3 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer transition disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Profile...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Save Profile Settings</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="w-full py-2.5 rounded-xl bg-rose-500/12 hover:bg-rose-500/22 border border-rose-400/25 text-rose-300 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition"
              >
                <LogOut className="w-4 h-4" />
                <span>Logout</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
