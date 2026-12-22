import type { SessionDetail, SubagentDetail } from '../../core/api';
import type { Step } from '../../core/model';
import { noteAnswer } from '../locked';

/** Where the viewer gets a session from: the local server, or the exported file itself. */
export interface SessionSource {
  subagent: (id: string) => Promise<Step[]>;
}

export class RequestError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 when the local server does not answer. */
    readonly status: number,
  ) {
    super(message);
  }
}

export async function request<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, signal ? { signal } : {});
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new RequestError('Flightreel is not running.', 0);
  }
  noteAnswer(res.status);
  const body: unknown = await res.json();
  if (!res.ok) throw new RequestError((body as { error: string }).error, res.status);
  return body as T;
}

export const fetchSession = (key: string, signal?: AbortSignal): Promise<SessionDetail> =>
  request<SessionDetail>(`/api/sessions/${key}`, signal);

export const serverSource = (key: string): SessionSource => ({
  subagent: async (id) =>
    (await request<SubagentDetail>(`/api/sessions/${key}/agents/${encodeURIComponent(id)}`)).steps,
});
