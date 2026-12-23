export const CONTENT_STAGES = [
  { id: "kiv", label: "KIV" },
  { id: "waiting", label: "Waiting for item" },
  { id: "todo", label: "To do" },
  { id: "filmed", label: "Filmed" },
  { id: "edited", label: "Edited" },
  { id: "posted", label: "Posted" },
  { id: "done", label: "Done" },
  { id: "cancelled", label: "Cancelled" },
] as const;
export type ContentStage = (typeof CONTENT_STAGES)[number]["id"];

export const CONTENT_PLATFORMS = [
  { id: "tiktok", label: "TikTok" },
  { id: "insta_story", label: "Insta Story" },
  { id: "insta_post", label: "Insta Post" },
  { id: "insta_reel", label: "Insta Reel" },
] as const;
export type ContentPlatform = (typeof CONTENT_PLATFORMS)[number]["id"];

export const VIDEO_STATUSES = [
  { id: "todo", label: "Not started" },
  { id: "in_progress", label: "In progress" },
  { id: "done", label: "Done" },
] as const;
export type VideoStatus = (typeof VIDEO_STATUSES)[number]["id"];

export const CONTENT_CURRENCIES = ["SGD", "USD", "MYR", "EUR", "GBP", "AUD"] as const;

export type ContentVideo = {
  id: string;
  name: string;
  status: VideoStatus;
  videoOn: string | null;
  publicOn: string | null;
};

export type ContentJob = {
  id: string;
  name: string;
  /** Who pays. Empty = the job's own name stands for the brand. */
  brand: string;
  stage: ContentStage;
  platforms: ContentPlatform[];
  payType: "paid" | "barter";
  /** In `currency`. Null when not agreed yet. */
  fee: number | null;
  currency: string;
  /** Marked paid without a payout record. */
  received: boolean;
  payoutId: string | null;
  filmingOn: string | null;
  submissionOn: string | null;
  postingOn: string | null;
  insightsOn: string | null;
  paymentOn: string | null;
  notes: string;
  createdOn: string;
  videos: ContentVideo[];
};

export type ContentPayout = {
  id: string;
  receivedOn: string;
  /** SGD that reached the account. */
  amount: number;
  /** False when it links a deposit that was already in the app. */
  createdDeposit: boolean;
  savingsTransactionId: string | null;
  note: string;
};

/** An income deposit not linked to any payout yet. */
export type LinkableDeposit = {
  id: string;
  receivedOn: string;
  amount: number;
  note: string;
  incomeCategoryId: string | null;
};

/** One weekly Shopee affiliate bill, Monday to Sunday. */
export type CommissionWeek = {
  id: string;
  weekStart: string;
  /** Commission only, SGD. Job pay on the same bill is recorded as a job payout. */
  amount: number;
  /** Null until it is paid. */
  receivedOn: string | null;
  createdDeposit: boolean;
  savingsTransactionId: string | null;
  note: string;
};

export type ContentBundle = {
  jobs: ContentJob[];
  payouts: ContentPayout[];
  commissions: CommissionWeek[];
  deposits: LinkableDeposit[];
};

/** Every key optional: a PATCH only touches the keys sent. `videos` replaces the whole list. */
export type ContentJobInput = Partial<
  Omit<ContentJob, "id" | "payoutId" | "createdOn" | "videos">
> & { videos?: (Omit<ContentVideo, "id"> & { id?: string })[] };

export type CommissionWeekInput = Partial<Pick<CommissionWeek, "weekStart" | "amount" | "note">>;

export type CommissionPaymentInput = DepositInput & { weekIds: string[] };

export type ContentPayoutInput = DepositInput & { jobIds: string[] };

export type DepositInput = {
  /** Link this existing deposit; its date and amount are used. */
  savingsTransactionId?: string | null;
  /** Otherwise add a new deposit. */
  receivedOn?: string;
  amount?: number;
  accountId?: string;
  incomeCategoryId?: string;
};
