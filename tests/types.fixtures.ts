export interface ScenarioSnapshot {
  calls: number;
  isFresh: boolean;
  unhandled: unknown[];
}

export interface TwoPassResult {
  first: ScenarioSnapshot;
  second: ScenarioSnapshot;
}

export interface WaiterErrorResult {
  settledWithRefreshError: boolean;
  isFresh: boolean;
  unhandled: unknown[];
}

export interface AbortedOnErrorResult {
  beforeRetry: ScenarioSnapshot;
  afterRetry: ScenarioSnapshot;
}
