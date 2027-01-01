export type ReadOnlyStatus = "answered" | "unconfirmed" | "not_tested" | "retrying" | "no_answer";
export type TaskStatus = "completed" | "wrong_answer" | "not_tested" | "retrying" | "failed" | "not_sent";

/** What the site publishes about the requests it sent to an agent. */
export interface LiveTest {
  readOnly?: { status: ReadOnlyStatus; checkedAt: string; lastPassAt?: string; code?: number; outcome?: string };
  task?: {
    status: TaskStatus;
    checkedAt?: string;
    lastPassAt?: string;
    expectedAnswer?: boolean;
    latencyMs?: number;
    code?: number;
    outcome?: string;
    checks?: number;
    passes?: number;
    percent?: number | null;
    lastDay?: string;
    days?: string;
  };
}

export declare const LIVE_TEST_GUIDE_PATH: string;
