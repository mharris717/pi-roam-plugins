// The rows the workflows answer that the page shows too: what the server facet makes and the fleet page reads.

export interface EnvironmentRow {
	readonly id: number;
	readonly name: string;
	readonly type: string;
	/** Whether the Docker workflows cover it. */
	readonly docker: boolean;
	readonly status: "up" | "down";
	readonly url: string | null;
	readonly dockerVersion: string | null;
	readonly swarm: boolean;
	/** The counts of Portainer's latest snapshot, which it takes every few minutes. */
	readonly containers: {
		readonly total: number;
		readonly running: number;
		readonly stopped: number;
		readonly unhealthy: number;
	};
	readonly stacks: number;
	readonly images: number;
	readonly volumes: number;
	readonly snapshotAt: string | null;
}

export interface StackRow {
	readonly id: number;
	readonly name: string;
	readonly environmentId: number;
	readonly type: string;
	readonly status: "active" | "inactive" | "deploying" | "error" | "unknown";
	readonly source: "file" | "git";
	readonly repository: string | null;
	readonly variableNames: readonly string[];
	readonly updatedAt: string | null;
	/** Why the last deployment failed. */
	readonly error: string | null;
}

export interface StackFile extends StackRow {
	readonly content: string;
}

export interface ContainerRow {
	readonly id: string;
	readonly name: string;
	readonly image: string;
	/** Docker's word: `running`, `exited`, `paused`, `restarting`, `created` or `dead`. */
	readonly state: string;
	/** Docker's sentence: `Up 3 hours`. */
	readonly status: string;
	readonly health: string | null;
	/** The Compose project or Swarm stack it belongs to. */
	readonly stack: string | null;
	readonly service: string | null;
	/** The Swarm service whose task it is: Swarm replaces it, so it can't be upgraded by itself. */
	readonly swarmService: string | null;
	readonly ports: readonly string[];
	/** Portainer's own container, which these workflows won't stop. */
	readonly portainer: boolean;
	readonly createdAt: string | null;
}

export interface LogLine {
	readonly time: string;
	readonly stream: "stdout" | "stderr";
	readonly text: string;
}

/** What a container uses: CPU over the last second or so, the byte counts since it started. */
export interface ContainerStats {
	readonly container: string;
	readonly id: string;
	/** Of one core: two busy cores are 200. */
	readonly cpuPercent: number | null;
	readonly cores: number | null;
	/** Without the file cache, which Docker gives back under pressure. */
	readonly memoryBytes: number | null;
	readonly memoryLimitBytes: number | null;
	readonly receivedBytes: number;
	readonly sentBytes: number;
	readonly readBytes: number;
	readonly writtenBytes: number;
	readonly processes: number | null;
}

export interface LogPage {
	readonly container: string;
	readonly id: string;
	readonly lines: readonly LogLine[];
	/** What to pass as `since` to read on after the last line. */
	readonly next: string | null;
	readonly truncated: boolean;
}
