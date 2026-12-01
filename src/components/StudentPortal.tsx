import {
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  EyeOff,
  History,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from '../i18n/index.tsx';
import { apiFetch } from '../lib/api.ts';
import { toEpochMs } from '../lib/datetime.ts';
import { isFullscreenSupported, lockProctorKeys, requestFullscreenSafe } from '../lib/fullscreen.ts';
import { NOTIFICATIONS_UPDATED_EVENT, triggerNotificationsRefresh } from '../lib/notifications.ts';
import type { AttemptSummary, ClassRoom, Exam, PendingClassSummary } from '../types.ts';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog.tsx';
import { MaterialsPanel } from './MaterialsPanel.tsx';

interface StudentPortalProps {
  activeTab: 'exams' | 'classes' | 'materials' | 'history';
  initialExamId?: number | null;
  onConsumeInitialExamId?: () => void;
  onStartAttempt: (attemptId: number) => void;
  onReviewAttempt: (attemptId: number) => void;
  onOpenClass: (cls: ClassRoom) => void;
}

export const StudentPortal: React.FC<StudentPortalProps> = ({
  activeTab,
  initialExamId,
  onConsumeInitialExamId,
  onStartAttempt,
  onReviewAttempt,
  onOpenClass,
}) => {
  const { t, formatDateTime, translateError } = useTranslation();

  // Exams & History state
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<AttemptSummary[]>([]);
  const [loadingExams, setLoadingExams] = useState(false);
  const [examsError, setExamsError] = useState('');

  // Classes state
  const [classes, setClasses] = useState<ClassRoom[]>([]);
  const [pendingClasses, setPendingClasses] = useState<PendingClassSummary[]>([]);
  const [loadingClasses, setLoadingClasses] = useState(false);
  const [classesError, setClassesError] = useState('');
  const [classesNotice, setClassesNotice] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [leaveClassTarget, setLeaveClassTarget] = useState<ClassRoom | null>(null);

  // Confirm start exam modal
  const [confirmExam, setConfirmExam] = useState<Exam | null>(null);
  const [highlightedExamId, setHighlightedExamId] = useState<number | null>(null);
  const [startPassword, setStartPassword] = useState('');
  const [showStartPassword, setShowStartPassword] = useState(false);
  const [startError, setStartError] = useState('');
  const [startingExamId, setStartingExamId] = useState<number | null>(null);

  const loadExamsAndAttempts = useCallback(
    async (silent = false) => {
      if (!silent) setLoadingExams(true);
      setExamsError('');
      try {
        const [examsRes, attemptsRes] = await Promise.all([
          apiFetch<{ exams: Exam[] }>('/api/exams'),
          apiFetch<{ attempts: AttemptSummary[] }>('/api/my-attempts'),
        ]);
        setExams(examsRes.exams || []);
        setAttempts(attemptsRes.attempts || []);
      } catch (err) {
        if (!silent) {
          setExamsError(translateError(err, 'exams.student.loadError'));
        }
      } finally {
        if (!silent) setLoadingExams(false);
      }
    },
    [translateError]
  );

  const loadClasses = useCallback(async () => {
    setLoadingClasses(true);
    setClassesError('');
    try {
      const res = await apiFetch<{ classes: ClassRoom[]; pending_classes?: PendingClassSummary[] }>(
        '/api/classes'
      );
      setClasses(res.classes || []);
      setPendingClasses(res.pending_classes || []);
    } catch (err) {
      setClassesError(translateError(err, 'exams.student.loadError'));
    } finally {
      setLoadingClasses(false);
    }
  }, [translateError]);

  useEffect(() => {
    if (activeTab === 'exams' || activeTab === 'history') {
      void loadExamsAndAttempts(false);
    } else if (activeTab === 'classes') {
      void loadClasses();
    }
  }, [activeTab, loadExamsAndAttempts, loadClasses]);

  useEffect(() => {
    if (activeTab !== 'exams' && activeTab !== 'history') return;
    const handleNotificationsUpdated = () => {
      void loadExamsAndAttempts(true);
    };
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, handleNotificationsUpdated);
    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, handleNotificationsUpdated);
    };
  }, [activeTab, loadExamsAndAttempts]);

  useEffect(() => {
    if (!initialExamId || activeTab !== 'exams') return;
    let cancelled = false;
    void loadExamsAndAttempts(true);
    apiFetch<{ exam: Exam }>(`/api/exams/${initialExamId}/entry`)
      .then((res) => {
        if (cancelled) return;
        if (res.exam) {
          setHighlightedExamId(res.exam.id);
          const myAtts = res.exam.my_attempts || [];
          const inProgress = myAtts.find((a) => a.status === 'in_progress');
          const maxAttempts = res.exam.max_attempts || 1;
          const remaining = Math.max(0, maxAttempts - myAtts.length);
          const nowMs = Date.now();
          const startMs = toEpochMs(res.exam.start_at);
          const endMs = toEpochMs(res.exam.end_at);
          const notOpenYet = startMs !== null && nowMs < startMs;
          const isClosed = endMs !== null && nowMs > endMs;

          if (!notOpenYet && !isClosed && !inProgress && remaining > 0) {
            setConfirmExam(res.exam);
            setStartPassword('');
            setShowStartPassword(false);
            setStartError('');
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setExamsError(translateError(err, 'exams.student.loadError'));
        }
      })
      .finally(() => {
        if (!cancelled) onConsumeInitialExamId?.();
      });
    return () => {
      cancelled = true;
    };
  }, [initialExamId, activeTab, loadExamsAndAttempts, onConsumeInitialExamId, translateError]);

  useEffect(() => {
    if (!highlightedExamId || loadingExams || activeTab !== 'exams') return;
    const cardEl = document.getElementById(`student-exam-card-${highlightedExamId}`);
    if (cardEl) {
      cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const timer = window.setTimeout(() => {
      setHighlightedExamId((prev) => (prev === highlightedExamId ? null : prev));
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [highlightedExamId, loadingExams, exams.length, activeTab]);

  const handleConfirmStart = async () => {
    if (!confirmExam) return;
    if (confirmExam.has_password && !startPassword.trim()) {
      setStartError(t('errors.EXAM_PASSWORD_REQUIRED'));
      return;
    }
    const requiresFullscreen = (confirmExam.require_fullscreen ?? 1) !== 0;
    const blockTabKey = (confirmExam.block_tab_key ?? 1) !== 0;
    const fsSupported = isFullscreenSupported();

    setStartingExamId(confirmExam.id);
    setStartError('');
    try {
      if (requiresFullscreen && fsSupported) {
        const entered = await requestFullscreenSafe();
        if (!entered) {
          setStartError(t('exams.student.confirmModal.fullscreenRequiredError'));
          setStartingExamId(null);
          return;
        }
        await lockProctorKeys(blockTabKey);
      }

      const res = await apiFetch<{ attempt_id: number }>(`/api/exams/${confirmExam.id}/start`, {
        method: 'POST',
        body: JSON.stringify({ password: startPassword }),
      });
      setConfirmExam(null);
      setStartPassword('');
      setShowStartPassword(false);
      onStartAttempt(res.attempt_id);
    } catch (err) {
      setStartError(translateError(err, 'exams.student.startError'));
      setStartingExamId(null);
    }
  };

  const handleResumeAttempt = async (attemptId: number, requireFullscreen = true, blockTabKey = true) => {
    if (requireFullscreen && isFullscreenSupported()) {
      const entered = await requestFullscreenSafe();
      if (entered) {
        await lockProctorKeys(blockTabKey);
      }
    }
    onStartAttempt(attemptId);
  };

  const handleJoinClass = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim();
    if (!cleaned) {
      setClassesError(t('errors.CLASS_CODE_REQUIRED'));
      return;
    }
    setJoining(true);
    setClassesError('');
    setClassesNotice('');
    try {
      const res = await apiFetch<{
        pending?: boolean;
        already_pending?: boolean;
        classroom: { id: number; name: string };
      }>('/api/classes/join', {
        method: 'POST',
        body: JSON.stringify({ code: cleaned }),
      });
      setJoinCode('');
      setClassesNotice(
        res.pending
          ? t('classes.student.joinPending', { name: res.classroom.name })
          : t('classes.student.joinSuccessNoCode', { name: res.classroom.name })
      );
      await loadClasses();
      if (!res.pending) {
        triggerNotificationsRefresh();
      }
    } catch (err) {
      setClassesError(translateError(err, 'classes.student.joinFailed'));
    } finally {
      setJoining(false);
    }
  };

  const handleLeaveClass = async () => {
    if (!leaveClassTarget) return;
    setClassesError('');
    setClassesNotice('');
    try {
      const res = await apiFetch<{ ok: boolean; classroom_name?: string }>(
        `/api/classes/${leaveClassTarget.id}/leave`,
        { method: 'POST' }
      );
      const name = res.classroom_name || leaveClassTarget.name;
      setLeaveClassTarget(null);
      setClassesNotice(t('classes.student.leaveSuccess', { name }));
      await loadClasses();
    } catch (err) {
      const msg = translateError(err, 'classes.student.leaveFailed');
      setClassesError(msg);
      throw new Error(msg);
    }
  };

  if (activeTab === 'materials') {
    return <MaterialsPanel canManage={false} currentUserRole="student" />;
  }

  if (activeTab === 'classes') {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-sm space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#1E3A5F]">{t('classes.student.joinTitle')}</h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">{t('classes.student.joinSubtitle')}</p>
          </div>
          <form onSubmit={handleJoinClass} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
              placeholder={t('classes.student.joinPlaceholder')}
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-mono uppercase tracking-wide"
            />
            <button
              type="submit"
              disabled={joining}
              className="px-5 py-2.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <UserPlus className="w-4 h-4" />
              <span>{joining ? t('common.processing') : t('classes.student.joinBtn')}</span>
            </button>
          </form>
        </div>

        {classesError && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{classesError}</div>
        )}
        {classesNotice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-sm text-emerald-800 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{classesNotice}</span>
          </div>
        )}

        {pendingClasses.length > 0 && (
          <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-amber-900">
              {t('classes.student.pendingListTitle', { count: pendingClasses.length })}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pendingClasses.map((pc) => (
                <div
                  key={pc.id}
                  className="bg-white border border-amber-200 rounded-xl p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-[#1E3A5F] truncate">{pc.name}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {t('classes.student.teacherPrefix')} {pc.teacher_name || '—'}
                      {pc.subject_name ? ` · ${pc.subject_name}` : ''}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 text-xs font-semibold shrink-0">
                    {t('classes.student.pendingBadge')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-lg font-bold text-[#1E3A5F]">
              {t('classes.student.joinedListTitle', { count: classes.length })}
            </h3>
            <button
              type="button"
              onClick={loadClasses}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t('common.refresh')}</span>
            </button>
          </div>

          {loadingClasses ? (
            <p className="text-sm text-slate-500 py-8 text-center">{t('common.loading')}</p>
          ) : classes.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
              {t('classes.student.empty')}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {classes.map((cls) => (
                <div
                  key={cls.id}
                  className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-[#2563EB]/40 hover:shadow-md transition-all"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="font-display font-bold text-base text-[#1E3A5F] line-clamp-2">{cls.name}</h4>
                      {cls.subject_name && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#2563EB] text-[11px] font-semibold shrink-0">
                          {cls.subject_name}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600">
                      {t('classes.student.teacherPrefix')}{' '}
                      <span className="font-semibold text-slate-800">{cls.teacher_name || '—'}</span>
                    </p>
                    {cls.description && (
                      <p className="text-xs text-slate-500 line-clamp-2">{cls.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {t('common.units.members', { count: cls.member_count || 0 })}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <ClipboardList className="w-3.5 h-3.5" />
                        {t('common.units.exams', { count: cls.exam_count || 0 })}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => onOpenClass(cls)}
                      className="flex-1 px-3 py-2 rounded-xl bg-[#EFF6FF] hover:bg-blue-100 text-[#2563EB] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <span>{t('common.view')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setLeaveClassTarget(cls)}
                      className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:text-rose-600 hover:bg-rose-50 text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t('classes.student.leaveBtn')}</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <ConfirmDeleteDialog
          isOpen={Boolean(leaveClassTarget)}
          icon={<LogOut className="w-5 h-5" />}
          title={t('classes.student.leaveModal.title')}
          question={
            leaveClassTarget
              ? t('classes.student.leaveModal.body', { name: leaveClassTarget.name })
              : undefined
          }
          description={
            <p className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl p-3">
              {t('classes.student.leaveModal.preserveNotice')}
            </p>
          }
          confirmLabel={t('classes.student.leaveModal.confirmBtn')}
          onCancel={() => setLeaveClassTarget(null)}
          onConfirm={handleLeaveClass}
        />
      </div>
    );
  }

  if (activeTab === 'history') {
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <History className="w-5 h-5 text-[#2563EB]" />
            <h2 className="font-display text-xl font-bold text-[#1E3A5F]">{t('exams.history.title')}</h2>
          </div>
          <button
            type="button"
            onClick={() => void loadExamsAndAttempts(false)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('common.refresh')}</span>
          </button>
        </div>

        {examsError && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{examsError}</div>
        )}

        {loadingExams ? (
          <p className="text-sm text-slate-500 py-8 text-center">{t('common.loading')}</p>
        ) : attempts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            {t('exams.history.empty')}
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4">{t('exams.history.columns.exam')}</th>
                    <th className="py-3 px-4">{t('exams.history.columns.subject')}</th>
                    <th className="py-3 px-4">{t('exams.history.columns.status')}</th>
                    <th className="py-3 px-4">{t('exams.history.columns.score')}</th>
                    <th className="py-3 px-4">{t('exams.history.columns.scale10')}</th>
                    <th className="py-3 px-4">{t('exams.history.columns.submittedAt')}</th>
                    <th className="py-3 px-4 text-right">{t('exams.history.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {attempts.map((att) => {
                    const isInProgress = att.status === 'in_progress';
                    const scale10 =
                      att.final_score_10 !== null && att.final_score_10 !== undefined
                        ? att.final_score_10
                        : att.score !== null && att.max_score > 0
                          ? Math.round((att.score / att.max_score) * 1000) / 100
                          : null;

                    return (
                      <tr key={att.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-semibold text-[#1E3A5F]">
                          <div>{att.exam_title || `#${att.exam_id}`}</div>
                          <div className="text-[11px] font-normal text-slate-500 mt-0.5">
                            {t('exams.history.scoreModePrefix')}{' '}
                            <span className="font-medium text-slate-700">
                              {t(
                                `exams.scoreMode.${
                                  att.exam_score_mode === 'latest' || att.exam_score_mode === 'average'
                                    ? att.exam_score_mode
                                    : 'highest'
                                }`
                              )}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1 mt-1">
                            {!isInProgress && !att.score_hidden && att.is_official_attempt && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-semibold">
                                {t('exams.history.officialAttemptBadge')}
                              </span>
                            )}
                            {!isInProgress &&
                              !att.score_hidden &&
                              att.exam_score_mode === 'average' &&
                              att.included_in_official_avg && (
                                <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[#2563EB] text-[11px] font-semibold">
                                  {att.official_score_10 !== null && att.official_score_10 !== undefined
                                    ? t('exams.history.officialAvgValue', {
                                        score: att.official_score_10.toFixed(2),
                                      })
                                    : t('exams.history.officialAvgPartBadge')}
                                </span>
                              )}
                            {Boolean(att.penalty_points && att.penalty_points > 0) && !att.penalty_waived && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[11px] font-medium">
                                {t('exams.history.penaltyTag', {
                                  points: att.penalty_points || 0,
                                  count: att.violation_count || 0,
                                })}
                              </span>
                            )}
                            {att.penalty_waived && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[11px] font-medium">
                                {t('exams.history.waivedTag')}
                              </span>
                            )}
                            {att.admin_adjusted && (
                              <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 text-[11px] font-medium">
                                {t('exams.history.adjustedTag')}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">{att.subject_name || '—'}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                              isInProgress
                                ? 'bg-amber-50 text-amber-800'
                                : att.status === 'expired'
                                  ? 'bg-slate-100 text-slate-700'
                                  : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            {isInProgress
                              ? t('exams.history.statusInProgress')
                              : att.status === 'expired'
                                ? t('exams.history.statusExpired')
                                : t('exams.history.statusSubmitted')}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono">
                          {isInProgress
                            ? '—'
                            : att.score_hidden
                              ? t('exams.history.scoreHidden')
                              : att.score !== null
                                ? `${att.score} / ${att.max_score}`
                                : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-[#2563EB]">
                          {isInProgress || att.score_hidden || scale10 === null ? '—' : scale10.toFixed(2)}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-500 font-mono">
                          {att.submitted_at ? formatDateTime(att.submitted_at) : '—'}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {isInProgress ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleResumeAttempt(att.id, Boolean(att.require_fullscreen ?? 1), true)
                              }
                              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
                            >
                              {t('exams.history.continueBtn')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onReviewAttempt(att.id)}
                              className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                            >
                              {t('exams.history.viewDetailBtn')}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Default: activeTab === 'exams'
  const nowMs = Date.now();

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#1E3A5F]">{t('exams.student.title')}</h1>
          <p className="text-sm text-slate-600 mt-0.5">{t('exams.student.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => void loadExamsAndAttempts(false)}
          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 self-start"
        >
          <RefreshCw className="w-4 h-4" />
          <span>{t('common.refresh')}</span>
        </button>
      </div>

      {examsError && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-sm text-red-800">{examsError}</div>
      )}

      {loadingExams ? (
        <p className="text-sm text-slate-500 py-10 text-center">{t('exams.student.loading')}</p>
      ) : exams.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-2">
          <BookOpen className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="font-semibold text-base text-[#1E3A5F]">{t('exams.student.emptyTitle')}</p>
          <p className="text-sm text-slate-500 max-w-md mx-auto">{t('exams.student.emptyDesc')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {exams.map((exam) => {
            const myAtts = exam.my_attempts || [];
            const inProgress = myAtts.find((a) => a.status === 'in_progress');
            const latestDone = myAtts.find((a) => a.status !== 'in_progress');
            const maxAttempts = exam.max_attempts || 1;
            const remaining = Math.max(0, maxAttempts - myAtts.length);

            const startMs = toEpochMs(exam.start_at);
            const endMs = toEpochMs(exam.end_at);
            const notOpenYet = startMs !== null && nowMs < startMs;
            const isClosed = endMs !== null && nowMs > endMs;
            const canStartNew = !inProgress && !notOpenYet && !isClosed && remaining > 0;

            const scheduleText =
              exam.start_at && exam.end_at
                ? t('exams.student.openRange', {
                    start: formatDateTime(exam.start_at),
                    end: formatDateTime(exam.end_at),
                  })
                : exam.start_at
                  ? t('exams.student.openFrom', { start: formatDateTime(exam.start_at) })
                  : exam.end_at
                    ? t('exams.student.closeUntil', { end: formatDateTime(exam.end_at) })
                    : t('exams.student.openFree');

            const classCodes = (exam.assigned_classes || [])
              .map((c) => c.code || c.name)
              .filter(Boolean)
              .join(', ');

            const isHighlighted = highlightedExamId === exam.id;
            return (
              <div
                key={exam.id}
                id={`student-exam-card-${exam.id}`}
                className={`bg-white dark:bg-slate-900 border rounded-2xl p-5 flex flex-col justify-between gap-4 shadow-sm transition-all ${
                  isHighlighted
                    ? 'border-[#2563EB] ring-2 ring-[#2563EB]/35 bg-[#EFF6FF]/35 dark:bg-blue-950/25'
                    : 'border-slate-200 dark:border-slate-800 hover:border-[#2563EB]/35'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-[#2563EB]">{exam.subject_name}</span>
                      <h3 className="font-display text-lg font-bold text-[#1E3A5F] mt-0.5">{exam.title}</h3>
                    </div>
                    {exam.has_password && (
                      <span className="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0">
                        <Lock className="w-3 h-3" />
                        <span>{t('exams.student.passwordBadge')}</span>
                      </span>
                    )}
                  </div>

                  {exam.description && (
                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{exam.description}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <ClipboardList className="w-3.5 h-3.5 text-slate-400" />
                      {t('common.units.questions', { count: exam.question_count || 0 })}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {t('common.units.minutes', { count: exam.duration_min })}
                    </span>
                    <span>
                      {t('exams.student.remainingPrefix')}{' '}
                      <strong className="text-[#1E3A5F]">{remaining}</strong>/{maxAttempts}{' '}
                      {t('exams.student.remainingSuffix')}
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {scheduleText}
                      {classCodes
                        ? t('exams.student.classScope', { codes: classCodes })
                        : t('exams.student.publicScope')}
                    </span>
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-0.5">
                    <span>
                      {t('exams.scoreMode.shortLabel')}{' '}
                      <strong className="text-[#1E3A5F]">
                        {t(
                          `exams.scoreMode.${
                            exam.score_mode === 'latest' || exam.score_mode === 'average'
                              ? exam.score_mode
                              : 'highest'
                          }`
                        )}
                      </strong>
                    </span>
                    {latestDone &&
                      !latestDone.score_hidden &&
                      latestDone.official_score_10 !== null &&
                      latestDone.official_score_10 !== undefined && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold">
                          {t('exams.history.officialSingleValue', {
                            score: latestDone.official_score_10.toFixed(2),
                          })}
                        </span>
                      )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  {latestDone && (
                    <button
                      type="button"
                      onClick={() => onReviewAttempt(latestDone.id)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold"
                    >
                      {latestDone.score_hidden || latestDone.score === null
                        ? t('exams.student.viewSubmittedStatus')
                        : t('exams.student.viewResult', {
                            score: latestDone.score,
                            max: latestDone.max_score,
                          })}
                    </button>
                  )}

                  <div className="ml-auto">
                    {inProgress ? (
                      <button
                        type="button"
                        onClick={() =>
                          handleResumeAttempt(
                            inProgress.id,
                            (exam.require_fullscreen ?? 1) !== 0,
                            (exam.block_tab_key ?? 1) !== 0
                          )
                        }
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{t('exams.student.resumeAttempt')}</span>
                      </button>
                    ) : notOpenYet ? (
                      <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold">
                        {t('exams.student.notOpenYet')}
                      </span>
                    ) : isClosed ? (
                      <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold">
                        {t('exams.student.closed')}
                      </span>
                    ) : remaining <= 0 ? (
                      <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-xs font-semibold">
                        {t('exams.student.outOfAttempts')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!canStartNew}
                        onClick={() => {
                          setConfirmExam(exam);
                          setStartPassword('');
                          setShowStartPassword(false);
                          setStartError('');
                        }}
                        className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-sm"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{latestDone ? t('exams.student.retakeBtn') : t('exams.student.startAttempt')}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Confirm entering exam */}
      {confirmExam && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onClick={() => !startingExamId && setConfirmExam(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-[#1E3A5F]">
                  {t('exams.student.confirmModal.title')}
                </h3>
                <p className="text-sm font-semibold text-[#2563EB] mt-0.5">{confirmExam.title}</p>
              </div>
              <button
                type="button"
                disabled={Boolean(startingExamId)}
                onClick={() => setConfirmExam(null)}
                aria-label={t('exams.student.confirmModal.closeAria')}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] text-slate-500">{t('exams.student.confirmModal.questionsCount')}</p>
                <p className="font-mono font-bold text-sm text-[#1E3A5F] mt-0.5">
                  {confirmExam.question_count || 0}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] text-slate-500">{t('exams.student.confirmModal.duration')}</p>
                <p className="font-mono font-bold text-sm text-[#1E3A5F] mt-0.5">
                  {t('common.units.minutes', { count: confirmExam.duration_min })}
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] text-slate-500">{t('exams.student.confirmModal.attemptsRemaining')}</p>
                <p className="font-mono font-bold text-sm text-[#1E3A5F] mt-0.5">
                  {Math.max(0, (confirmExam.max_attempts || 1) - (confirmExam.my_attempts?.length || 0))}
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5 text-xs text-amber-900 leading-relaxed">
              <p className="font-bold flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{t('exams.student.confirmModal.rulesHeading')}</span>
              </p>
              <p>{t('exams.student.confirmModal.rule1')}</p>
              <p>{t('exams.student.confirmModal.rule2')}</p>
              <p>{t('exams.student.confirmModal.rule3')}</p>
              {(confirmExam.require_fullscreen ?? 1) !== 0 && (
                <p>
                  {isFullscreenSupported()
                    ? t('exams.student.confirmModal.fullscreenNotice')
                    : t('exams.student.confirmModal.mobileNotice')}
                </p>
              )}
            </div>

            {confirmExam.has_password && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t('studentPortal.startModal.passwordLabel')}
                </label>
                <div className="relative">
                  <input
                    type={showStartPassword ? 'text' : 'password'}
                    value={startPassword}
                    onChange={(e) => setStartPassword(e.target.value)}
                    placeholder={t('studentPortal.startModal.passwordPlaceholder')}
                    className="w-full pl-3.5 pr-10 py-2 rounded-xl border border-slate-300 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => setShowStartPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showStartPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {startError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">{startError}</div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(startingExamId)}
                onClick={() => setConfirmExam(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium hover:bg-slate-50"
              >
                {t('exams.student.confirmModal.backBtn')}
              </button>
              <button
                type="button"
                disabled={Boolean(startingExamId)}
                onClick={handleConfirmStart}
                className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                <Play className="w-4 h-4" />
                <span>
                  {startingExamId
                    ? t('exams.student.confirmModal.openingBtn')
                    : t('exams.student.confirmModal.confirmBtn')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
