import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { describe, expect, test, vi } from "vitest";
import { run_codegraph } from "./run";

describe.skipIf(process.platform === "win32")("run_codegraph", () => {
	test("given a CLI that ignores termination: should return a deadline error and stop the CLI", async () => {
		const dir = mkdtempSync(join(tmpdir(), "codegraph-deadline-"));
		const ready = join(dir, "ready");
		const normal_exit = join(dir, "normal-exit");
		writeFileSync(
			join(dir, "codegraph"),
			`#!${process.execPath}
const fs = require("node:fs");
process.on("SIGTERM", () => {});
process.on("exit", () => fs.writeFileSync(${JSON.stringify(normal_exit)}, ""));
fs.writeFileSync(${JSON.stringify(ready)}, String(process.pid));
// The child uses a real clock only to exit safely under an unbounded runner.
setTimeout(() => process.exit(0), 3000);
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", `${dir}${delimiter}${process.env.PATH ?? ""}`);
		vi.stubEnv("TMPDIR", dir);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const pending = run_codegraph(["explore", "example"], dir);
		try {
			const ready_by = Date.now() + 2000;
			while (!existsSync(ready) && Date.now() < ready_by) {
				await wait(10);
			}
			expect(existsSync(ready)).toBe(true);
			await vi.advanceTimersByTimeAsync(10 * 60_000 + 15_000);
			const result = await pending;
			expect(result).toMatchObject({
				stdout_head: expect.stringMatching(/explore.*timed out/i),
				exit_code: -1,
			});
			const child_pid = Number(readFileSync(ready, "utf8"));
			await vi.waitFor(() =>
				expect(() => process.kill(child_pid, 0)).toThrow(/ESRCH/),
			);
			expect(existsSync(normal_exit)).toBe(false);
		} finally {
			await pending;
			vi.useRealTimers();
			vi.unstubAllEnvs();
			rmSync(dir, { recursive: true, force: true });
		}
	}, 8000);
});
