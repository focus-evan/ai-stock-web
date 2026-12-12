import { describe, expect, it } from "vitest";
import { resFor, studyDisclaimer } from "../src/pages/personal-home/research";

describe("personal-home public research", () => {
	it.each([
		["300502", 100, "C", [-2018.39, -2186.08, 4701.50], [1123.21, -506.34, -2465.61], [2114.99, 2986.39, -549.15]],
		["002837", 100, "无", [-912.44, -561.45, -273.68], [-321.36, -92.14, -0.09], [-209.96, -227.26, -206.25]],
		["301566", 100, "无", [-472.38, -386.70, -40.49], [-163.35, -88.33, -97.36], [0.39, -3.53, -18.52]],
		["688008", 200, "无", [-1688.40, -4379.10, -13172.46], [-4147.88, -2570.28, -4390.98], [-2352.83, -1696.35, -2258.97]],
	] as const)("keeps independent events separate from continuous results for %s", (code, qty, trainSelected, train, net, carry) => {
		const study = resFor(code)!;
		expect(study).toMatchObject({ code, market: "a", qty, trainSelected });
		expect(study.rows.map(r => r.key)).toEqual(["A", "B", "C"]);
		expect(study.rows.map(r => r.trainingNet)).toEqual(train);
		expect(study.rows.map(r => r.net)).toEqual(net);
		expect(study.rows.map(r => r.carry)).toEqual(carry);
		for (const row of study.rows) {
			expect(row.paired + row.missed).toBeLessThanOrEqual(row.sold);
			expect(row.net).toBeCloseTo(row.locked + row.open, 2);
		}
	});

	it("reports a negative result when missed rallies outweighed five completed trades", () => {
		const study = resFor("sz300502")!;
		expect(study.rows[2]).toMatchObject({
			sold: 7, paired: 5, missed: 2, locked: 1958.97, open: -4424.58, net: -2465.61, carry: -549.15,
		});
		expect(study.rows[0].sold - study.rows[0].paired).toBeGreaterThan(study.rows[0].missed);
		expect(studyDisclaimer).toContain("历史模拟");
	});

	it("does not treat the HK cash-reservation mark as settled profit", () => {
		const hk = resFor("09988.HK")!;
		expect(hk).toMatchObject({ code: "09988", market: "hk", qty: 100, trainSelected: "未筛选" });
		expect(hk.rows).toMatchObject([
			{ key: "reference", trainingNet: null, sold: 7, paired: 0, locked: 0, open: 208.07, net: 208.07, carry: -217.43 },
			{ key: "netHKD", trainingNet: null, sold: 7, paired: 2, locked: 243.41, open: -314.44, net: -71.03, carry: null },
		]);
	});

	it("matches only complete, market-consistent codes", () => {
		expect(resFor(" SH688008 ")?.code).toBe("688008");
		expect(resFor("002837.sz")?.code).toBe("002837");
		expect(resFor("hk09988")?.code).toBe("09988");
		for (const code of ["", "9988", "600000", "300502.SH", "hk300502", "sz300502.SZ", "300502X", "新易盛", "toString"])
			expect(resFor(code)).toBeUndefined();
	});

	it("does not leak modified view state into a subsequent lookup", () => {
		resFor("300502")!.rows[0].sold = 0;
		expect(resFor("300502")!.rows[0].sold).toBe(14);
	});
});
