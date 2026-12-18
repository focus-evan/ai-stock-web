import { readFileSync } from "node:fs";
import { morning } from "./brief";

try {
	const data = JSON.parse(readFileSync(0, "utf8"));
	process.stdout.write(JSON.stringify(morning(data, new Date(), process.argv[2])));
}
catch {
	process.stderr.write("只读快照超时、字段不全或处理失败，暂停建议。\n");
	process.exitCode = 1;
}
