/**
 * Lightweight compatibility wrapper preserved so existing test imports of `TripSettingsPanel`
 * continue compiling cleanly under `tsc -b` before test suites migrate to `AccountSettingsView`
 * and `TripGroupView`.
 */
import { useState } from 'react';
import { useSync } from '../sync/SyncContext';
import { AccountSettingsView } from './AccountSettingsView';
import { TripGroupView } from './TripGroupView';

export interface TripSettingsPanelProps {
  onWiped?: () => void;
}

export function TripSettingsPanel({ onWiped }: TripSettingsPanelProps) {
  const { activeWorkspace } = useSync();
  const [layer, setLayer] = useState<'trip' | 'account'>('trip');

  if (!activeWorkspace) {
    return <AccountSettingsView onWiped={onWiped} />;
  }

  if (layer === 'account') {
    return (
      <AccountSettingsView
        returnTripName={activeWorkspace.trip.name}
        onBack={() => setLayer('trip')}
        onWiped={onWiped}
      />
    );
  }

  return <TripGroupView onOpenAccount={() => setLayer('account')} />;
}
