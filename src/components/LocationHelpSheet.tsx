import { useMemo } from 'react';
import { Loader2, Navigation } from 'lucide-react';
import { getLocationHelpSteps, type LocationIssueReason } from '../lib/geo';
import { BottomSheet } from './BottomSheet';

interface LocationHelpSheetProps {
  open: boolean;
  onClose: () => void;
  issueReason: LocationIssueReason | null;
  isLocating: boolean;
  retryError: string | null;
  onRetry: () => Promise<void>;
}

export function LocationHelpSheet({
  open,
  onClose,
  issueReason,
  isLocating,
  retryError,
  onRetry,
}: LocationHelpSheetProps) {
  const steps = useMemo(() => getLocationHelpSteps(), []);

  const introCopy =
    issueReason === 'prompt_needed'
      ? 'Browser location is ready to be enabled. Tap below to allow access so Weather Friends can check in with your coarse city (~11 km).'
      : issueReason === 'unavailable'
        ? 'Your browser could not determine your current city. Check that location is enabled for this site and your device, then try again.'
        : 'Weather Friends checks in with your coarse city (~11 km) only while open. Allow location access in your browser to turn automatic check-ins back on.';

  const actionLabel = isLocating
    ? 'Checking location…'
    : issueReason === 'prompt_needed'
      ? 'Allow location'
      : 'Try again';

  return (
    <BottomSheet open={open} title="Enable location" onClose={onClose}>
      <div className="sheet-stack">
        <p className="sheet-note">{introCopy}</p>

        {issueReason !== 'prompt_needed' && (
          <ol className="location-help-steps">
            {steps.map((step, index) => (
              <li key={step.title} className="location-help-step">
                <span className="location-help-step-num" aria-hidden="true">
                  {index + 1}
                </span>
                <div className="location-help-step-copy">
                  <span className="location-help-step-title">{step.title}</span>
                  <span className="location-help-step-detail">{step.detail}</span>
                </div>
              </li>
            ))}
          </ol>
        )}

        {retryError && (
          <div className="sheet-error" role="alert">
            {retryError}
          </div>
        )}

        <button
          type="button"
          id="btn-location-help-retry"
          className="action-btn primary"
          onClick={() => void onRetry()}
          disabled={isLocating}
        >
          {isLocating ? <Loader2 size={15} className="spin" /> : <Navigation size={15} />}
          <span>{actionLabel}</span>
        </button>
      </div>
    </BottomSheet>
  );
}
