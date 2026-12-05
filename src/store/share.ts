// URL 压缩分享链接（#c=...）：纯前端零后端，把当前电路网表与选中元件编码进 URL Hash
import type { CircuitFile, ComponentType } from "../engine/types";

interface CompactPayload {
  v: 1;
  g: string;
  c: Array<[string, ComponentType, string, string[]]>; // [id, type, value, pinNets]
  sel?: string;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(b64: string): string {
  const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeCircuitShare(circuit: CircuitFile, selectedCompId?: string): string {
  const payload: CompactPayload = {
    v: 1,
    g: circuit.groundNet,
    c: circuit.components.map((comp) => [
      comp.id,
      comp.type,
      comp.value,
      comp.pins.map((p) => p.net),
    ]),
    ...(selectedCompId ? { sel: selectedCompId } : {}),
  };
  return `#c=${toBase64Url(JSON.stringify(payload))}`;
}

export function decodeCircuitShare(
  hash: string,
): { circuit: CircuitFile; selectedCompId?: string } | null {
  const m = hash.match(/#?c=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const raw = JSON.parse(fromBase64Url(m[1])) as CompactPayload;
    if (!raw || raw.v !== 1 || !Array.isArray(raw.c) || typeof raw.g !== "string") return null;

    const netSet = new Set<string>([raw.g]);
    const components = raw.c.map(([id, type, value, pinNets]) => {
      for (const n of pinNets) netSet.add(n);
      return {
        id,
        type,
        value,
        pins: pinNets.map((net) => ({ net, xy: [0, 0] as [number, number] })),
        bbox: [0, 0, 0, 0] as [number, number, number, number],
        confidence: 1,
        source: "user" as const,
      };
    });

    const circuit: CircuitFile = {
      version: 1,
      groundNet: raw.g,
      components,
      nets: [...netSet].map((id) => ({
        id,
        name: id === raw.g ? "地" : undefined,
        junctions: [],
      })),
      uncertain: [],
    };
    return { circuit, selectedCompId: raw.sel };
  } catch {
    return null;
  }
}
