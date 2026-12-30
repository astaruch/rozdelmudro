import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { buildDemoTripWorkspace, DEMO_TRIP_ID } from '../domain/demoTrip';
import { I18nProvider } from '../i18n/I18nContext';
import { createLocalRepository } from '../sync/localRepository';
import { SyncProvider, useSync } from '../sync/SyncContext';
import { ThemeProvider } from '../theme/ThemeContext';

describe('Read-Only 10-Member Demo Trip (A–J, Zero DB Writes)', () => {
  it('builds 10 alphabetical A–J generic members, 3 subgroups, and valid zero-sum minor-unit splits', () => {
    const ws = buildDemoTripWorkspace('sk', 'uid_viewer_test');

    expect(ws.trip.id).toBe(DEMO_TRIP_ID);
    expect(ws.members.map((m) => m.nickname)).toEqual([
      'Adam',
      'Barbora',
      'Cyril',
      'Diana',
      'Ema',
      'Filip',
      'Gréta',
      'Hana',
      'Ivan',
      'Jakub',
    ]);
    expect(ws.myMemberId).toBe('mem_demo_a');
    expect(ws.isAdmin).toBe(false);
    expect(ws.subgroups.map((s) => s.name)).toEqual(['Auto 1', 'Auto 2', 'Lyžiari']);
    expect(ws.expenses.length).toBe(18);

    for (const exp of ws.expenses) {
      const sum = Object.values(exp.splitsBaseMinorUnits).reduce((acc, v) => acc + v, 0);
      expect(sum).toBe(exp.baseAmountMinor);
    }
  });

  it('opens read-only Demo Trip from Home without writing to repository or prefilling creator name, and previews QR safely', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_clean_visitor' });
    const getWsSpy = vi.spyOn(repo, 'getTripWorkspace');

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="sk">
          <SyncProvider repository={repo}>
            <App />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    // 1. Opening New Trip form starts with an empty creator input (never prefilled!)
    fireEvent.click(await screen.findByText('+ Nový výlet'));
    const creatorInput = document.getElementById('trip-creator-input') as HTMLInputElement;
    expect(creatorInput.value).toBe('');

    // 2. Open the Read-Only Demo Trip card from Home
    fireEvent.click(screen.getByTestId('open-demo-trip-card'));

    expect(await screen.findByTestId('demo-readonly-banner')).toBeInTheDocument();
    expect(getWsSpy).not.toHaveBeenCalledWith(DEMO_TRIP_ID);
    expect(await repo.listJoinedTrips()).toHaveLength(0);

    // 3. Mutating add-expense CTAs and edit/delete row actions are hidden
    expect(screen.queryByTestId('header-add-expense-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mobile-fab-add-expense')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('toggle-expense-row-exp_demo_01'));
    expect(screen.queryByTestId('edit-expense-exp_demo_01')).not.toBeInTheDocument();
    expect(screen.queryByTestId('delete-expense-exp_demo_01')).not.toBeInTheDocument();

    // 4. Balances tab shows Zaplatiť QR preview with synthetic IBAN warning and NO Mark-as-Paid button
    fireEvent.click(screen.getByTestId('trip-tab-balances'));
    expect(await screen.findByTestId('balances-view')).toBeInTheDocument();
    expect(screen.queryByTestId('settle-transfer-mem_demo_a-mem_demo_b')).not.toBeInTheDocument();

    const payButtons = screen.getAllByTestId(/^pay-transfer-mem_demo_a-/);
    expect(payButtons.length).toBeGreaterThan(0);
    fireEvent.click(payButtons[0]!);

    expect(await screen.findByTestId('payment-modal')).toBeInTheDocument();
    expect(screen.getByTestId('payment-demo-qr-warning')).toBeInTheDocument();
    expect(await screen.findByTestId('payment-revolut-demo-preview')).toBeDisabled();
    expect(screen.queryByTestId('payment-revolut-link')).not.toBeInTheDocument();
    expect(screen.queryByTestId('payment-modal-mark-paid')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('payment-modal-close'));

    // 5. Group tab shows all 10 A–J members read-only without Add Member or My Settings forms
    fireEvent.click(screen.getByTestId('trip-tab-group'));
    expect(await screen.findByTestId('demo-group-readonly-note')).toBeInTheDocument();
    expect(screen.getByTestId('group-member-row-mem_demo_a')).toHaveTextContent('Adam');
    expect(screen.getByTestId('group-member-row-mem_demo_j')).toHaveTextContent('Jakub');
    expect(screen.queryByTestId('open-add-trip-members-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('trip-my-settings-card')).not.toBeInTheDocument();

    // 6. Clicking "+ Vytvoriť vlastný výlet" exits Demo Trip back to Home Create Trip form
    fireEvent.click(screen.getByTestId('demo-create-own-trip-btn'));
    await waitFor(() => {
      expect(document.getElementById('trip-name-input')).toBeInTheDocument();
    });
  });

  it('rejects direct SyncContext write calls targeting DEMO_TRIP_ID with PERMISSION_DENIED', async () => {
    const repo = createLocalRepository({ uidOverride: 'uid_guard_check' });
    let capturedSync: ReturnType<typeof useSync> | null = null;

    function SyncProbe() {
      capturedSync = useSync();
      return null;
    }

    render(
      <ThemeProvider initialTheme="light">
        <I18nProvider initialLocale="en">
          <SyncProvider repository={repo}>
            <SyncProbe />
          </SyncProvider>
        </I18nProvider>
      </ThemeProvider>,
    );

    await waitFor(() => expect(capturedSync).not.toBeNull());
    await capturedSync!.selectTrip(DEMO_TRIP_ID);

    await expect(capturedSync!.addTripMember(DEMO_TRIP_ID, 'Mallory')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(
      capturedSync!.addTripMembersBatch(DEMO_TRIP_ID, ['Mallory', 'Eve']),
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(capturedSync!.renameTrip(DEMO_TRIP_ID, 'Hacked')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    await expect(
      capturedSync!.recordSettlementTransfer({
        fromMemberId: 'mem_demo_a',
        toMemberId: 'mem_demo_b',
        amountMinor: 1000,
      }),
    ).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});
