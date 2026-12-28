import { DATABASE_READ_DEADLINE_MS, withDeadline } from '$lib/logic/deadline';

// Return this cleanup from the owning effect. Even settled promises may still
// have queued callbacks when the query changes or the component unmounts.
export function listRequest<T>(
	operation: string,
	read: (signal: AbortSignal) => Promise<T>,
	success: (value: T) => void,
	failure: (error: Error) => void
) {
	const controller = new AbortController();
	const { signal } = controller;
	void withDeadline(operation, DATABASE_READ_DEADLINE_MS, read, signal).then(
		(value) => {
			if (!signal.aborted) success(value);
		},
		(error: Error) => {
			if (!signal.aborted) failure(error);
		}
	);
	return () => controller.abort();
}
