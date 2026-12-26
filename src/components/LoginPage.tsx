import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  MessageCircle,
  ShieldCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import {
  checkUsernameAvailabilityCloud,
  loginAccountCloud,
  registerAccountCloud,
} from '../services/cloudAuth';
import { apiFetch } from '../services/apiClient';
import { logAuditEvent } from '../services/adminControlService';

interface LoginPageProps {
  initialMode?: 'signup' | 'login';
  initialIdentifier?: string;
  sessionNotice?: string | null;
  selectedService?: string;
  onBackToStarter: () => void;
  onAuthSuccess: (user: {
    name: string;
    username?: string;
    email: string;
    phone?: string;
    uid?: string;
    role?: 'user' | 'super_admin' | 'admin_1';
    accessToken?: string | null;
    isVerified?: boolean;
    sessionToken?: string | null;
  }) => void;
}

export default function LoginPage({
  initialMode = 'signup',
  initialIdentifier = '',
  sessionNotice = null,
  selectedService,
  onBackToStarter,
  onAuthSuccess,
}: LoginPageProps) {
  const [mode, setMode] = useState<'signup' | 'login'>(initialMode);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'checking' | 'available' | 'taken' | 'invalid' | 'error'
  >('idle');
  const [usernameFeedback, setUsernameFeedback] = useState('');
  const [email, setEmail] = useState('');
  const [loginIdentifier, setLoginIdentifier] = useState(initialIdentifier);
  const [phoneNumber, setPhoneNumber] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [transactionPin, setTransactionPin] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [isError, setIsError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [authCelebration, setAuthCelebration] = useState<{
    kind: 'signup' | 'login';
    name: string;
    username?: string;
    email: string;
    phone?: string;
    uid?: string;
    role?: 'user' | 'super_admin' | 'admin_1';
    sessionToken?: string | null;
  } | null>(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryType, setRecoveryType] = useState<
    'forgot_password' | 'forgot_details' | 'reset_pin'
  >('forgot_password');
  const [recIdentifier, setRecIdentifier] = useState('');
  const [recAccountNumber, setRecAccountNumber] = useState('');
  const [recNin, setRecNin] = useState('');
  const [recNote, setRecNote] = useState('');
  const [recSubmitting, setRecSubmitting] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);
  const [recSuccess, setRecSuccess] = useState<{ reference: string; message: string } | null>(null);
  const hasEnteredDashboardRef = useRef(false);

  const openRecoveryModal = () => {
    setRecIdentifier(loginIdentifier.trim());
    setRecAccountNumber('');
    setRecNin('');
    setRecNote('');
    setRecError(null);
    setRecSuccess(null);
    setShowRecoveryModal(true);
  };

  const handleSubmitRecoveryRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecError(null);
    const cleanedAcct = recAccountNumber.replace(/\D/g, '').slice(0, 10);
    const cleanedNin = recNin.replace(/\D/g, '').slice(0, 11);
    if (!recIdentifier.trim() && !cleanedAcct && !cleanedNin) {
      setRecError(
        'Please enter your email/username/phone, 10-digit Account Number, or 11-digit NIN.'
      );
      return;
    }
    if (cleanedAcct && cleanedAcct.length !== 10) {
      setRecError('Account Number must be exactly 10 digits.');
      return;
    }
    if (cleanedNin && cleanedNin.length !== 11) {
      setRecError('NIN must be exactly 11 digits.');
      return;
    }
    setRecSubmitting(true);
    try {
      const res = await apiFetch('/api/auth/recovery-request', {
        method: 'POST',
        body: JSON.stringify({
          recoveryType,
          identifier: recIdentifier.trim(),
          accountNumber: cleanedAcct,
          nin: cleanedNin,
          note: recNote.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        reference?: string;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setRecError(data.error || 'Unable to submit recovery request. Please try again.');
        return;
      }
      setRecSuccess({
        reference: data.reference || 'REC-3XHUB',
        message:
          data.message ||
          'Your recovery request has been sent to 3XHUB Admin for verification.',
      });
    } catch {
      setRecError('Network error submitting request. Please try again or contact 3XHUB Support.');
    } finally {
      setRecSubmitting(false);
    }
  };

  const completeAuthTransition = (user: {
    name: string;
    username?: string;
    email: string;
    phone?: string;
    uid?: string;
    role?: 'user' | 'super_admin' | 'admin_1';
    sessionToken?: string | null;
  }) => {
    if (hasEnteredDashboardRef.current) return;
    hasEnteredDashboardRef.current = true;
    onAuthSuccess({
      name: user.name,
      username: user.username,
      email: user.email,
      phone: user.phone,
      uid: user.uid,
      role: user.role,
      isVerified: true,
      sessionToken: user.sessionToken ?? null,
    });
  };

  useEffect(() => {
    if (!authCelebration) return;
    const delayMs = authCelebration.kind === 'login' ? 2400 : 2800;
    const timer = window.setTimeout(() => {
      completeAuthTransition(authCelebration);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [authCelebration]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (initialIdentifier) {
      setLoginIdentifier(initialIdentifier);
    }
  }, [initialIdentifier]);

  // Live username availability check during registration (API + direct Cloud Firestore fallback for Vercel)
  useEffect(() => {
    if (mode !== 'signup') return;
    const cleaned = username.trim().replace(/^@+/, '');
    if (!cleaned) {
      setUsernameStatus('idle');
      setUsernameFeedback('');
      return;
    }
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleaned)) {
      setUsernameStatus('invalid');
      setUsernameFeedback('Use 3–24 characters: letters, numbers, or underscore (_).');
      return;
    }

    const controller = new AbortController();
    setUsernameStatus('checking');
    setUsernameFeedback('Checking availability...');

    const timer = window.setTimeout(async () => {
      try {
        let resolved: { available: boolean; valid: boolean; message: string } | null = null;

        try {
          const res = await fetch(
            `/api/auth/check-username?username=${encodeURIComponent(cleaned)}`,
            { signal: controller.signal }
          );
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('application/json')) {
            const data = (await res.json()) as {
              available?: boolean;
              valid?: boolean;
              error?: boolean;
              message?: string;
            };
            if (!data.error && typeof data.available === 'boolean') {
              resolved = {
                available: data.available,
                valid: data.valid !== false,
                message: data.message || '',
              };
            }
          }
        } catch (apiErr) {
          if (apiErr instanceof DOMException && apiErr.name === 'AbortError') return;
        }

        if (!resolved) {
          if (controller.signal.aborted) return;
          const cloudRes = await checkUsernameAvailabilityCloud(cleaned);
          resolved = {
            available: cloudRes.available,
            valid: cloudRes.valid,
            message: cloudRes.message,
          };
        }

        if (controller.signal.aborted) return;
        if (resolved.available) {
          setUsernameStatus('available');
          setUsernameFeedback(resolved.message || `${cleaned} is available!`);
        } else if (!resolved.valid) {
          setUsernameStatus('invalid');
          setUsernameFeedback(
            resolved.message || 'Use 3–24 characters: letters, numbers, or underscore (_).'
          );
        } else {
          setUsernameStatus('taken');
          setUsernameFeedback(resolved.message || `${cleaned} is already taken. Try another.`);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setUsernameStatus('error');
        setUsernameFeedback('Unable to check availability right now. Check connection.');
      }
    }, 320);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [username, mode]);

  const handleModeSwitch = (newMode: 'signup' | 'login') => {
    setMode(newMode);
    setStatusMsg('');
    setIsError(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (mode === 'signup') {
      const trimmedName = firstName.trim();
      if (!trimmedName) {
        setIsError(true);
        setStatusMsg('Please enter your name.');
        return;
      }

      const cleanedUsername = username.trim().replace(/^@+/, '');
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(cleanedUsername)) {
        setIsError(true);
        setStatusMsg('Please choose a valid username (3–24 letters, numbers, or underscore).');
        return;
      }

      if (usernameStatus === 'taken') {
        setIsError(true);
        setStatusMsg(`${cleanedUsername} is already taken. Please choose another username.`);
        return;
      }

      const trimmedEmail = email.trim().toLowerCase();
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setIsError(true);
        setStatusMsg('Please enter a valid email address.');
        return;
      }

      const cleanPhone = phoneNumber.replace(/\s+/g, '').trim();
      if (!/^\+?\d{10,15}$/.test(cleanPhone)) {
        setIsError(true);
        setStatusMsg('Please enter a valid phone number (e.g. 08031234567).');
        return;
      }

      if (password.trim().length < 6) {
        setIsError(true);
        setStatusMsg('Password must be at least 6 characters.');
        return;
      }

      if (!/^\d{4}$/.test(transactionPin.trim())) {
        setIsError(true);
        setStatusMsg('Please enter a valid 4-digit Transaction PIN.');
        return;
      }

      setSubmitting(true);
      setIsError(false);
      setStatusMsg('Creating your account...');

      try {
        let shouldUseCloudFallback = false;
        let authUser: {
          id: string;
          name: string;
          username?: string;
          email: string;
          phone?: string;
          role?: 'user' | 'super_admin' | 'admin_1';
          isVerified: boolean;
        } | null = null;
        let sessionToken: string | null = null;
        let successMessage = '';

        for (let attempt = 0; attempt < 2; attempt += 1) {
          shouldUseCloudFallback = false;
          try {
            const res = await fetch('/api/auth/register', {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({
                firstName: trimmedName,
                lastName: lastName.trim(),
                username: cleanedUsername,
                email: trimmedEmail,
                phoneNumber: cleanPhone,
                password,
                transactionPin: transactionPin.trim(),
              }),
            });
            const contentType = res.headers.get('content-type') || '';
            if (res.status === 404 || res.status >= 502 || !contentType.includes('application/json')) {
              shouldUseCloudFallback = true;
              if (attempt === 0) continue;
            } else {
              const data = (await res.json().catch(() => ({}))) as {
                token?: string;
                user?: {
                  id: string;
                  name: string;
                  username?: string;
                  email: string;
                  phone?: string;
                  role?: 'user' | 'super_admin' | 'admin_1';
                  isVerified: boolean;
                };
                message?: string;
                error?: string;
              };
              if (!res.ok || !data.user) {
                setIsError(true);
                setStatusMsg(data.error || 'Registration failed. Please try again.');
                return;
              }
              authUser = data.user;
              sessionToken = data.token || null;
              successMessage = data.message || 'Account created! Opening your dashboard...';
              break;
            }
          } catch {
            shouldUseCloudFallback = true;
          }
        }

        if (shouldUseCloudFallback) {
          const cloudRes = await registerAccountCloud({
            firstName: trimmedName,
            lastName: lastName.trim(),
            username: cleanedUsername,
            email: trimmedEmail,
            phoneNumber: cleanPhone,
            password,
            transactionPin: transactionPin.trim(),
          });
          if (!cloudRes.ok || !cloudRes.user) {
            setIsError(true);
            setStatusMsg(cloudRes.error || 'Registration failed. Please try again.');
            return;
          }
          authUser = cloudRes.user;
          successMessage = cloudRes.message || 'Account created! Opening your dashboard...';

          // Obtain a live signed server session token so Paystack & live verification work immediately
          try {
            const loginRes = await fetch('/api/auth/login', {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({ identifier: trimmedEmail, password }),
            });
            if (loginRes.ok) {
              const loginData = (await loginRes.json().catch(() => ({}))) as { token?: string };
              if (loginData.token) {
                sessionToken = loginData.token;
              }
            }
          } catch {
            // keep cloud registration result
          }
        }

        if (!authUser) {
          setIsError(true);
          setStatusMsg('Registration failed. Please try again.');
          return;
        }

        setIsError(false);
        setStatusMsg(successMessage);
        void logAuditEvent({
          actorUid: authUser.id,
          actorEmail: authUser.email,
          actorName: authUser.name,
          actorRole: 'user',
          action: 'USER_REGISTER',
          targetId: authUser.email,
          referenceId: authUser.id,
          summary: `New 3XHUB user registered (${authUser.email})`,
          status: 'success',
        });
        hasEnteredDashboardRef.current = false;
        setAuthCelebration({
          kind: 'signup',
          name: authUser.name,
          username: authUser.username,
          email: authUser.email,
          phone: authUser.phone,
          uid: authUser.id,
          role: authUser.role,
          sessionToken,
        });
      } catch {
        setIsError(true);
        setStatusMsg('Network error while saving your account. Please try again.');
      } finally {
        setSubmitting(false);
      }
    } else {
      const trimmedIdentifier = loginIdentifier.trim();
      if (!trimmedIdentifier) {
        setIsError(true);
        setStatusMsg('Please enter your username, email, or phone number.');
        return;
      }

      const trimmedPass = password.trim();
      if (!trimmedPass) {
        setIsError(true);
        setStatusMsg('Please enter your password.');
        return;
      }

      setSubmitting(true);
      setIsError(false);
      setStatusMsg('Verifying credentials...');

      try {
        let shouldUseCloudFallback = false;
        let authUser: {
          id: string;
          name: string;
          username?: string;
          email: string;
          phone?: string;
          role?: 'user' | 'super_admin' | 'admin_1';
          isVerified: boolean;
        } | null = null;
        let sessionToken: string | null = null;

        for (let attempt = 0; attempt < 2; attempt += 1) {
          shouldUseCloudFallback = false;
          try {
            const res = await fetch('/api/auth/login', {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({
                identifier: trimmedIdentifier,
                password,
              }),
            });
            const contentType = res.headers.get('content-type') || '';
            if (res.status === 404 || res.status >= 502 || !contentType.includes('application/json')) {
              shouldUseCloudFallback = true;
              if (attempt === 0) continue;
            } else {
              const data = (await res.json().catch(() => ({}))) as {
                token?: string;
                user?: {
                  id: string;
                  name: string;
                  username?: string;
                  email: string;
                  phone?: string;
                  role?: 'user' | 'super_admin' | 'admin_1';
                  isVerified: boolean;
                };
                error?: string;
              };
              if (!res.ok || !data.user) {
                setIsError(true);
                setStatusMsg(
                  data.error ||
                    'Invalid credentials. Check your username, email, phone number, or password.'
                );
                return;
              }
              authUser = data.user;
              sessionToken = data.token || null;
              break;
            }
          } catch {
            shouldUseCloudFallback = true;
          }
        }

        if (shouldUseCloudFallback) {
          const cloudRes = await loginAccountCloud(trimmedIdentifier, password);
          if (!cloudRes.ok || !cloudRes.user) {
            setIsError(true);
            setStatusMsg(
              cloudRes.error ||
                'Invalid credentials. Check your username, email, phone number, or password.'
            );
            return;
          }
          authUser = cloudRes.user;

          // Mint live server session token once backend responds
          try {
            const tokenRes = await fetch('/api/auth/login', {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
              },
              body: JSON.stringify({ identifier: cloudRes.user.email, password }),
            });
            if (tokenRes.ok) {
              const tokenData = (await tokenRes.json().catch(() => ({}))) as { token?: string };
              if (tokenData.token) {
                sessionToken = tokenData.token;
              }
            }
          } catch {
            // keep cloud login result
          }
        }

        if (!authUser) {
          setIsError(true);
          setStatusMsg(
            'Invalid credentials. Check your username, email, phone number, or password.'
          );
          return;
        }

        const signedInUser = authUser;
        setIsError(false);
        void logAuditEvent({
          actorUid: signedInUser.id,
          actorEmail: signedInUser.email,
          actorName: signedInUser.name,
          actorRole:
            signedInUser.role === 'super_admin'
              ? 'super_admin'
              : signedInUser.role === 'admin_1'
                ? 'admin'
                : 'user',
          action: 'USER_LOGIN',
          targetId: signedInUser.email,
          referenceId: signedInUser.id,
          summary: `User signed in (${signedInUser.email})`,
          status: 'success',
        });
        setStatusMsg(
          `Signed in as ${signedInUser.username ? `@${signedInUser.username}` : signedInUser.email}! Opening dashboard...`
        );
        hasEnteredDashboardRef.current = false;
        setAuthCelebration({
          kind: 'login',
          name: signedInUser.name,
          username: signedInUser.username,
          email: signedInUser.email,
          phone: signedInUser.phone,
          uid: signedInUser.id,
          role: signedInUser.role,
          sessionToken,
        });
      } catch {
        setIsError(true);
        setStatusMsg('Network error while signing in. Please try again.');
      } finally {
        setSubmitting(false);
      }
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#040714] p-4 sm:p-6">
      <div className="relative w-full max-w-[480px] rounded-3xl overflow-hidden glass-card border border-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.55)] flex flex-col items-center justify-center">
        {!authCelebration && (
          <button
            type="button"
            onClick={onBackToStarter}
            className="absolute top-4 left-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-white/90 hover:text-white transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>
        )}

        {/* Centered Form Panel (Visible immediately after loader with zero delay) */}
        <div className="relative z-10 mx-auto my-auto w-full max-w-[440px] px-6 pt-12 pb-8 sm:px-8 flex flex-col items-center justify-center text-center text-white">
          {authCelebration ? (
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="w-full py-6 flex flex-col items-center text-center"
              role="status"
              aria-live="polite"
            >
              {/* Animated Green Good Tick with Celebration Pulse Rings */}
              <div className="relative flex items-center justify-center mb-6">
                <motion.div
                  initial={{ scale: 0.7, opacity: 0.75 }}
                  animate={{ scale: 1.75, opacity: 0 }}
                  transition={{ duration: 0.95, ease: 'easeOut' }}
                  className="absolute w-20 h-20 rounded-full border-2 border-emerald-400/70 pointer-events-none"
                />
                <motion.div
                  initial={{ scale: 0.7, opacity: 0.55 }}
                  animate={{ scale: 2.1, opacity: 0 }}
                  transition={{ duration: 1.15, delay: 0.14, ease: 'easeOut' }}
                  className="absolute w-20 h-20 rounded-full border border-sky-400/50 pointer-events-none"
                />
                <motion.div
                  initial={{ scale: 0.6, opacity: 0 }}
                  animate={{ scale: 1.25, opacity: 0.35 }}
                  transition={{ duration: 0.55, ease: 'easeOut' }}
                  className="absolute w-24 h-24 rounded-full bg-emerald-400/35 blur-xl pointer-events-none"
                />
                <motion.div
                  initial={{ scale: 0, rotate: -18 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 18 }}
                  className="relative w-20 h-20 rounded-full bg-gradient-to-br from-[#00e676] to-[#00b85c] flex items-center justify-center shadow-[0_12px_32px_rgba(0,210,106,0.45)] ring-4 ring-emerald-400/25"
                >
                  <motion.div
                    initial={{ scale: 0.4, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    transition={{ delay: 0.16, duration: 0.25 }}
                  >
                    <Check className="w-10 h-10 text-white stroke-[3.5]" />
                  </motion.div>
                </motion.div>
              </div>

              <h1 className="text-[28px] sm:text-[32px] font-extrabold tracking-tight text-white mb-1.5">
                {authCelebration.kind === 'login' ? 'Welcome Back!' : 'Congratulations!'}
              </h1>
              <p className="text-sm text-emerald-200/95 font-medium mb-2">
                {authCelebration.kind === 'login'
                  ? 'Login successful — great to see you again on 3X Hub.'
                  : 'Your 3X Hub account has been created successfully.'}
              </p>

              <div className="flex items-center justify-center gap-2 text-xs text-slate-300 mb-7">
                <span className="font-semibold text-white">{authCelebration.name}</span>
                {authCelebration.username && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-sky-300 font-medium">
                      @{authCelebration.username}
                    </span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => completeAuthTransition(authCelebration)}
                className="h-11 w-full max-w-[280px] border-none rounded-xl bg-[#00d26a] hover:bg-[#00bd5f] text-white text-sm font-bold cursor-pointer shadow-[0_8px_22px_rgba(0,168,84,0.38)] transition inline-flex items-center justify-center gap-2"
              >
                <span>Continue to Dashboard</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <p className="mt-4 text-[11px] text-slate-400">
                Opening your dashboard automatically...
              </p>
            </motion.div>
          ) : (
            <>
              {/* 3X Hub Brand Mark */}
              <div className="flex items-center justify-center gap-2.5 mb-3">
                <img
                  src="/assets/aistudio/1797197266707_d987b10b.jpg"
                  alt="3X Hub"
                  className="w-10 h-10 rounded-xl object-cover border border-white/40 shadow-md"
                />
                <span className="text-lg font-extrabold tracking-wider text-white">3X Hub</span>
              </div>

              {/* Mode Switch (Sign Up vs Login) Centered */}
              <div
                className="inline-flex self-center mx-auto bg-white/16 rounded-full p-[3px] mb-3.5"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  onClick={() => handleModeSwitch('signup')}
                  className={`inline-flex items-center gap-1.5 border-none text-xs font-semibold px-4 py-1.5 rounded-full cursor-pointer transition ${
                    mode === 'signup'
                      ? 'bg-white text-[#2f4fe0]'
                      : 'bg-transparent text-white/85 hover:text-white'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5 shrink-0" />
                  <span>Get Started</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => handleModeSwitch('login')}
                  className={`inline-flex items-center gap-1.5 border-none text-xs font-semibold px-4 py-1.5 rounded-full cursor-pointer transition ${
                    mode === 'login'
                      ? 'bg-white text-[#2f4fe0]'
                      : 'bg-transparent text-white/85 hover:text-white'
                  }`}
                >
                  <LogIn className="w-3.5 h-3.5 shrink-0" />
                  <span>Login</span>
                </button>
              </div>

              <h1 className="text-[28px] sm:text-[30px] font-bold leading-tight mb-1 text-center w-full">
                {mode === 'signup' ? 'Register now' : 'Welcome back'}
              </h1>
              <p className="text-[13px] text-white/90 mb-4 text-center w-full">
                {mode === 'signup'
                  ? selectedService
                    ? `Register on 3X Hub to access ${selectedService}`
                    : 'Register your 3X Hub account to get started'
                  : 'Log in to access your 3X Hub account'}
              </p>

              {sessionNotice && mode === 'login' && (
                <div className="w-full mb-3.5 px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 text-xs font-medium text-center">
                  {sessionNotice}
                </div>
              )}

              <form onSubmit={handleSubmit} noValidate className="w-full text-center">
            {mode === 'signup' && (
              <div>
                <div className="mb-2.5">
                  <label
                    className="block text-xs font-medium text-white/95 mb-1 text-center"
                    htmlFor="first-name"
                  >
                    What&apos;s your name? *
                  </label>
                  <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                    <svg
                      className="w-4 h-4 text-[#6b7280] mr-2 shrink-0"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                    >
                      <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
                    </svg>
                    <input
                      id="first-name"
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Name"
                      autoComplete="given-name"
                      className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-6"
                    />
                  </div>
                </div>

                <div className="mb-2.5">
                  <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                    <svg
                      className="w-4 h-4 text-[#6b7280] mr-2 shrink-0"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                    >
                      <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
                    </svg>
                    <input
                      id="last-name"
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      placeholder="Surname"
                      autoComplete="family-name"
                      className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-6"
                    />
                  </div>
                </div>

                {/* Username Creation with Live Availability Indicator */}
                <div className="mb-2.5">
                  <label
                    className="block text-xs font-medium text-white/95 mb-1 text-center"
                    htmlFor="username-input"
                  >
                    Create a username *
                  </label>
                  <div
                    className={`relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)] ring-2 transition ${
                      usernameStatus === 'available'
                        ? 'ring-emerald-400'
                        : usernameStatus === 'taken' || usernameStatus === 'invalid'
                          ? 'ring-amber-300'
                          : 'ring-transparent'
                    }`}
                  >
                    <AtSign className="w-4 h-4 text-[#6b7280] mr-2 shrink-0" />
                    <input
                      id="username-input"
                      type="text"
                      value={username}
                      onChange={(e) =>
                        setUsername(
                          e.target.value
                            .toLowerCase()
                            .replace(/[^a-z0-9_]/g, '')
                            .slice(0, 24)
                        )
                      }
                      placeholder="e.g. haruna_3x"
                      autoComplete="username"
                      className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-6"
                    />
                    <span className="absolute right-2.5 flex items-center">
                      {usernameStatus === 'checking' && (
                        <Loader2 className="w-4 h-4 text-blue-500 animate-spin" />
                      )}
                      {usernameStatus === 'available' && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      )}
                      {(usernameStatus === 'taken' || usernameStatus === 'invalid') && (
                        <XCircle className="w-4 h-4 text-rose-500" />
                      )}
                    </span>
                  </div>
                  {usernameFeedback && (
                    <p
                      className={`mt-1 text-[11px] font-semibold text-center ${
                        usernameStatus === 'available'
                          ? 'text-emerald-200'
                          : usernameStatus === 'checking'
                            ? 'text-blue-100'
                            : 'text-amber-200'
                      }`}
                    >
                      {usernameFeedback}
                    </p>
                  )}
                </div>
              </div>
            )}

            {mode === 'signup' ? (
              <div className="mb-2.5">
                <label
                  className="block text-xs font-medium text-white/95 mb-1 text-center"
                  htmlFor="email-input"
                >
                  Enter your email address *
                </label>
                <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                  <svg
                    className="w-4 h-4 text-[#6b7280] mr-2 shrink-0"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4-8 5-8-5V6l8 5 8-5v2z" />
                  </svg>
                  <input
                    id="email-input"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="ex. yourname@company.com"
                    autoComplete="email"
                    className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-6"
                  />
                </div>
              </div>
            ) : (
              <div className="mb-2.5">
                <label
                  className="block text-xs font-medium text-white/95 mb-1 text-center"
                  htmlFor="login-identifier-input"
                >
                  Username, Email, or Phone Number *
                </label>
                <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                  <AtSign className="w-4 h-4 text-[#6b7280] mr-2 shrink-0" />
                  <input
                    id="login-identifier-input"
                    type="text"
                    value={loginIdentifier}
                    onChange={(e) => setLoginIdentifier(e.target.value)}
                    placeholder="Username, email, or phone number"
                    autoComplete="username"
                    className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-6"
                  />
                </div>
              </div>
            )}

            {mode === 'signup' && (
              <div className="mb-2.5">
                <label
                  className="block text-xs font-medium text-white/95 mb-1 text-center"
                  htmlFor="phone-input"
                >
                  Enter your phone number *
                </label>
                <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                  <svg
                    className="w-4 h-4 text-[#6b7280] mr-2 shrink-0"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.61 21 3 13.39 3 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.46.57 3.58a1 1 0 01-.25 1.01l-2.2 2.2z" />
                  </svg>
                  <input
                    id="phone-input"
                    type="tel"
                    inputMode="tel"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    placeholder="e.g. 0803 123 4567"
                    autoComplete="tel"
                    className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-6"
                  />
                </div>
              </div>
            )}

            <div className="mb-2.5">
              <label
                className="block text-xs font-medium text-white/95 mb-1 text-center"
                htmlFor="password-input"
              >
                Password *
              </label>
              <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                <svg
                  className="w-4 h-4 text-[#6b7280] mr-2 shrink-0"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
                </svg>
                <input
                  id="password-input"
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'Create your password' : 'Enter your password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center pr-7"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 text-[#6b7280] hover:text-[#1f2937] bg-transparent border-none cursor-pointer p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'signup' && (
              <div className="mb-2.5">
                <label
                  className="block text-xs font-medium text-white/95 mb-1 text-center"
                  htmlFor="pin-input"
                >
                  Transaction PIN (4 Digits) *
                </label>
                <div className="relative flex items-center bg-white rounded-[6px] px-3 h-10 shadow-[0_4px_12px_rgba(15,27,89,0.18)]">
                  <svg
                    className="w-4 h-4 text-[#6b7280] mr-2 shrink-0"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm0 10.99h7c-.53 4.12-3.28 7.79-7 8.94V12H5V6.3l7-3.11v8.8z" />
                  </svg>
                  <input
                    id="pin-input"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={transactionPin}
                    onChange={(e) =>
                      setTransactionPin(e.target.value.replace(/\D/g, '').slice(0, 4))
                    }
                    placeholder="4-Digit Transaction PIN (e.g. 1234)"
                    autoComplete="off"
                    className="w-full border-none outline-none text-[13px] text-[#1f2937] bg-transparent placeholder:text-[#9ca3af] text-center tracking-widest pr-6"
                  />
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                (mode === 'signup' &&
                  (usernameStatus === 'taken' ||
                    usernameStatus === 'invalid' ||
                    usernameStatus === 'checking'))
              }
              className="mt-2 h-10 w-full border-none rounded-[6px] bg-[#00d26a] hover:bg-[#00bd5f] disabled:opacity-65 text-white text-sm font-bold cursor-pointer shadow-[0_6px_16px_rgba(0,168,84,0.35)] transition-transform active:translate-y-0 hover:-translate-y-[1px] inline-flex items-center justify-center gap-2"
            >
              {mode === 'signup' ? (
                <UserPlus className="w-4 h-4 shrink-0" />
              ) : (
                <LogIn className="w-4 h-4 shrink-0" />
              )}
              <span>
                {submitting
                  ? mode === 'signup'
                    ? 'Creating Account...'
                    : 'Signing In...'
                  : mode === 'signup'
                    ? 'Register'
                    : 'Login'}
              </span>
            </button>

                {mode === 'login' && (
                  <div className="mt-2.5 flex justify-center">
                    <button
                      type="button"
                      onClick={openRecoveryModal}
                      className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-white/95 hover:text-emerald-200 underline underline-offset-2 bg-transparent border-none cursor-pointer transition"
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>Forgot Password, PIN, or Account Details?</span>
                    </button>
                  </div>
                )}

                <div
                  className={`mt-3 min-h-[18px] text-xs font-medium text-center ${
                    isError ? 'text-amber-200' : 'text-[#e6fffa]'
                  }`}
                >
                  {statusMsg}
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {showRecoveryModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="login-recovery-title"
        >
          <div className="w-full max-w-md rounded-3xl bg-[#070E21] border border-sky-400/30 shadow-[0_24px_60px_rgba(0,0,0,0.7)] p-6 relative my-auto text-left text-white">
            <button
              type="button"
              onClick={() => setShowRecoveryModal(false)}
              disabled={recSubmitting}
              aria-label="Close account recovery dialog"
              className="absolute top-4 right-4 p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white transition cursor-pointer disabled:opacity-50"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-3 mb-4 pr-8">
              <div className="w-11 h-11 rounded-2xl bg-sky-500/15 border border-sky-400/35 text-sky-300 flex items-center justify-center shrink-0">
                <KeyRound className="w-5 h-5" />
              </div>
              <div>
                <h3 id="login-recovery-title" className="text-base font-extrabold text-white">
                  3XHUB Account &amp; PIN Recovery
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Verify with your Account Number or NIN so Admin can review &amp; reset your details.
                </p>
              </div>
            </div>

            {recSuccess ? (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-400/35 space-y-2">
                  <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>Recovery Request Received</span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed">{recSuccess.message}</p>
                  <div className="pt-1 flex items-center justify-between gap-2 text-xs bg-black/30 rounded-xl px-3 py-2 border border-white/10">
                    <span className="text-slate-400">Ticket Reference</span>
                    <span className="font-mono font-extrabold text-emerald-300 tracking-wider">
                      {recSuccess.reference}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <a
                    href={`https://wa.me/2347053929006?text=${encodeURIComponent(
                      `Hello 3XHUB Support, I submitted an account recovery request (${recSuccess.reference}) for ${recIdentifier.trim() || 'my account'}. Please help review and resend my details.`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp Support</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setShowRecoveryModal(false)}
                    className="flex-1 py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-bold cursor-pointer transition"
                  >
                    Back to Login
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitRecoveryRequest} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-300 mb-1.5">
                    What do you need help with?
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0B142B] border border-white/10 text-[11px] font-bold">
                    {(
                      [
                        { id: 'forgot_password', label: 'Password' },
                        { id: 'reset_pin', label: 'Tx PIN' },
                        { id: 'forgot_details', label: 'My Details' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRecoveryType(opt.id)}
                        className={`py-2 px-2 rounded-lg transition cursor-pointer ${
                          recoveryType === opt.id
                            ? 'bg-sky-400 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rec-identifier"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    Email, Username, or Phone Number
                  </label>
                  <input
                    id="rec-identifier"
                    type="text"
                    value={recIdentifier}
                    onChange={(e) => {
                      setRecIdentifier(e.target.value);
                      setRecError(null);
                    }}
                    placeholder="e.g. name@email.com or @username or 080..."
                    className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="rec-acct"
                      className="block text-[11px] font-semibold text-slate-300 mb-1"
                    >
                      10-Digit Account Number
                    </label>
                    <input
                      id="rec-acct"
                      type="text"
                      inputMode="numeric"
                      maxLength={10}
                      value={recAccountNumber}
                      onChange={(e) => {
                        setRecAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 10));
                        setRecError(null);
                      }}
                      placeholder="10 digits (optional)"
                      className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:border-sky-400 outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rec-nin"
                      className="block text-[11px] font-semibold text-slate-300 mb-1"
                    >
                      11-Digit NIN
                    </label>
                    <input
                      id="rec-nin"
                      type="text"
                      inputMode="numeric"
                      maxLength={11}
                      value={recNin}
                      onChange={(e) => {
                        setRecNin(e.target.value.replace(/\D/g, '').slice(0, 11));
                        setRecError(null);
                      }}
                      placeholder="11 digits (optional)"
                      className="w-full py-2.5 px-3 rounded-xl bg-[#0B142B] border border-white/15 text-xs font-mono text-white placeholder:text-slate-500 focus:border-sky-400 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="rec-note"
                    className="block text-[11px] font-semibold text-slate-300 mb-1"
                  >
                    Extra Note (Optional)
                  </label>
                  <textarea
                    id="rec-note"
                    rows={2}
                    maxLength={400}
                    value={recNote}
                    onChange={(e) => setRecNote(e.target.value)}
                    placeholder="e.g. I forgot my login details / please reset my PIN and send to my WhatsApp."
                    className="w-full py-2 px-3 rounded-xl bg-[#0B142B] border border-white/15 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 outline-none resize-none"
                  />
                </div>

                {recError && (
                  <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-rose-200 text-xs">
                    {recError}
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowRecoveryModal(false)}
                    disabled={recSubmitting}
                    className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-bold cursor-pointer transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={recSubmitting}
                    className="flex-[1.6] py-2.5 rounded-xl bg-gradient-to-r from-sky-400 to-emerald-400 hover:brightness-110 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
                  >
                    {recSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        <span>Send to Admin for Review</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
