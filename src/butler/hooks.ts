/** 讓管家取得「目前可用的」手機通知與 WhatsApp 狀態，而不必直接依賴 WhatsAppManager（它屬於聊天面板）。 */
let phone: ((text: string) => void) | undefined;
let waConnected: (() => boolean) | undefined;
export function setButlerPhoneHooks(notify?: (text: string) => void, connected?: () => boolean): void { phone = notify; waConnected = connected; }
export function butlerNotifyPhone(text: string): void { try { phone?.(text); } catch { /* ignore */ } }
export function butlerWaConnected(): boolean | undefined { return waConnected?.(); }
