import type { Input, KyInstance, Options } from "ky";
import { useGlobalStore } from "#src/store/global";

let activeRequests = 0;

function finish() {
	activeRequests--;
	if (activeRequests === 0)
		useGlobalStore.getState().closeGlobalSpin();
}

export function withGlobalProgress(client: KyInstance, silentByDefault = false): KyInstance {
	function track(send: KyInstance["get"]): KyInstance["get"] {
		return <T>(input: Input, options?: Options) => {
			const response = send<T>(input, options);
			if (!(options?.ignoreLoading ?? silentByDefault)) {
				if (++activeRequests === 1)
					useGlobalStore.getState().openGlobalSpin();
				// One slot spans retries and authentication refresh. Observe settlement
				// without replacing Ky's response promise and its .json()/.text() methods.
				void response.then(finish, finish);
			}
			return response;
		};
	}

	const tracked = Object.assign(track(client), client);
	for (const method of ["get", "post", "put", "patch", "delete", "head"] as const)
		tracked[method] = track(client[method]);

	tracked.extend = (defaults) => {
		let silent = silentByDefault;
		const extended = client.extend((parent) => {
			const next = typeof defaults === "function" ? defaults(parent) : defaults;
			silent = next.ignoreLoading ?? silent;
			return next;
		});
		return withGlobalProgress(extended, silent);
	};
	return tracked;
}
