import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRef, useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  CardSection,
  CopyButton,
  InlineConfirm,
  InlineDisclosure,
  ModalSheet,
  RefreshIcon,
  SegmentedControl,
  SelectableRow,
  SwitchRow,
} from '../components/ui';
import { ASYNC_BUSY_SHOW_DELAY_MS, useDelayedFlag } from '../hooks/useDelayedFlag';
import { I18nProvider } from '../i18n/I18nContext';

describe('src/components/ui primitives', () => {
  it('Button defaults to type=button, enforces 44px touch targets, SC 1.4.11 borders, focus-retaining aria-disabled when busy, & srContext', () => {
    const onClick = vi.fn();
    render(
      <Button variant="secondary" busy disabled busyLabel="Saving..." srContext="Lunch" onClick={onClick}>
        Save
      </Button>,
    );
    const btn = screen.getByRole('button', { name: /Saving\.\.\./ });
    expect(btn).toHaveAttribute('type', 'button');
    // D2-A: busy wins over disabled so focus is retained via aria-disabled="true"
    expect(btn).not.toBeDisabled();
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn.className).toContain('min-h-[44px]');
    expect(btn.className).toContain('min-w-[44px]');
    expect(btn.className).toContain('py-2');
    expect(btn.className).toContain('border-[var(--rm-input-border)]');
    expect(btn.className).toContain('disabled:cursor-not-allowed');
    expect(btn.className).toContain('aria-disabled:cursor-not-allowed');
    expect(btn.textContent).toContain('(Lunch)');

    btn.focus();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    fireEvent.keyDown(btn, { key: 'Enter' });
    fireEvent.keyDown(btn, { key: ' ' });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('Button uses mutually exclusive active classes and accent/xs variants without Tailwind v4 cascade collisions', () => {
    const { rerender } = render(
      <Button variant="ghost" active>
        Filter
      </Button>,
    );
    const ghostActive = screen.getByRole('button', { name: 'Filter' });
    expect(ghostActive.className).toContain('bg-[var(--rm-primary-soft)]');
    expect(ghostActive.className).not.toContain('bg-transparent');
    expect(ghostActive.className).not.toContain('border-transparent');

    rerender(
      <Button variant="secondaryAccent" size="xs">
        Edit global
      </Button>,
    );
    const accentBtn = screen.getByRole('button', { name: 'Edit global' });
    expect(accentBtn.className).toContain('text-[var(--rm-primary-text)]');
    expect(accentBtn.className).not.toContain('text-[var(--rm-text)]');
    expect(accentBtn.className).toContain('text-xs');
    expect(accentBtn.className).not.toContain('text-sm');
  });

  it('Callout renders border-l-4, leading aria-hidden SVG icon, and opt-in live semantics', () => {
    const { rerender } = render(
      <Callout variant="danger" title="Error">
        Something failed
      </Callout>,
    );
    const alert = screen.getByRole('alert');
    expect(alert.className).toContain('border-l-4');
    expect(alert.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    // Static info callouts are not live regions by default
    rerender(<Callout variant="info">Static FYI</Callout>);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByText('Static FYI')).toBeInTheDocument();

    // Dynamic callouts opt in via live="polite"
    rerender(
      <Callout variant="success" live="polite">
        Saved OK
      </Callout>,
    );
    const status = screen.getByRole('status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('Saved OK');
  });

  it('Card, CardHeader, CardSection, and Badge compose cleanly', () => {
    render(
      <Card padding="lg">
        <CardHeader title="Trip settings" badge={<Badge variant="primary">Admin</Badge>} />
        <CardSection title="Danger zone">Body</CardSection>
      </Card>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Trip settings' })).toBeInTheDocument();
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: 'Danger zone' })).toBeInTheDocument();
  });

  it('SegmentedControl switches active option, uses roving tabIndex, and handles Arrow/Home/End keys', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Theme"
        value="light"
        onChange={onChange}
        columns={3}
        options={[
          { value: 'light', label: 'Light' },
          { value: 'system', label: 'System', disabled: true },
          { value: 'dark', label: 'Dark' },
        ]}
      />,
    );
    const light = screen.getByRole('radio', { name: 'Light' });
    const dark = screen.getByRole('radio', { name: 'Dark' });
    expect(light).toHaveAttribute('aria-checked', 'true');
    expect(light).toHaveAttribute('tabindex', '0');
    expect(dark).toHaveAttribute('aria-checked', 'false');
    expect(dark).toHaveAttribute('tabindex', '-1');

    // ArrowRight skips disabled "System" and moves directly to "Dark"
    light.focus();
    fireEvent.keyDown(light, { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledWith('dark');
    expect(document.activeElement).toBe(dark);

    fireEvent.keyDown(dark, { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('light');
  });

  it('InlineConfirm replaces trigger in-place, manages focus, and stays open on rejected onConfirm', async () => {
    const failingConfirm = vi.fn().mockRejectedValue(new Error('network error'));
    render(
      <InlineConfirm
        triggerLabel="Delete item"
        confirmMessage="Really delete?"
        confirmLabel="Confirm delete"
        cancelLabel="Cancel"
        onConfirm={failingConfirm}
        extraTriggerSlot={<Button variant="primary">Save</Button>}
      />,
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete item' }));
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete item' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));

    // Rejected onConfirm keeps confirmation open without unhandled rejection
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => {
      expect(failingConfirm).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('button', { name: 'Confirm delete' })).toBeInTheDocument();

    // Cancel returns focus to trigger button
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete item' }));
  });

  it('ModalSheet handles Escape, backdrop click, closeOnBackdropClick=false, closeDisabled, footer, Tab wrap, and focus restore', () => {
    const onClose = vi.fn();
    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Open';
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();

    const suppressFocusRestoreRef = { current: false };
    const { rerender, unmount } = render(
      <ModalSheet
        title="Payment details"
        titleId="pay-modal-title"
        closeLabel="Close"
        closeTestId="sheet-close"
        backdropTestId="sheet-backdrop"
        closeOnBackdropClick={false}
        closeDisabled={true}
        suppressFocusRestoreRef={suppressFocusRestoreRef}
        footer={<Button variant="primary">Mark paid</Button>}
        onClose={onClose}
      >
        <p>Modal content</p>
      </ModalSheet>,
    );

    expect(screen.getByRole('dialog', { name: 'Payment details' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark paid' })).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');

    // closeDisabled blocks Escape and backdrop click
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).not.toHaveBeenCalled();

    // Unlock closeDisabled with closeOnBackdropClick=true
    rerender(
      <ModalSheet
        title="Payment details"
        titleId="pay-modal-title"
        closeLabel="Close"
        closeTestId="sheet-close"
        backdropTestId="sheet-backdrop"
        closeOnBackdropClick={true}
        closeDisabled={false}
        suppressFocusRestoreRef={suppressFocusRestoreRef}
        footer={<Button variant="primary">Mark paid</Button>}
        onClose={onClose}
      >
        <p>Modal content</p>
      </ModalSheet>,
    );

    const closeBtn = screen.getByTestId('sheet-close');
    const markPaidBtn = screen.getByRole('button', { name: 'Mark paid' });

    // Tab wraps from last to first and Shift+Tab wraps from first to last
    markPaidBtn.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(markPaidBtn);

    // Backdrop click and Escape call onClose
    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);

    unmount();
    expect(document.body.style.overflow).toBe('');
    expect(document.activeElement).toBe(triggerBtn);
    triggerBtn.remove();
  });

  it('ModalSheet respects initialFocusRef and suppressFocusRestoreRef', () => {
    const triggerBtn = document.createElement('button');
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();

    const inputRef = createRef<HTMLInputElement>();
    const suppressRef = { current: true };
    const { unmount } = render(
      <ModalSheet
        title="Quick edit"
        titleId="quick-edit-title"
        closeLabel="Close"
        initialFocusRef={inputRef}
        suppressFocusRestoreRef={suppressRef}
        onClose={() => undefined}
      >
        <input ref={inputRef} aria-label="Note" />
      </ModalSheet>,
    );

    expect(document.activeElement).toBe(screen.getByLabelText('Note'));
    unmount();
    expect(document.activeElement).not.toBe(triggerBtn);
    triggerBtn.remove();
  });

  it('ModalSheet excludes tabIndex=-1 buttons, display:none ancestors, and closed details content from Tab trap', () => {
    render(
      <ModalSheet
        title="Focusable filter"
        titleId="focusable-filter-title"
        closeLabel="Close"
        closeTestId="filter-close"
        onClose={() => undefined}
      >
        <button type="button" data-testid="visible-action">
          Visible action
        </button>
        <button type="button" tabIndex={-1} data-testid="roving-inactive">
          Inactive roving
        </button>
        <div style={{ display: 'none' }}>
          <button type="button" data-testid="hidden-ancestor-btn">
            Hidden in ancestor
          </button>
        </div>
        <details>
          <summary data-testid="closed-summary">More</summary>
          <button type="button" data-testid="inside-closed-details">
            Inside closed details
          </button>
        </details>
      </ModalSheet>,
    );

    const closeBtn = screen.getByTestId('filter-close');
    const closedSummary = screen.getByTestId('closed-summary');

    // closedSummary is the real last tabbable element (skipping roving-inactive, hidden-ancestor-btn, and inside-closed-details)
    closedSummary.focus();
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(closeBtn);
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(closedSummary);
  });

  it('SwitchRow wires accessible name via useId even when id is omitted and links description', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <SwitchRow
        label="Mute trip"
        description="Stop push alerts for this trip"
        checked={false}
        onChange={onChange}
      />,
    );
    const sw = screen.getByRole('switch', { name: 'Mute trip' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(sw).toHaveAccessibleDescription('Stop push alerts for this trip');
    expect(sw.querySelector('svg')).toBeNull();
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);

    rerender(
      <SwitchRow
        label="Mute trip"
        description="Stop push alerts for this trip"
        checked
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('switch', { name: 'Mute trip' }).querySelector('svg')).not.toBeNull();
  });

  it('CopyButton invokes onCopy, handles rejections gracefully, and swaps to inline copied state', async () => {
    const failingCopy = vi.fn().mockRejectedValue(new Error('denied'));
    const { rerender } = render(
      <CopyButton label="Copy IBAN" copiedLabel="Copied" onCopy={failingCopy} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy IBAN' }));
    await waitFor(() => {
      expect(failingCopy).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByRole('button', { name: 'Copy IBAN' })).toBeInTheDocument();

    const onCopy = vi.fn().mockResolvedValue(true);
    rerender(<CopyButton label="Copy IBAN" copiedLabel="Copied" onCopy={onCopy} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy IBAN' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    });
  });

  it('SelectableRow gates disclosure on expanded and avoids invalid div inside button; InlineDisclosure supports uncontrolled defaultOpen', () => {
    const { rerender } = render(
      <>
        <SelectableRow
          title="Alex"
          subtitle="PIN protected"
          expanded={false}
          disclosureId="alex-pin"
          disclosure={<div>PIN form</div>}
        />
        <InlineDisclosure summary="Advanced" defaultOpen testId="adv-disclosure">
          <p>Details</p>
        </InlineDisclosure>
      </>,
    );
    const rowBtn = screen.getByRole('button', { name: /Alex/ });
    expect(rowBtn).toHaveAttribute('aria-expanded', 'false');
    expect(rowBtn.querySelector('div')).toBeNull();
    expect(screen.queryByText('PIN form')).toBeNull();
    expect(screen.getByTestId('adv-disclosure')).toHaveAttribute('open');

    rerender(
      <SelectableRow
        title="Alex"
        subtitle="PIN protected"
        expanded={true}
        disclosureId="alex-pin"
        disclosure={<div>PIN form</div>}
      />,
    );
    expect(screen.getByText('PIN form')).toBeInTheDocument();
  });

  it('CopyButton supports sync execCommand fallback, failedLabel feedback, and AbortError cancellation', async () => {
    const originalClipboard = navigator.clipboard;
    const originalExecCommand = document.execCommand;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.execCommand = vi.fn().mockReturnValue(true);
    try {
      const { rerender } = render(
        <CopyButton text="SK8911000000002612345678" label="Copy IBAN" copiedLabel="IBAN copied" />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Copy IBAN' }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'IBAN copied' })).toBeInTheDocument();
      });
      expect(document.execCommand).toHaveBeenCalledWith('copy');

      // Failed copy displays failedLabel when provided
      const failingCopy = vi.fn().mockResolvedValue('failed');
      rerender(
        <CopyButton
          key="failed-case"
          label="Share link"
          copiedLabel="Copied"
          failedLabel="Copy failed"
          onCopy={failingCopy}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Copy failed' })).toBeInTheDocument();
      });

      // AbortError (user cancelled native share) stays silently idle
      const abortErr = new Error('User cancelled');
      abortErr.name = 'AbortError';
      const cancelledCopy = vi.fn().mockRejectedValue(abortErr);
      rerender(
        <CopyButton
          key="cancelled-case"
          label="Share link"
          copiedLabel="Copied"
          failedLabel="Copy failed"
          onCopy={cancelledCopy}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Share link' }));
      await waitFor(() => {
        expect(cancelledCopy).toHaveBeenCalledTimes(1);
      });
      expect(screen.getByRole('button', { name: 'Share link' })).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
      document.execCommand = originalExecCommand;
    }
  });

  it('SegmentedControl supports internal size="sm" map without text-sm collision, ReactNode labels, id, and ariaLabel', () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Language"
        role="tablist"
        size="sm"
        value="sk"
        onChange={onChange}
        options={[
          {
            value: 'sk',
            id: 'tab-sk',
            ariaLabel: 'Slovenčina',
            ariaControls: 'panel-sk',
            label: <span>SK</span>,
          },
          {
            value: 'en',
            id: 'tab-en',
            ariaLabel: 'English',
            ariaControls: 'panel-en',
            label: <span>EN</span>,
          },
        ]}
      />,
    );
    const skTab = screen.getByRole('tab', { name: 'Slovenčina' });
    expect(skTab).toHaveAttribute('id', 'tab-sk');
    expect(skTab).toHaveAttribute('aria-controls', 'panel-sk');
    expect(skTab.className).toContain('text-xs');
    expect(skTab.className).not.toContain('text-sm');
    expect(skTab.className).toContain('min-h-[44px]');
    expect(skTab.className).toContain('py-2');
  });

  it('InlineConfirm restores focus after successful confirm (trigger or focusAfterConfirmRef) and renders adjacent errorMessage', async () => {
    const fallbackTarget = document.createElement('button');
    fallbackTarget.textContent = 'Fallback heading target';
    document.body.appendChild(fallbackTarget);
    const fallbackRef = { current: fallbackTarget };

    try {
      const okConfirm = vi.fn().mockResolvedValue(undefined);
      const { rerender } = render(
        <InlineConfirm
          triggerLabel="Clear wallet"
          confirmMessage="Clear saved IBAN?"
          confirmLabel="Confirm clear"
          cancelLabel="Cancel"
          errorMessage="Save failed offline"
          focusAfterConfirmRef={fallbackRef}
          onConfirm={okConfirm}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Clear wallet' }));
      expect(screen.getByText('Save failed offline')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Confirm clear' }));
      await waitFor(() => {
        expect(okConfirm).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(fallbackTarget);
      });

      // Without focusAfterConfirmRef, successful confirm restores focus to the trigger button
      const okConfirm2 = vi.fn().mockResolvedValue(undefined);
      rerender(
        <InlineConfirm
          triggerLabel="Reset PIN"
          confirmMessage="Reset PIN?"
          confirmLabel="Confirm reset"
          cancelLabel="Cancel"
          onConfirm={okConfirm2}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Reset PIN' }));
      fireEvent.click(screen.getByRole('button', { name: 'Confirm reset' }));
      await waitFor(() => {
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reset PIN' }));
      });
    } finally {
      fallbackTarget.remove();
    }
  });

  it('InlineConfirm moves focus to a newly mounted sibling ref when onConfirm unmounts InlineConfirm', async () => {
    function SiblingSwapHarness() {
      const [settled, setSettled] = useState(false);
      const [confirmOpen, setConfirmOpen] = useState(false);
      const reopenBtnRef = useRef<HTMLButtonElement | null>(null);

      async function handleSettle() {
        await Promise.resolve();
        setSettled(true);
      }

      return settled ? (
        <button ref={reopenBtnRef} type="button">
          Reopen trip
        </button>
      ) : (
        <InlineConfirm
          triggerLabel="Mark settled"
          confirmMessage="Settle with open transfers?"
          confirmLabel="Confirm settle"
          cancelLabel="Cancel"
          open={confirmOpen}
          onOpenChange={setConfirmOpen}
          focusAfterConfirmRef={reopenBtnRef}
          onConfirm={handleSettle}
        />
      );
    }

    render(<SiblingSwapHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Mark settled' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm settle' }));

    const reopenBtn = await screen.findByRole('button', { name: 'Reopen trip' });
    await waitFor(() => {
      expect(document.activeElement).toBe(reopenBtn);
    });
  });

  it('Badge enforces mandatory person icon on solo variant and distinct solid diff-pill tokens on conflict variant; Callout supports neutral variant', () => {
    render(
      <>
        <Badge variant="solo" data-testid="solo-badge">
          Len ja
        </Badge>
        <Badge variant="conflict" data-testid="conflict-badge">
          ≠ Konflikt
        </Badge>
        <Callout variant="neutral" data-testid="neutral-callout">
          Onboarding tip
        </Callout>
      </>,
    );
    const solo = screen.getByTestId('solo-badge');
    expect(solo.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    const conflict = screen.getByTestId('conflict-badge');
    expect(conflict.className).toContain('--rm-diff-pill-bg');
    const neutral = screen.getByTestId('neutral-callout');
    expect(neutral.className).toContain('--rm-subtle');
    expect(neutral.className).not.toContain('--rm-diff-bg');
    expect(neutral.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('InlineConfirm forwards triggerSrContext for repeated-row disambiguation and CopyButton restores focus on execCommand fallback', async () => {
    const originalClipboard = navigator.clipboard;
    const originalExecCommand = document.execCommand;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.execCommand = vi.fn().mockReturnValue(true);
    try {
      render(
        <>
          <InlineConfirm
            triggerLabel="Delete"
            triggerSrContext="Auto 2"
            confirmMessage="Delete Auto 2?"
            confirmLabel="Confirm"
            cancelLabel="Cancel"
            onConfirm={vi.fn()}
          />
          <CopyButton text="https://example.com" label="Copy" copiedLabel="Copied" />
        </>,
      );

      expect(screen.getByRole('button', { name: /Delete.*Auto 2/ })).toBeInTheDocument();

      const copyBtn = screen.getByRole('button', { name: 'Copy' });
      copyBtn.focus();
      expect(document.activeElement).toBe(copyBtn);
      fireEvent.click(copyBtn);
      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
      });
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copied' }));
    } finally {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: originalClipboard,
      });
      document.execCommand = originalExecCommand;
    }
  });

  it('Button D2-A retains focus across idle->busy transitions, swaps size=icon cleanly, and renders reduced-motion 3-dot SVG + localized sr-only fallback', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const { rerender } = render(
      <I18nProvider initialLocale="sk">
        <form onSubmit={onSubmit}>
          <Button type="submit" variant="primary" busy={false} data-testid="save-btn">
            Uložiť
          </Button>
          <Button size="icon" variant="secondary" busy={false} aria-label="Obnoviť" data-testid="icon-btn">
            <RefreshIcon data-testid="refresh-svg" />
          </Button>
        </form>
      </I18nProvider>,
    );

    const saveBtn = screen.getByTestId('save-btn');
    // Idle state has zero grid-stack wrapper (no width inflation)
    expect(saveBtn.querySelector('.inline-grid')).toBeNull();
    saveBtn.focus();
    expect(document.activeElement).toBe(saveBtn);

    rerender(
      <I18nProvider initialLocale="sk">
        <form onSubmit={onSubmit}>
          <Button type="submit" variant="primary" busy={true} data-testid="save-btn">
            Uložiť
          </Button>
          <Button size="icon" variant="secondary" busy={true} aria-label="Obnoviť" data-testid="icon-btn">
            <RefreshIcon data-testid="refresh-svg" />
          </Button>
        </form>
      </I18nProvider>,
    );

    // Focus stays on the busy submit button; clicks & Enter are swallowed without submitting
    expect(document.activeElement).toBe(saveBtn);
    expect(saveBtn).toHaveAttribute('aria-disabled', 'true');
    expect(saveBtn).toHaveAttribute('aria-busy', 'true');
    expect(saveBtn.textContent).toContain('Spracúvam…');
    expect(saveBtn.querySelector('.rm-spinner-dots')).not.toBeNull();

    fireEvent.click(saveBtn);
    fireEvent.keyDown(saveBtn, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();

    // size="icon" hides the original icon inside the aria-hidden ghost slot and overlays the spinner
    const iconBtn = screen.getByTestId('icon-btn');
    expect(iconBtn).toHaveAttribute('aria-disabled', 'true');
    expect(iconBtn.querySelector('.rm-spin')).not.toBeNull();
    expect(screen.getByTestId('refresh-svg').closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('SelectableRow D4-A swaps trailing chevron for spinner while busy and retains focus via aria-disabled', () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <SelectableRow title="Tatry 2026" showChevron busy={false} onClick={onClick} testId="trip-row" />,
    );
    const rowBtn = screen.getByTestId('trip-row');
    rowBtn.focus();
    expect(document.activeElement).toBe(rowBtn);

    rerender(
      <SelectableRow title="Tatry 2026" showChevron busy={true} onClick={onClick} testId="trip-row" />,
    );
    expect(document.activeElement).toBe(rowBtn);
    expect(rowBtn).not.toBeDisabled();
    expect(rowBtn).toHaveAttribute('aria-disabled', 'true');
    expect(rowBtn).toHaveAttribute('aria-busy', 'true');
    expect(rowBtn.querySelector('.rm-spin')).not.toBeNull();

    fireEvent.click(rowBtn);
    fireEvent.keyDown(rowBtn, { key: 'Enter' });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('InlineConfirm and CopyButton guard against synchronous double-taps via ref locks and unmount safely', async () => {
    let resolveConfirm: (() => void) | null = null;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveConfirm = resolve;
        }),
    );
    let resolveCopy: ((val: 'copied') => void) | null = null;
    const onCopy = vi.fn(
      () =>
        new Promise<'copied'>((resolve) => {
          resolveCopy = resolve;
        }),
    );

    const { unmount } = render(
      <>
        <InlineConfirm
          triggerLabel="Delete"
          confirmMessage="Really delete?"
          confirmLabel="Yes, delete"
          cancelLabel="Cancel"
          confirmTestId="ic-confirm"
          onConfirm={onConfirm}
        />
        <CopyButton label="Share" copiedLabel="Shared" testId="cb-share" onCopy={onCopy} />
      </>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirmBtn = screen.getByTestId('ic-confirm');
    // Fire two synchronous clicks before React re-renders busy state
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    const shareBtn = screen.getByTestId('cb-share');
    fireEvent.click(shareBtn);
    fireEvent.click(shareBtn);
    expect(onCopy).toHaveBeenCalledTimes(1);

    // Unmount while CopyButton is still pending -> resolving should not throw or warn
    unmount();
    await act(async () => {
      resolveConfirm?.();
      resolveCopy?.('copied');
    });
  });

  it('useDelayedFlag suppresses flashes below 150ms, reveals after 150ms, and resets immediately on active=false', () => {
    vi.useFakeTimers();
    try {
      function DelayHarness({ active }: { active: boolean }) {
        const show = useDelayedFlag(active, ASYNC_BUSY_SHOW_DELAY_MS);
        return <div data-testid="delayed-state">{show ? 'shown' : 'hidden'}</div>;
      }

      const { rerender } = render(<DelayHarness active={true} />);
      expect(screen.getByTestId('delayed-state')).toHaveTextContent('hidden');

      act(() => {
        vi.advanceTimersByTime(149);
      });
      expect(screen.getByTestId('delayed-state')).toHaveTextContent('hidden');

      // Fast completion before 150ms -> never flashes
      rerender(<DelayHarness active={false} />);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.getByTestId('delayed-state')).toHaveTextContent('hidden');

      // Slow operation exceeding 150ms -> shows at 150ms and hides synchronously when done
      rerender(<DelayHarness active={true} />);
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(screen.getByTestId('delayed-state')).toHaveTextContent('shown');

      rerender(<DelayHarness active={false} />);
      expect(screen.getByTestId('delayed-state')).toHaveTextContent('hidden');
    } finally {
      vi.useRealTimers();
    }
  });
});
