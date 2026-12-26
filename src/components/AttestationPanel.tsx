import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Baby,
  Camera,
  CheckCircle2,
  CloudUpload,
  FileText,
  Info,
  Loader2,
  MapPin,
  Navigation,
  Trash2,
  User,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';

export const ATTESTATION_FEE = 22000;

export const ATTESTATION_TITLES = [
  'Mr',
  'Mrs',
  'Miss',
  'Dr',
  'Prof',
  'Alhaji',
  'Alhaja',
  'Chief',
  'Hon',
] as const;

export const ATTESTATION_MARITAL_STATUSES = [
  'Single',
  'Married',
  'Divorced',
  'Widowed',
] as const;

export const NIGERIAN_STATES = [
  'Abia',
  'Adamawa',
  'Akwa Ibom',
  'Anambra',
  'Bauchi',
  'Bayelsa',
  'Benue',
  'Borno',
  'Cross River',
  'Delta',
  'Ebonyi',
  'Edo',
  'Ekiti',
  'Enugu',
  'FCT - Abuja',
  'Gombe',
  'Imo',
  'Jigawa',
  'Kaduna',
  'Kano',
  'Katsina',
  'Kebbi',
  'Kogi',
  'Kwara',
  'Lagos',
  'Nasarawa',
  'Niger',
  'Ogun',
  'Ondo',
  'Osun',
  'Oyo',
  'Plateau',
  'Rivers',
  'Sokoto',
  'Taraba',
  'Yobe',
  'Zamfara',
] as const;

export interface AttestationPhotoAttachment {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface AttestationFormState {
  // Personal details
  title: string;
  lastName: string;
  firstName: string;
  middleName: string;
  nin: string;
  phoneNumber: string;
  gender: '' | 'Male' | 'Female';
  maritalStatus: string;
  dateOfBirth: string;
  placeOfWork: string;
  // Clear face photo
  facePhoto: AttestationPhotoAttachment | null;
  // Residence details
  residenceTown: string;
  residenceCity: string;
  residenceState: string;
  residenceLga: string;
  fullAddress: string;
  // State of origin
  originState: string;
  originLga: string;
  // Place of birth
  birthState: string;
  birthLga: string;
  birthCity: string;
  // Father's details
  fatherSurname: string;
  fatherFirstName: string;
  fatherStateOfOrigin: string;
  fatherLga: string;
  fatherTown: string;
  // Mother's details
  motherSurname: string;
  motherFirstName: string;
  motherStateOfOrigin: string;
  motherLga: string;
  motherTown: string;
  motherMaidenName: string;
}

export const INITIAL_ATTESTATION_FORM: AttestationFormState = {
  title: '',
  lastName: '',
  firstName: '',
  middleName: '',
  nin: '',
  phoneNumber: '',
  gender: '',
  maritalStatus: '',
  dateOfBirth: '',
  placeOfWork: '',
  facePhoto: null,
  residenceTown: '',
  residenceCity: '',
  residenceState: '',
  residenceLga: '',
  fullAddress: '',
  originState: '',
  originLga: '',
  birthState: '',
  birthLga: '',
  birthCity: '',
  fatherSurname: '',
  fatherFirstName: '',
  fatherStateOfOrigin: '',
  fatherLga: '',
  fatherTown: '',
  motherSurname: '',
  motherFirstName: '',
  motherStateOfOrigin: '',
  motherLga: '',
  motherTown: '',
  motherMaidenName: '',
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressFacePhoto(file: File): Promise<AttestationPhotoAttachment> {
  const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(file.type.toLowerCase())) {
    throw new Error('Please upload a clear face picture (JPG, PNG, or WEBP).');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Image exceeds 10MB maximum size.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Unable to read the selected photo.'));
    };
    reader.onerror = () => reject(new Error('Unable to read the selected photo.'));
    reader.readAsDataURL(file);
  });

  const optimizedDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1200;
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (width > maxDim || height > maxDim) {
        const scale = Math.min(maxDim / width, maxDim / height);
        width = Math.max(1, Math.round(width * scale));
        height = Math.max(1, Math.round(height * scale));
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.82);
      resolve(jpegUrl.length < rawDataUrl.length ? jpegUrl : rawDataUrl);
    };
    img.onerror = () => resolve(rawDataUrl);
    img.src = rawDataUrl;
  });

  const mimeMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/.exec(optimizedDataUrl);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const base64Body = optimizedDataUrl.slice(optimizedDataUrl.indexOf(',') + 1);
  const approxBytes = Math.round((base64Body.length * 3) / 4);

  if (approxBytes > 2 * 1024 * 1024) {
    throw new Error('Compressed photo still exceeds 2MB. Please pick a smaller image.');
  }

  return {
    fileName: file.name || 'face_photo.jpg',
    mimeType,
    sizeBytes: approxBytes,
    dataUrl: optimizedDataUrl,
  };
}

interface AttestationPanelProps {
  form: AttestationFormState;
  onChange: (patch: Partial<AttestationFormState>) => void;
  walletBalance: number;
  submitting: boolean;
  onSubmit: () => void;
  onOpenTopUp: () => void;
}

const inputCls =
  'w-full px-3.5 py-3 rounded-xl bg-[#070D1B] border border-white/15 text-slate-100 text-sm font-medium placeholder:text-slate-500 outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-400/20';

const labelCls = 'block text-xs font-semibold text-slate-200 mb-1.5';

function SectionHeader({
  icon: Icon,
  title,
}: {
  icon: typeof User;
  title: string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-rose-500/10 border border-rose-400/20 border-l-4 border-l-rose-500 px-3.5 py-2.5">
      <div className="w-7 h-7 rounded-lg bg-rose-500/20 border border-rose-400/30 flex items-center justify-center text-rose-300 shrink-0">
        <Icon className="w-4 h-4" />
      </div>
      <span className="text-xs font-extrabold uppercase tracking-wider text-rose-100">
        {title}
      </span>
    </div>
  );
}

export default function AttestationPanel({
  form,
  onChange,
  walletBalance,
  submitting,
  onSubmit,
  onOpenTopUp,
}: AttestationPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const insufficientBalance = walletBalance < ATTESTATION_FEE;

  const handleFacePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError(null);
    setUploadBusy(true);
    try {
      const processed = await compressFacePhoto(file);
      onChange({ facePhoto: processed });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process the face photo.');
    } finally {
      setUploadBusy(false);
    }
  };

  const renderStateSelect = (
    id: string,
    value: string,
    onSelect: (val: string) => void
  ) => (
    <select
      id={id}
      value={value}
      onChange={(e) => onSelect(e.target.value)}
      className={inputCls}
    >
      <option value="">Select State</option>
      {NIGERIAN_STATES.map((st) => (
        <option key={st} value={st}>
          {st}
        </option>
      ))}
    </select>
  );

  return (
    <div className="space-y-6">
      {/* Info Banner */}
      <div className="rounded-xl bg-rose-500/10 border border-rose-400/25 border-l-4 border-l-rose-500 px-4 py-3.5">
        <div className="flex items-center gap-2 text-sm font-bold text-rose-100">
          <Info className="w-4 h-4 text-rose-400 shrink-0" />
          <span>NPC Birth Attestation</span>
        </div>
        <p className="mt-1 text-xs sm:text-[13px] text-rose-100/85 pl-6 leading-relaxed">
          Complete your personal, residence, origin, birth, and parent details below and upload a{' '}
          <strong className="text-white">clear picture of your face</strong>. Service fee:{' '}
          <strong className="text-rose-200">₦22,000.00</strong>.
        </p>
      </div>

      {/* SECTION 1: PERSONAL DETAILS */}
      <div className="space-y-3.5">
        <SectionHeader icon={User} title="Personal Details" />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="att-title" className={labelCls}>
              Title <span className="text-rose-400">*</span>
            </label>
            <select
              id="att-title"
              value={form.title}
              onChange={(e) => onChange({ title: e.target.value })}
              className={inputCls}
            >
              <option value="">--</option>
              {ATTESTATION_TITLES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="att-last-name" className={labelCls}>
              Last Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-last-name"
              type="text"
              value={form.lastName}
              onChange={(e) => onChange({ lastName: e.target.value })}
              placeholder="Surname"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-first-name" className={labelCls}>
              First Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-first-name"
              type="text"
              value={form.firstName}
              onChange={(e) => onChange({ firstName: e.target.value })}
              placeholder="First name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-middle-name" className={labelCls}>
              Middle Name
            </label>
            <input
              id="att-middle-name"
              type="text"
              value={form.middleName}
              onChange={(e) => onChange({ middleName: e.target.value })}
              placeholder="Optional"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-nin" className={labelCls}>
              NIN <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-nin"
              type="text"
              inputMode="numeric"
              maxLength={11}
              value={form.nin}
              onChange={(e) => onChange({ nin: e.target.value.replace(/\D/g, '').slice(0, 11) })}
              placeholder="11 digits"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-phone" className={labelCls}>
              Phone Number <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-phone"
              type="tel"
              inputMode="numeric"
              maxLength={15}
              value={form.phoneNumber}
              onChange={(e) =>
                onChange({ phoneNumber: e.target.value.replace(/[^\d+]/g, '').slice(0, 15) })
              }
              placeholder="08064991110"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-gender" className={labelCls}>
              Gender <span className="text-rose-400">*</span>
            </label>
            <select
              id="att-gender"
              value={form.gender}
              onChange={(e) => onChange({ gender: e.target.value as '' | 'Male' | 'Female' })}
              className={inputCls}
            >
              <option value="">Select</option>
              <option value="Male">Male</option>
              <option value="Female">Female</option>
            </select>
          </div>

          <div>
            <label htmlFor="att-marital" className={labelCls}>
              Marital Status <span className="text-rose-400">*</span>
            </label>
            <select
              id="att-marital"
              value={form.maritalStatus}
              onChange={(e) => onChange({ maritalStatus: e.target.value })}
              className={inputCls}
            >
              <option value="">Select</option>
              {ATTESTATION_MARITAL_STATUSES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="att-dob" className={labelCls}>
              Date of Birth <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-dob"
              type="date"
              value={form.dateOfBirth}
              onChange={(e) => onChange({ dateOfBirth: e.target.value })}
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-work" className={labelCls}>
              Place of Work
            </label>
            <input
              id="att-work"
              type="text"
              value={form.placeOfWork}
              onChange={(e) => onChange({ placeOfWork: e.target.value })}
              placeholder="Optional"
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* SECTION 2: CLEAR FACE PHOTOGRAPH */}
      <div className="space-y-3">
        <SectionHeader icon={Camera} title="Clear Picture of Your Face" />

        {uploadError && (
          <div className="flex items-center gap-2 rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{uploadError}</span>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => void handleFacePhotoChange(e)}
          className="hidden"
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="user"
          onChange={(e) => void handleFacePhotoChange(e)}
          className="hidden"
        />

        {form.facePhoto ? (
          <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-3.5 flex items-center gap-3.5">
            <img
              src={form.facePhoto.dataUrl}
              alt="Clear face photo preview"
              className="w-16 h-16 rounded-xl object-cover border border-white/15 shrink-0 bg-[#070D1B]"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{form.facePhoto.fileName}</span>
              </div>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Clear Face Photo · {formatFileSize(form.facePhoto.sizeBytes)}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-sky-200 cursor-pointer transition"
                >
                  Replace
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ facePhoto: null })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-[11px] font-semibold text-rose-200 cursor-pointer transition"
                >
                  <Trash2 className="w-3 h-3" />
                  Remove
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border-2 border-dashed border-rose-400/35 bg-[#070D1B]/80 hover:border-rose-400/60 transition p-5 text-center space-y-3">
            <button
              type="button"
              disabled={uploadBusy}
              onClick={() => fileInputRef.current?.click()}
              className="w-full flex flex-col items-center justify-center gap-2 cursor-pointer"
            >
              <div className="w-11 h-11 rounded-full bg-rose-500/15 border border-rose-400/30 flex items-center justify-center text-rose-300">
                {uploadBusy ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <CloudUpload className="w-5 h-5" />
                )}
              </div>
              <p className="text-xs sm:text-sm font-semibold text-slate-200">
                {uploadBusy
                  ? 'Optimizing face photo...'
                  : 'Upload a clear picture of your face (JPG, PNG) *'}
              </p>
              <span className="text-[11px] text-slate-400">
                Ensure good lighting and full face clearly visible without sunglasses
              </span>
            </button>

            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
              >
                <CloudUpload className="w-3.5 h-3.5 text-rose-300" />
                <span>Gallery / Files</span>
              </button>
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-slate-200 cursor-pointer transition"
              >
                <Camera className="w-3.5 h-3.5 text-rose-300" />
                <span>Take Selfie</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* SECTION 3: RESIDENCE DETAILS */}
      <div className="space-y-3.5">
        <SectionHeader icon={MapPin} title="Residence Details" />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="att-res-town" className={labelCls}>
              Town <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-res-town"
              type="text"
              value={form.residenceTown}
              onChange={(e) => onChange({ residenceTown: e.target.value })}
              placeholder="Town"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-res-city" className={labelCls}>
              City <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-res-city"
              type="text"
              value={form.residenceCity}
              onChange={(e) => onChange({ residenceCity: e.target.value })}
              placeholder="City"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-res-state" className={labelCls}>
              State <span className="text-rose-400">*</span>
            </label>
            {renderStateSelect('att-res-state', form.residenceState, (v) =>
              onChange({ residenceState: v })
            )}
          </div>

          <div>
            <label htmlFor="att-res-lga" className={labelCls}>
              LGA <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-res-lga"
              type="text"
              value={form.residenceLga}
              onChange={(e) => onChange({ residenceLga: e.target.value })}
              placeholder="LGA"
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label htmlFor="att-full-address" className={labelCls}>
            Full Address <span className="text-rose-400">*</span>
          </label>
          <textarea
            id="att-full-address"
            rows={3}
            value={form.fullAddress}
            onChange={(e) => onChange({ fullAddress: e.target.value })}
            placeholder="Full residential address..."
            className={`${inputCls} resize-y min-h-[82px]`}
          />
        </div>
      </div>

      {/* SECTION 4: STATE OF ORIGIN */}
      <div className="space-y-3.5">
        <SectionHeader icon={Navigation} title="State of Origin" />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="att-origin-state" className={labelCls}>
              State <span className="text-rose-400">*</span>
            </label>
            {renderStateSelect('att-origin-state', form.originState, (v) =>
              onChange({ originState: v })
            )}
          </div>

          <div>
            <label htmlFor="att-origin-lga" className={labelCls}>
              LGA <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-origin-lga"
              type="text"
              value={form.originLga}
              onChange={(e) => onChange({ originLga: e.target.value })}
              placeholder="LGA"
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* SECTION 5: PLACE OF BIRTH */}
      <div className="space-y-3.5">
        <SectionHeader icon={Baby} title="Place of Birth" />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="att-birth-state" className={labelCls}>
              State <span className="text-rose-400">*</span>
            </label>
            {renderStateSelect('att-birth-state', form.birthState, (v) =>
              onChange({ birthState: v })
            )}
          </div>

          <div>
            <label htmlFor="att-birth-lga" className={labelCls}>
              LGA <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-birth-lga"
              type="text"
              value={form.birthLga}
              onChange={(e) => onChange({ birthLga: e.target.value })}
              placeholder="LGA"
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label htmlFor="att-birth-city" className={labelCls}>
            City <span className="text-rose-400">*</span>
          </label>
          <input
            id="att-birth-city"
            type="text"
            value={form.birthCity}
            onChange={(e) => onChange({ birthCity: e.target.value })}
            placeholder="City of birth"
            className={inputCls}
          />
        </div>
      </div>

      {/* SECTION 6: FATHER'S DETAILS */}
      <div className="space-y-3.5">
        <SectionHeader icon={UserCheck} title="Father's Details" />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="att-father-surname" className={labelCls}>
              Surname <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-father-surname"
              type="text"
              value={form.fatherSurname}
              onChange={(e) => onChange({ fatherSurname: e.target.value })}
              placeholder="Surname"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-father-first" className={labelCls}>
              First Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-father-first"
              type="text"
              value={form.fatherFirstName}
              onChange={(e) => onChange({ fatherFirstName: e.target.value })}
              placeholder="First name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-father-state" className={labelCls}>
              State of Origin <span className="text-rose-400">*</span>
            </label>
            {renderStateSelect('att-father-state', form.fatherStateOfOrigin, (v) =>
              onChange({ fatherStateOfOrigin: v })
            )}
          </div>

          <div>
            <label htmlFor="att-father-lga" className={labelCls}>
              LGA <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-father-lga"
              type="text"
              value={form.fatherLga}
              onChange={(e) => onChange({ fatherLga: e.target.value })}
              placeholder="LGA"
              className={inputCls}
            />
          </div>
        </div>

        <div>
          <label htmlFor="att-father-town" className={labelCls}>
            Town <span className="text-rose-400">*</span>
          </label>
          <input
            id="att-father-town"
            type="text"
            value={form.fatherTown}
            onChange={(e) => onChange({ fatherTown: e.target.value })}
            placeholder="Town"
            className={inputCls}
          />
        </div>
      </div>

      {/* SECTION 7: MOTHER'S DETAILS */}
      <div className="space-y-3.5">
        <SectionHeader icon={Users} title="Mother's Details" />

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="att-mother-surname" className={labelCls}>
              Surname <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-mother-surname"
              type="text"
              value={form.motherSurname}
              onChange={(e) => onChange({ motherSurname: e.target.value })}
              placeholder="Surname"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-mother-first" className={labelCls}>
              First Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-mother-first"
              type="text"
              value={form.motherFirstName}
              onChange={(e) => onChange({ motherFirstName: e.target.value })}
              placeholder="First name"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-mother-state" className={labelCls}>
              State of Origin <span className="text-rose-400">*</span>
            </label>
            {renderStateSelect('att-mother-state', form.motherStateOfOrigin, (v) =>
              onChange({ motherStateOfOrigin: v })
            )}
          </div>

          <div>
            <label htmlFor="att-mother-lga" className={labelCls}>
              LGA <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-mother-lga"
              type="text"
              value={form.motherLga}
              onChange={(e) => onChange({ motherLga: e.target.value })}
              placeholder="LGA"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-mother-town" className={labelCls}>
              Town <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-mother-town"
              type="text"
              value={form.motherTown}
              onChange={(e) => onChange({ motherTown: e.target.value })}
              placeholder="Town"
              className={inputCls}
            />
          </div>

          <div>
            <label htmlFor="att-mother-maiden" className={labelCls}>
              Maiden Name <span className="text-rose-400">*</span>
            </label>
            <input
              id="att-mother-maiden"
              type="text"
              value={form.motherMaidenName}
              onChange={(e) => onChange({ motherMaidenName: e.target.value })}
              placeholder="Maiden name"
              className={inputCls}
            />
          </div>
        </div>
      </div>

      {/* Service Fee & Wallet Balance Card */}
      <div className="rounded-2xl bg-rose-500/[0.07] border border-rose-400/25 px-4 py-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-semibold text-slate-200">Service Fee</span>
          <span className="font-extrabold text-white tabular-nums">
            ₦{ATTESTATION_FEE.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 text-sm pt-2 border-t border-white/10">
          <span className="font-semibold text-slate-300">Wallet Balance</span>
          <span
            className={`font-extrabold tabular-nums ${
              insufficientBalance ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            ₦
            {walletBalance.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </span>
        </div>

        {insufficientBalance && (
          <div className="flex items-center gap-2 rounded-xl bg-rose-500/15 border border-rose-400/35 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>Insufficient wallet balance. Please fund your wallet to continue.</span>
          </div>
        )}

        <button
          type="button"
          disabled={submitting || uploadBusy}
          onClick={onSubmit}
          className="w-full mt-1 inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 disabled:opacity-65 text-white font-extrabold text-sm shadow-lg shadow-rose-600/30 active:scale-[0.99] transition cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Submitting Attestation...</span>
            </>
          ) : (
            <>
              <FileText className="w-4 h-4" />
              <span>Submit Attestation Request (₦{ATTESTATION_FEE.toLocaleString()})</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenTopUp}
          className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-sky-300 font-semibold text-xs transition cursor-pointer"
        >
          <Wallet className="w-3.5 h-3.5" />
          <span>Top Up Wallet (Balance: ₦{walletBalance.toLocaleString()})</span>
        </button>
      </div>
    </div>
  );
}
