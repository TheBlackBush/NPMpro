// fetch for the image smoke test scripts. Node 26 negotiates HTTP/2 with nginx (Node 24 stayed on HTTP/1.1). After a
// reload a worker that is shutting down closes its HTTP/2 connection with a GOAWAY frame (code 0: the request was not
// processed), and fetch rejects with an InformationalError (UND_ERR_INFO) instead of sending it again. The request was
// not processed, so sending it again is safe, also for a POST.
const GOAWAY = "UND_ERR_INFO";
const TRIES = 3;

export async function fetchRetry(url, options) {
	for (let attempt = 1; ; attempt++) {
		try {
			return await fetch(url, options);
		} catch (error) {
			if (error?.cause?.code !== GOAWAY || attempt >= TRIES) throw error;
		}
	}
}
