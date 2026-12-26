import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import TransactionSuccessModal, {
  type TransactionSuccessPayload,
} from '../components/TransactionSuccessModal';

export interface SuccessModalDefaults {
  activeServiceId?: string;
  activeServiceName?: string;
  customerName?: string;
  authSessionToken?: string | null;
  onBackToHome?: () => void;
}

interface SuccessModalContextValue {
  showSuccess: (payload: TransactionSuccessPayload) => void;
  closeSuccess: () => void;
  setDefaults: (defaults: SuccessModalDefaults) => void;
  isOpen: boolean;
}

const SuccessModalContext = createContext<SuccessModalContextValue>({
  showSuccess: () => {},
  closeSuccess: () => {},
  setDefaults: () => {},
  isOpen: false,
});

export function SuccessModalProvider({ children }: { children: React.ReactNode }) {
  const [payload, setPayload] = useState<TransactionSuccessPayload | null>(null);
  const [defaults, setDefaultsState] = useState<SuccessModalDefaults>({});
  const onBackToHomeRef = useRef<(() => void) | undefined>(undefined);

  const showSuccess = useCallback((nextPayload: TransactionSuccessPayload) => {
    setPayload(nextPayload);
  }, []);

  const closeSuccess = useCallback(() => {
    setPayload(null);
  }, []);

  const setDefaults = useCallback((next: SuccessModalDefaults) => {
    onBackToHomeRef.current = next.onBackToHome;
    setDefaultsState((prev) => {
      if (
        prev.activeServiceId === next.activeServiceId &&
        prev.activeServiceName === next.activeServiceName &&
        prev.customerName === next.customerName &&
        prev.authSessionToken === next.authSessionToken
      ) {
        return prev;
      }
      return {
        activeServiceId: next.activeServiceId,
        activeServiceName: next.activeServiceName,
        customerName: next.customerName,
        authSessionToken: next.authSessionToken,
      };
    });
  }, []);

  const value = useMemo(
    () => ({
      showSuccess,
      closeSuccess,
      setDefaults,
      isOpen: Boolean(payload),
    }),
    [showSuccess, closeSuccess, setDefaults, payload]
  );

  return (
    <SuccessModalContext.Provider value={value}>
      {children}
      <TransactionSuccessModal
        isOpen={Boolean(payload)}
        onClose={closeSuccess}
        title={payload?.title}
        message={payload?.message || ''}
        reference={payload?.reference}
        amount={payload?.amount}
        serviceId={payload?.serviceId || defaults.activeServiceId}
        serviceName={payload?.serviceName || defaults.activeServiceName}
        theme={payload?.theme}
        statusLabel={payload?.statusLabel}
        dateLabel={payload?.dateLabel}
        photoUrl={payload?.photoUrl}
        pdfUrl={payload?.pdfUrl}
        pdfBase64={payload?.pdfBase64}
        pdfFilename={payload?.pdfFilename}
        details={payload?.details}
        isManualOrder={payload?.isManualOrder}
        customerName={defaults.customerName}
        authSessionToken={defaults.authSessionToken}
        primaryButtonLabel={payload?.primaryButtonLabel}
        secondaryButtonLabel={payload?.secondaryButtonLabel}
        backToHomeLabel={payload?.backToHomeLabel}
        onPrimaryAction={
          payload?.onPrimaryAction
            ? () => {
                const action = payload.onPrimaryAction;
                setPayload(null);
                action?.();
              }
            : undefined
        }
        onSecondaryAction={
          payload?.onSecondaryAction
            ? () => {
                const action = payload.onSecondaryAction;
                setPayload(null);
                action?.();
              }
            : undefined
        }
        onBackToHome={() => {
          const customHome = payload?.onBackToHome;
          setPayload(null);
          if (customHome) {
            customHome();
          } else {
            onBackToHomeRef.current?.();
          }
        }}
      />
    </SuccessModalContext.Provider>
  );
}

export function useSuccessModal(): SuccessModalContextValue {
  return useContext(SuccessModalContext);
}
