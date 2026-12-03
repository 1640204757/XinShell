export namespace model {
	
	export class MCPSettings {
	    enabled: boolean;
	    port: number;
	    allowWriteExec: boolean;
	    authToken: string;
	
	    static createFrom(source: any = {}) {
	        return new MCPSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.port = source["port"];
	        this.allowWriteExec = source["allowWriteExec"];
	        this.authToken = source["authToken"];
	    }
	}
	export class PanelOpacities {
	    titleBar: number;
	    navRail: number;
	    hostList: number;
	    monitor: number;
	    terminal: number;
	    sftp: number;
	    statusBar: number;
	
	    static createFrom(source: any = {}) {
	        return new PanelOpacities(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.titleBar = source["titleBar"];
	        this.navRail = source["navRail"];
	        this.hostList = source["hostList"];
	        this.monitor = source["monitor"];
	        this.terminal = source["terminal"];
	        this.sftp = source["sftp"];
	        this.statusBar = source["statusBar"];
	    }
	}
	export class AppearanceSettings {
	    theme: string;
	    accentColor?: string;
	    backgroundImage: string;
	    backgroundScope: string;
	    backgroundFit: string;
	    backgroundPosition: string;
	    backgroundOpacity: number;
	    backgroundBrightness: number;
	    backgroundBlur: number;
	    backgroundScale: number;
	    overlayColor: string;
	    backgroundOverlay: number;
	    panelOpacity: number;
	    panelOpacities: PanelOpacities;
	    terminalFontSize: number;
	    terminalFontFamily: string;
	    navCompact: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AppearanceSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.theme = source["theme"];
	        this.accentColor = source["accentColor"];
	        this.backgroundImage = source["backgroundImage"];
	        this.backgroundScope = source["backgroundScope"];
	        this.backgroundFit = source["backgroundFit"];
	        this.backgroundPosition = source["backgroundPosition"];
	        this.backgroundOpacity = source["backgroundOpacity"];
	        this.backgroundBrightness = source["backgroundBrightness"];
	        this.backgroundBlur = source["backgroundBlur"];
	        this.backgroundScale = source["backgroundScale"];
	        this.overlayColor = source["overlayColor"];
	        this.backgroundOverlay = source["backgroundOverlay"];
	        this.panelOpacity = source["panelOpacity"];
	        this.panelOpacities = this.convertValues(source["panelOpacities"], PanelOpacities);
	        this.terminalFontSize = source["terminalFontSize"];
	        this.terminalFontFamily = source["terminalFontFamily"];
	        this.navCompact = source["navCompact"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AppSettings {
	    appearance: AppearanceSettings;
	    mcp: MCPSettings;
	
	    static createFrom(source: any = {}) {
	        return new AppSettings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.appearance = this.convertValues(source["appearance"], AppearanceSettings);
	        this.mcp = this.convertValues(source["mcp"], MCPSettings);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class HostKeyPrompt {
	    hostPort: string;
	    keyType: string;
	    fingerprint: string;
	    previousFingerprint?: string;
	    isChanged: boolean;
	
	    static createFrom(source: any = {}) {
	        return new HostKeyPrompt(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hostPort = source["hostPort"];
	        this.keyType = source["keyType"];
	        this.fingerprint = source["fingerprint"];
	        this.previousFingerprint = source["previousFingerprint"];
	        this.isChanged = source["isChanged"];
	    }
	}
	export class PromptItem {
	    prompt: string;
	    echo: boolean;
	
	    static createFrom(source: any = {}) {
	        return new PromptItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.prompt = source["prompt"];
	        this.echo = source["echo"];
	    }
	}
	export class AuthChallenge {
	    challengeId: string;
	    sessionId: string;
	    hostId: string;
	    hostName: string;
	    kind: string;
	    title: string;
	    instruction: string;
	    prompts?: PromptItem[];
	    hostKey?: HostKeyPrompt;
	
	    static createFrom(source: any = {}) {
	        return new AuthChallenge(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.challengeId = source["challengeId"];
	        this.sessionId = source["sessionId"];
	        this.hostId = source["hostId"];
	        this.hostName = source["hostName"];
	        this.kind = source["kind"];
	        this.title = source["title"];
	        this.instruction = source["instruction"];
	        this.prompts = this.convertValues(source["prompts"], PromptItem);
	        this.hostKey = this.convertValues(source["hostKey"], HostKeyPrompt);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class AuthChallengeResponse {
	    challengeId: string;
	    approved: boolean;
	    answers?: string[];
	    remember?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AuthChallengeResponse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.challengeId = source["challengeId"];
	        this.approved = source["approved"];
	        this.answers = source["answers"];
	        this.remember = source["remember"];
	    }
	}
	export class ConnectRequest {
	    hostId: string;
	    tempPassword?: string;
	    tempPassphrase?: string;
	    cols: number;
	    rows: number;
	
	    static createFrom(source: any = {}) {
	        return new ConnectRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hostId = source["hostId"];
	        this.tempPassword = source["tempPassword"];
	        this.tempPassphrase = source["tempPassphrase"];
	        this.cols = source["cols"];
	        this.rows = source["rows"];
	    }
	}
	export class FileEntry {
	    name: string;
	    path: string;
	    isDir: boolean;
	    size: number;
	    mode: string;
	    permOct: string;
	    modTime: number;
	
	    static createFrom(source: any = {}) {
	        return new FileEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.path = source["path"];
	        this.isDir = source["isDir"];
	        this.size = source["size"];
	        this.mode = source["mode"];
	        this.permOct = source["permOct"];
	        this.modTime = source["modTime"];
	    }
	}
	export class DirListing {
	    currentPath: string;
	    entries: FileEntry[];
	
	    static createFrom(source: any = {}) {
	        return new DirListing(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.currentPath = source["currentPath"];
	        this.entries = this.convertValues(source["entries"], FileEntry);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DiskMetric {
	    mount: string;
	    total: number;
	    used: number;
	    percent: number;
	
	    static createFrom(source: any = {}) {
	        return new DiskMetric(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.mount = source["mount"];
	        this.total = source["total"];
	        this.used = source["used"];
	        this.percent = source["percent"];
	    }
	}
	
	export class HostConfig {
	    id: string;
	    name: string;
	    group: string;
	    protocol: string;
	    host: string;
	    port: number;
	    username: string;
	    jumpHostId?: string;
	    authType: string;
	    rememberPassword: boolean;
	    password?: string;
	    hasSavedPassword: boolean;
	    privateKeyPath?: string;
	    privateKeyContent?: string;
	    hasSavedPrivateKey: boolean;
	    passphrase?: string;
	    hasSavedPassphrase: boolean;
	    rdpWidth?: number;
	    rdpHeight?: number;
	    rdpFullScreen?: boolean;
	    serialPort?: string;
	    baudRate?: number;
	    dataBits?: number;
	    stopBits?: number;
	    parity?: string;
	    favorite?: boolean;
	    osHint?: string;
	    customBackground?: string;
	    lastConnectedAt?: number;
	    notes?: string;
	    createdAt: number;
	    updatedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new HostConfig(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.group = source["group"];
	        this.protocol = source["protocol"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.username = source["username"];
	        this.jumpHostId = source["jumpHostId"];
	        this.authType = source["authType"];
	        this.rememberPassword = source["rememberPassword"];
	        this.password = source["password"];
	        this.hasSavedPassword = source["hasSavedPassword"];
	        this.privateKeyPath = source["privateKeyPath"];
	        this.privateKeyContent = source["privateKeyContent"];
	        this.hasSavedPrivateKey = source["hasSavedPrivateKey"];
	        this.passphrase = source["passphrase"];
	        this.hasSavedPassphrase = source["hasSavedPassphrase"];
	        this.rdpWidth = source["rdpWidth"];
	        this.rdpHeight = source["rdpHeight"];
	        this.rdpFullScreen = source["rdpFullScreen"];
	        this.serialPort = source["serialPort"];
	        this.baudRate = source["baudRate"];
	        this.dataBits = source["dataBits"];
	        this.stopBits = source["stopBits"];
	        this.parity = source["parity"];
	        this.favorite = source["favorite"];
	        this.osHint = source["osHint"];
	        this.customBackground = source["customBackground"];
	        this.lastConnectedAt = source["lastConnectedAt"];
	        this.notes = source["notes"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	
	export class KnownHost {
	    hostPort: string;
	    keyType: string;
	    fingerprint: string;
	    trustedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new KnownHost(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hostPort = source["hostPort"];
	        this.keyType = source["keyType"];
	        this.fingerprint = source["fingerprint"];
	        this.trustedAt = source["trustedAt"];
	    }
	}
	
	export class MCPStatus {
	    running: boolean;
	    url: string;
	    port: number;
	    allowWriteExec: boolean;
	    authToken: string;
	    recentLogs: string[];
	
	    static createFrom(source: any = {}) {
	        return new MCPStatus(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.running = source["running"];
	        this.url = source["url"];
	        this.port = source["port"];
	        this.allowWriteExec = source["allowWriteExec"];
	        this.authToken = source["authToken"];
	        this.recentLogs = source["recentLogs"];
	    }
	}
	
	export class ProcessMetric {
	    pid: string;
	    command: string;
	    cpu: number;
	    mem: number;
	
	    static createFrom(source: any = {}) {
	        return new ProcessMetric(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.pid = source["pid"];
	        this.command = source["command"];
	        this.cpu = source["cpu"];
	        this.mem = source["mem"];
	    }
	}
	
	export class QuickCommand {
	    id: string;
	    name: string;
	    group: string;
	    command: string;
	    autoEnter: boolean;
	
	    static createFrom(source: any = {}) {
	        return new QuickCommand(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.name = source["name"];
	        this.group = source["group"];
	        this.command = source["command"];
	        this.autoEnter = source["autoEnter"];
	    }
	}
	export class ServerMetrics {
	    sessionId: string;
	    hostname: string;
	    os: string;
	    uptime: string;
	    loadAvg: string;
	    cpuPercent: number;
	    memTotal: number;
	    memUsed: number;
	    memPercent: number;
	    diskTotal: number;
	    diskUsed: number;
	    diskPercent: number;
	    netRxSpeed: number;
	    netTxSpeed: number;
	    disks: DiskMetric[];
	    processes: ProcessMetric[];
	    timestamp: number;
	
	    static createFrom(source: any = {}) {
	        return new ServerMetrics(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sessionId = source["sessionId"];
	        this.hostname = source["hostname"];
	        this.os = source["os"];
	        this.uptime = source["uptime"];
	        this.loadAvg = source["loadAvg"];
	        this.cpuPercent = source["cpuPercent"];
	        this.memTotal = source["memTotal"];
	        this.memUsed = source["memUsed"];
	        this.memPercent = source["memPercent"];
	        this.diskTotal = source["diskTotal"];
	        this.diskUsed = source["diskUsed"];
	        this.diskPercent = source["diskPercent"];
	        this.netRxSpeed = source["netRxSpeed"];
	        this.netTxSpeed = source["netTxSpeed"];
	        this.disks = this.convertValues(source["disks"], DiskMetric);
	        this.processes = this.convertValues(source["processes"], ProcessMetric);
	        this.timestamp = source["timestamp"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SessionInfo {
	    sessionId: string;
	    hostId: string;
	    title: string;
	    hostLabel: string;
	    protocol: string;
	    status: string;
	    connectedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new SessionInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sessionId = source["sessionId"];
	        this.hostId = source["hostId"];
	        this.title = source["title"];
	        this.hostLabel = source["hostLabel"];
	        this.protocol = source["protocol"];
	        this.status = source["status"];
	        this.connectedAt = source["connectedAt"];
	    }
	}
	export class TextFilePayload {
	    content: string;
	    sha256: string;
	
	    static createFrom(source: any = {}) {
	        return new TextFilePayload(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.content = source["content"];
	        this.sha256 = source["sha256"];
	    }
	}
	export class TransferProgress {
	    taskId: string;
	    sessionId: string;
	    direction: string;
	    fileName: string;
	    remotePath: string;
	    localPath: string;
	    transferred: number;
	    total: number;
	    percent: number;
	    status: string;
	    error?: string;
	
	    static createFrom(source: any = {}) {
	        return new TransferProgress(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.taskId = source["taskId"];
	        this.sessionId = source["sessionId"];
	        this.direction = source["direction"];
	        this.fileName = source["fileName"];
	        this.remotePath = source["remotePath"];
	        this.localPath = source["localPath"];
	        this.transferred = source["transferred"];
	        this.total = source["total"];
	        this.percent = source["percent"];
	        this.status = source["status"];
	        this.error = source["error"];
	    }
	}
	export class TunnelRule {
	    id: string;
	    sessionId: string;
	    name: string;
	    direction: string;
	    localAddr: string;
	    remoteAddr: string;
	    active: boolean;
	    activeConn: number;
	
	    static createFrom(source: any = {}) {
	        return new TunnelRule(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.sessionId = source["sessionId"];
	        this.name = source["name"];
	        this.direction = source["direction"];
	        this.localAddr = source["localAddr"];
	        this.remoteAddr = source["remoteAddr"];
	        this.active = source["active"];
	        this.activeConn = source["activeConn"];
	    }
	}

}

