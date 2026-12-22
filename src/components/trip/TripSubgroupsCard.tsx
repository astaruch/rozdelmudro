import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { TripMember, TripSubgroup } from '../../domain/types';
import { formatLocalizedError } from '../../i18n/errorMessages';
import { useI18n } from '../../i18n/I18nContext';
import { getUxLayerStrings } from '../../i18n/uxLayerStrings';
import { Button, Callout, Card, CheckIcon, InlineConfirm } from '../ui';

export interface TripSubgroupsCardProps {
  tripId: string;
  members: readonly TripMember[];
  subgroups: readonly TripSubgroup[];
  isReadOnlyDemo: boolean;
  onSaveSubgroup: (
    tripId: string,
    payload: { id?: string; name: string; memberIds: string[] },
  ) => Promise<unknown>;
  onDeleteSubgroup: (tripId: string, subgroupId: string) => Promise<unknown>;
}

export function TripSubgroupsCard({
  tripId,
  members,
  subgroups,
  isReadOnlyDemo,
  onSaveSubgroup,
  onDeleteSubgroup,
}: TripSubgroupsCardProps) {
  const { locale, t } = useI18n();
  const uxs = getUxLayerStrings(locale);

  const [creatingSubgroup, setCreatingSubgroup] = useState<boolean>(false);
  const [editingSubgroupId, setEditingSubgroupId] = useState<string | null>(null);
  const [subgroupName, setSubgroupName] = useState<string>('');
  const [selectedSubgroupMembers, setSelectedSubgroupMembers] = useState<string[]>([]);
  const [savingSubgroup, setSavingSubgroup] = useState<boolean>(false);
  const saveSubgroupInFlightRef = useRef(false);
  const [deletingSubgroupId, setDeletingSubgroupId] = useState<string | null>(null);
  const deleteSubgroupInFlightRef = useRef(false);
  const [failedSubgroupId, setFailedSubgroupId] = useState<string | null>(null);
  const [subgroupError, setSubgroupError] = useState<string | null>(null);
  const subgroupNameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCreatingSubgroup(false);
    setEditingSubgroupId(null);
    setFailedSubgroupId(null);
    setSubgroupError(null);
  }, [tripId]);

  // Keep selected IDs valid if members are archived/merged without snapping back when user unchecks all (G-1)
  useEffect(() => {
    const validIds = new Set(members.map((m) => m.id));
    setSelectedSubgroupMembers((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [members]);

  useEffect(() => {
    if (!creatingSubgroup && editingSubgroupId === null) return;
    subgroupNameInputRef.current?.focus();
  }, [creatingSubgroup, editingSubgroupId]);

  function startEditSubgroup(sg: TripSubgroup) {
    setFailedSubgroupId(null);
    setSubgroupError(null);
    setCreatingSubgroup(false);
    setEditingSubgroupId(sg.id);
    setSubgroupName(sg.name);
    setSelectedSubgroupMembers([...sg.memberIds]);
  }

  function cancelEditSubgroup() {
    setFailedSubgroupId(null);
    setSubgroupError(null);
    setCreatingSubgroup(false);
    setEditingSubgroupId(null);
    setSubgroupName('');
    setSelectedSubgroupMembers(members.map((m) => m.id));
  }

  function toggleSubgroupMember(memberId: string) {
    setSelectedSubgroupMembers((prev) =>
      prev.includes(memberId) ? prev.filter((id) => id !== memberId) : [...prev, memberId],
    );
  }

  async function handleSaveSubgroup(e: FormEvent) {
    e.preventDefault();
    if (saveSubgroupInFlightRef.current || savingSubgroup) return;
    const trimmed = subgroupName.trim();
    if (!trimmed || selectedSubgroupMembers.length === 0) return;
    saveSubgroupInFlightRef.current = true;
    setSavingSubgroup(true);
    setFailedSubgroupId(null);
    setSubgroupError(null);
    try {
      await onSaveSubgroup(tripId, {
        ...(editingSubgroupId ? { id: editingSubgroupId } : {}),
        name: trimmed,
        memberIds: selectedSubgroupMembers,
      });
      setCreatingSubgroup(false);
      setEditingSubgroupId(null);
      setSubgroupName('');
      setSelectedSubgroupMembers(members.map((m) => m.id));
    } catch (err: unknown) {
      setSubgroupError(formatLocalizedError(err, locale, t.expensesErrorFallback));
    } finally {
      saveSubgroupInFlightRef.current = false;
      setSavingSubgroup(false);
    }
  }

  async function handleDeleteSubgroup(subgroupId: string) {
    if (deleteSubgroupInFlightRef.current || deletingSubgroupId) return;
    deleteSubgroupInFlightRef.current = true;
    setDeletingSubgroupId(subgroupId);
    setFailedSubgroupId(null);
    setSubgroupError(null);
    try {
      await onDeleteSubgroup(tripId, subgroupId);
      if (editingSubgroupId === subgroupId) {
        setEditingSubgroupId(null);
        setSubgroupName('');
      }
    } catch (err: unknown) {
      setFailedSubgroupId(subgroupId);
      setSubgroupError(formatLocalizedError(err, locale, t.expensesErrorFallback));
      throw err;
    } finally {
      deleteSubgroupInFlightRef.current = false;
      setDeletingSubgroupId(null);
    }
  }

  return (
    <Card data-testid="trip-subgroups-card" className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm sm:text-base font-semibold">{t.settingsSubgroupsHeading}</h3>
          <p className="text-xs text-[var(--rm-muted)] mt-0.5 break-words">
            {t.settingsSubgroupsDesc}
          </p>
        </div>

        {!isReadOnlyDemo && !creatingSubgroup && !editingSubgroupId && (
          <Button
            variant="soft"
            size="sm"
            data-testid="toggle-new-subgroup-btn"
            onClick={() => {
              setFailedSubgroupId(null);
              setSubgroupError(null);
              setCreatingSubgroup(true);
              setSubgroupName('');
              setSelectedSubgroupMembers(members.map((m) => m.id));
            }}
            className="shrink-0"
          >
            {uxs.newSubgroupBtn}
          </Button>
        )}
      </div>

      {subgroupError && !failedSubgroupId && !creatingSubgroup && editingSubgroupId === null && (
        <Callout variant="danger" size="xs" data-testid="subgroup-error">
          {subgroupError}
        </Callout>
      )}

      {subgroups.length === 0 ? (
        <p className="text-xs text-[var(--rm-muted)]">{t.settingsSubgroupsEmpty}</p>
      ) : (
        <div className="space-y-2">
          {subgroups.map((sg) => {
            const names = sg.memberIds
              .map((id) => members.find((m) => m.id === id)?.nickname ?? id)
              .join(', ');
            return (
              <div
                key={sg.id}
                data-testid={`subgroup-row-${sg.id}`}
                className="p-2.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-subtle)] flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2"
              >
                <div className="min-w-0 sm:flex-1">
                  <div className="text-sm font-semibold break-words [overflow-wrap:anywhere]">
                    {sg.name} ({sg.memberIds.length})
                  </div>
                  <div className="text-xs text-[var(--rm-muted)] break-words [overflow-wrap:anywhere]">
                    {names}
                  </div>
                </div>
                {!isReadOnlyDemo && (
                  <InlineConfirm
                    triggerLabel={t.settingsSubgroupDeleteBtn}
                    triggerVariant="danger"
                    triggerTestId={`delete-subgroup-${sg.id}`}
                    triggerSrContext={sg.name}
                    confirmMessage={uxs.confirmDeleteSubgroupPrompt(sg.name)}
                    confirmLabel={t.settingsSubgroupDeleteBtn}
                    confirmTestId={`confirm-delete-subgroup-${sg.id}`}
                    cancelLabel={t.homeCancel}
                    cancelTestId={`cancel-delete-subgroup-${sg.id}`}
                    busy={deletingSubgroupId === sg.id}
                    disabled={
                      savingSubgroup ||
                      (Boolean(deletingSubgroupId) && deletingSubgroupId !== sg.id)
                    }
                    errorMessage={failedSubgroupId === sg.id ? subgroupError : null}
                    onOpenChange={(next) => {
                      if (!next && failedSubgroupId === sg.id) {
                        setFailedSubgroupId(null);
                        setSubgroupError(null);
                      }
                    }}
                    onConfirm={() => handleDeleteSubgroup(sg.id)}
                    className="sm:shrink-0"
                    openClassName="w-full sm:basis-full"
                    extraTriggerSlot={
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={savingSubgroup || Boolean(deletingSubgroupId)}
                        srContext={sg.name}
                        onClick={() => startEditSubgroup(sg)}
                      >
                        {t.settingsSubgroupEditBtn}
                      </Button>
                    }
                  />
                )}
              </div>
            );
          })}
        </div>
      )}

      {(creatingSubgroup || editingSubgroupId !== null) && (
        <form
          onSubmit={handleSaveSubgroup}
          data-rm-unsaved-draft="true"
          className="space-y-3 pt-2 border-t border-[var(--rm-border)]"
        >
          {subgroupError && !failedSubgroupId && (
            <Callout variant="danger" size="xs" data-testid="subgroup-error">
              {subgroupError}
            </Callout>
          )}
          <div>
            <label htmlFor="subgroup-name-input" className="block text-sm font-medium mb-1">
              {t.settingsSubgroupNameLabel}
            </label>
            <input
              ref={subgroupNameInputRef}
              id="subgroup-name-input"
              data-testid="subgroup-name-input"
              type="text"
              maxLength={40}
              value={subgroupName}
              onChange={(e) => setSubgroupName(e.target.value)}
              placeholder={t.settingsSubgroupNamePlaceholder}
              className="w-full min-w-0 min-h-[44px] px-3 rounded border border-[var(--rm-input-border)] bg-[var(--rm-surface)] text-[var(--rm-text)] text-base"
            />
          </div>

          <div>
            <span id="subgroup-members-label" className="block text-sm font-medium mb-1.5">
              {t.settingsSubgroupMembersLabel}
            </span>
            <div role="group" aria-labelledby="subgroup-members-label" className="space-y-1.5">
              {members.map((member) => {
                const checked = selectedSubgroupMembers.includes(member.id);
                return (
                  <button
                    key={member.id}
                    type="button"
                    role="checkbox"
                    aria-checked={checked}
                    data-testid={`subgroup-member-toggle-${member.id}`}
                    onClick={() => toggleSubgroupMember(member.id)}
                    className={`w-full min-h-[44px] min-w-[44px] px-3 py-2 rounded-lg border text-sm font-medium flex items-center gap-2.5 text-left cursor-pointer ${
                      checked
                        ? 'bg-[var(--rm-primary-soft)] text-[var(--rm-primary-soft-fg)] border-[var(--rm-primary)]'
                        : 'bg-[var(--rm-subtle)] text-[var(--rm-text)] border-[var(--rm-input-border)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`w-[18px] h-[18px] rounded-xs border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-[var(--rm-primary)] border-[var(--rm-primary)] text-[var(--rm-primary-fg)]'
                          : 'bg-[var(--rm-surface)] border-[var(--rm-input-border)]'
                      }`}
                    >
                      {checked && <CheckIcon className="w-3 h-3" />}
                    </span>
                    <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
                      {member.nickname}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="primary"
              busy={savingSubgroup}
              busyLabel={t.busySavingLabel}
              disabled={!subgroupName.trim() || selectedSubgroupMembers.length === 0}
              data-testid="save-subgroup-btn"
            >
              {t.settingsSubgroupSaveBtn}
            </Button>
            <Button
              variant="subtle"
              size="sm"
              disabled={savingSubgroup}
              data-testid="cancel-subgroup-btn"
              onClick={cancelEditSubgroup}
            >
              {editingSubgroupId ? t.settingsSubgroupCancelEditBtn : t.homeCancel}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
