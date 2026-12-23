"use client";

import { useMemo, useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import { ContentJobModal } from "@/components/content/ContentJobModal";
import { ContentJobsTable } from "@/components/content/ContentJobsTable";
import { ContentPayoutForm } from "@/components/content/ContentPayoutForm";
import { ContentPayoutsTable } from "@/components/content/ContentPayoutsTable";
import { ShopeeCommission } from "@/components/content/ShopeeCommission";
import { ContentTimeline } from "@/components/content/ContentTimeline";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ErrorState, SkeletonLines } from "@/components/ui/States";
import { useAccounts } from "@/hooks/useAccounts";
import { useContent } from "@/hooks/useContent";
import { useIncomeCategories } from "@/hooks/useIncomeCategories";
import {
  fmtFeeTotal,
  isAwaitingPayout,
  isOpen,
  isOverdue,
  jobsForView,
  receivedTotal,
  type ContentView,
} from "@/lib/content/calc";
import type { ContentJob, ContentJobInput, ContentPayout, ContentPayoutInput } from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import { plural } from "@/lib/oncall/format";
import { sgtTodayYmd } from "@/lib/time/sgt";

type Props = { enabled: boolean };

const EMPTY_TEXT: Record<Exclude<ContentView, "timeline">, string> = {
  todo: "No open jobs. Press Add job when a brand gets in touch.",
  payout: "Nothing is waiting to be paid.",
  done: "No finished jobs yet.",
  kiv: "Nothing on hold.",
};

export function TabContent({ enabled }: Props) {
  const content = useContent(enabled);
  const { accounts: allAccounts } = useAccounts();
  const { categories } = useIncomeCategories(enabled);
  const accounts = useMemo(() => allAccounts.filter((a) => !a.hidden), [allAccounts]);

  const [area, setArea] = useState<"jobs" | "commission">("jobs");
  const [view, setView] = useState<ContentView>("todo");
  const [query, setQuery] = useState("");
  // undefined = closed; null = new job.
  const [editing, setEditing] = useState<ContentJob | null | undefined>(undefined);
  // undefined = closed; null = no job ticked yet.
  const [payFor, setPayFor] = useState<string | null | undefined>(undefined);
  const [deletingJob, setDeletingJob] = useState<ContentJob | null>(null);
  const [deletingPayout, setDeletingPayout] = useState<ContentPayout | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  const today = sgtTodayYmd();
  const year = today.slice(0, 4);
  const { jobs, payouts } = content;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return jobsForView(jobs, view).filter(
      (j) => !q || j.name.toLowerCase().includes(q) || j.notes.toLowerCase().includes(q)
    );
  }, [jobs, view, query]);
  const open = jobs.filter(isOpen);
  const awaiting = jobs.filter(isAwaitingPayout);
  const overdue = open.filter((j) => isOverdue(j, today)).length;

  if (enabled && !content.loading && content.loadError) {
    return (
      <section className="panel on">
        <ErrorState message={content.loadError} onRetry={() => void content.reload()} />
      </section>
    );
  }
  if (!enabled || (!content.loading && !content.configured)) {
    return (
      <section className="panel on">
        <p className="note">Sign in to track your content jobs.</p>
      </section>
    );
  }
  if (content.loading && !content.configured) {
    return (
      <section className="panel on">
        <SkeletonLines lines={6} label="Loading content jobs" />
      </section>
    );
  }

  const saveJob = async (input: ContentJobInput) => {
    if (editing) await content.updateJob(editing.id, input);
    else await content.addJob(input);
    setMsg({ text: editing ? "Saved." : `Added ${input.name?.trim()}.` });
    setEditing(undefined);
  };

  const savePayout = async (input: ContentPayoutInput) => {
    await content.recordPayout(input);
    setPayFor(undefined);
    setMsg({
      text: input.savingsTransactionId
        ? `Linked the deposit to ${plural(input.jobIds.length, "job")}.`
        : `Recorded ${fmt2(input.amount ?? 0)} for ${plural(input.jobIds.length, "job")}.`,
    });
  };

  const run = async (action: () => Promise<void>, done: string, failed: string) => {
    setBusy(true);
    try {
      await action();
      setMsg({ text: done });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : failed, err: true });
    } finally {
      setBusy(false);
      setDeletingJob(null);
      setDeletingPayout(null);
      setEditing(undefined);
    }
  };

  const openPayout = (id: string | null) => {
    setPayFor(id);
    setMsg({ text: "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const areaSwitch = (
    <SegmentedControl
      label="What to show"
      value={area}
      onChange={setArea}
      options={[
        { value: "jobs", label: "Brand jobs" },
        { value: "commission", label: "Shopee commission" },
      ]}
    />
  );

  if (area === "commission") {
    return (
      <section className="panel on oncall-page">
        {areaSwitch}
        <ShopeeCommission content={content} accounts={accounts} categories={categories} today={today} />
      </section>
    );
  }

  return (
    <section className="panel on oncall-page">
      {areaSwitch}
      {payFor !== undefined ? (
        <ContentPayoutForm
          key={payFor ?? "any"}
          jobs={jobs}
          deposits={content.deposits}
          accounts={accounts}
          categories={categories}
          initialJobId={payFor}
          onSave={savePayout}
          onCancel={() => setPayFor(undefined)}
        />
      ) : null}

      <div className="grid g3">
        <div className="stat accent">
          <div className="lbl">Waiting to be paid</div>
          <div className="val">{fmtFeeTotal(awaiting)}</div>
          <div className="note">{plural(awaiting.length, "finished job")}</div>
        </div>
        <div className="stat">
          <div className="lbl">Open jobs</div>
          <div className="val">{open.length}</div>
          <div className="note">{overdue ? `${overdue} overdue` : "None overdue"}</div>
        </div>
        <div className="stat">
          <div className="lbl">Received in {year}</div>
          <div className="val">{fmt2(receivedTotal(jobs, payouts, year))}</div>
          <div className="note">{fmt2(receivedTotal(jobs, payouts))} all time</div>
        </div>
      </div>

      <section className="oncall-section">
        <div className="oncall-sec-head">
          <h2>Jobs</h2>
          <div className="toolbar content-toolbar">
            <button type="button" className="btn ghost sm" onClick={() => openPayout(null)}>
              Record payout
            </button>
            <button type="button" className="btn sm" onClick={() => setEditing(null)}>
              Add job
            </button>
          </div>
        </div>
        <div className="content-filters">
          <SegmentedControl
            label="Jobs to show"
            value={view}
            onChange={setView}
            options={[
              { value: "todo", label: "To do" },
              { value: "timeline", label: "Timeline" },
              { value: "payout", label: "Payout pending", compact: "Payout" },
              { value: "done", label: "Done" },
              { value: "kiv", label: "KIV" },
            ]}
          />
          <input
            type="search"
            aria-label="Search jobs"
            placeholder="Search jobs"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {msg.text ? (
          <p className={`oncall-msg${msg.err ? " err" : ""}`} role="status">
            {msg.text}
          </p>
        ) : null}
        {view === "timeline" ? (
          <ContentTimeline jobs={shown} today={today} onOpen={setEditing} />
        ) : (
          <ContentJobsTable
            jobs={shown}
            today={today}
            empty={query.trim() ? "No jobs match your search." : EMPTY_TEXT[view]}
            onOpen={setEditing}
            onStage={async (job, stage) => {
              try {
                await content.updateJob(job.id, { stage });
                setMsg({ text: "" });
              } catch (e) {
                setMsg({ text: e instanceof Error ? e.message : "Failed to change the stage", err: true });
              }
            }}
            onRecordPayout={(j) => openPayout(j.id)}
          />
        )}
      </section>

      <section className="oncall-section">
        <div className="oncall-sec-head">
          <h2>Payouts</h2>
        </div>
        <ContentPayoutsTable payouts={payouts} jobs={jobs} onDelete={setDeletingPayout} />
        <p className="oncall-foot">
          Received counts payouts at the amount that reached your account, plus S$ jobs marked as already
          paid. Cancelled and barter jobs are never counted.
        </p>
      </section>

      {editing !== undefined && !deletingJob ? (
        <ContentJobModal
          key={editing?.id ?? "new"}
          job={editing}
          onSave={saveJob}
          onDelete={() => setDeletingJob(editing)}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      {deletingJob ? (
        <ConfirmDeleteModal
          title="Delete job?"
          message={`Delete ${deletingJob.name} with its notes and videos? This can't be undone.`}
          busy={busy}
          onCancel={() => setDeletingJob(null)}
          onConfirm={() =>
            void run(() => content.deleteJob(deletingJob.id), "Job deleted.", "Failed to delete the job")
          }
        />
      ) : null}
      {deletingPayout ? (
        <ConfirmDeleteModal
          title={deletingPayout.createdDeposit ? "Delete payout?" : "Unlink payout?"}
          confirmLabel={deletingPayout.createdDeposit ? "Delete" : "Unlink"}
          message={
            deletingPayout.createdDeposit
              ? "Its jobs go back to unpaid and its deposit is removed from your account and income."
              : "Its jobs go back to unpaid. The deposit stays in your account and income."
          }
          busy={busy}
          onCancel={() => setDeletingPayout(null)}
          onConfirm={() =>
            void run(
              () => content.deletePayout(deletingPayout.id),
              "Done. Those jobs are unpaid again.",
              "Failed to delete the payout"
            )
          }
        />
      ) : null}
    </section>
  );
}
