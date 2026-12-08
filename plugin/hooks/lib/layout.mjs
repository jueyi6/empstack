export const segment = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_") || "_";

export const sessionParts = (sessionId) => ["sessions", segment(sessionId)];

export const factParts = (kind, key) => ["facts", segment(kind), ...(key === undefined ? [] : [segment(key)])];

export const docName = (name) => `${segment(name)}.json`;

export const compactedDoc = (key) => `compacted-${key}`;
