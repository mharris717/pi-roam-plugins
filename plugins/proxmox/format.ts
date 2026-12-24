// How the page writes Proxmox's figures: sizes as Proxmox counts them (binary), shares, durations and times.

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"] as const;

/** `1.5 GiB`; whole from ten up. */
export function bytes(value: number): string {
	let amount = Math.max(0, value);
	let unit = 0;
	while (amount >= 1024 && unit < UNITS.length - 1) {
		amount /= 1024;
		unit += 1;
	}
	return `${amount >= 10 || unit === 0 ? Math.round(amount) : Math.round(amount * 10) / 10} ${UNITS[unit]}`;
}

/** A share of 0 to 1 as a percentage; one below one percent but not nothing keeps a digit. */
export function percent(share: number): string {
	const value = share * 100;
	return `${value > 0 && value < 1 ? Math.max(0.1, Math.round(value * 10) / 10) : Math.round(value)}%`;
}

/** `3d 4h`, `4h 12m`, `12m`: the two largest units. */
export function duration(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	const hours = Math.floor(minutes / 60);
	const days = Math.floor(hours / 24);
	if (days > 0) return `${days}d ${hours % 24}h`;
	if (hours > 0) return `${hours}h ${minutes % 60}m`;
	return minutes > 0 ? `${minutes}m` : `${Math.max(0, Math.floor(seconds))}s`;
}

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** A moment, by the reader's clock. */
export function moment(at: number): string {
	return dateTime.format(at);
}

const dayTime = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

/** A time of the last days, by the reader's clock. */
export function clock(at: number): string {
	return dayTime.format(at);
}

/** The most common of Proxmox's task types in words; another one as Proxmox names it. */
const TASKS: Readonly<Record<string, string>> = {
	qmstart: "Start VM",
	qmshutdown: "Shut down VM",
	qmreboot: "Reboot VM",
	qmstop: "Force stop VM",
	qmreset: "Hard reset VM",
	qmsuspend: "Pause VM",
	qmpause: "Pause VM",
	qmresume: "Resume VM",
	qmsnapshot: "Snapshot VM",
	qmrollback: "Roll back VM",
	qmdelsnapshot: "Delete VM snapshot",
	qmcreate: "Create VM",
	qmclone: "Clone VM",
	qmdestroy: "Destroy VM",
	qmigrate: "Migrate VM",
	qmtemplate: "Convert VM to template",
	vzstart: "Start container",
	vzshutdown: "Shut down container",
	vzreboot: "Reboot container",
	vzstop: "Force stop container",
	vzsnapshot: "Snapshot container",
	vzrollback: "Roll back container",
	vzdelsnapshot: "Delete container snapshot",
	vzcreate: "Create container",
	vzdestroy: "Destroy container",
	vzmigrate: "Migrate container",
	vzdump: "Backup",
	aptupdate: "Update package list",
	startall: "Start all guests",
	stopall: "Stop all guests",
};

/** A task type in words. */
export function taskName(type: string): string {
	return TASKS[type] ?? type;
}
