"use client";

import { useEffect, useState } from "react";
import { DecimalTextInput } from "@/components/DecimalInput";
import {
  CONTENT_CURRENCIES,
  CONTENT_PLATFORMS,
  CONTENT_STAGES,
  VIDEO_STATUSES,
  type ContentJob,
  type ContentJobInput,
  type ContentPlatform,
  type ContentStage,
  type VideoStatus,
} from "@/lib/content/types";

type Props = {
  /** Null adds a new job. */
  job: ContentJob | null;
  /** Brands already in use, offered as suggestions. */
  brands: string[];
  onSave: (input: ContentJobInput) => Promise<void>;
  onDelete: () => void;
  onClose: () => void;
};

type VideoDraft = {
  key: string;
  id?: string;
  name: string;
  status: VideoStatus;
  videoOn: string;
  publicOn: string;
};

const DATES = [
  { key: "filmingOn", label: "Filming / visit" },
  { key: "submissionOn", label: "Submission" },
  { key: "postingOn", label: "Posting" },
  { key: "insightsOn", label: "Insights" },
  { key: "paymentOn", label: "Payment expected" },
] as const;

export function ContentJobModal({ job, brands, onSave, onDelete, onClose }: Props) {
  const [name, setName] = useState(job?.name ?? "");
  const [brand, setBrand] = useState(job?.brand ?? "");
  const [stage, setStage] = useState<ContentStage>(job?.stage ?? "todo");
  const [platforms, setPlatforms] = useState<ContentPlatform[]>(job?.platforms ?? []);
  const [payType, setPayType] = useState(job?.payType ?? "paid");
  const [fee, setFee] = useState(job?.fee === null || job?.fee === undefined ? "" : String(job.fee));
  const [currency, setCurrency] = useState(job?.currency ?? "SGD");
  const [received, setReceived] = useState(job?.received ?? false);
  const [dates, setDates] = useState({
    filmingOn: job?.filmingOn ?? "",
    submissionOn: job?.submissionOn ?? "",
    postingOn: job?.postingOn ?? "",
    insightsOn: job?.insightsOn ?? "",
    paymentOn: job?.paymentOn ?? "",
  });
  const [notes, setNotes] = useState(job?.notes ?? "");
  const [videos, setVideos] = useState<VideoDraft[]>(() =>
    (job?.videos ?? []).map((v) => ({
      ...v,
      key: v.id,
      videoOn: v.videoOn ?? "",
      publicOn: v.publicOn ?? "",
    }))
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const patchVideo = (key: string, patch: Partial<VideoDraft>) =>
    setVideos((prev) => prev.map((v) => (v.key === key ? { ...v, ...patch } : v)));

  const save = async () => {
    setErr("");
    if (!name.trim()) return setErr("Enter a name for this job.");
    const feeValue = fee.trim() === "" ? null : Number(fee);
    if (feeValue !== null && !(feeValue >= 0)) return setErr("Enter a fee of 0 or more.");
    setBusy(true);
    try {
      await onSave({
        name,
        brand,
        stage,
        platforms,
        payType,
        fee: feeValue,
        currency,
        received: payType === "paid" && received,
        filmingOn: dates.filmingOn || null,
        submissionOn: dates.submissionOn || null,
        postingOn: dates.postingOn || null,
        insightsOn: dates.insightsOn || null,
        paymentOn: dates.paymentOn || null,
        notes,
        videos: videos.map((v) => ({
          id: v.id,
          name: v.name,
          status: v.status,
          videoOn: v.videoOn || null,
          publicOn: v.publicOn || null,
        })),
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to save the job");
    } finally {
      setBusy(false);
    }
  };

  const currencies: string[] = [...CONTENT_CURRENCIES];
  if (!currencies.includes(currency)) currencies.push(currency);
  const videosDone = videos.filter((v) => v.status === "done").length;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="content-job-title">
      <div className="card modal-panel content-modal">
        <div className="modal-header">
          <h3 id="content-job-title">{job ? "Edit job" : "Add a job"}</h3>
        </div>

        <div className="content-form">
          <label className="oncall-field">
            <span className="oncall-lbl">Name</span>
            <input
              type="text"
              value={name}
              placeholder="Campaign or video"
              autoFocus={!job}
              onChange={(e) => setName(e.target.value)}
            />
          </label>

          <label className="oncall-field">
            <span className="oncall-lbl">Brand</span>
            <input
              type="text"
              list="content-brands"
              value={brand}
              placeholder="Who pays you"
              onChange={(e) => setBrand(e.target.value)}
            />
            <span className="oncall-hint">
              Adds up earnings for the same brand. Leave empty to use the job name.
            </span>
            <datalist id="content-brands">
              {brands.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </label>

          <div className="content-row">
            <label className="oncall-field">
              <span className="oncall-lbl">Stage</span>
              <select value={stage} onChange={(e) => setStage(e.target.value as ContentStage)}>
                {CONTENT_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="oncall-field">
              <span className="oncall-lbl">Paid with</span>
              <select
                value={payType}
                disabled={Boolean(job?.payoutId)}
                onChange={(e) => setPayType(e.target.value as "paid" | "barter")}
              >
                <option value="paid">Money</option>
                <option value="barter">Product barter</option>
              </select>
            </label>
            <label className="oncall-field">
              <span className="oncall-lbl">{payType === "barter" ? "Product value" : "Fee"}</span>
              <DecimalTextInput value={fee} onChange={setFee} />
            </label>
            <label className="oncall-field">
              <span className="oncall-lbl">Currency</span>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {currencies.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>

          <fieldset className="content-platforms">
            <legend className="oncall-lbl">Platforms</legend>
            {CONTENT_PLATFORMS.map((p) => (
              <label key={p.id} className="oncall-check">
                <input
                  type="checkbox"
                  checked={platforms.includes(p.id)}
                  onChange={(e) =>
                    setPlatforms((prev) =>
                      e.target.checked ? [...prev, p.id] : prev.filter((x) => x !== p.id)
                    )
                  }
                />
                {p.label}
              </label>
            ))}
          </fieldset>

          <div className="content-row">
            {DATES.map((d) => (
              <label key={d.key} className="oncall-field">
                <span className="oncall-lbl">{d.label}</span>
                <input
                  type="date"
                  value={dates[d.key]}
                  onChange={(e) => setDates({ ...dates, [d.key]: e.target.value })}
                />
              </label>
            ))}
          </div>

          {/* Only for jobs already marked this way; new payments go through Record payout. */}
          {payType === "paid" && job?.received && !job.payoutId ? (
            <label className="oncall-check">
              <input type="checkbox" checked={received} onChange={(e) => setReceived(e.target.checked)} />
              <span>
                Already paid, no deposit recorded
                <span className="oncall-hint">
                  Paid before you used this app. Untick to record a payout with a deposit.
                </span>
              </span>
            </label>
          ) : null}

          <label className="oncall-field">
            <span className="oncall-lbl">Notes</span>
            <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>

          <div className="content-videos">
            <div className="content-videos-head">
              <span className="oncall-lbl">
                Videos{videos.length ? ` · ${videosDone} of ${videos.length} done` : ""}
              </span>
              <button
                type="button"
                className="btn ghost sm"
                onClick={() =>
                  setVideos((prev) => [
                    ...prev,
                    { key: crypto.randomUUID(), name: "", status: "todo", videoOn: "", publicOn: "" },
                  ])
                }
              >
                Add video
              </button>
            </div>
            {videos.map((v, i) => (
              <div key={v.key} className="content-video">
                <input
                  type="text"
                  aria-label={`Video ${i + 1} name`}
                  placeholder="Video"
                  value={v.name}
                  onChange={(e) => patchVideo(v.key, { name: e.target.value })}
                />
                <select
                  aria-label={`Video ${i + 1} status`}
                  value={v.status}
                  onChange={(e) => patchVideo(v.key, { status: e.target.value as VideoStatus })}
                >
                  {VIDEO_STATUSES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <label className="oncall-field">
                  <span className="oncall-lbl">Date</span>
                  <input
                    type="date"
                    value={v.videoOn}
                    onChange={(e) => patchVideo(v.key, { videoOn: e.target.value })}
                  />
                </label>
                <label className="oncall-field">
                  <span className="oncall-lbl">Public</span>
                  <input
                    type="date"
                    value={v.publicOn}
                    onChange={(e) => patchVideo(v.key, { publicOn: e.target.value })}
                  />
                </label>
                <button
                  type="button"
                  className="btn del sm"
                  aria-label={`Remove video ${i + 1}`}
                  onClick={() => setVideos((prev) => prev.filter((x) => x.key !== v.key))}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>

        {err ? (
          <p className="pin-error" role="alert">
            {err}
          </p>
        ) : null}
        <div className="toolbar content-modal-actions">
          {job ? (
            <button type="button" className="btn del" disabled={busy} onClick={onDelete}>
              Delete
            </button>
          ) : null}
          <button type="button" className="btn ghost" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
