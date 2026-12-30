"use client";

import { useMemo, useState } from "react";
import { ConfirmDeleteModal } from "@/components/ConfirmDeleteModal";
import { ContentBoard } from "@/components/content/ContentBoard";
import { ContentJobModal } from "@/components/content/ContentJobModal";
import { ContentJobsTable, JOB_STATUS } from "@/components/content/ContentJobsTable";
import { ContentOverview } from "@/components/content/ContentOverview";
import { ContentPayoutForm } from "@/components/content/ContentPayoutForm";
import { ContentPayoutsTable } from "@/components/content/ContentPayoutsTable";
import { ShopeeCommission } from "@/components/content/ShopeeCommission";
import { ContentTimeline } from "@/components/content/ContentTimeline";
import { IncomeCategorySetup } from "@/components/income/IncomeCategorySetup";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { ErrorState, SkeletonLines } from "@/components/ui/States";
import { useAccounts } from "@/hooks/useAccounts";
import { useContent } from "@/hooks/useContent";
import { useIncomeCategories } from "@/hooks/useIncomeCategories";
import {
  findContentIncomeCategory,
  fmtFeeTotal,
  jobStatus,
  listJobs,
  timelineJobs,
  type JobSort,
  type JobStatus,
} from "@/lib/content/calc";
import type {
  ContentJob,
  ContentJobInput,
  ContentPayout,
  ContentPayoutInput,
  ContentStage,
} from "@/lib/content/types";
import { fmt2 } from "@/lib/finance/helpers";
import { plural } from "@/lib/oncall/format";
import { sgtTodayYmd } from "@/lib/time/sgt";

type Props = { enabled: boolean };

type Area = "overview" | "jobs" | "commission";
type View = "board" | "list" | "timeline";

export function TabContent({ enabled }: Props) {
  const content = useContent(enabled);
  const { accounts: allAccounts } = useAccounts();
  const income = useIncomeCategories(enabled);
  const { categories } = income;
  const accounts = useMemo(() => allAccounts.filter((a) => !a.hidden), [allAccounts]);

  const [area, setArea] = useState<Area>("overview");
  const [view, setView] = useState<View>("board");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<JobStatus | "all">("all");
  const [sort, setSort] = useState<JobSort>({ key: "date", desc: true });
  // undefined = closed; null = new job.
  const [editing, setEditing] = useState<ContentJob | null | undefined>(undefined);
  // undefined = closed; null = no job ticked yet.
  const [payFor, setPayFor] = useState<string | null | undefined>(undefined);
  const [deletingJob, setDeletingJob] = useState<ContentJob | null>(null);
  const [deletingPayout, setDeletingPayout] = useState<ContentPayout | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; err?: boolean }>({ text: "" });

  const today = sgtTodayYmd();
  const { jobs, payouts } = content;

  const shown = useMemo(() => listJobs(jobs, { query, status }, sort), [jobs, query, status, sort]);
  const brands = useMemo(
    () => [...new Set(jobs.map((j) => j.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [jobs],
  );
  const countOf = (s: JobStatus) => jobs.filter((j) => jobStatus(j) === s).length;
  const onHold = countOf("kiv");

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

  // Nothing recorded and no category to file payouts under: set that up first.
  const unused = !jobs.length && !payouts.length && !content.commissions.length;
  if (unused && income.loading) {
    return (
      <section className="panel on">
        <SkeletonLines lines={6} label="Loading content jobs" />
      </section>
    );
  }
  if (unused && income.configured && !findContentIncomeCategory(categories)) {
    return (
      <IncomeCategorySetup name="Content Creation" title="Track your content income" income={income}>
        Brand payouts and Shopee commission are recorded as income under their own category. Add it to start.
      </IncomeCategorySetup>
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
      text: `Added a ${fmt2(input.amount)} deposit for ${plural(input.jobIds.length, "job")}.`,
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

  const changeStage = async (job: ContentJob, stage: ContentStage) => {
    try {
      await content.updateJob(job.id, { stage });
      setMsg({ text: "" });
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : "Failed to change the stage", err: true });
    }
  };

  const areaSwitch = (
    <SegmentedControl
      label="What to show"
      value={area}
      onChange={(next) => {
        setArea(next);
        setMsg({ text: "" });
      }}
      options={[
        { value: "overview", label: "Overview" },
        { value: "jobs", label: "Brand jobs" },
        { value: "commission", label: "Shopee commission", compact: "Commission" },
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

  const message = msg.text ? (
    <p className={`oncall-msg${msg.err ? " err" : ""}`} role="status">
      {msg.text}
    </p>
  ) : null;

  return (
    <section className="panel on oncall-page">
      {areaSwitch}
      {payFor !== undefined ? (
        <ContentPayoutForm
          key={payFor ?? "any"}
          jobs={jobs}
          accounts={accounts}
          categories={categories}
          initialJobId={payFor}
          onSave={savePayout}
          onCancel={() => setPayFor(undefined)}
        />
      ) : null}

      {area === "overview" ? (
        <>
          {message}
          <ContentOverview
            jobs={jobs}
            payouts={payouts}
            commissions={content.commissions}
            today={today}
            onOpenJob={setEditing}
            onRecordPayout={(j) => openPayout(j.id)}
            onAllJobs={() => {
              setArea("jobs");
              setView("board");
            }}
          />
        </>
      ) : (
        <>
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
                label="How to show jobs"
                value={view}
                onChange={setView}
                options={[
                  { value: "board", label: "Board" },
                  { value: "list", label: "All jobs" },
                  { value: "timeline", label: "Timeline" },
                ]}
              />
              {view === "list" ? (
                <div className="content-find">
                  <input
                    type="search"
                    aria-label="Search jobs"
                    placeholder="Search jobs"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <select
                    aria-label="Status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value as JobStatus | "all")}
                  >
                    <option value="all">All statuses ({jobs.length})</option>
                    {(Object.keys(JOB_STATUS) as JobStatus[])
                      .filter((s) => s === status || countOf(s) > 0)
                      .map((s) => (
                        <option key={s} value={s}>
                          {JOB_STATUS[s].label} ({countOf(s)})
                        </option>
                      ))}
                  </select>
                </div>
              ) : null}
            </div>
            {message}
            {view === "timeline" ? (
              <ContentTimeline jobs={timelineJobs(jobs)} today={today} onOpen={setEditing} />
            ) : view === "board" ? (
              <>
                <ContentBoard
                  jobs={jobs}
                  payouts={payouts}
                  today={today}
                  onOpen={setEditing}
                  onStage={changeStage}
                  onRecordPayout={(j) => openPayout(j.id)}
                />
                {onHold ? (
                  <button
                    type="button"
                    className="btn ghost sm content-hold"
                    onClick={() => {
                      setQuery("");
                      setStatus("kiv");
                      setView("list");
                    }}
                  >
                    {plural(onHold, "job")} on hold
                  </button>
                ) : null}
              </>
            ) : (
              <>
                <p className="oncall-hint">
                  {plural(shown.length, "job")} · fees{" "}
                  {fmtFeeTotal(shown.filter((j) => j.payType === "paid" && j.stage !== "cancelled"))}
                </p>
                <ContentJobsTable
                  jobs={shown}
                  payouts={payouts}
                  sort={sort}
                  onSort={setSort}
                  today={today}
                  empty={
                    jobs.length ? "No jobs match." : "No jobs yet. Press Add job when a brand gets in touch."
                  }
                  onOpen={setEditing}
                  onStage={changeStage}
                  onRecordPayout={(j) => openPayout(j.id)}
                />
              </>
            )}
          </section>

          <section className="oncall-section">
            <div className="oncall-sec-head">
              <h2>Payouts</h2>
            </div>
            <ContentPayoutsTable payouts={payouts} jobs={jobs} onDelete={setDeletingPayout} />
          </section>
        </>
      )}

      {editing !== undefined && !deletingJob ? (
        <ContentJobModal
          key={editing?.id ?? "new"}
          job={editing}
          brands={brands}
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
              : "Its jobs go back to unpaid. The deposit stays in your account and income, so recording the payout again would add a second one."
          }
          busy={busy}
          onCancel={() => setDeletingPayout(null)}
          onConfirm={() =>
            void run(
              () => content.deletePayout(deletingPayout.id),
              "Done. Those jobs are unpaid again.",
              "Failed to delete the payout",
            )
          }
        />
      ) : null}
    </section>
  );
}
