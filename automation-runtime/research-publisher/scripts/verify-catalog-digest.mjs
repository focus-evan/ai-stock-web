// The activator checks all upload hashes before it retires private reports
// or merges newer Douyin entries. Its SSH receipt describes the served bytes.
export function verifyCatalogDigest(served, uploaded, receipt) {
	const rewritten = receipt.retirement?.changed?.includes("catalog.json") || receipt.preservedDouyin;
	const expected = rewritten ? receipt.catalogSha256 : uploaded;
	if (served !== expected || (receipt.catalogSha256 && receipt.catalogSha256 !== served)) {
		throw new Error("Public catalog verification failed after activation; inspect last-publish.json before retrying.");
	}
}
